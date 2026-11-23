'use strict';
/*
 * 엔진에 보내는 한 턴의 내용 (조립 순서는 시안의 buildPayload, CLAUDE.md "한 턴에 보내는 순서").
 *   1 trail 약속(prompts/always.md)  2 명령 규칙(prompts/*.md)  3 trail 요약(새 세션)
 *   4 지난 턴 이후 사람의 판단       5 대상(노드 + 필요한 상태)  6 요청 문장
 *
 * payload만으로 /조사와 /정리가 돌아야 한다. 엔진이 trail.json을 읽지 못해도(샌드박스, 다른 엔진, 경로 문제)
 * 대상 주장의 위치·내용·하위 근거와 id가 전부 payload 안에 있다. 문구가 아니라 데이터라서 코드가 만든다.
 *
 * 노드는 한 줄에 하나, `- {id} {JSON}` 모양이다. 사람도 읽고, 기계도 읽는다(test용 mock 엔진이 이걸 읽는다).
 * id는 trail.json의 id 그대로다. 엔진이 create의 parent, revise의 id에 그대로 쓴다.
 */

const core = require('./core');
const { KIND } = core;

const TYPES = {
  research: { label: '/조사' }, brief: { label: '/정리' }, free: { label: '대화' }, ppt: { label: 'PPT로 받기' },
  start: { label: '출발 정리' }, terrain: { label: '/지형' }, lens: { label: '/다시보기' },
};
const MAX_LINES = 300;
const MAX_VALUE = 700;

const clip = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) + '…' : s; };
const compact = f => {
  const o = {};
  for (const [k, v] of Object.entries(f || {})) if (typeof v === 'string' && v.trim()) o[k] = clip(v, MAX_VALUE);
  return o;
};

function nodeLine(n) {
  const o = { kind: n.kind, status: n.status, parent: n.parent };
  o.title = clip(n.title, 300);
  o.fields = compact(n.fields);
  if (n.rev) o.rev = { title: clip(n.rev.title, 300), fields: compact(n.rev.fields), verdict: n.rev.verdict || null, note: clip(n.rev.note, 300) };
  return `- ${n.id} ${JSON.stringify(o)}`;
}

// 위에서 아래로, 형제 순서 그대로 (근거표 행 번호와 [번호]가 서버와 같게 매겨진다)
function subtreeIds(T, rootId) {
  const out = [];
  (function w(id) { const n = core.node(T, id); if (!n) return; out.push(n); core.children(T, id).forEach(c => w(c.id)); })(rootId);
  return out;
}
function ancestors(T, n) {
  const out = [];
  let c = core.node(T, n.parent);
  while (c) { out.unshift(c); c = core.node(T, c.parent); }
  return out;
}
function linesOf(nodes, cap) {
  const shown = nodes.slice(0, cap);
  const lines = shown.map(nodeLine);
  if (nodes.length > cap) lines.push(`(이하 ${nodes.length - cap}개 생략)`);
  return lines;
}

function trailSummary(T) {
  const a = T.nodes.filter(n => n.status === 'accepted' && core.alive(T, n)).length;
  const { g, r } = core.counts(T);
  return `[새 세션 · trail 요약] 확정 ${a}개 · 빈 곳 ${g}개 · 재확인 ${r}개. 전체 상태는 .hunchtrail/trail.json에서 읽는다.`;
}

// 사람이 엔진에게 말하는 판단 기록. id는 trail.json 그대로 쓴다.
function fmtJEngine(j) {
  const title = String(j.label || '').replace(/^\S+\s?/, '');
  return `${j.t} · ${j.id}${title ? ' ' + title : ''}${j.detail ? ' · ' + j.detail : ''}`;
}

function targetContext(T, t) {
  const lines = [`[대상] ${t.id} · ${KIND[t.kind]} · ${t.title}${t.status === 'recheck' ? ' (재확인 필요)' : ''}`];
  const up = ancestors(T, t);
  if (up.length) lines.push('[상위 경로]', ...up.map(nodeLine));
  lines.push('[대상과 하위 구조]', ...linesOf(subtreeIds(T, t.id), MAX_LINES));
  return lines.join('\n');
}

