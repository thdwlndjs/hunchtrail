'use strict';
/*
 * 주장·근거의 상태를 지키는 순수 로직. 시안(prototype v6)의 판단 함수를 DOM 없이 옮긴 것.
 * 모든 함수는 trail 객체 T = { nodes, brief, judgments, mut } 를 인자로 받는다.
 * 전파·확정 노드 보호·판단 기록은 여기서만 일어난다 (원칙 3: 사람이 확정한 것은 코드가 지킨다).
 *
 * fx = { thread: [], toast: null } 는 호출자가 비워서 넘기는 부수 효과 수집기다.
 * 대화에 붙일 항목(thread)과 화면에 띄울 안내(toast)를 여기에 쌓는다.
 */

const KIND = { seed: '출발 관찰', perspective: '관점', hypothesis: '가설', question: '검증 항목', evidence: '근거', landscape: '지형', track: '갈래' };
const CHILD = { seed: 'perspective', perspective: 'hypothesis', hypothesis: 'question', question: 'evidence', track: 'evidence' };
// 한 노드 아래에 만들 수 있는 종류. CHILD는 사람이 "+ 직접 추가"로 만드는 기본 종류(첫 번째)다.
// /지형 결과의 근거는 갈래(track) 아래에 붙는다. 지형(landscape)·갈래는 서버 코드만 만든다 (엔진·사람이 만들지 않는다).
const CHILDREN = { seed: ['perspective'], perspective: ['hypothesis'], hypothesis: ['question'], question: ['evidence'], track: ['evidence'] };
const SLOTS = {
  seed: ['main'],
  perspective: ['main', 'why'],
  hypothesis: ['main', 'link', 'falsify'],
  question: ['main', 'source'],
  evidence: ['main', 'num', 'source', 'link', 'limit', 'stance'],
  landscape: ['main'],
  track: ['main'],
};
/*
 * 지형 구조: 출발 관찰 → 지형(L) → 갈래 세 개 → 근거. 구조 노드는 서버가 /지형 요청 때 만들고 늘 확정 상태다.
 * 사람의 판단이 아니라 자리 정리라서 판단 기록에 남기지 않고, 고치거나 지우거나 제외할 수 없다.
 * 갈래 이름은 prompts/terrain.md의 A·B·C와 짝이다 (id를 프롬프트가 부른다).
 */
const LAND_ID = 'L';
const TRACKS = [
  { id: 'LA', title: '시장', main: '이미 존재하는 시장: 유사 제품·서비스와 대체재, 규모, 고객 반응' },
  { id: 'LB', title: 'LG 동향', main: 'LG전자가 하고 있거나 노리는 것: 제품·발표·투자·철수' },
  { id: 'LC', title: 'LG 특허', main: 'LG의 공개 특허와 태동 신호' },
];
const isStruct = n => !!n && (n.kind === 'landscape' || n.kind === 'track');
const FIELD_KEYS = ['main', 'why', 'link', 'falsify', 'source', 'num', 'limit', 'stance'];
// Opportunity Brief의 결과 칸 ①~⑦. prompts/brief.md의 1번 "결과 보고 형식"과 같은 순서다.
const BRIEF_SECTIONS = [
  { n: '①', label: '시장이 존재한다는 근거' },
  { n: '②', label: '시장 규모·성장률' },
  { n: '③', label: '주요 경쟁사 및 서비스' },
  { n: '④', label: '경쟁사 규모' },
  { n: '⑤', label: '소비자 행동 및 지불 의향' },
  { n: '⑥', label: '시장성 판단' },
  { n: '⑦', label: 'LG전자 진입 기회' },
];
const NUMERALS = BRIEF_SECTIONS.map(x => x.n).join('');
const STANCES = ['supports', 'refutes'];
// 지지/반박은 근거 노드의 fields.stance 한 곳에만 둔다. 읽는 곳은 모두 이 함수를 쓴다.
const stanceOf = n => (n && n.fields && STANCES.includes(n.fields.stance) ? n.fields.stance : null);
const LIMITS = { title: 500, field: 5000 };

