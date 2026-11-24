'use strict';
/*
 * 개발용 가짜 엔진. 시안의 gen()을 "최종 응답 JSON(ops)을 내는 엔진"으로 바꾼 것이다.
 * 서버와 화면을 Codex 없이 시험하는 용도라서 화면의 엔진 메뉴에는 넣지 않는다.
 * 상태는 payload에 실린 노드 줄에서만 읽는다. trail.json을 읽지 않는다 (엔진이 파일을 못 읽어도 돌아야 하는지 확인하는 용도).
 */

const core = require('../core');
const { parseNodes } = require('../payload');
const { SLOTS } = core;

const FILL = {
  why: '(시뮬레이션) 이 관점에서 지불 주체와 의사결정 구조가 달라진다',
  link: '(시뮬레이션) 위 주장을 받치는 이유 초안',
  falsify: '(시뮬레이션) 반증: 인터뷰 10곳 중 예산 배정 의향 3곳 미만',
  num: '(시뮬레이션) 수치',
  source: '시뮬레이션 출처(실제 조사 아님)',
  limit: '(시뮬레이션) 표본·기간·지역 한계',
  main: '(시뮬레이션) 초안 문장',
};
const EVQ = /근거|찾아|조사|출처|데이터|수치|자료|통계/;
const FILLQ = /채워|비어|빈 칸|빈칸|반증 조건|이어지는 이유/;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function evSpec(parent, stance, parentRef) {
  const sup = stance !== 'refutes';
  return {
    kind: 'evidence', parent, parentRef: parentRef == null ? null : parentRef,
    title: sup ? '예시 근거: 지지 자료 요약' : '예시 근거: 반박 자료 요약',
    fields: {
      main: sup ? '(시뮬레이션) 대상 주장을 지지하는 자료 요약' : '(시뮬레이션) 대상 주장이 성립하지 않는 사례 요약',
      num: sup ? '(시뮬레이션) 응답자 300명 중 60%' : '(시뮬레이션) 5곳 중 2곳 도입 중단',
      source: '시뮬레이션 출처(실제 조사 아님) · 2025',
      link: sup ? '① (시뮬레이션) 위 주장의 핵심 가정을 직접 보여줌' : '⑤ (시뮬레이션) 위 주장이 깨지는 조건을 보여줌',
      limit: '(시뮬레이션) 표본·지역 한정',
      stance: sup ? 'supports' : 'refutes',
    },
  };
}
function qSpec(parent, ref) {
  return {
    kind: 'question', parent, title: ref ? '반박 탐색: 이 가설이 틀릴 조건' : '검증 항목: 핵심 가정 확인',
    fields: { main: ref ? '(시뮬레이션) 실패 사례 · 대체재 · 규제 장벽 조사' : '(시뮬레이션) 인터뷰·자료 조사로 확인', source: '(시뮬레이션) 업계 보고서 · 인터뷰' },
  };
}
function hSpec(p) {
  const s = core.short(p.title, 10);
  return {
    kind: 'hypothesis', parent: p.id, title: `${s}: 지불 의사 있는 고객군이 있다`,
    fields: { main: `${p.title} 영역에서 예산을 배정할 고객군이 존재한다`, link: '(시뮬레이션) 이 관점에서 지불 주체가 분명해진다', falsify: '(시뮬레이션) 인터뷰 10곳 중 예산 배정 의향 3곳 미만' },
  };
}
function expandSpecs(T, t) {
  const used = new Set(T.nodes.map(n => n.title));
  const pool = [['고객·사용자 관점', '누가 불편을 겪고 누가 돈을 내는가'], ['지불 주체·의사결정 구조', '예산은 누가 쥐고 무엇으로 판단하는가'], ['규제·제도 변화', '의무가 바뀌며 생기는 수요'], ['공급·경쟁 구도', '이미 답을 공급하는 쪽은 누구인가'], ['기술·인프라 변화', '새로 가능해진 것은 무엇인가']];
  const p = pool.filter(x => !used.has(x[0])).slice(0, 2);
  return (p.length ? p : [['새 관점', '시뮬레이션 후보 소진']]).map(x => ({ kind: 'perspective', parent: t.id, title: x[0], fields: { main: x[1] } }));
}

function emptyFill(kind, t) {
  const f = {};
  (SLOTS[kind] || []).forEach(k => { if (!(t.fields[k] || '').trim()) f[k] = FILL[k]; });
  return f;
}

