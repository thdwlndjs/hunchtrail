'use strict';
/*
 * 출발 레이어(start.md) · /지형 · /다시보기 · 출발 관찰 아래 근거 · 거부된 제안 본문.
 * 프롬프트는 실제 prompts/ 파일을 그대로 쓰고, 문구가 고쳐지지 않고 payload에 실리는지 본다.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { boot, tmpDir, waitFor } = require('./helpers');
const core = require('../server/core');
const { applyOps } = require('../server/ops');
const { researchTail } = require('../server/prompts');
const { sampleNodes } = require('../server/sample');

const P = f => fs.readFileSync(path.join(__dirname, '..', 'prompts', f), 'utf8').replace(/^﻿/, '').trim();
const real = (extra) => Object.assign({ promptsDir: undefined, autoStart: true, empty: true }, extra || {});
const done = async (t, id) => waitFor(async () => { const i = (await t.get('/api/state')).json.chat.intents.find(x => x.id === id); return i && !['queued', 'running'].includes(i.status) ? i : null; });
const state = async t => (await t.get('/api/state')).json;
const idle = async t => waitFor(async () => (await state(t)).chat.intents.every(i => !['queued', 'running'].includes(i.status)) && (await state(t)).engine.status === 'ready');
const SEED = '스마트 고글에 AI가 공감지능으로 코스를 추천하거나 선제적으로 처리하면 어떨까?';

/* ---------- 1. 출발 레이어 ---------- */

test('직감을 넣으면 첫 엔진 턴이 start.md로 자동으로 돈다. payload에 start.md 문장 그대로와 [직감]이 실린다', async () => {
  const t = await boot(undefined, real());
  try {
    assert.equal((await t.post('/api/project', { seed: SEED })).status, 200);
    const st0 = await state(t);
    assert.equal(st0.chat.intents.length, 1);                                    // 사람이 아무것도 누르지 않았다
    const it = await done(t, st0.chat.intents[0].id);
    assert.equal(it.type, 'start'); assert.equal(it.target, 's');
    assert.equal(it.status, 'review', it.error);
    assert.ok(it.payload.includes(P('start.md')), 'start.md가 한 글자도 바뀌지 않고 들어간다');
    assert.ok(it.payload.includes('[직감] ' + SEED));
    assert.ok(it.payload.includes(P('always.md')));
    assert.ok(!it.payload.includes('[/조사]') && !it.payload.includes(P('research.md').slice(0, 40)), '근거 규칙은 붙이지 않는다');
    assert.ok(it.payload.indexOf(P('start.md')) < it.payload.indexOf('[직감]') && it.payload.indexOf('[직감]') < it.payload.indexOf('[대상] s'));
    // 결과: 출발 관찰은 수정안(rev), 관점은 출발 관찰 아래 create, 가설은 관점 아래 create. 모두 승인 대기
    const st = await state(t);
    const seed = st.trail.nodes.find(n => n.id === 's');
    assert.equal(seed.status, 'accepted'); assert.ok(seed.rev && seed.rev.title !== seed.title, '출발 관찰은 직접 바뀌지 않고 rev로 온다');
    assert.equal(seed.fields.main, SEED);
    const ps = st.trail.nodes.filter(n => n.kind === 'perspective'), hs = st.trail.nodes.filter(n => n.kind === 'hypothesis');
    assert.ok(ps.length >= 3 && ps.every(p => p.parent === 's' && p.status === 'draft'));
    assert.ok(hs.length === ps.length && hs.every(h => ps.some(p => p.id === h.parent) && h.status === 'draft'));
    assert.ok(hs.every(h => h.fields.falsify && h.fields.link));
    assert.ok(it.steps.some(x => /출발 정리/.test(x)) || it.sum.includes('출발 정리 규칙'));
  } finally { await t.srv.close(); }
});

test('엔진을 고르지 않았으면 자동 출발 정리를 건너뛰고, 예시 데이터에는 돌지 않는다', async () => {
  const t = await boot(undefined, real({ dev: false, healthCheck: false, codex: {}, claude: {}, hermes: {} }));
  try {
    assert.equal((await t.post('/api/project', { seed: SEED })).status, 200);
    assert.equal((await state(t)).chat.intents.length, 0);
  } finally { await t.srv.close(); }
  const t2 = await boot(undefined, real());
  try {
    await t2.post('/api/project', { sample: true });
    assert.equal((await state(t2)).chat.intents.length, 0);
  } finally { await t2.srv.close(); }
});