function briefTarget(T) {
  const R = core.rows(T);
  const lines = ['[대상] 근거표 (행 번호는 코드가 정했다. 수치를 인용할 때 이 번호를 그대로 붙인다)',
    '번호 | 구분 | 입증할 내용 | 근거 | 수치 | 출처·연도 | 연결 | 한계 | 상태',
    ...(R.length ? R.map(r => [r.no, r.cat, r.claim, r.ev, r.num, r.src, r.link, r.limit, r.stl].map(v => String(v || '').replace(/\s*\n\s*/g, ' ')).join(' | ')) : ['(확정·재확인 근거 없음)'])];
  const gs = T.nodes.filter(n => core.gapOf(T, n)), rc = T.nodes.filter(n => n.status === 'recheck' && core.alive(T, n));
  lines.push('', '빈 곳(⑥ 시장성 판단의 미확인 사항에 넣는다): ' + (gs.length ? gs.map(n => `${n.title || '제목 없음'} [${core.numOf(T, n)}] ${core.gapOf(T, n).text}`).join(' / ') : '없음'));
  lines.push('재확인 필요(⑥ 시장성 판단의 미확인 사항에 넣는다): ' + (rc.length ? rc.map(n => `${n.title} [${core.numOf(T, n)}]`).join(' / ') : '없음'));
  const seed = core.node(T, 's');
  lines.push('', '[전체 구조] 확정(accepted)만 인용한다. recheck·draft·excluded는 인용하지 않는다.', ...(seed ? linesOf(subtreeIds(T, 's'), MAX_LINES * 2) : []));
  return lines.join('\n');
}

function buildPayload({ T, it, js, prompts: P, xlsxPath, schemaExample }) {
  const t = core.node(T, it.target);
  const parts = [P.always];
  if (P[it.type]) parts.push(P[it.type]);
  if (it.type === 'terrain') parts.push(P.researchTail);               // /지형은 research.md의 4번(결과 형식)·5번(출처 검증)을 함께 쓴다
  if (it.type === 'start') { const seed = core.node(T, 's'); parts.push('[직감] ' + (seed ? (seed.fields.main || seed.title) : '')); }
  if (it.withSummary) parts.push(trailSummary(T));
  if (js && js.length) parts.push('[지난 턴 이후 사람의 판단]\n' + js.map(j => '- ' + fmtJEngine(j)).join('\n'));
  if (['research', 'free', 'start', 'terrain', 'lens'].includes(it.type) && t) parts.push(targetContext(T, t));
  if (it.type === 'brief') parts.push(briefTarget(T));
  if (it.type === 'ppt') parts.push(`[대상] 근거표·Brief 엑셀: ${xlsxPath}`);
  if (schemaExample) parts.push('[응답 형식 예시] 응답은 아래 모양의 JSON 하나다. "|"는 고를 수 있는 값, null은 비워 두는 값이다.\n' + schemaExample);   // 스키마를 받지 못하는 엔진용. OPS_SCHEMA에서 서버가 만든다
  if (it.type !== 'ppt') parts.push(`[요청] ${it.text || TYPES[it.type].label}`);   // PPT는 ppt.md의 한 줄이 요청이다
  return parts.join('\n\n');
}

// payload 안의 노드 줄을 다시 읽는다. 엔진이 payload만 받았을 때 볼 수 있는 상태가 이것이다 (mock 엔진·테스트용).
function parseNodes(text) {
  const nodes = [];
  const seen = new Set();
  for (const line of String(text).split('\n')) {
    const m = line.match(/^- (\S+) (\{.*\})\s*$/);
    if (!m || seen.has(m[1])) continue;
    try {
      const o = JSON.parse(m[2]);
      if (!o || typeof o !== 'object' || !o.kind) continue;
      seen.add(m[1]);
      const n = { id: m[1], kind: o.kind, parent: o.parent == null ? null : o.parent, title: o.title || '', fields: o.fields || {}, status: o.status, origin: 'payload', prov: {} };
      if (o.rev) n.rev = o.rev;
      nodes.push(n);
    } catch (_) { /* 노드 줄이 아니다 */ }
  }
  return nodes;
}

module.exports = { TYPES, buildPayload, trailSummary, targetContext, briefTarget, nodeLine, fmtJEngine, parseNodes };
