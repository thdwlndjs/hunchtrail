'use strict';
/*
 * 엔진의 최종 응답(제안, ops)을 읽고 검증해서 trail에 반영한다.
 * 엔진은 trail.json을 쓰지 않는다. 새 노드는 무조건 draft, 기존 확정 노드는 rev로만 돌린다.
 */

const core = require('./core');
const { CHILDREN, FIELD_KEYS, BRIEF_SECTIONS, STANCES } = core;

const MAX_CREATE = 60, MAX_REVISE = 60;

// 출력 스키마를 받는 엔진(Codex·Claude Agent SDK)에 넘기는 형태. strict 규칙대로 모든 키를 required로, 비는 값은 null로 받는다.
const nullableStr = { type: ['string', 'null'] };
const fieldsSchema = {
  type: 'object', additionalProperties: false, required: FIELD_KEYS,
  properties: Object.fromEntries(FIELD_KEYS.map(k => [k, k === 'stance' ? { type: ['string', 'null'], enum: [...STANCES, null] } : nullableStr])),
};
const OPS_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['reply', 'create', 'revise', 'brief', 'suggest'],
  properties: {
    reply: { type: 'string' },
    create: {
      type: 'array', items: {
        type: 'object', additionalProperties: false,
        required: ['ref', 'kind', 'parent', 'parentRef', 'title', 'fields'],
        properties: {
          ref: { type: 'integer' },
          kind: { type: 'string', enum: ['perspective', 'hypothesis', 'question', 'evidence'] },
          parent: nullableStr, parentRef: { type: ['integer', 'null'] },
          title: { type: 'string' }, fields: fieldsSchema,
        },
      },
    },
    revise: {
      type: 'array', items: {
        type: 'object', additionalProperties: false,
        required: ['id', 'title', 'fields', 'verdict', 'note'],
        properties: {
          id: { type: 'string' }, title: nullableStr, fields: fieldsSchema,
          verdict: { type: ['string', 'null'], enum: ['keep', 'exclude', null] }, note: nullableStr,
        },
      },
    },
    brief: {
      anyOf: [{ type: 'null' }, {
        type: 'object', additionalProperties: false, required: ['sections', 'pitch'],
        properties: {
          sections: { type: 'array', items: { type: 'string' }, description: '결과 칸 ①~⑦를 이 순서대로 정확히 7개의 문자열로. 근거 없는 칸은 "확인 가능한 정량 근거 없음".' },
          pitch: { type: 'string', description: '엘리베이터 피치' },
        },
      }],
    },
    suggest: { type: ['string', 'null'], enum: ['research', null] },
  },
};

/*
 * 엔진의 최종 응답을 읽는다. 두 단계가 따로 실패한다.
 *   1 JSON 문법: 글이 JSON으로 읽히는가.   실패하면 { ok:false, kind:'json' }
 *   2 스키마:    읽힌 JSON이 OPS_SCHEMA 모양인가. 실패하면 { ok:false, kind:'schema' }
 * 문법이 깨진 JSON은 고쳐 읽지 않는다 (괄호를 맞추거나 앞부분만 건지는 일을 하지 않는다). 읽히지 않으면 읽히지 않은 것이다.
 * 정규화나 반영은 두 단계를 모두 통과한 뒤에만 한다.
 * 코드 블록(```json … ```)이 있으면 그 안의 글을 그대로 읽는다. 블록 밖의 설명은 읽지 않을 뿐이고, 블록이 없으면 글 전체가 JSON이어야 한다.
 * 첫 `{`부터 마지막 `}`까지를 잘라 읽는 식의 추측은 하지 않는다.
 */
function parseJson(text) {
  if (text && typeof text === 'object') return { ok: true, value: text };
  const raw = String(text == null ? '' : text).trim();
  if (!raw) return { ok: false, kind: 'json', error: '엔진이 빈 응답을 보냈어요' };
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);   // 앞뒤에 설명 글이 있어도 코드 블록 안의 글만 읽는다. 블록 안은 한 글자도 고치지 않는다
  const body = fence ? fence[1].trim() : raw;
  try {
    const v = JSON.parse(body);
    if (v && typeof v === 'object' && !Array.isArray(v)) return { ok: true, value: v };
    return { ok: false, kind: 'json', error: 'JSON 객체({ … })가 아니에요' };
  } catch (e) { return { ok: false, kind: 'json', error: e.message }; }
}