test('"지형도 찾을까요?" 버튼은 출발 정리 말풍선에, "출발부터 다시 정리할까요?"는 사람이 출발 관찰을 고칠 때만 뜬다', async () => {
  const t = await boot(undefined, real({ autoStart: false }));
  try {
    const html = (await t.get('/')).buf.toString('utf8');
    assert.ok(html.includes('지형도 찾을까요?') && html.includes('출발부터 다시 정리할까요?'));
    assert.ok(html.includes("it.variant!=='expand'"), '넓히기 결과에는 지형 버튼을 달지 않는다');
  } finally { await t.srv.close(); }
});

test('출발 정리 결과를 승인한 직후에는 "다시 정리" 묻기가 뜨지 않고, 사람이 출발 관찰을 고치면 뜨며 기존 관점·가설은 재확인이 된다', async () => {
  const t = await boot(undefined, real());
  try {
    await t.post('/api/project', { seed: SEED });
    const first = await done(t, (await state(t)).chat.intents[0].id);
    await t.post('/api/actions', { type: 'approveAll' });                          // seed rev, 관점, 가설 승인
    let st = await state(t);
    assert.ok(st.trail.nodes.filter(n => n.kind !== 'seed').every(n => n.status === 'accepted'));
    assert.ok(!st.chat.thread.some(m => m.kind === 'restart'), '엔진이 낸 수정안을 승인한 것은 사람이 고친 게 아니다');
    assert.ok(!st.chat.thread.some(m => m.kind === 'prop'), '처음 승인할 때는 아래에 확정이 없어 전파 안내도 없다');
    const before = st.trail.nodes.filter(n => n.kind !== 'seed').map(n => n.id).sort();
    // 사람이 출발 관찰의 제목을 고쳐 확정
    const r = await t.post('/api/actions', { type: 'edit', id: 's', patch: { title: '내가 고친 출발 관찰' } });
    assert.equal(r.status, 200);
    st = await state(t);
    assert.ok(st.chat.thread.some(m => m.kind === 'restart'));
    assert.ok(st.chat.thread.some(m => m.kind === 'prop' && m.id === 's'));
    assert.ok(st.trail.nodes.filter(n => n.kind !== 'seed').every(n => n.status === 'recheck'), '전파 규칙대로 재확인');
    // 다시 정리: 기존 노드는 지우지 않는다
    const r2 = await t.post('/api/intents', { type: 'start', target: 's' });
    const it2 = await done(t, r2.json.id);
    assert.equal(it2.status, 'review', it2.error);
    const seedNow = st.trail.nodes.find(n => n.id === 's');
    assert.ok(it2.payload.includes('[직감] ' + seedNow.fields.main), '[직감]은 지금 출발 관찰의 내용(main)이다. 사람이 고친 것이 있으면 그것이다');
    assert.ok(seedNow.fields.main.includes(SEED));
    assert.ok(it2.payload.includes('"status":"recheck"'), '엔진은 기존 관점·가설과 상태를 본다');
    st = await state(t);
    for (const id of before) assert.ok(st.trail.nodes.some(n => n.id === id), '기존 노드를 지우지 않는다: ' + id);
    assert.ok(first.status);
  } finally { await t.srv.close(); }
});

test('관점 넓히기: start.md를 붙이고 [요청]은 "3번과 4번만 해줘. 기존 관점과 겹치지 않게"이며, 다시 정리 버튼은 달지 않는다', async () => {
  const t = await boot(undefined, real());
  try {
    await t.post('/api/project', { seed: SEED });
    await done(t, (await state(t)).chat.intents[0].id);
    await t.post('/api/actions', { type: 'approveAll' });
    const before = (await state(t)).trail.nodes.filter(n => n.kind === 'perspective').map(n => n.title);
    const REQ = '3번과 4번만 해줘. 기존 관점과 겹치지 않게';
    const r = await t.post('/api/intents', { type: 'start', target: 's', text: REQ, variant: 'expand' });
    assert.equal(r.status, 200);
    const it = await done(t, r.json.id);
    assert.ok(it.payload.includes(P('start.md')) && it.payload.endsWith('[요청] ' + REQ));
    assert.equal(it.variant, 'expand');
    const st = await state(t);
    const after = st.trail.nodes.filter(n => n.kind === 'perspective');
    assert.ok(after.length > before.length);
    assert.ok(after.filter(n => !before.includes(n.title)).every(n => n.status === 'draft'));
    assert.equal(st.trail.nodes.find(n => n.id === 's').rev, undefined, '3번과 4번만: 출발 관찰은 다시 고치지 않는다');
  } finally { await t.srv.close(); }
});

