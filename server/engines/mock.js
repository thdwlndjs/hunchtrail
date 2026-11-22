'use strict';
/*
 * 개발용 가짜 엔진. 시안의 gen()을 "최종 응답 JSON(ops)을 내는 엔진"으로 바꾼 것이다.
 * 서버와 화면을 Codex 없이 시험하는 용도라서 화면의 엔진 메뉴에는 넣지 않는다.
 * 진짜 엔진처럼 trail.json을 디스크에서 읽고(턴 시작 시점), 파일은 쓰지 않는다.
 */

const fs = require('fs');
const core = require('../core');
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
    kind: 'evidence', parent, parentRef: parentRef == null ? null : parentRef, stance,
    title: sup ? '예시 근거: 지지 자료 요약' : '예시 근거: 반박 자료 요약',
    fields: {
      main: sup ? '(시뮬레이션) 대상 주장을 지지하는 자료 요약' : '(시뮬레이션) 대상 주장이 성립하지 않는 사례 요약',
      num: sup ? '(시뮬레이션) 응답자 300명 중 60%' : '(시뮬레이션) 5곳 중 2곳 도입 중단',
      source: '시뮬레이션 출처(실제 조사 아님) · 2025',
      link: sup ? '(시뮬레이션) 위 주장의 핵심 가정을 직접 보여줌' : '(시뮬레이션) 위 주장이 깨지는 조건을 보여줌',
      limit: '(시뮬레이션) 표본·지역 한정',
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
  const hasDraft = (id, stance) => core.children(T, id).some(c => c.status === 'draft' && c.kind === 'evidence' && (!stance || c.stance === stance));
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
    if (!ev.some(e => e.stance === 'refutes') && !hasDraft(t.id, 'refutes')) add(evSpec(t.id, 'refutes'));
    return { create, revise };
  }
  if (t.kind === 'hypothesis') {
    const qs = core.liveKids(T, t.id);
    qs.filter(q => q.status === 'recheck').forEach(q => revise.push({ id: q.id, fields: {}, verdict: 'keep', note: '유지: 바뀐 가설에도 필요한 검증 항목이에요.' }));
    if (!qs.length) { const qi = add(qSpec(t.id, false)); add(evSpec(null, 'supports', qi)); add(evSpec(null, 'refutes', qi)); }
    else if (!core.evidenceUnder(T, t.id).some(e => e.stance === 'refutes')) {
      const q0 = qs.find(q => q.kind === 'question');
      if (q0) { if (!core.liveKids(T, q0.id).some(e => e.stance === 'refutes') && !hasDraft(q0.id, 'refutes')) add(evSpec(q0.id, 'refutes')); }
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

function steps(type, T, t, meta, ops) {
  const out = [];
  if (type === 'research') out.push(`trail.json에서 ‘${core.short(t.title, 14)}’ 주변을 읽었어요`, '지지·반박 양쪽 자료를 검색했어요 (시뮬레이션)');
  else if (type === 'brief') out.push('확정 노드만 읽고 Brief를 다시 쓰는 중');
  else if (type === 'ppt') out.push(`Brief와 근거표 ${core.rows(T).length}행을 읽었어요`, '(시뮬레이션) mock 엔진은 PPT를 만들지 않아요');
  else out.push('자유 대화 · 근거 규칙 없음');
  if (type === 'research' && !ops.create.length && !ops.revise.length) out.push('채울 곳이 없어요');
  return out;
}

function makeOps(T, meta) {
  const t = core.node(T, meta.targetId) || core.node(T, 's');
  const ops = { reply: '', create: [], revise: [], brief: null, suggest: null };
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
      let T;
      try {
        const trail = JSON.parse(fs.readFileSync(meta.trailFile, 'utf8'));
        T = { nodes: trail.nodes, brief: trail.brief, judgments: [], mut: trail.mut || 0 };
      } catch (e) { return { status: 'failed', finalText: '', files: [], error: 'trail.json을 읽지 못했어요: ' + e.message }; }
      const t = core.node(T, meta.targetId) || core.node(T, 's');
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
