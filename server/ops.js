'use strict';
/*
 * 엔진의 최종 응답(제안, ops)을 읽고 검증해서 trail에 반영한다.
 * 엔진은 trail.json을 쓰지 않는다. 새 노드는 무조건 draft, 기존 확정 노드는 rev로만 돌린다.
 */

const core = require('./core');
const { CHILD, FIELD_KEYS, BRIEF_SECTIONS, STANCES } = core;

const MAX_CREATE = 60, MAX_REVISE = 60;

// 출력 스키마를 받는 엔진(Codex·Claude Agent SDK)에 넘기는 형태. strict 규칙대로 모든 키를 required로, 비는 값은 null로 받는다.
const nullableStr = { type: ['string', 'null'] };
const fieldsSchema = {
  type: 'object', additionalProperties: false, required: FIELD_KEYS,
  properties: Object.fromEntries(FIELD_KEYS.map(k => [k, nullableStr])),
};
const OPS_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['reply', 'create', 'revise', 'brief', 'suggest'],
  properties: {
    reply: { type: 'string' },
    create: {
      type: 'array', items: {
        type: 'object', additionalProperties: false,
        required: ['ref', 'kind', 'parent', 'parentRef', 'title', 'fields', 'stance'],
        properties: {
          ref: { type: 'integer' },
          kind: { type: 'string', enum: ['perspective', 'hypothesis', 'question', 'evidence'] },
          parent: nullableStr, parentRef: { type: ['integer', 'null'] },
          title: { type: 'string' }, fields: fieldsSchema,
          stance: { type: ['string', 'null'], enum: ['supports', 'refutes', null] },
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

// 최종 텍스트에서 JSON 객체를 꺼낸다. 스키마를 지원하지 않는 엔진은 코드 블록으로 감싸 보내기도 한다.
function parseOps(text) {
  if (text && typeof text === 'object') return { ok: true, ops: text };
  const raw = String(text == null ? '' : text).trim();
  if (!raw) return { ok: false, error: '엔진이 빈 응답을 보냈어요' };
  const tries = [raw];
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) tries.push(fence[1].trim());
  const a = raw.indexOf('{'), b = raw.lastIndexOf('}');
  if (a >= 0 && b > a) tries.push(raw.slice(a, b + 1));
  for (const t of tries) {
    try {
      const v = JSON.parse(t);
      if (v && typeof v === 'object' && !Array.isArray(v)) return { ok: true, ops: v };
    } catch (_) { /* 다음 후보 */ }
  }
  return { ok: false, error: '응답에서 제안(JSON)을 읽지 못했어요' };
}

const arr = v => (Array.isArray(v) ? v : []);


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
  const reject = (what, why, n) => { rejected.push({ what, why, n: n || 1 }); it.steps.push(`넣지 못함 · ${what}: ${why}`); };

  if (typeof ops.reply === 'string' && ops.reply.trim()) it.reply = core.cleanStr(ops.reply.trim(), 2000);

  const creates = arr(ops.create);
  for (const c of creates.slice(0, MAX_CREATE)) {
    if (!c || typeof c !== 'object') { reject('(읽지 못한 제안)', '새 노드 형식이 아니에요'); continue; }
    const what = label(c.title);
    const fail = why => { if (c.ref != null) failedRefs.add(c.ref); reject(what, why); };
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
    if (CHILD[p.kind] !== c.kind) {
      fail(CHILD[p.kind] ? `${core.KIND[p.kind]} 아래에는 ${core.KIND[CHILD[p.kind]]}만 만들 수 있어요 (받은 종류: ${c.kind}). 단계는 출발 관찰 → 관점 → 가설 → 검증 항목 → 근거예요` : `${core.KIND[p.kind]} 아래에는 하위 항목을 만들 수 없어요`);
      continue;
    }
    const id = core.uid(c.kind[0]);
    const extra = { origin: 'agent', status: 'draft', prov: { by: 'agent', agent: meta.agent, intent: it.id, at: core.now() } };
    if (c.kind === 'evidence') extra.stance = STANCES.includes(c.stance) ? c.stance : 'supports';
    T.nodes.push(core.mk(id, c.kind, p.id, title, core.cleanFields(c.kind, c.fields), extra));
    if (c.ref != null) created[c.ref] = id;
    it.results.push(id);
    it.steps.push(`${label(title)} 제안`);
  }
  if (creates.length > MAX_CREATE) reject('(초과분)', `새 노드는 한 번에 ${MAX_CREATE}개까지만 받아요`, creates.length - MAX_CREATE);

  const revises = arr(ops.revise);
  for (const r of revises.slice(0, MAX_REVISE)) {
    if (!r || typeof r !== 'object') { reject('(읽지 못한 제안)', '수정 제안 형식이 아니에요'); continue; }
    const n = typeof r.id === 'string' ? core.node(T, r.id) : null;
    if (!n) { reject(`${label(String(r.id || ''))}`, '없는 노드에 대한 수정 제안이에요'); continue; }
    const what = label(n.title);
    if (n.status === 'excluded' || !core.alive(T, n)) { reject(what, '제외된 항목이에요'); continue; }
    // 바뀌는 내용이 없는 제안은 승인 대기만 늘리므로 받지 않는다
    const base = n.rev || n;
    const title = r.title != null ? core.cleanStr(r.title, core.LIMITS.title) : null;
    const fields = core.cleanFields(n.kind, r.fields);
    const changesText = (title && title !== base.title) || Object.keys(fields).some(k => (fields[k] || '') !== ((base.fields || {})[k] || ''));
    const verdict = n.status === 'recheck' && (r.verdict === 'keep' || r.verdict === 'exclude') ? r.verdict : null;
    if (!changesText && !verdict) { reject(what, '바뀌는 내용이 없어요'); continue; }
    // 확정(accepted)·재확인(recheck) 노드는 여기서 rev로 돌아간다. 직접 고쳐지지 않는다.
    core.agentWrite(T, n.id, { title, fields }, verdict, r.note, { agent: meta.agent, intent: it.id });
    if (n.rev && !it.revs.includes(n.id)) {
      it.revs.push(n.id);
      it.steps.push(`${what} ${n.rev.verdict === 'exclude' ? '제외 후보' : n.rev.verdict === 'keep' ? '유지 제안' : '수정안'} 제안`);
    }
  }
  if (revises.length > MAX_REVISE) reject('(초과분)', `수정 제안은 한 번에 ${MAX_REVISE}개까지만 받아요`, revises.length - MAX_REVISE);

  // Brief는 "정리 이후 변경 N개"의 기준점이라서, 노드 변경을 센 다음에 기준을 잡는다
  if (it.results.length || it.revs.length) core.bump(T);

  if (ops.brief != null && it.type !== 'brief') reject('brief', 'Brief는 /정리 요청에서만 받아요');
  else if (it.type === 'brief' && ops.brief != null) {
    // ①~⑦ 일곱 칸과 피치가 모두 문자열로 와야 받는다. 하나라도 어긋나면 Brief 제안 하나를 통째로 버린다 (이전 Brief가 그대로 남는다)
    const b = ops.brief;
    const secs = b && typeof b === 'object' ? b.sections : null;
    if (!Array.isArray(secs) || secs.length !== BRIEF_SECTIONS.length || secs.some(v => typeof v !== 'string')) {
      reject('brief', `sections는 ①~⑦ 순서의 문자열 ${BRIEF_SECTIONS.length}개여야 해요${Array.isArray(secs) ? ` (받은 개수: ${secs.length})` : ''}`);
    } else if (typeof b.pitch !== 'string') {
      reject('brief', 'pitch(엘리베이터 피치)가 문자열이 아니에요');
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
  if (ops.suggest != null && it.type !== 'free') reject('suggest', '"/조사로 찾을까요?" 안내는 자유 대화에서만 받아요');
  else if (it.type === 'free') {
    if (ops.suggest === 'research') it.out = { kind: 'suggest' };
    else if (it.revs.length) it.out = { kind: 'rev' };
  }
  return { applied: it.results.length + it.revs.length, skipped: rejected.reduce((s, x) => s + x.n, 0) };
}

module.exports = { OPS_SCHEMA, parseOps, applyOps };