/* ---------- 2. 지형 근거 ---------- */

test('지형 근거는 갈래 아래에 붙고, 가설을 고쳐도 그 근거는 재확인으로 바뀌지 않는다. 지형·갈래 자리는 그대로다', () => {
  const T = { nodes: sampleNodes(), brief: {}, judgments: [], mut: 0 };
  assert.equal(core.ensureLandscape(T), 4);
  assert.equal(core.ensureLandscape(T), 0, '두 번 불러도 한 번만 만든다');
  assert.equal(T.judgments.length, 0, '자리 정리는 판단 기록에 남지 않는다');
  T.nodes.push(core.mk('ev-s', 'evidence', 'LA', '지형: 유사 제품', { main: 'm', source: 'src', link: '③ 연결', num: '2023', stance: 'supports' }));
  const fx = { thread: [], toast: null };
  core.edit(T, fx, 'h2', { title: '원격 정비 가설(고침)' });
  assert.equal(core.node(T, 'e1').status, 'recheck');                               // 가설 아래는 전파
  assert.equal(core.node(T, 'ev-s').status, 'accepted');                            // 지형 아래는 그대로
  assert.ok(!fx.thread.some(m => m.kind === 'restart'));
  core.edit(T, fx, 'p1', { title: '관점 고침' });
  assert.equal(core.node(T, 'ev-s').status, 'accepted');
  core.edit(T, fx, 's', { title: '출발 관찰 고침' });
  assert.equal(core.node(T, 'ev-s').status, 'recheck');                             // 출발 관찰이 바뀌면 지형 근거도 다시 본다
  assert.ok(fx.thread.some(m => m.kind === 'restart'));
  assert.ok(['L', 'LA', 'LB', 'LC'].every(id => core.node(T, id).status === 'accepted'), '자리는 재확인이 되지 않는다');
  assert.equal(core.gapOf(T, core.node(T, 'LA')), null);
  assert.equal(core.edit(T, fx, 'LA', { title: '바꿈' }), false);
  assert.equal(core.removeNode(T, 'L'), null);
  assert.equal(core.exclude(T, 'LB'), false);
});

test('예전 파일의 출발 관찰 바로 아래 근거는 읽을 때 갈래로 옮긴다 (③·④는 시장, ⑦은 LG 동향)', () => {
  const nodes = sampleNodes();
  nodes.push(core.mk('ev-a', 'evidence', 's', '유사 제품', { main: 'm', link: '③ 시장' }));
  nodes.push(core.mk('ev-b', 'evidence', 's', 'LG 특허', { main: 'm', link: '⑦ LG' }));
  nodes.push(core.mk('ev-c', 'evidence', 's', '표시 없음', { main: 'm' }));
  core.normalizeTrail(nodes);
  const by = id => nodes.find(n => n.id === id);
  assert.equal(by('ev-a').parent, 'LA'); assert.equal(by('ev-b').parent, 'LB'); assert.equal(by('ev-c').parent, 'LA');
  assert.equal(by('L').parent, 's'); assert.equal(by('LC').parent, 'L');
  core.normalizeTrail(nodes);
  assert.equal(nodes.filter(n => core.isStruct(n)).length, 4, '여러 번 읽어도 같다');
});