// 반환: { create: [spec...], revise: [{id,...}] } (spec.parentRef는 create 배열의 인덱스)
function researchOps(T, t) {
  const create = [], revise = [];
  const hasDraft = (id, stance) => core.children(T, id).some(c => c.status === 'draft' && c.kind === 'evidence' && (!stance || core.stanceOf(c) === stance));
  const add = s => { create.push(s); return create.length - 1; };
  if (t.kind === 'evidence') {
    const f = {};
    ['num', 'source', 'link', 'limit'].forEach(k => { if (!(t.fields[k] || '').trim()) f[k] = FILL[k]; });
    const rc = t.status === 'recheck';
    if (!Object.keys(f).length && !rc) return { create, revise };
    revise.push({ id: t.id, fields: f, verdict: rc ? 'keep' : null, note: rc ? '재확인: 바뀐 주장과 여전히 맞아요. 빈 칸도 채웠어요.' : '비어 있던 칸을 채운 제안이에요.' });
    return { create, revise };
  }
  if (t.kind === 'question') {
    const ev = core.liveKids(T, t.id).filter(c => c.kind === 'evidence');
    ev.filter(e => e.status === 'recheck').forEach((e, i) => {
      const f = {};
      if (!(i % 2)) ['num', 'source', 'link', 'limit'].forEach(k => { if (!(e.fields[k] || '').trim()) f[k] = FILL[k]; });
      revise.push({ id: e.id, fields: f, verdict: i % 2 ? 'exclude' : 'keep', note: i % 2 ? '제외 후보: 바뀐 주장과 더는 맞지 않아요.' : '유지: 바뀐 주장과 여전히 맞아요.' + (Object.keys(f).length ? ' 빈 칸도 채웠어요.' : '') });
    });
    if (!ev.length && !hasDraft(t.id)) add(evSpec(t.id, 'supports'));
    if (!ev.some(e => core.stanceOf(e) === 'refutes') && !hasDraft(t.id, 'refutes')) add(evSpec(t.id, 'refutes'));
    return { create, revise };
  }
  if (t.kind === 'hypothesis') {
    const qs = core.liveKids(T, t.id);
    qs.filter(q => q.status === 'recheck').forEach(q => revise.push({ id: q.id, fields: {}, verdict: 'keep', note: '유지: 바뀐 가설에도 필요한 검증 항목이에요.' }));
    if (!qs.length) { const qi = add(qSpec(t.id, false)); add(evSpec(null, 'supports', qi)); add(evSpec(null, 'refutes', qi)); }
    else if (!core.evidenceUnder(T, t.id).some(e => core.stanceOf(e) === 'refutes')) {
      const q0 = qs.find(q => q.kind === 'question');
      if (q0) { if (!core.liveKids(T, q0.id).some(e => core.stanceOf(e) === 'refutes') && !hasDraft(q0.id, 'refutes')) add(evSpec(q0.id, 'refutes')); }
      else { const qi = add(qSpec(t.id, true)); add(evSpec(null, 'refutes', qi)); }
    }
    return { create, revise };
  }
  if (t.kind === 'perspective') {
    const hs = core.liveKids(T, t.id);
    hs.filter(h => h.status === 'recheck').forEach(h => revise.push({ id: h.id, fields: {}, verdict: 'keep', note: '유지: 바뀐 관점에도 이어지는 가설이에요.' }));
    if (!hs.length) add(hSpec(t));
    return { create, revise };
  }
  expandSpecs(T, t).forEach(add);
  return { create, revise };
}