// OPS_SCHEMA를 지키는지 본다 (type · enum · properties · additionalProperties:false · items · anyOf).
// required는 따지지 않는다: 스키마를 못 받는 엔진이 빼먹은 키는 비어 있는 것으로 읽는 것이 지금까지의 약속이다.
function validateSchema(schema, value, at, errs) {
  errs = errs || []; at = at || '';
  if (errs.length >= 8) return errs;
  const where = at || '(최상위)';
  if (schema.anyOf) {
    const trials = schema.anyOf.map(sc => validateSchema(sc, value, at, []));
    if (!trials.some(t => !t.length)) errs.push(`${where}: 허용된 모양이 아니에요`);
    return errs;
  }
  const types = [].concat(schema.type || []);
  const typeOf = v => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
  const t = typeOf(value);
  if (types.length && !types.includes(t) && !(t === 'integer' && types.includes('number'))) { errs.push(`${where}: ${types.join('|')} 이어야 하는데 ${t}예요`); return errs; }
  if (schema.enum && !schema.enum.includes(value)) { errs.push(`${where}: ${schema.enum.map(v => v === null ? 'null' : v).join('|')} 중 하나여야 해요 (받은 값: ${JSON.stringify(value)})`); return errs; }
  if (t === 'object' && schema.properties) {
    for (const k of Object.keys(value)) {
      if (!(k in schema.properties)) { if (schema.additionalProperties === false) errs.push(`${at ? at + '.' : ''}${k}: 스키마에 없는 키예요`); continue; }
      validateSchema(schema.properties[k], value[k], (at ? at + '.' : '') + k, errs);
    }
  }
  if (t === 'array' && schema.items) value.forEach((v, i) => validateSchema(schema.items, v, `${at}[${i}]`, errs));
  return errs;
}

function parseOps(text) {
  const j = parseJson(text);
  if (!j.ok) return j;
  const errs = validateSchema(OPS_SCHEMA, j.value);
  if (errs.length) return { ok: false, kind: 'schema', error: errs.join(' / ') };
  return { ok: true, ops: j.value };
}

// 스키마를 받지 못하는 엔진(Hermes)에 붙이는 응답 형식 예시 한 줄. OPS_SCHEMA에서 만든다. 사람이 관리하는 별도 예시는 없다.
function exampleOf(sc) {
  if (sc.anyOf) return exampleOf(sc.anyOf.find(x => x.type !== 'null') || sc.anyOf[0]);
  const types = [].concat(sc.type || []);
  const nullable = types.includes('null');
  if (sc.enum) return sc.enum.map(v => (v === null ? 'null' : v)).join('|');
  if (types.includes('object') && sc.properties) return Object.fromEntries(Object.entries(sc.properties).map(([k, v]) => [k, exampleOf(v)]));
  if (types.includes('array')) return [exampleOf(sc.items)];
  if (types.includes('integer')) return nullable ? '정수|null' : 1;
  if (types.includes('string')) return nullable ? '문자열|null' : '문자열';
  return null;
}
const schemaExampleLine = () => JSON.stringify(exampleOf(OPS_SCHEMA));

const arr = v => (Array.isArray(v) ? v : []);


// 거부된 제안의 본문. 너무 길어지지 않게 자른다.
function clipOp(v, depth) {
  depth = depth || 0;
  if (v == null || typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v === 'string') return v.length > 1500 ? v.slice(0, 1500) + '…' : v;
  if (depth > 4) return undefined;
  if (Array.isArray(v)) return v.slice(0, 12).map(x => clipOp(x, depth + 1));
  if (typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v)) o[k] = clipOp(x, depth + 1); return o; }
  return String(v);
}
const MAX_KEPT_OPS = 20;

const label = t => `‘${core.short(typeof t === 'string' ? t : '', 16) || '제목 없음'}’`;

/*
 * 가장 최신 상태 T에 제안을 적용한다.
 * 규칙에 어긋나는 제안은 그것만 버리고 나머지는 반영한다. 버린 것은 it.rejected에 이유와 함께 남기고,
 * 화면은 "제안 N개는 넣지 못했어요"로 보여준다.
 * it: 요청(intent). it.results / it.revs / it.steps / it.out / it.reply / it.rejected 를 채운다.
 * 반환: { applied, skipped }  (skipped = 버린 제안 개수)
 */
