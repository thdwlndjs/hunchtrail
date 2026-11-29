'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { boot, tmpDir, waitFor } = require('./helpers');
const { applyOps } = require('../server/ops');
const { sampleNodes } = require('../server/sample');

const T0 = () => ({ nodes: sampleNodes(), brief: {}, judgments: [], mut: 0 });
const newIt = type => ({ id: 'i-t', type, steps: [], results: [], revs: [], out: {} });

/* ---------- 첫 실행: 직감 한 줄로 시작 ---------- */

test('첫 실행은 예시 데이터가 아니라 빈 프로젝트이고, 엔진 요청은 시작 전에 받지 않는다', async () => {
  const t = await boot(undefined, { empty: true });
  try {
    const st = (await t.get('/api/state')).json;
    assert.deepEqual(st.trail.nodes, []);
    assert.deepEqual(st.chat.thread, []);
    for (const body of [{ type: 'research', target: 's' }, { type: 'free', target: 's', text: 'x' }, { type: 'brief' }, { type: 'research', targets: 'gaps' }]) {
      const r = await t.post('/api/intents', body);
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.match(r.json.error, /먼저 직감 한 줄로 시작/);
    }
    await t.srv.app.store.flush();
    const saved = JSON.parse(fs.readFileSync(path.join(t.dir, '.hunchtrail', 'trail.json'), 'utf8'));
    assert.deepEqual(saved.nodes, []);
  } finally { await t.srv.close(); }
});

test('새로 시작(blank)은 직감을 묻지 않고 첫 실행과 같은 빈 프로젝트로 되돌리며, 출발 정리를 돌리지 않는다', async () => {
  const t = await boot(undefined, { autoStart: true });
  try {
    assert.ok(t.srv.app.T.nodes.length);
    const r = await t.post('/api/project', { blank: true });
    assert.equal(r.status, 200);
    const st = (await t.get('/api/state')).json;
    assert.deepEqual(st.trail.nodes, []);
    assert.deepEqual(st.chat.thread, []);
    assert.deepEqual(st.chat.intents, []);
  } finally { await t.srv.close(); }
});

test('빈 프로젝트도 껐다 켜면 그대로 빈 프로젝트이고, 직감 한 줄을 넣으면 시작된다', async () => {
  const dir = tmpDir();
  let t = await boot(dir, { empty: true });
  await t.srv.close();
  t = await boot(dir, { empty: true });
  try {
    assert.deepEqual((await t.get('/api/state')).json.trail.nodes, []);
    assert.equal((await t.post('/api/project', { seed: '   ' })).status, 400);
    const r = await t.post('/api/project', { seed: '가구 단위 의류 통합 관리' });
    assert.equal(r.status, 200);
    const st = (await t.get('/api/state')).json;
    assert.equal(st.trail.nodes.length, 1);
    assert.equal(st.trail.nodes[0].id, 's');
    assert.equal(st.chat.thread[0].kind, 'welcome');
    assert.equal((await t.post('/api/intents', { type: 'free', target: 's', text: '관점을 넓혀줘' })).status, 200);
    await waitFor(async () => (await t.get('/api/state')).json.chat.intents.every(i => !['queued', 'running'].includes(i.status)));
  } finally { await t.srv.close(); }
});

test('예시 데이터는 예시 버튼(sample)으로만 불러온다', async () => {
  const t = await boot(undefined, { empty: true });
  try {
    assert.equal((await t.get('/api/state')).json.trail.nodes.length, 0);
    assert.equal((await t.post('/api/project', { sample: true })).status, 200);
    const st = (await t.get('/api/state')).json;
    assert.ok(st.trail.nodes.some(n => n.id === 'e1'));
    assert.equal(st.trail.brief.title, '선박 원격 운영 서비스');
  } finally { await t.srv.close(); }
});

test('화면 HTML에 시작 화면이 들어 있고 예시 버튼은 하나다', async () => {
  const t = await boot(undefined, { empty: true });
  try {
    const html = (await t.get('/')).buf.toString('utf8');
    assert.ok(html.includes('id="startScr"') && html.includes('직감 한 줄로 시작'));
    assert.equal((html.match(/id="resetBtn"/g) || []).length, 1);
  } finally { await t.srv.close(); }
});

/* ---------- 제안 일부만 어긋나면 그것만 버린다 ---------- */