const clone = v => JSON.parse(JSON.stringify(v));
const now = () => new Date().toISOString();
const uid = p => p + '-' + Date.now().toString(36).slice(-4) + Math.random().toString(36).slice(2, 5);
const short = (t, n) => { n = n || 16; t = t || ''; return t.length > n ? t.slice(0, n) + '…' : t; };
const hhmm = iso => {
  try { const d = new Date(iso); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
  catch (_) { return ''; }
};
const mk = (id, kind, parent, title, fields, o) =>
  Object.assign({ id, kind, parent, title, fields: fields || {}, origin: 'human', status: 'accepted', prov: { by: 'human' } }, o || {});

/* ---------- 트리 ---------- */
const node = (T, id) => T.nodes.find(n => n.id === id);
const children = (T, id) => T.nodes.filter(n => n.parent === id);
const isClaim = n => !!n && (n.kind === 'perspective' || n.kind === 'hypothesis');
// 바뀌면 아래 확정 노드를 재확인으로 돌리는 노드. 가설을 고쳐도 출발 관찰 아래 근거는 가설의 하위가 아니라서 그대로다.
const propagates = n => !!n && (n.kind === 'seed' || isClaim(n));
const isPend = n => !!n && (n.status === 'draft' || !!n.rev);

function order(T) {
  const out = [];
  (function w(id) { const n = node(T, id); if (!n) return; out.push(n); children(T, id).forEach(c => w(c.id)); })('s');
  return out;
}
function alive(T, n) {
  let c = n;
  while (c) { if (c.status === 'excluded') return false; c = node(T, c.parent); }
  return true;
}
function liveKids(T, id) { return children(T, id).filter(c => c.status !== 'draft' && c.status !== 'excluded'); }
function pending(T) { return order(T).filter(n => isPend(n) && alive(T, n)); }
function evidenceUnder(T, id) {
  const out = [];
  (function w(x) { for (const c of liveKids(T, x)) { if (c.kind === 'evidence') out.push(c); w(c.id); } })(id);
  return out;
}
function sub(T, id) {
  const ids = new Set([id]);
  let ch = true;
  while (ch) { ch = false; for (const x of T.nodes) if (x.parent && ids.has(x.parent) && !ids.has(x.id)) { ids.add(x.id); ch = true; } }
  return ids;
}
function numOf(T, n) {
  if (n.kind === 'seed') return '';
  const path = [];
  let c = n;
  while (c && c.parent) { const sib = children(T, c.parent); path.unshift(sib.indexOf(c) + 1); c = node(T, c.parent); }
  return path.join('.');
}
// 지형 아래(갈래·근거)인가. 지형 근거는 가설의 하위가 아니라서 가설을 고쳐도 재확인이 되지 않는다.
function inLand(T, n) {
  let c = n && node(T, n.parent);
  while (c) { if (c.kind === 'landscape') return true; c = node(T, c.parent); }
  return false;
}
// 지형 구조가 없으면 만든다. 반환: 새로 만든 개수
function ensureLandscape(T) {
  if (!node(T, 's')) return 0;
  const at = now();
  const sys = { origin: 'system', prov: { by: 'system', at } };
  let k = 0;
  if (!node(T, LAND_ID)) { T.nodes.push(mk(LAND_ID, 'landscape', 's', '지형', { main: '출발 관찰 주변에 이미 있는 것: 시장 · LG 동향 · LG 특허' }, sys)); k++; }
  for (const t of TRACKS) if (!node(T, t.id)) { T.nodes.push(mk(t.id, 'track', LAND_ID, t.title, { main: t.main }, clone(sys))); k++; }
  if (k) bump(T);
  return k;
}
function branchTop(T, n) {
  let c = n;
  while (c && c.parent && c.parent !== 's') c = node(T, c.parent);
  return c && c.kind !== 'seed' ? c : null;
}

/* ---------- 빈 곳 판정 (시안의 gapOf가 기준) ---------- */
function gapOf(T, n) {
  if (!n || n.kind === 'seed' || isStruct(n) || n.status === 'draft' || !alive(T, n)) return null;
  const kids = liveKids(T, n.id);
  if (n.kind === 'hypothesis') {
    if (!(n.fields.falsify || '').trim()) return { text: '반증 조건 비어 있음', type: 'ask', ask: '반증 조건을 채워줘' };
    if (!(n.fields.link || '').trim()) return { text: '연결 비어 있음', type: 'ask', ask: '상위 관점과 이어지는 이유를 채워줘' };
    if (!kids.length) return { text: '검증 항목 없음', type: 'research' };
    const ev = evidenceUnder(T, n.id);
    if (ev.length && !ev.some(e => stanceOf(e) === 'refutes')) return { text: '반박 미탐색', type: 'research' };
  }
  if (n.kind === 'question' && !kids.length) return { text: '근거 없음', type: 'research' };
  if (n.kind === 'evidence') {
    if (!(n.fields.source || '').trim()) return { text: '출처 없음', type: 'research' };
    if (!(n.fields.link || '').trim()) return { text: '연결 비어 있음', type: 'research' };
  }
  return null;
}
function counts(T) {
  const g = T.nodes.filter(n => gapOf(T, n)).length;
  const r = T.nodes.filter(n => n.status === 'recheck' && alive(T, n)).length;
  return { g, r };
}

// "/조사로 채울" 대상 노드 id들. activeFor(id)는 이미 진행 중인 요청이 있는지 묻는 함수.
function gapTargets(T, activeFor) {
  const ids = new Set();
  T.nodes.forEach(n => {
    const g = gapOf(T, n);
    if (g && g.type === 'research' && !n.rev) {
      const q0 = g.text === '반박 미탐색' ? liveKids(T, n.id).find(q => q.kind === 'question') : null;
      ids.add(q0 ? q0.id : n.id);
    }
    if (n.status === 'recheck' && alive(T, n) && !n.rev && n.parent) ids.add(n.kind === 'evidence' && inLand(T, n) ? n.id : n.parent);
  });
  return [...ids].filter(id => {
    const n = node(T, id);
    return n && alive(T, n) && n.status !== 'draft' && !n.rev && !(activeFor && activeFor(id)) && !(n.kind === 'evidence' && ids.has(n.parent));
  });
}

/* ---------- 사람의 판단 기록 (다음 턴에 함께 보내고 비운다) ---------- */
function logJ(T, t, n, detail) {
  T.judgments.push({ t, id: n.id, label: `${n.id.toUpperCase()} ${short(n.title || '제목 없음', 22)}`, detail: detail || '' });
}
const fmtJ = j => `${j.t} · ${j.label}${j.detail ? ' · ' + j.detail : ''}`;
function drainJudgments(T) { const j = T.judgments; T.judgments = []; return j; }
const bump = T => { T.mut++; };

/* ---------- 전파: 주장이 바뀌면 아래 확정 항목을 재확인으로 ---------- */
function propagate(T, fx, n) {
  let k = 0;
  for (const x of sub(T, n.id)) {
    if (x === n.id) continue;
    const m = node(T, x);
    if (m && !isStruct(m) && m.status === 'accepted') { m.status = 'recheck'; k++; }
  }
  bump(T);
  if (k) fx.thread.push({ kind: 'prop', id: n.id, title: n.title, k });
  else if (n.kind !== 'seed') fx.toast = '주장을 고쳤어요. 아래에 확정된 항목은 없어요';
  return k;
}

/* ---------- 입력 정리 ---------- */
function cleanStr(v, max) {
  if (v == null) return null;
  if (typeof v !== 'string') v = String(v);
  return v.length > max ? v.slice(0, max) : v;
}
// kind에 없는 키·문자열이 아닌 값·null은 버린다.
function cleanFields(kind, f) {
  const out = {};
  if (!f || typeof f !== 'object') return out;
  const allowed = SLOTS[kind] || [];
  for (const k of allowed) {
    if (k === 'stance') { if (STANCES.includes(f[k])) out[k] = f[k]; continue; }   // 지지/반박은 정해진 값만
    const v = cleanStr(f[k], LIMITS.field);
    if (v != null) out[k] = v;
  }
  return out;
}
const sameFields = (kind, a, b, skipStance) => (SLOTS[kind] || []).every(k => (skipStance && k === 'stance') || ((a || {})[k] || '') === ((b || {})[k] || ''));

/*
 * 읽기 단계의 정규화: 예전 trail.json은 stance가 노드 최상위에 있었다. 지금은 근거 노드의 fields.stance 하나만 쓴다.
 * 우선순위: 둘 다 있으면 fields.stance가 이긴다 (새 구조가 기준). fields.stance가 없거나 값이 올바르지 않을 때만 최상위 값을 쓴다.
 * 근거가 아닌 노드의 stance는 버린다. 정규화한 뒤에는 최상위 stance가 남지 않는다. 같은 입력에 몇 번을 돌려도 결과가 같다.
 */
function normalizeNode(n) {
  if (!n || typeof n !== 'object') return n;
  if (!n.fields || typeof n.fields !== 'object' || Array.isArray(n.fields)) n.fields = {};
  const top = n.stance;
  delete n.stance;
  if (n.kind === 'evidence') {
    if (!STANCES.includes(n.fields.stance)) { if (STANCES.includes(top)) n.fields.stance = top; else delete n.fields.stance; }
  } else delete n.fields.stance;
  if (n.rev && typeof n.rev === 'object') {
    const rf = n.rev.fields && typeof n.rev.fields === 'object' && !Array.isArray(n.rev.fields) ? n.rev.fields : (n.rev.fields = {});
    const rtop = n.rev.stance;
    delete n.rev.stance;
    if (n.kind === 'evidence') {
      if (!STANCES.includes(rf.stance)) { if (STANCES.includes(rtop)) rf.stance = rtop; else delete rf.stance; }
    } else delete rf.stance;
  }
  return n;
}
/*
 * 예전 파일에서는 /지형 근거가 출발 관찰 바로 아래에 있었다. 읽을 때 지형 구조를 만들고 갈래로 옮긴다.
 * 갈래는 link 맨 앞 표시로 정한다: ③·④는 시장, ⑦은 LG 동향(예전 표시로는 동향과 특허를 가를 수 없다). 표시가 없으면 시장.
 */
function migrateTerrain(nodes) {
  const old = nodes.filter(n => n && n.kind === 'evidence' && n.parent === 's');
  if (!old.length) return;
  const T = { nodes, mut: 0 };
  ensureLandscape(T);
  for (const n of old) { const lk = ((n.fields && n.fields.link) || '').trim()[0]; n.parent = lk === '⑦' ? 'LB' : 'LA'; }
}
function normalizeTrail(nodes) { if (Array.isArray(nodes)) { nodes.forEach(normalizeNode); migrateTerrain(nodes); } return nodes; }

/* ---------- 사람의 판단 (화면 조작 → 서버 코드 → trail.json) ---------- */
function applyRev(T, fx, n) {
  const r = n.rev;
  if (!r) return;
  const before = { title: n.title, main: n.fields.main || '' };
  n.title = r.title;
  n.fields = Object.assign({}, r.fields);
  delete n.rev;
  if (r.verdict === 'exclude') { n.status = 'excluded'; logJ(T, '제외', n, '에이전트 제외 후보 승인'); }
  else {
    if (n.status === 'recheck') n.status = 'accepted';
    logJ(T, r.verdict === 'keep' ? '유지' : (r.noteOnly ? '메모 확인' : '수정안 승인'), n);
  }
  n.prov = Object.assign({}, n.prov, { approvedAt: now() });
  bump(T);
  if (n.status !== 'excluded' && propagates(n) && (before.title !== n.title || before.main !== (n.fields.main || ''))) propagate(T, fx, n);
}

// 반환: 방금 승인해서 "취소"할 수 있는 노드 id (rev 승인이거나 quiet이면 null)
function approve(T, fx, id, quiet) {
  const n = node(T, id);
  if (!n) return null;
  if (n.rev) { applyRev(T, fx, n); return null; }
  let p = node(T, n.parent);
  while (p && p.status === 'draft') { p.status = 'accepted'; p = node(T, p.parent); }
  n.status = 'accepted';
  n.prov = Object.assign({}, n.prov, { approvedAt: now() });
  logJ(T, '승인', n);
  bump(T);
  return quiet ? null : id;
}
function undoApprove(T, id) {
  const n = node(T, id);
  if (!n || n.status !== 'accepted') return false;
  n.status = 'draft';
  T.judgments = T.judgments.filter(j => !(j.t === '승인' && j.id === n.id));
  bump(T);
  return true;
}
function reject(T, id) {
  const n = node(T, id);
  if (!n) return null;
  if (n.rev) { delete n.rev; logJ(T, '수정안 거절', n); }
  else { logJ(T, '거절', n); const ids = sub(T, id); T.nodes = T.nodes.filter(x => !ids.has(x.id)); }
  bump(T);
  return n.parent;
}
function keep(T, id) {
  const n = node(T, id);
  if (!n || n.status !== 'recheck') return false;
  n.status = 'accepted';
  logJ(T, '유지', n, '사람이 여전히 맞다고 확인');
  bump(T);
  return true;
}
function exclude(T, id) {
  const n = node(T, id);
  if (!n || n.id === 's' || isStruct(n)) return false;
  n.status = 'excluded';
  delete n.rev;
  logJ(T, '제외', n);
  bump(T);
  return true;
}
function restoreNode(T, id) {
  const n = node(T, id);
  if (!n) return false;
  n.status = 'accepted';
  logJ(T, '되살림', n);
  bump(T);
  return true;
}
function approveAll(T, fx) { pending(T).forEach(n => approve(T, fx, n.id, true)); }
function rejectAll(T) {
  pending(T).forEach(n => {
    if (!node(T, n.id)) return;
    if (n.rev) { delete n.rev; logJ(T, '수정안 거절', n); }
    else { logJ(T, '거절', n); const ids = sub(T, n.id); T.nodes = T.nodes.filter(x => !ids.has(x.id)); }
  });
  bump(T);
}
function addDirect(T, pid) {
  const p = node(T, pid);
  if (!p || !CHILD[p.kind] || p.status === 'draft' || !alive(T, p)) return null;
  const k = CHILD[p.kind];
  const n = mk(uid(k[0]), k, pid, '', {}, { prov: { by: 'human', at: now() } });
  T.nodes.push(n);
  logJ(T, '추가', n, `${KIND[k]} · ${short(p.title, 14)} 아래`);
  bump(T);
  return n.id;
}
// 반환: 삭제 후 선택할 부모 id
function removeNode(T, id) {
  const n = node(T, id);
  if (!n || n.id === 's' || isStruct(n)) return null;
  logJ(T, '삭제', n);
  bump(T);
  const ids = sub(T, id);
  T.nodes = T.nodes.filter(x => !ids.has(x.id));
  return n.parent;
}

// 사람이 제목·내용·지지/반박을 직접 고친다. 서버가 가진 노드와 비교해서 달라진 것만 반영한다.
function edit(T, fx, id, patch) {
  const n = node(T, id);
  if (!n || n.status === 'excluded' || isStruct(n) || !patch) return false;
  const title = patch.title != null ? cleanStr(patch.title, LIMITS.title) : n.title;
  const fields = patch.fields ? cleanFields(n.kind, patch.fields) : n.fields;
  // 지지/반박은 지우는 값이 아니라서, 보낸 fields에 없으면 지금 값을 그대로 둔다
  if (n.kind === 'evidence' && patch.fields && !fields.stance && stanceOf(n)) fields.stance = stanceOf(n);
  const stance = stanceOf({ fields });
  if (n.status === 'draft') {
    n.title = title; n.fields = fields;
    return true;
  }
  const oldTitle = n.title, oldMain = n.fields.main || '';
  const changedT = title !== oldTitle;
  const prevStance = stanceOf(n);
  const changedS = n.kind === 'evidence' && stance !== prevStance;
  const changedF = !sameFields(n.kind, fields, n.fields, true);   // stance는 아래에서 따로 센다 (판단 기록 문구가 다르다)
  if (!changedT && !changedF && !changedS) return true;
  n.title = title; n.fields = fields;
  if (changedS) { logJ(T, '수정', n, `${stance === 'refutes' ? '반박' : '지지'}으로 변경`); bump(T); }
  if (changedT || changedF) {
    logJ(T, '수정', n, changedT ? `“${short(oldTitle, 14)}” → “${short(title, 14)}”` : '내용 수정');
    bump(T);
    if (propagates(n) && (changedT || oldMain !== (fields.main || ''))) propagate(T, fx, n);
    // 사람이 출발 관찰을 고쳐 확정하면 출발부터 다시 정리할지 묻는다 (전파는 위에서 이미 했다)
    if (n.kind === 'seed' && (changedT || oldMain !== (fields.main || ''))) fx.thread.push({ kind: 'restart', id: n.id, title: n.title });
  }
  return true;
}

// 예전 모양(summary·problem·hypothesis·uncertainty)이나 빠진 칸을 현재 모양으로 맞춘다. 예전 네 칸은 ①~⑦에 대응하지 않아 버린다.
function normalizeBrief(b) {
  b = b && typeof b === 'object' ? b : {};
  const s = Array.isArray(b.s) ? b.s.map(x => (typeof x === 'string' ? x : '')) : [];
  while (s.length < BRIEF_SECTIONS.length) s.push('');
  const legacy = !Array.isArray(b.s);
  return {
    title: typeof b.title === 'string' ? b.title : '',
    s: s.slice(0, BRIEF_SECTIONS.length),
    pitch: typeof b.pitch === 'string' ? b.pitch : '',
    updated: legacy ? '' : (typeof b.updated === 'string' ? b.updated : ''),
    atMut: legacy ? 0 : (Number(b.atMut) || 0),
  };
}

function editBrief(T, patch) {
  patch = patch || {};
  const b = T.brief = normalizeBrief(T.brief);
  if (typeof patch.title === 'string') b.title = patch.title.trim().slice(0, LIMITS.title);
  if (Array.isArray(patch.s)) patch.s.slice(0, BRIEF_SECTIONS.length).forEach((v, i) => { if (typeof v === 'string') b.s[i] = v.trim().slice(0, LIMITS.field); });
  if (typeof patch.pitch === 'string') b.pitch = patch.pitch.trim().slice(0, LIMITS.field);
  b.updated = '사람 편집 · ' + hhmm(now());
  b.atMut = T.mut;
}

/* ---------- 엔진 제안 반영 (확정 노드 보호) ---------- */
// 시안의 agentWrite(). draft는 바로 고치고, accepted·recheck는 받아들이지 않고 rev(제안)로 돌린다.
function agentWrite(T, id, patch, verdict, note, meta) {
  const n = node(T, id);
  if (!n) return false;
  const fields = cleanFields(n.kind, patch.fields);
  const title = patch.title != null ? cleanStr(patch.title, LIMITS.title) : null;
  if (n.status === 'draft') {
    if (title) n.title = title;
    Object.assign(n.fields, fields);
    return true;
  }
  const base = n.rev || { title: n.title, fields: clone(n.fields) };
  const nextFields = Object.assign({}, base.fields, fields);
  const nextTitle = title || base.title;
  n.rev = {
    title: nextTitle,
    fields: nextFields,
    noteOnly: nextTitle === n.title && sameFields(n.kind, nextFields, n.fields),
    verdict: n.status === 'recheck' ? (verdict === 'keep' || verdict === 'exclude' ? verdict : base.verdict || null) : (base.verdict || null),
    note: cleanStr(note, LIMITS.field) || base.note || '',
    prov: { by: 'agent', agent: meta.agent, intent: meta.intent, at: now() },
  };
  return true;
}

/* ---------- 근거표 · Brief ---------- */
function rows(T) {
  const out = [];
  order(T).forEach(n => {
    if (n.kind !== 'evidence' || !alive(T, n) || !(n.status === 'accepted' || n.status === 'recheck')) return;
    const q = node(T, n.parent);
    let h = q;
    while (h && h.kind !== 'hypothesis' && h.parent) h = node(T, h.parent);
    const direct = inLand(T, n);
    const top = direct ? null : branchTop(T, n);
    const hy = h && h.kind === 'hypothesis' ? h : null;
    const lk = (n.fields.link || '').trim();
    const secN = NUMERALS.includes(lk[0] || '-') ? lk[0] : '';
    const secDef = BRIEF_SECTIONS.find(x => x.n === secN);
    out.push({
      no: out.length + 1, id: n.id, hid: hy ? hy.id : null,
      cat: direct ? (secDef ? `${secDef.n} ${secDef.label}` : '지형') : (top ? top.title : ''),
      claim: hy ? hy.title : (direct ? `지형 · ${q ? q.title : ''}` : (q ? q.title : '')),
      ev: (stanceOf(n) === 'refutes' ? '[반박] ' : '') + (n.title || ''),
      num: n.fields.num || '', src: n.fields.source || '', link: n.fields.link || '', limit: n.fields.limit || '',
      st: n.status, stl: n.status === 'accepted' ? '✅ 확보' : '⚠️ 재확인',
      sec: NUMERALS.includes(((n.fields.link || '').trim())[0] || '-') ? (n.fields.link || '').trim()[0] : '',
    });
  });
  return out;
}

// 확정 노드만으로 Brief 초안을 만든다 (개발용 mock 엔진이 쓴다). 반환: { sections: [7], pitch }
function draftBrief(T) {
  const acc = k => T.nodes.filter(n => n.kind === k && n.status === 'accepted' && alive(T, n));
  const sd = node(T, 's');
  const R = rows(T);
  const ps = acc('perspective'), hs = acc('hypothesis');
  const gs = T.nodes.filter(n => gapOf(T, n)), rc = T.nodes.filter(n => n.status === 'recheck' && alive(T, n));
  const none = '확인 가능한 정량 근거 없음';
  const sections = BRIEF_SECTIONS.map((x, i) => {
    if (i < 5) {
      const mine = R.filter(r => r.st === 'accepted' && r.sec === x.n);
      return mine.length ? mine.map(r => `• ${r.ev}${r.num ? ' · ' + r.num : ''} (근거표 ${r.no}행)`).join('\n') : none;
    }
    if (i === 5) {
      const acc5 = R.filter(r => r.st === 'accepted');
      const open = [gs.length ? '빈 곳: ' + gs.map(n => `${n.title || '제목 없음'} [${numOf(T, n)}] ${gapOf(T, n).text}`).join(' / ') : '', rc.length ? '재확인 필요: ' + rc.map(n => `${n.title} [${numOf(T, n)}]`).join(' / ') : ''].filter(Boolean).join('\n');
      return (acc5.length ? `확정 근거 ${acc5.length}건 기준의 시뮬레이션 판단이에요.` : '시장 근거 부족') + (open ? '\n미확인 사항\n' + open : '\n미확인 사항: 빈 곳과 재확인 항목이 없어요');
    }
    const lg = R.filter(r => r.st === 'accepted' && r.sec === '⑦');
    if (lg.length) return lg.map(r => `• ${r.ev}${r.num ? ' · ' + r.num : ''} (근거표 ${r.no}행)`).join('\n');
    return hs.length ? '(시뮬레이션) 추가 검증이 필요한 가설: ' + hs.map(h => `${h.title} [${numOf(T, h)}]`).join(' / ') : '확정된 가설이 아직 없어요.';
  });
  const pitch = `${sd ? (sd.fields.main || sd.title) : ''} — 확정된 관점 ${ps.length}개 · 가설 ${hs.length}개 · 근거 ${R.filter(r => r.st === 'accepted').length}건 기준. (시뮬레이션)`;
  return { sections, pitch };
}

module.exports = {
  KIND, CHILD, CHILDREN, SLOTS, LAND_ID, TRACKS, isStruct, inLand, ensureLandscape, FIELD_KEYS, BRIEF_SECTIONS, NUMERALS, STANCES, LIMITS, stanceOf, normalizeNode, normalizeTrail,
  clone, now, uid, short, hhmm, mk,
  node, children, isClaim, propagates, isPend, order, alive, liveKids, pending, evidenceUnder, sub, numOf, branchTop,
  gapOf, counts, gapTargets,
  logJ, fmtJ, drainJudgments, bump, propagate, cleanStr, cleanFields,
  applyRev, approve, undoApprove, reject, keep, exclude, restoreNode, approveAll, rejectAll,
  addDirect, removeNode, edit, editBrief, normalizeBrief, agentWrite, rows, draftBrief,
};