test('빈 곳 판정·근거표·재확인 대상이 지형 근거를 제대로 다룬다', () => {
  const T = { nodes: sampleNodes(), brief: {}, judgments: [], mut: 0 };
  core.ensureLandscape(T);
  T.nodes.push(core.mk('ev-a', 'evidence', 'LA', '유사 제품', { main: 'm', source: 'src', link: '③ 시장', num: '2023', stance: 'supports' }));
  T.nodes.push(core.mk('ev-b', 'evidence', 'LC', 'LG 특허', { main: 'm', source: 'src', link: '⑦ LG', num: '출원 3건', stance: 'supports' }));
  T.nodes.push(core.mk('ev-c', 'evidence', 'LA', '출처 없음', { main: 'm', link: '④ 규모', stance: 'supports' }));
  assert.equal(core.gapOf(T, core.node(T, 'ev-a')), null);
  assert.equal(core.gapOf(T, core.node(T, 'ev-c')).text, '출처 없음');
  assert.equal(core.gapOf(T, core.node(T, 's')), null);
  const rows = core.rows(T);
  const a = rows.find(r => r.id === 'ev-a'), b = rows.find(r => r.id === 'ev-b');
  assert.equal(a.cat, '③ 주요 경쟁사 및 서비스');
  assert.equal(b.cat, '⑦ LG전자 진입 기회');                                       // 근거표 구분 칸에 ⑦이 그대로 보인다
  assert.equal(b.sec, '⑦'); assert.equal(b.hid, null); assert.match(b.claim, /^지형 · /);
  assert.equal(rows.find(r => r.id === 'e1').cat, '선박 운영비');                     // 관점 아래 근거는 그대로 관점 제목
  // 지형 근거가 가설의 반박 미탐색 판정에 끼지 않는다
  assert.equal((core.gapOf(T, core.node(T, 'h2')) || {}).text, '반박 미탐색');
  // 재확인이 된 지형 근거는 그 근거 자신을 다시 본다 (부모=갈래에 /조사를 걸지 않는다)
  core.node(T, 'ev-a').status = 'recheck';
  const targets = core.gapTargets(T, () => false);
  assert.ok(targets.includes('ev-a') && !targets.includes('LA') && !targets.includes('s'));
});

test('엔진이 낸 지형 근거가 서버를 통해 갈래 아래 draft로 들어오고 승인되면 근거표에 ⑦이 보인다', async () => {
  const t = await boot(undefined, real());
  try {
    await t.post('/api/project', { seed: SEED });
    await done(t, (await state(t)).chat.intents[0].id);
    await t.post('/api/actions', { type: 'approveAll' });
    const r = await t.post('/api/intents', { type: 'terrain', target: 's' });
    assert.equal(r.status, 200);
    const it = await done(t, r.json.id);
    assert.equal(it.status, 'review', it.error);
    assert.equal(it.rejected.length, 0);
    const ev = (await state(t)).trail.nodes.filter(n => n.kind === 'evidence');
    assert.equal(ev.length, 3);
    assert.ok(ev.every(e => ['LA', 'LB', 'LC'].includes(e.parent) && e.status === 'draft'));
    assert.deepEqual((await state(t)).trail.nodes.filter(n => core.isStruct(n)).map(n => n.id + ':' + n.status), ['L:accepted', 'LA:accepted', 'LB:accepted', 'LC:accepted']);
    assert.deepEqual(ev.map(e => e.fields.link[0]).sort(), ['③', '④', '⑦']);
    await t.post('/api/actions', { type: 'approveAll' });
    // 사람이 가설을 고쳐도 지형 근거는 그대로
    const h = (await state(t)).trail.nodes.find(n => n.kind === 'hypothesis');
    await t.post('/api/actions', { type: 'edit', id: h.id, patch: { title: h.title + ' (고침)' } });
    const st = await state(t);
    assert.ok(st.trail.nodes.filter(n => n.kind === 'evidence').every(n => n.status === 'accepted'));
    // /정리의 [대상] 근거표에 ⑦ 근거가 들어간다
    const b = await done(t, (await t.post('/api/intents', { type: 'brief' })).json.id);
    assert.ok(b.payload.includes('⑦ LG전자 진입 기회 | 지형 ·'), '구분 칸에 ⑦이 보인다');
    assert.match(b.payload, /LG전자 동향과 공개 특허/);
    assert.equal(b.out.kind, 'brief');
    assert.ok(/LG전자 동향과 공개 특허/.test((await state(t)).trail.brief.s[6]), 'Brief ⑦이 그 근거를 인용한다');
  } finally { await t.srv.close(); }
});