test('어긋난 제안만 버리고 나머지는 반영한다. 버린 것은 이유와 함께 남는다', () => {
  const T = T0();
  const it = newIt('research');
  const ops = {
    create: [
      { ref: 0, kind: 'question', parent: 'h1', title: '좋은 검증', fields: { main: 'm' } },
      { ref: 1, kind: 'evidence', parent: null, parentRef: 0, title: '좋은 근거', fields: { main: 'm', stance: 'supports' } },
      { ref: 2, kind: 'evidence', parent: 'h1', title: '종류 틀림', fields: {} },                       // 가설 아래 근거 X
      { ref: 3, kind: 'evidence', parent: null, parentRef: 2, title: '실패한 제안 아래', fields: {} },    // 상위가 못 들어감
      { ref: 4, kind: 'question', parent: 'nope', title: '없는 위치', fields: {} },
      { ref: 5, kind: 'question', parent: 'h1', title: '   ', fields: {} },
      { ref: 6, kind: 'evidence', title: '위치 없음', fields: {} },
    ],
    revise: [
      { id: 'h3', title: '바뀐 제목', fields: {}, verdict: null, note: 'ok' },
      { id: 'nope', title: 'x', fields: {} },
      { id: 'h1', title: null, fields: {}, verdict: null },                                           // 바뀌는 게 없음
      { id: 'e1', title: null, fields: { main: '출동비가 정비 비용의 상당 부분을 차지한다는 예시 데이터' } },  // 같은 값
    ],
    brief: { sections: ['a', 'b', 'c', 'd', 'e', 'f', 'g'], pitch: 'p' },                              // 조사 턴에서는 못 받음
    suggest: 'research',
  };
  const r = applyOps(T, it, ops, { agent: 'Test' });
  assert.equal(r.applied, 3);                         // 좋은 검증 + 좋은 근거 + h3 수정안
  assert.deepEqual(T.nodes.filter(n => n.status === 'draft').map(n => n.title).sort(), ['좋은 검증', '좋은 근거']);
  assert.equal(T.nodes.find(n => n.id === 'h3').rev.title, '바뀐 제목');
  assert.equal(T.nodes.find(n => n.id === 'h3').title, '상시 점검 서비스에 지불 의사가 있다');
  assert.equal(r.skipped, 9);    // 새 노드 5 + 수정 3 + brief 1 (suggest는 조용히 무시)
  assert.equal(it.rejected.reduce((s, x) => s + x.n, 0), 9);
  assert.ok(!it.rejected.some(x => x.what === 'suggest'));
  const why = it.rejected.map(x => x.what + ' ' + x.why).join('\n');
  assert.match(why, /종류 틀림.*가설 아래에는 검증 항목만/);
  assert.match(why, /실패한 제안 아래.*들어가지 못했어요/);
  assert.match(why, /없는 위치.*nope.*없어요/);
  assert.match(why, /제목이 없어요/);
  assert.match(why, /없는 노드/);
  assert.match(why, /바뀌는 내용이 없어요/);
  assert.match(why, /Brief는 \/정리 요청에서만/);
  assert.doesNotMatch(why, /자유 대화에서만|suggest/);
  assert.equal(T.brief.title, undefined);              // 거절된 brief는 반영되지 않았다
  assert.equal(it.out.kind, undefined);
});

test('한 번에 받는 개수를 넘는 제안은 초과분만 버린다', () => {
  const T = T0();
  const it = newIt('research');
  const create = Array.from({ length: 63 }, (_, i) => ({ ref: i, kind: 'question', parent: 'h1', title: 'q' + i, fields: {} }));
  const r = applyOps(T, it, { create }, { agent: 'Test' });
  assert.equal(it.results.length, 60);
  assert.equal(r.skipped, 3);
  assert.equal(it.rejected[0].n, 3);
});

test('재확인 노드의 verdict만 바뀌어도(내용 변경 없음) 제안으로 받는다', () => {
  const T = T0();
  T.nodes.find(n => n.id === 'e1').status = 'recheck';
  const it = newIt('research');
  const r = applyOps(T, it, { revise: [{ id: 'e1', title: null, fields: {}, verdict: 'keep', note: '유지' }] }, { agent: 'Test' });
  assert.equal(r.applied, 1);
  assert.equal(T.nodes.find(n => n.id === 'e1').rev.verdict, 'keep');
});