// ---- 출발 정리 · 지형 · 다시보기 (시뮬레이션) ----
const LENS_NAME = { reality: '현실점검', jobs: '잡스', musk: '머스크' };
function startOps(T, meta) {
  const seed = core.node(T, 's');
  const text = (seed && (seed.fields.main || seed.title)) || '';
  const expand = meta.variant === 'expand';
  const used = new Set(T.nodes.map(n => n.title));
  const pool = [
    ['사용자: 현장에서 손을 못 쓰는 사람 × 정보를 찾느라 흐름이 끊기는 불편', '현장 사용자'],
    ['지불자: 구매를 결정하는 조직 × 사용자가 생산성을 잃는 비용', '구매 조직'],
    ['선물하는 사람 × 받는 사람이 못 쓰고 둔다는 걱정', '선물하는 사람'],
    ['국내 일반 소비자 × 쓸 상황이 드문데 값은 비싸다는 불편', '일반 소비자'],
    ['관리자 × 사용자 상태를 몰라 늦게 대응하는 불편', '관리자'],
  ].filter(x => !used.has(x[0]));
  const n = expand ? 2 : 3;
  const picked = pool.slice(0, n);
  const ops = { reply: '', create: [], revise: [], brief: null, suggest: null };
  if (!expand) ops.revise.push({ id: 's', title: `고객 문제 한 줄: ${core.short(text, 14)} (시뮬레이션)`, fields: { main: `직감의 형태: 해결책 아이디어(시뮬레이션). 사용자와 지불자를 나눠 봤어요. 지역은 정해지지 않아 국내로 둬요. 원문: ${text}` }, verdict: null, note: '직감을 출발점으로 정리한 제안이에요.' });
  picked.forEach(([title, who]) => {
    const ref = ops.create.length;
    ops.create.push({ ref, kind: 'perspective', parent: 's', parentRef: null, title, fields: { main: `누구: ${who} · 상황: (시뮬레이션) · 불편: (시뮬레이션)`, why: '기존: (시뮬레이션) / LG: (시뮬레이션) / 채널: 리뷰·커뮤니티' } });
    ops.create.push({ ref: ref + 1, kind: 'hypothesis', parent: null, parentRef: ref, title: `${who}이(가) 이 불편을 실제로 겪고 돈을 낸다`, fields: { main: `${who}이(가) 실제로 불편을 겪고 지불한다`, link: '이 관점의 사용자·지불자 구분에서 이어져요', falsify: '인터뷰 10곳 중 3곳 미만이 불편을 말하면 틀린 것' } });
  });
  ops.reply = expand ? '겹치지 않는 관점을 더 냈어요. (시뮬레이션)' : '직감은 해결책 아이디어예요. 거꾸로 짚은 고객 문제로 관점을 냈어요. (시뮬레이션)';
  return ops;
}
function terrainOps(T) {
  const have = ['LA', 'LB', 'LC'].reduce((a, id) => a + core.children(T, id).filter(c => c.kind === 'evidence').length, 0);
  const mk = (i, sec, title, extra, parent) => ({ ref: i, kind: 'evidence', parent: parent || 'LA', parentRef: null, title, fields: Object.assign({ stance: 'supports', main: '(시뮬레이션) 지형 조사 결과', source: '시뮬레이션 출처(실제 조사 아님) · 2025', link: sec + ' (시뮬레이션) 이 영역에 이미 있는 것', limit: '(시뮬레이션) 확인 범위 한정' }, extra || {}) });
  return { reply: 'A 이미 존재하는 시장, B LG 동향, C 특허·초기 신호를 봤어요. (시뮬레이션)', create: [
    mk(0, '③', `지형 ${have + 1}: 유사 제품·서비스와 대체재`, { num: '(시뮬레이션) 출시 2023' }),
    mk(1, '④', `지형 ${have + 2}: 경쟁사 규모`, { num: '(시뮬레이션) 매출 N억' }),
    mk(2, '⑦', `지형 ${have + 3}: LG전자 동향과 공개 특허`, { num: '(시뮬레이션) 출원 3건' }, 'LB'),
  ], revise: [], brief: null, suggest: null };
}
function lensOps(T, meta) {
  const t = core.node(T, meta.targetId) || core.node(T, 's');
  const name = LENS_NAME[meta.lens] || '현실점검';
  const ops = { reply: `${name} 렌즈로 봤어요. (시뮬레이션)`, create: [], revise: [{ id: t.id, title: null, fields: {}, verdict: null, note: `(${name} 시뮬레이션) 약점: 누가 협조하고 누가 돈을 내는지가 아직 비어 있어요.` }], brief: null, suggest: null };
  if (t.kind === 'perspective') ops.create.push({ ref: 0, kind: 'hypothesis', parent: t.id, parentRef: null, title: `(${name}) 반박 가설: 사용자는 있지만 돈 낼 사람이 없다`, fields: { main: '(시뮬레이션) 반박 가설', link: '약점 점검에서 이어져요', falsify: '(시뮬레이션) 지불 사례가 3곳 이상이면 틀린 것' } });
  else if (t.kind === 'hypothesis' && t.parent) ops.create.push({ ref: 0, kind: 'hypothesis', parent: t.parent, parentRef: null, title: `(${name}) 대안 가설: 다른 사용자가 먼저다`, fields: { main: '(시뮬레이션) 대안 가설', link: '약점 점검에서 이어져요', falsify: '(시뮬레이션) 반증 조건' } });
  else if (t.kind === 'seed') ops.create.push({ ref: 0, kind: 'perspective', parent: 's', parentRef: null, title: `(${name}) 대안 관점: 문제를 거꾸로 본다`, fields: { main: '(시뮬레이션) 대안 관점', why: '기존: (시뮬레이션)' } });
  return ops;
}