/* ---------- 3. 명령: /지형 · /다시보기 ---------- */

test('/지형: terrain.md와 research.md의 4번·5번만 문장 그대로 붙고, 대상은 늘 출발 관찰이다', async () => {
  const t = await boot(undefined, real({ autoStart: false }));
  try {
    await t.post('/api/project', { seed: SEED });
    const r = await t.post('/api/intents', { type: 'terrain', target: 'p-없는-노드' });   // 다른 노드를 가리켜도 출발 관찰로 간다
    assert.equal(r.status, 200);
    const it = await done(t, r.json.id);
    assert.equal(it.target, 's');
    const tail = researchTail(P('research.md'));
    assert.ok(tail.startsWith('4. 결과 보고 형식') && /^5\. 출처 및 최종 검증/m.test(tail));
    assert.ok(it.payload.includes(P('terrain.md')));
    assert.ok(it.payload.includes(tail));
    assert.ok(!it.payload.includes('3. 공통 조사 원칙') && !it.payload.includes('2. 조사 방법'), '1~3번은 붙이지 않는다');
    assert.ok(!it.payload.includes('[재확인] status가 recheck'));
    assert.ok(it.payload.indexOf(P('terrain.md')) < it.payload.indexOf(tail));
    assert.ok(it.payload.endsWith('[요청] /지형'));
    assert.equal(it.out.kind, 'terrain');
  } finally { await t.srv.close(); }
});

test('/지형 결과가 갈래가 아닌 곳에 붙거나 기존 노드를 고치려 하면 그 제안만 버린다', () => {
  const T = { nodes: sampleNodes(), brief: {}, judgments: [], mut: 0 };
  core.ensureLandscape(T);
  const it = { id: 'i-t', type: 'terrain', target: 's', steps: [], results: [], revs: [], out: {} };
  const ev = (parent, title) => ({ ref: null, kind: 'evidence', parent, parentRef: null, title, fields: { main: 'm', stance: 'supports' } });
  const r = applyOps(T, it, { create: [ev('LA', '맞는 근거'), ev('s', '출발 관찰 바로 아래 근거'), ev('q2', '검증 항목 아래 근거'), { ref: 1, kind: 'perspective', parent: 's', title: '관점', fields: {} }, { ref: 2, kind: 'track', parent: 'L', title: '새 갈래', fields: {} }], revise: [{ id: 'h1', title: '바꿈', fields: {} }] }, { agent: 'T' });
  assert.equal(r.applied, 1); assert.equal(r.skipped, 5);
  assert.match(it.rejected.map(x => x.why).join('\n'), /지형 결과는 갈래\(LA 시장 · LB LG 동향 · LC LG 특허\) 아래 근거만 받아요/);
  assert.match(it.rejected.map(x => x.why).join('\n'), /지형은 새 근거만 받아요/);
});

test('/다시보기: 렌즈마다 그 파일 하나만 붙고 근거 규칙은 붙지 않으며, 칩이 없으면 현실점검', async () => {
  const t = await boot(undefined, real({ autoStart: false }));
  try {
    await t.post('/api/project', { seed: SEED });
    const run = async body => done(t, (await t.post('/api/intents', Object.assign({ type: 'lens', target: 's' }, body))).json.id);
    const files = { reality: 'lens-reality.md', jobs: 'lens-jobs.md', musk: 'lens-musk.md' };
    const results = {};
    for (const k of ['jobs', 'musk', undefined]) {
      const it = await run(k ? { lens: k } : {});
      results[k || 'none'] = it;
      await idle(t);
      await t.post('/api/actions', { type: 'approveAll' });          // 승인 대기가 남아 있으면 같은 대상에 다시 요청할 수 없다
    }
    for (const [k, f] of [['jobs', files.jobs], ['musk', files.musk], ['none', files.reality]]) {
      const it = results[k];
      assert.ok(it.payload.includes(P(f)), k);
      for (const other of Object.values(files).filter(x => x !== f)) assert.ok(!it.payload.includes(P(other)), `${k}에 ${other}가 들어가면 안 된다`);
      assert.ok(!it.payload.includes(P('research.md').slice(0, 60)) && !it.payload.includes('[/조사]'), '근거 규칙은 붙이지 않는다');
      assert.ok(!it.payload.includes(P('terrain.md')));
    }
    assert.equal(results.none.lens, 'reality');
    assert.equal(results.jobs.lens, 'jobs');
    assert.ok((await state(t)).chat.thread.some(m => m.kind === 'user' && m.type === 'lens' && m.lens === 'jobs'));
    assert.equal((await t.post('/api/intents', { type: 'lens', target: 's', lens: 'weird' })).status, 200);   // 모르는 칩은 현실점검
  } finally { await idle(t); await t.srv.close(); }
});