function applyOps(T, it, ops, meta) {
  const created = {};
  const failedRefs = new Set();
  const rejected = [];
  it.rejected = rejected;
  const reject = (what, why, n, op) => { rejected.push({ what, why, n: n || 1, op: op === undefined ? undefined : clipOp(op) }); it.steps.push(`넣지 못함 · ${what}: ${why}`); };
  // 턴 종류별 범위: 출발 정리는 관점·가설과 출발 관찰 수정안, 지형은 출발 관찰 아래 근거, 다시보기는 대상에 단 메모와 대안 제안
  const only = it.type === 'start' || it.type === 'lens' ? it.target : null;

  if (typeof ops.reply === 'string' && ops.reply.trim()) it.reply = core.cleanStr(ops.reply.trim(), 2000);

  const creates = arr(ops.create);
  for (const c of creates.slice(0, MAX_CREATE)) {
    if (!c || typeof c !== 'object') { reject('(읽지 못한 제안)', '새 노드 형식이 아니에요', 1, c); continue; }
    const what = label(c.title);
    const fail = why => { if (c.ref != null) failedRefs.add(c.ref); reject(what, why, 1, { kind: c.kind, title: c.title, parent: c.parent, parentRef: c.parentRef, fields: c.fields }); };
    const title = core.cleanStr(c.title, core.LIMITS.title);
    if (!title || !title.trim()) { fail('제목이 없어요'); continue; }
    let p = null;
    if (c.parentRef != null) {
      if (failedRefs.has(c.parentRef)) { fail('위에 붙일 제안이 들어가지 못했어요'); continue; }
      p = core.node(T, created[c.parentRef]);
      if (!p) { fail(`parentRef ${c.parentRef}에 해당하는 제안이 없어요`); continue; }
    } else if (c.parent) {
      p = core.node(T, c.parent);
      if (!p) { fail(`붙일 위치(${c.parent})가 없어요`); continue; }
    } else { fail('붙일 위치(parent)가 없어요'); continue; }
    if (!core.alive(T, p)) { fail('제외된 항목 아래라서 붙일 수 없어요'); continue; }
    const allowed = CHILDREN[p.kind] || [];
    if (!allowed.includes(c.kind)) {
      fail(allowed.length ? `${core.KIND[p.kind]} 아래에는 ${allowed.map(k => core.KIND[k]).join('·')}만 만들 수 있어요 (받은 종류: ${c.kind}). 단계는 출발 관찰 → 관점 → 가설 → 검증 항목 → 근거예요 (지형 근거는 출발 관찰 바로 아래)` : `${core.KIND[p.kind]} 아래에는 하위 항목을 만들 수 없어요`);
      continue;
    }
    if (it.type === 'start' && c.kind !== 'perspective' && c.kind !== 'hypothesis') { fail('출발 정리는 관점과 가설만 받아요'); continue; }
    if (it.type === 'terrain' && !(c.kind === 'evidence' && p.id === 's')) { fail('지형 결과는 출발 관찰 바로 아래 근거만 받아요'); continue; }
    const id = core.uid(c.kind[0]);
    const extra = { origin: 'agent', status: 'draft', prov: { by: 'agent', agent: meta.agent, intent: it.id, at: core.now() } };
    const fields = core.cleanFields(c.kind, c.fields);
    if (c.kind === 'evidence' && !fields.stance) fields.stance = 'supports';        // 지지/반박을 안 밝힌 근거는 지지로 둔다
    T.nodes.push(core.mk(id, c.kind, p.id, title, fields, extra));
    if (c.ref != null) created[c.ref] = id;
    it.results.push(id);
    it.steps.push(`${label(title)} 제안`);
  }
  if (creates.length > MAX_CREATE) reject('(초과분)', `새 노드는 한 번에 ${MAX_CREATE}개까지만 받아요`, creates.length - MAX_CREATE, creates.slice(MAX_CREATE, MAX_CREATE + MAX_KEPT_OPS));

  const revises = arr(ops.revise);
  for (const r of revises.slice(0, MAX_REVISE)) {
    if (!r || typeof r !== 'object') { reject('(읽지 못한 제안)', '수정 제안 형식이 아니에요', 1, r); continue; }
    const body = { id: r.id, title: r.title, fields: r.fields, verdict: r.verdict, note: r.note };
    const n = typeof r.id === 'string' ? core.node(T, r.id) : null;
    if (!n) { reject(`${label(String(r.id || ''))}`, '없는 노드에 대한 수정 제안이에요', 1, body); continue; }
    const what = label(n.title);
    if (n.status === 'excluded' || !core.alive(T, n)) { reject(what, '제외된 항목이에요', 1, body); continue; }
    if (it.type === 'terrain') { reject(what, '지형은 새 근거만 받아요. 기존 노드는 고치지 않아요', 1, body); continue; }
    if (only && n.id !== only) { reject(what, `이 요청은 대상(${label((core.node(T, only) || {}).title)})에만 수정 제안을 받아요`, 1, body); continue; }
    // 바뀌는 내용이 없는 제안은 승인 대기만 늘리므로 받지 않는다
    const base = n.rev || n;
    const title = r.title != null ? core.cleanStr(r.title, core.LIMITS.title) : null;
    const fields = core.cleanFields(n.kind, r.fields);
    const changesText = (title && title !== base.title) || Object.keys(fields).some(k => (fields[k] || '') !== ((base.fields || {})[k] || ''));
    const verdict = n.status === 'recheck' && (r.verdict === 'keep' || r.verdict === 'exclude') ? r.verdict : null;
    // 다시보기는 "대상의 약점"을 내용 변경 없이 note만 있는 수정안(메모)으로 낸다. 다른 요청에서는 바뀌는 내용이 없는 수정은 받지 않는다
    const memo = it.type === 'lens' && typeof r.note === 'string' && r.note.trim().length > 0;
    if (!changesText && !verdict && !memo) { reject(what, '바뀌는 내용이 없어요', 1, body); continue; }
    // 확정(accepted)·재확인(recheck) 노드는 여기서 rev로 돌아간다. 직접 고쳐지지 않는다.
    core.agentWrite(T, n.id, { title, fields }, verdict, r.note, { agent: meta.agent, intent: it.id });
    if (n.rev && !it.revs.includes(n.id)) {
      it.revs.push(n.id);
      it.steps.push(`${what} ${n.rev.verdict === 'exclude' ? '제외 후보' : n.rev.verdict === 'keep' ? '유지 제안' : n.rev.noteOnly ? '메모' : '수정안'} 제안`);
    }
  }
  if (revises.length > MAX_REVISE) reject('(초과분)', `수정 제안은 한 번에 ${MAX_REVISE}개까지만 받아요`, revises.length - MAX_REVISE, revises.slice(MAX_REVISE, MAX_REVISE + MAX_KEPT_OPS));

  // Brief는 "정리 이후 변경 N개"의 기준점이라서, 노드 변경을 센 다음에 기준을 잡는다
  if (it.results.length || it.revs.length) core.bump(T);

  if (ops.brief != null && it.type !== 'brief') reject('brief', 'Brief는 /정리 요청에서만 받아요');
  else if (it.type === 'brief' && ops.brief != null) {
    // ①~⑦ 일곱 칸과 피치가 모두 문자열로 와야 받는다. 하나라도 어긋나면 Brief 제안 하나를 통째로 버린다 (이전 Brief가 그대로 남는다)
    const b = ops.brief;
    const secs = b && typeof b === 'object' ? b.sections : null;
    if (!Array.isArray(secs) || secs.length !== BRIEF_SECTIONS.length || secs.some(v => typeof v !== 'string')) {
      reject('brief', `sections는 ①~⑦ 순서의 문자열 ${BRIEF_SECTIONS.length}개여야 해요${Array.isArray(secs) ? ` (받은 개수: ${secs.length})` : ''}`, 1, b);
    } else if (typeof b.pitch !== 'string') {
      reject('brief', 'pitch(엘리베이터 피치)가 문자열이 아니에요', 1, b);
    } else {
      const nb = T.brief = core.normalizeBrief(T.brief);
      nb.s = secs.map(v => v.slice(0, core.LIMITS.field));
      nb.pitch = b.pitch.slice(0, core.LIMITS.field);
      nb.updated = '정리 · ' + core.hhmm(core.now());
      nb.atMut = T.mut;
      const { g, r } = core.counts(T);
      it.out = { kind: 'brief', g, r };
      it.steps.push('Brief와 근거표를 갱신했어요');
    }
  }
  if (it.type === 'start' || it.type === 'terrain' || it.type === 'lens') it.out = Object.assign({ kind: it.type }, it.type === 'lens' ? { lens: it.lens || 'reality' } : {});
  if (ops.suggest != null && it.type !== 'free') reject('suggest', '"/조사로 찾을까요?" 안내는 자유 대화에서만 받아요');
  else if (it.type === 'free') {
    if (ops.suggest === 'research') it.out = { kind: 'suggest' };
    else if (it.revs.length) it.out = { kind: 'rev' };
  }
  return { applied: it.results.length + it.revs.length, skipped: rejected.reduce((s, x) => s + x.n, 0) };
}

module.exports = { OPS_SCHEMA, parseJson, validateSchema, parseOps, schemaExampleLine, applyOps };