function steps(type, T, t, meta, ops) {
  const out = [];
  if (type === 'research') out.push(`trail.json에서 ‘${core.short(t.title, 14)}’ 주변을 읽었어요`, '지지·반박 양쪽 자료를 검색했어요 (시뮬레이션)');
  else if (type === 'brief') out.push('확정 노드만 읽고 Brief를 다시 쓰는 중');
  else if (type === 'start') out.push('직감의 형태를 가리고, 사용자와 지불자를 나누는 중');
  else if (type === 'terrain') out.push('웹 검색: 이미 존재하는 시장 · LG 동향 · 공개 특허 (시뮬레이션)');
  else if (type === 'lens') out.push('다른 눈으로 약점을 찾는 중');
  else if (type === 'ppt') out.push('엑셀 경로를 읽었어요', '(시뮬레이션) mock 엔진은 PPT를 만들지 않아요');
  else out.push('자유 대화 · 근거 규칙 없음');
  if (type === 'research' && !ops.create.length && !ops.revise.length) out.push('채울 곳이 없어요');
  return out;
}

function makeOps(T, meta) {
  const t = core.node(T, meta.targetId) || core.node(T, 's');
  const ops = { reply: '', create: [], revise: [], brief: null, suggest: null };
  if (meta.type === 'start') return startOps(T, meta);
  if (meta.type === 'terrain') return terrainOps(T);
  if (meta.type === 'lens') return lensOps(T, meta);
  if (meta.type === 'research') {
    const r = researchOps(T, t);
    ops.create = r.create.map((c, i) => Object.assign({ ref: i }, c));
    ops.revise = r.revise;
    ops.reply = ops.create.length || ops.revise.length ? '시뮬레이션 근거를 제안했어요. 실제 조사가 아니에요.' : '채울 곳이 없어요.';
  } else if (meta.type === 'brief') {
    ops.brief = core.draftBrief(T);
    ops.reply = 'Brief를 확정 노드 기준으로 다시 썼어요.';
  } else if (meta.type === 'ppt') {
    ops.reply = '(시뮬레이션) mock 엔진은 PPT를 만들지 않아요. 실제 엔진을 연결하면 .pptx가 out/에 생겨요.';
  } else {
    const text = meta.request || '';
    if (t.kind === 'seed') {
      ops.create = expandSpecs(T, t).map((c, i) => Object.assign({ ref: i }, c));
      ops.reply = '관점을 넓혀봤어요.';
    } else if (EVQ.test(text) && !FILLQ.test(text)) {
      ops.suggest = 'research';
      ops.reply = '근거를 찾는 요청 같아요. /조사로 찾는 게 좋아요.';
    } else {
      const f = emptyFill(t.kind, t);
      if (FILLQ.test(text)) ops.revise.push({ id: t.id, fields: f, note: '비어 있던 칸을 채운 제안이에요.' });
      else {
        const title = /비약|논리|재구성/.test(text) ? `${t.title} (논리 재구성안)` : `${t.title} (수정안)`;
        ops.revise.push({ id: t.id, title, fields: Object.assign(f, { main: '(시뮬레이션) 요청 반영: ' + text }), note: '요청을 반영한 수정안이에요.' });
      }
      ops.reply = '요청을 반영한 제안을 달았어요.';
    }
  }
  return ops;
}

function createMock(opts) {
  opts = opts || {};
  const delay = opts.delay != null ? opts.delay : Number(process.env.HUNCHTRAIL_MOCK_DELAY != null ? process.env.HUNCHTRAIL_MOCK_DELAY : 400);
  const cancelled = new Set();
  let seq = 0;
  return {
    id: 'mock',
    capabilities: { schema: true, webSearch: false },
    async open(o) { o = o || {}; return { sessionId: o.resumeId || 'mock-' + (++seq), resumed: !!o.resumeId }; },
    // meta는 mock만 쓴다. 진짜 엔진은 text만 본다.
    async send(sid, req, onEvent) {
      cancelled.delete(sid);
      const meta = req.meta || {};
      const emit = async text => { onEvent({ kind: 'think', text }); if (delay) await sleep(delay); };
      const T = { nodes: parseNodes(req.text), brief: {}, judgments: [], mut: 0 };
      const t = core.node(T, meta.targetId) || core.node(T, 's');
      if (!t && meta.type !== 'ppt') return { status: 'failed', finalText: '', files: [], error: 'payload에서 대상 노드를 찾지 못했어요' };
      const ops = makeOps(T, meta);
      await emit('trail 약속과 요청을 읽었어요');
      for (const s of steps(meta.type, T, t, meta, ops)) {
        if (cancelled.has(sid)) { cancelled.delete(sid); return { status: 'cancelled', finalText: '', files: [] }; }
        await emit(s);
      }
      if (cancelled.has(sid)) { cancelled.delete(sid); return { status: 'cancelled', finalText: '', files: [] }; }
      return { status: 'completed', finalText: JSON.stringify(ops), files: [] };
    },
    cancel(sid) { cancelled.add(sid); },
    async close() {},
  };
}

module.exports = { createMock };