/* ---------- 6. 다시보기의 메모 제안 ---------- */

test('/다시보기는 note만 있는 수정안(메모)을 받고, 다른 턴에서는 바뀌는 내용이 없는 수정을 여전히 거절한다', () => {
  const memo = { id: 'h2', title: null, fields: {}, verdict: null, note: '약점: 누가 돈을 내는지 비어 있다' };
  const T1 = { nodes: sampleNodes(), brief: {}, judgments: [], mut: 0 };
  const lens = { id: 'i-l', type: 'lens', lens: 'reality', target: 'h2', steps: [], results: [], revs: [], out: {} };
  const r1 = applyOps(T1, lens, { revise: [memo] }, { agent: 'T' });
  assert.equal(r1.applied, 1); assert.equal(lens.rejected.length, 0);
  const h2 = core.node(T1, 'h2');
  assert.equal(h2.title, '원격 정비가 출장·대응 비용을 줄인다');                       // 내용은 그대로
  assert.equal(h2.status, 'accepted');
  assert.equal(h2.rev.note, memo.note); assert.equal(h2.rev.noteOnly, true);
  assert.equal(lens.out.kind, 'lens');
  // 다른 요청에서는 거절
  const T2 = { nodes: sampleNodes(), brief: {}, judgments: [], mut: 0 };
  const research = { id: 'i-r', type: 'research', target: 'h2', steps: [], results: [], revs: [], out: {} };
  const r2 = applyOps(T2, research, { revise: [memo] }, { agent: 'T' });
  assert.equal(r2.applied, 0); assert.match(research.rejected[0].why, /바뀌는 내용이 없어요/);
  // 메모도 note가 비어 있으면 거절
  const T3 = { nodes: sampleNodes(), brief: {}, judgments: [], mut: 0 };
  const lens3 = { id: 'i-l3', type: 'lens', lens: 'reality', target: 'h2', steps: [], results: [], revs: [], out: {} };
  assert.equal(applyOps(T3, lens3, { revise: [{ id: 'h2', title: null, fields: {}, verdict: null, note: '  ' }] }, { agent: 'T' }).applied, 0);
  // 대상이 아닌 노드에는 메모를 달 수 없다
  const T4 = { nodes: sampleNodes(), brief: {}, judgments: [], mut: 0 };
  const lens4 = { id: 'i-l4', type: 'lens', lens: 'reality', target: 'h2', steps: [], results: [], revs: [], out: {} };
  assert.equal(applyOps(T4, lens4, { revise: [Object.assign({}, memo, { id: 'h1' })] }, { agent: 'T' }).applied, 0);
  assert.match(lens4.rejected[0].why, /대상.*에만 수정 제안을 받아요/);
});

test('메모 제안을 승인해도 내용은 바뀌지 않고 전파되지 않는다', () => {
  const T = { nodes: sampleNodes(), brief: {}, judgments: [], mut: 0 };
  const lens = { id: 'i-l', type: 'lens', lens: 'jobs', target: 'h2', steps: [], results: [], revs: [], out: {} };
  applyOps(T, lens, { revise: [{ id: 'h2', title: null, fields: {}, verdict: null, note: '낙인 우려' }] }, { agent: 'T' });
  const fx = { thread: [], toast: null };
  core.approve(T, fx, 'h2', false);
  assert.equal(core.node(T, 'h2').rev, undefined);
  assert.equal(core.node(T, 'q2').status, 'accepted');
  assert.ok(!fx.thread.some(m => m.kind === 'prop'));
  assert.equal(T.judgments.slice(-1)[0].t, '메모 확인');
});