function fakeEngine(ops) {
  return () => ({
    capabilities: { schema: true },
    async open() { return { sessionId: 'fake-1', resumed: false }; },
    async send(_sid, _req, onEvent) { onEvent({ kind: 'think', text: '가짜 엔진' }); return { status: 'completed', finalText: '```json\n' + JSON.stringify(ops) + '\n```', files: [] }; },
    cancel() {}, async close() {},
  });
}
const settled = async (t, id) => waitFor(async () => { const i = (await t.get('/api/state')).json.chat.intents.find(x => x.id === id); return i && !['queued', 'running'].includes(i.status) ? i : null; });

test('요청 하나 안에서 일부만 어긋나면 상태는 review이고, 넣지 못한 이유가 대화 데이터에 실린다', async () => {
  const ops = { reply: '두 개 제안', create: [
    { ref: 0, kind: 'question', parent: 'h1', title: '들어가는 검증', fields: { main: 'm' } },
    { ref: 1, kind: 'evidence', parent: 'h1', title: '못 들어가는 근거', fields: {} },
  ], revise: [], brief: null, suggest: null };
  const t = await boot(undefined, { factories: { mock: fakeEngine(ops) } });
  try {
    const r = await t.post('/api/intents', { type: 'research', target: 'h1' });
    const it = await settled(t, r.json.id);
    assert.equal(it.status, 'review');
    assert.equal(it.results.length, 1);
    assert.equal(it.rejected.length, 1);
    assert.match(it.rejected[0].why, /가설 아래에는 검증 항목만/);
    const st = (await t.get('/api/state')).json;
    assert.ok(st.trail.nodes.some(n => n.title === '들어가는 검증' && n.status === 'draft'));
    assert.ok(!st.trail.nodes.some(n => n.title === '못 들어가는 근거'));
    // 화면 코드가 이 필드를 "제안 N개는 넣지 못했어요"로 그린다
    const html = (await t.get('/')).buf.toString('utf8');
    assert.ok(html.includes('제안 ${tot}개는 넣지 못했어요'));
  } finally { await t.srv.close(); }
});

test('제안이 전부 어긋나면 failed로 표시하되 이유는 남는다', async () => {
  const ops = { reply: '', create: [{ ref: 0, kind: 'evidence', parent: 'h1', title: 'x', fields: {} }, { ref: 1, kind: 'evidence', parent: 'nope', title: 'y', fields: {} }], revise: [], brief: null, suggest: null };
  const t = await boot(undefined, { factories: { mock: fakeEngine(ops) } });
  try {
    const r = await t.post('/api/intents', { type: 'research', target: 'h1' });
    const it = await settled(t, r.json.id);
    assert.equal(it.status, 'failed');
    assert.equal(it.error, '제안 2개를 모두 넣지 못했어요');
    assert.equal(it.rejected.length, 2);
  } finally { await t.srv.close(); }
});

test('엔진 응답이 JSON이 아니면 한 번만 다시 요청하고, 그래도 아니면 실패하며 두 원문을 모두 남긴다', async () => {
  const sent = [];
  const t = await boot(undefined, { factories: { mock: () => ({ capabilities: {}, async open() { return { sessionId: 'f' }; }, async send(sid, req) { sent.push(req.text); return { status: 'completed', finalText: sent.length === 1 ? '죄송하지만 JSON이 아니에요' : '이번에도 JSON이 아니에요', files: [] }; }, cancel() {}, async close() {} }) } });
  try {
    const before = JSON.stringify((await t.get('/api/state')).json.trail.nodes);
    const r = await t.post('/api/intents', { type: 'research', target: 'h1' });
    const it = await settled(t, r.json.id);
    assert.equal(it.status, 'failed');
    assert.equal(sent.length, 2);                                                  // 최초 1번 + 재요청 1번, 더 없다
    assert.match(sent[1], /JSON 문법 오류/); assert.match(sent[1], /Unexpected token/);   // 실패 종류와 오류 메시지가 재요청에 실린다
    assert.match(it.error, /두 번/);
    assert.equal(it.rawFiles.length, 2);
    assert.equal((await t.get('/api/raw/' + encodeURIComponent(it.rawFiles[0].name))).buf.toString('utf8'), '죄송하지만 JSON이 아니에요');
    assert.equal((await t.get('/api/raw/' + encodeURIComponent(it.rawFiles[1].name))).buf.toString('utf8'), '이번에도 JSON이 아니에요');
    assert.equal(JSON.stringify((await t.get('/api/state')).json.trail.nodes), before);   // 실패한 응답은 아무것도 반영하지 않는다
  } finally { await t.srv.close(); }
});