test('다시보기 제안: 대안 가설은 create로, 약점은 대상의 메모로 한 번에 들어온다 (서버 전체)', async () => {
  const t = await boot(undefined, real({ autoStart: false }));
  try {
    await t.post('/api/project', { sample: true });
    const r = await t.post('/api/intents', { type: 'lens', target: 'p2', lens: 'musk' });
    const it = await done(t, r.json.id);
    assert.equal(it.status, 'review', it.error);
    const st = await state(t);
    const p2 = st.trail.nodes.find(n => n.id === 'p2');
    assert.ok(p2.rev && p2.rev.noteOnly && /머스크/.test(p2.rev.note));
    assert.ok(st.trail.nodes.some(n => n.kind === 'hypothesis' && n.status === 'draft' && n.parent === 'p2'));
    assert.deepEqual(it.out, { kind: 'lens', lens: 'musk' });
  } finally { await t.srv.close(); }
});

/* ---------- 7. 거부된 제안 저장 ---------- */

test('자리를 못 찾아 거부된 제안도 본문을 저장하고 화면에서 펼쳐 볼 수 있다', async () => {
  const T = { nodes: sampleNodes(), brief: {}, judgments: [], mut: 0 };
  const it = { id: 'i-x', type: 'research', target: 'h1', steps: [], results: [], revs: [], out: {} };
  const ev = { ref: 0, kind: 'evidence', parent: 'h1', title: 'IDC: XR 시장 2025년', fields: { main: '출하량 증가', num: '1,000만 대', source: 'IDC 2025', link: '② 규모', limit: '미국만', stance: 'supports' } };
  applyOps(T, it, { create: [ev], revise: [{ id: 'nope', title: 'x', fields: { main: 'y' }, note: 'n' }] }, { agent: 'T' });
  assert.equal(it.rejected.length, 2);
  assert.equal(it.rejected[0].op.title, 'IDC: XR 시장 2025년');
  assert.equal(it.rejected[0].op.fields.num, '1,000만 대');
  assert.equal(it.rejected[0].op.fields.source, 'IDC 2025');
  assert.equal(it.rejected[1].op.fields.main, 'y');
  const long = { ref: 1, kind: 'evidence', parent: 'h1', title: 't', fields: { main: 'x'.repeat(5000) } };
  const it2 = { id: 'i-y', type: 'research', target: 'h1', steps: [], results: [], revs: [], out: {} };
  applyOps(T, it2, { create: [long] }, { agent: 'T' });
  assert.ok(it2.rejected[0].op.fields.main.length <= 1501);                          // 너무 길면 자른다
  // 저장되고(chat.json) 화면 코드가 펼쳐 보이게 한다
  const t = await boot(undefined, real({ autoStart: false }));
  try {
    await t.post('/api/project', { seed: SEED });
    const html = (await t.get('/')).buf.toString('utf8');
    assert.ok(html.includes('넣지 못한 제안 본문') || html.includes("el('details'"));
    assert.ok(html.includes('r.op'));
  } finally { await t.srv.close(); }
});

test('거부된 제안 본문이 chat.json에 남는다 (서버 재시작 후에도)', async () => {
  const dir = tmpDir();
  const bad = JSON.stringify({ reply: '', create: [{ ref: 0, kind: 'evidence', parent: 'h1', title: '자리 없는 근거', fields: { main: '본문 내용', source: '출처 A', stance: 'supports' } }], revise: [], brief: null, suggest: null });
  const mock = { dev: true, factories: { mock: () => ({ capabilities: {}, async open() { return { sessionId: 'f' }; }, async send() { return { status: 'completed', finalText: bad, files: [] }; }, cancel() {}, async close() {} }) } };
  let t = await boot(dir, mock);
  const it = await done(t, (await t.post('/api/intents', { type: 'research', target: 'h1' })).json.id);
  assert.equal(it.status, 'failed');
  await t.srv.app.store.flush(); await t.srv.close();
  t = await boot(dir, mock);
  try {
    const saved = (await state(t)).chat.intents.find(i => i.id === it.id);
    assert.equal(saved.rejected[0].op.title, '자리 없는 근거');
    assert.equal(saved.rejected[0].op.fields.main, '본문 내용');
  } finally { await t.srv.close(); }
});