/* ---------- 실제 prompts/ ---------- */

test('실제 prompts/ 문구가 규칙대로 payload에 실린다', async () => {
  const t = await boot(undefined, { promptsDir: undefined });
  try {
    const run = async body => { const r = await t.post('/api/intents', body); return settled(t, r.json.id); };
    const research = await run({ type: 'research', target: 'q2' });
    assert.equal(research.status !== 'failed', true, research.error);
    const P = research.payload;
    assert.ok(P.startsWith('[trail 약속]'));
    assert.ok(P.includes('이 파일은 읽기만 한다'));
    assert.ok(P.includes('[/조사]') && P.includes('10) 근거가 부족하면'));
    assert.ok(P.indexOf('[/조사]') < P.indexOf('[대상] q2'));
    assert.ok(!P.includes('[/정리]'));
    assert.ok(P.includes('parentRef로 이어서'));                                   // 단계 규칙이 trail 약속에 있다 (근거를 seed 아래에 바로 만들지 않게)

    const free = await run({ type: 'free', target: 'p1', text: '말만' });
    assert.ok(free.payload.includes('[trail 약속]') && !free.payload.includes('[/조사]') && !free.payload.includes('[/정리]'));       // 자유 대화에는 근거 규칙이 없다

    const brief = await run({ type: 'brief' });
    assert.ok(brief.payload.includes('[/정리]') && brief.payload.includes('⑦ LG전자 진입 기회') && brief.payload.includes('2. 엘리베이터 피치'));
    assert.ok(!brief.payload.includes('[/조사]'));

    const ppt = await run({ type: 'ppt', target: 's' });
    assert.ok(ppt.payload.includes('LG전자 내부 임원 보고 장표로, 깔끔하게 양식에 맞게. Brief와 근거표 내용을 전부 포함해서 마이그레이션만 해줘.'));
    assert.ok(!ppt.payload.includes('[요청]'));
  } finally { await t.srv.close(); }
});

test('seed에서 /조사한 엔진이 단계를 parentRef로 이어서 내면 근거까지 전부 들어간다. 단계를 건너뛴 근거는 이유와 함께 버린다', () => {
  const T = { nodes: [require('../server/sample').sampleNodes()[0]], brief: {}, judgments: [], mut: 0 };
  const it = { id: 'i-c', type: 'research', steps: [], results: [], revs: [], out: {} };
  const ev = (ref, parentRef, title) => ({ ref, kind: 'evidence', parent: null, parentRef, title, fields: { main: 'm', stance: 'supports' } });
  const ops = { create: [
    { ref: 0, kind: 'perspective', parent: 's', parentRef: null, title: '시장 형성', fields: { main: 'm' } },
    { ref: 1, kind: 'hypothesis', parent: null, parentRef: 0, title: '수요가 있다', fields: { main: 'm' } },
    { ref: 2, kind: 'question', parent: null, parentRef: 1, title: '출하량 조사', fields: { main: 'm' } },
    ev(3, 2, '근거 A'), ev(4, 2, '근거 B'),
    { ref: 5, kind: 'evidence', parent: null, parentRef: 0, title: '관점 바로 아래 근거', fields: { stance: 'supports' } },     // 관점 아래에는 가설만
    { ref: 6, kind: 'evidence', parent: 's', parentRef: null, title: '출발 관찰 바로 아래 근거', fields: { main: 'm', stance: 'supports' } },   // 지형 근거는 갈래 아래라서 버린다
  ] };
  const r = applyOps(T, it, ops, { agent: 'Test' });
  assert.equal(r.applied, 5);
  assert.equal(r.skipped, 2);
  assert.match(it.rejected[0].why, /관점 아래에는 가설만 만들 수 있어요.*단계는 출발 관찰 → 관점 → 가설 → 검증 항목 → 근거/);
  assert.match(it.rejected[1].why, /출발 관찰 아래에는 관점만 만들 수 있어요/);
  assert.equal(T.nodes.filter(n => n.kind === 'evidence').length, 2);
});
