'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { boot, tmpDir, waitFor } = require('./helpers');
const core = require('../server/core');
const { applyOps } = require('../server/ops');
const { buildPayload } = require('../server/app');
const { start, StoreError } = require('../server');

const byId = (state, id) => state.trail.nodes.find(n => n.id === id);

test('처음 실행하면 .hunchtrail/ 파일이 생기고 상태를 내려준다', async () => {
  const t = await boot();
  try {
    const st = (await t.get('/api/state')).json;
    assert.ok(byId(st, 's'));
    assert.equal(st.engine.id, 'mock');
    await t.srv.app.store.flush();
    for (const f of ['trail.json', 'chat.json', 'session.json']) assert.ok(fs.existsSync(path.join(t.dir, '.hunchtrail', f)), f);
    assert.ok(fs.existsSync(path.join(t.dir, '.hunchtrail', 'out')));
  } finally { await t.srv.close(); }
});

test('서버를 껐다 켜도 상태가 남는다', async () => {
  const dir = tmpDir();
  let t = await boot(dir);
  await t.post('/api/actions', { type: 'edit', id: 'p1', patch: { title: '선원 생활 변화(고침)' } });
  await t.srv.close();
  t = await boot(dir);
  try { assert.equal(byId((await t.get('/api/state')).json, 'p1').title, '선원 생활 변화(고침)'); }
  finally { await t.srv.close(); }
});

test('확정 주장을 직접 고치면 아래 확정 노드가 recheck가 되고 전파 안내가 대화에 붙는다', async () => {
  const t = await boot();
  try {
    const r = await t.post('/api/actions', { type: 'edit', id: 'h2', patch: { title: '원격 정비가 비용을 줄인다(수정)' } });
    assert.equal(r.status, 200);
    const st = (await t.get('/api/state')).json;
    assert.equal(byId(st, 'q2').status, 'recheck');
    assert.equal(byId(st, 'e1').status, 'recheck');
    assert.equal(byId(st, 'e2').status, 'recheck');
    assert.equal(byId(st, 'h1').status, 'accepted');           // 다른 가지는 그대로
    const prop = st.chat.thread.find(m => m.kind === 'prop');
    assert.ok(prop && prop.id === 'h2' && prop.k === 3);
    assert.ok(st.trail.judgments.some(j => j.t === '수정' && j.id === 'h2'));
  } finally { await t.srv.close(); }
});

test('근거(evidence) 내용을 고치면 전파하지 않는다', async () => {
  const t = await boot();
  try {
    await t.post('/api/actions', { type: 'edit', id: 'e1', patch: { fields: { main: '바꾼 내용' } } });
    const st = (await t.get('/api/state')).json;
    assert.equal(byId(st, 'q2').status, 'accepted');
    assert.equal(byId(st, 'e1').fields.main, '바꾼 내용');
  } finally { await t.srv.close(); }
});

test('엔진이 확정·재확인 노드를 직접 고치려 하면 rev(제안)로 돌아간다', () => {
  const T = { nodes: require('../server/sample').sampleNodes(), brief: {}, judgments: [], mut: 0 };
  T.nodes.find(n => n.id === 'e1').status = 'recheck';
  const it = { id: 'i-x', type: 'research', steps: [], results: [], revs: [], out: {} };
  const ops = { revise: [
    { id: 'h2', title: '엔진이 바꾼 제목', fields: { main: '엔진이 바꾼 내용' }, verdict: 'keep', note: 'n' },
    { id: 'e1', title: null, fields: { num: '3%' }, verdict: 'exclude', note: 'x' },
  ] };
  applyOps(T, it, ops, { agent: 'Test' });
  const h2 = T.nodes.find(n => n.id === 'h2'), e1 = T.nodes.find(n => n.id === 'e1');
  assert.equal(h2.title, '원격 정비가 출장·대응 비용을 줄인다');        // 원본 그대로
  assert.equal(h2.status, 'accepted');
  assert.equal(h2.rev.title, '엔진이 바꾼 제목');
  assert.equal(h2.rev.verdict, null);                                 // accepted 노드에는 verdict를 받지 않는다
  assert.equal(e1.rev.verdict, 'exclude');                            // recheck 노드에는 받는다
  assert.equal(e1.fields.num, '정비비 중 출동비 비중 (예시 수치)');     // 원본 그대로
  assert.deepEqual(it.revs.sort(), ['e1', 'h2']);
});

test('엔진이 만드는 새 노드는 항상 draft이고, 위치가 맞지 않으면 건너뛴다', () => {
  const T = { nodes: require('../server/sample').sampleNodes(), brief: {}, judgments: [], mut: 0 };
  const it = { id: 'i-y', type: 'research', steps: [], results: [], revs: [], out: {} };
  const ops = { create: [
    { ref: 0, kind: 'question', parent: 'h1', title: '새 검증', fields: { main: 'm', num: '버려질 키' }, stance: null },
    { ref: 1, kind: 'evidence', parent: null, parentRef: 0, title: '새 근거', fields: { main: 'm', num: '1' }, stance: 'refutes', status: 'accepted' },
    { ref: 2, kind: 'evidence', parent: 'h1', title: '종류가 안 맞음', fields: {}, stance: 'supports' },
    { ref: 3, kind: 'evidence', parent: 'nope', title: '부모 없음', fields: {} },
  ] };
  const r = applyOps(T, it, ops, { agent: 'Test' });
  assert.equal(it.results.length, 2);
  assert.equal(r.skipped, 2);
  const q = T.nodes.find(n => n.title === '새 검증'), e = T.nodes.find(n => n.title === '새 근거');
  assert.equal(q.status, 'draft'); assert.equal(e.status, 'draft');
  assert.equal(e.parent, q.id); assert.equal(e.stance, 'refutes');
  assert.equal(q.fields.num, undefined);
});

test('/조사 요청 → mock 엔진 제안이 draft·rev로 들어오고 판단 기록은 보낸 뒤 비워진다', async () => {
  const t = await boot();
  try {
    await t.post('/api/actions', { type: 'edit', id: 'h2', patch: { title: '원격 정비가 비용을 줄인다(수정)' } });
    assert.equal((await t.get('/api/state')).json.trail.judgments.length, 1);
    const r = await t.post('/api/intents', { type: 'research', target: 'q2', text: '' });
    assert.equal(r.status, 200);
    const done = await waitFor(async () => { const s = (await t.get('/api/state')).json; const it = s.chat.intents.find(i => i.id === r.json.id); return it && it.status !== 'queued' && it.status !== 'running' ? { s, it } : null; });
    assert.equal(done.it.status, 'review');
    assert.ok(done.it.revs.includes('e1') && done.it.revs.includes('e2'));
    const e1 = byId(done.s, 'e1');
    assert.equal(e1.status, 'recheck');                       // 엔진은 직접 못 바꾼다
    assert.ok(e1.rev && ['keep', 'exclude'].includes(e1.rev.verdict));
    assert.equal(done.s.trail.judgments.length, 0);           // 보낸 뒤 비웠다
    assert.ok(done.it.payload.includes('[지난 턴 이후 사람의 판단]'));
    assert.ok(done.it.payload.indexOf('[테스트용 trail 약속]') < done.it.payload.indexOf('[테스트용 /조사 규칙]'));
    // 사람이 rev를 승인하면 확정된다
    await t.post('/api/actions', { type: 'approve', id: 'e1' });
    assert.equal(byId((await t.get('/api/state')).json, 'e1').status, e1.rev.verdict === 'exclude' ? 'excluded' : 'accepted');
  } finally { await t.srv.close(); }
});

test('빈 곳 채우기: 대상마다 /조사가 나가고 대화에는 사용자 메시지가 한 번만 붙는다', async () => {
  const t = await boot();
  try {
    const r = await t.post('/api/intents', { type: 'research', targets: 'gaps' });
    assert.equal(r.status, 200);
    assert.ok(r.json.ids.length >= 1);
    const st = (await t.get('/api/state')).json;
    assert.equal(st.chat.thread.filter(m => m.kind === 'user').length, 1);
    assert.equal(st.chat.thread.filter(m => m.kind === 'agent').length, r.json.ids.length);
    await waitFor(async () => (await t.get('/api/state')).json.chat.intents.every(i => !['queued', 'running'].includes(i.status)));
  } finally { await t.srv.close(); }
});

test('draft나 rev가 있는 대상, 같은 요청 진행 중에는 요청을 거절한다', async () => {
  const t = await boot(undefined, { mock: { delay: 60 } });
  try {
    await t.post('/api/intents', { type: 'research', target: 'q1' });
    const dup = await t.post('/api/intents', { type: 'research', target: 'q1' });
    assert.equal(dup.status, 400);
    assert.match(dup.json.error, /이미 진행 중/);
    await waitFor(async () => (await t.get('/api/state')).json.chat.intents.every(i => !['queued', 'running'].includes(i.status)));
    const st = (await t.get('/api/state')).json;
    const draft = st.trail.nodes.find(n => n.status === 'draft');
    const bad = await t.post('/api/intents', { type: 'research', target: draft.id });
    assert.equal(bad.status, 400);
    assert.match(bad.json.error, /먼저 승인하거나 거절/);
  } finally { await t.srv.close(); }
});

test('대기 중인 요청을 취소하면 꺼냈던 판단이 되돌아온다', async () => {
  const t = await boot(undefined, { mock: { delay: 80 } });
  try {
    await t.post('/api/intents', { type: 'research', target: 'q1' });
    await t.post('/api/actions', { type: 'edit', id: 'p1', patch: { title: '고침' } });
    const r2 = await t.post('/api/intents', { type: 'research', target: 'q2' });
    let st = (await t.get('/api/state')).json;
    assert.equal(st.chat.intents.find(i => i.id === r2.json.id).status, 'queued');
    assert.equal(st.trail.judgments.length, 0);
    await t.post(`/api/intents/${r2.json.id}/cancel`, {});
    st = (await t.get('/api/state')).json;
    assert.equal(st.trail.judgments.length, 1);
    assert.ok(!st.chat.intents.some(i => i.id === r2.json.id));
    await waitFor(async () => (await t.get('/api/state')).json.chat.intents.every(i => !['queued', 'running'].includes(i.status)));
  } finally { await t.srv.close(); }
});

test('프롬프트 파일이 없으면 요청이 실패하고 판단은 되돌아온다', async () => {
  const empty = tmpDir();
  const t = await boot(undefined, { promptsDir: empty });
  try {
    await t.post('/api/actions', { type: 'edit', id: 'p1', patch: { title: '고침' } });
    const r = await t.post('/api/intents', { type: 'brief' });
    const it = await waitFor(async () => { const i = (await t.get('/api/state')).json.chat.intents.find(x => x.id === r.json.id); return i && i.status === 'failed' ? i : null; });
    assert.match(it.error, /프롬프트 파일/);
    assert.equal((await t.get('/api/state')).json.trail.judgments.length, 1);
  } finally { await t.srv.close(); }
});

test('/정리: Brief가 확정 노드 기준으로 갱신되고 payload에 근거표 행이 실린다', async () => {
  const t = await boot();
  try {
    const r = await t.post('/api/intents', { type: 'brief' });
    const it = await waitFor(async () => { const i = (await t.get('/api/state')).json.chat.intents.find(x => x.id === r.json.id); return i && i.status !== 'queued' && i.status !== 'running' ? i : null; });
    assert.equal(it.status, 'done');
    const st = (await t.get('/api/state')).json;
    assert.match(st.trail.brief.updated, /^정리 · /);
    assert.equal(st.trail.brief.s.length, 7);
    assert.match(st.trail.brief.pitch, /확정된 관점 3개/);
    assert.equal(st.trail.brief.atMut, st.trail.mut);            // 정리 직후에는 "정리 이후 변경 0개"
    assert.ok(it.payload.includes('[대상] 근거표'));
    assert.ok(it.payload.includes('예시: 선박관리사 정비 계약 구조'));
    assert.ok(it.payload.includes('빈 곳(⑥ 시장성 판단의 미확인 사항에 넣는다)'));
    assert.ok(!it.payload.includes('[요청] ') || it.payload.includes('[요청] /정리'));
  } finally { await t.srv.close(); }
});

test('PPT 요청은 out/에 엑셀을 만들어 경로를 넣고, 요청 문장은 따로 붙이지 않는다', async () => {
  const t = await boot();
  try {
    const r = await t.post('/api/intents', { type: 'ppt', target: 's' });
    const it = await waitFor(async () => { const i = (await t.get('/api/state')).json.chat.intents.find(x => x.id === r.json.id); return i && i.status !== 'queued' && i.status !== 'running' ? i : null; });
    assert.match(it.payload, /\[대상\] 근거표·Brief 엑셀: .*\.xlsx/);
    assert.ok(!/\[요청\]/.test(it.payload));
    const xl = it.payload.match(/엑셀: (.*\.xlsx)/)[1];
    assert.ok(fs.existsSync(xl));
    assert.ok(path.resolve(xl).startsWith(path.join(t.dir, '.hunchtrail', 'out')));
  } finally { await t.srv.close(); }
});

test('엑셀 내려받기: 시트 두 개짜리 xlsx를 받는다', async () => {
  const t = await boot();
  try {
    const r = await t.get('/api/export/xlsx');
    assert.equal(r.status, 200);
    assert.match(r.headers['content-type'], /spreadsheetml/);
    assert.match(r.headers['content-disposition'], /filename\*=UTF-8''/);
    assert.equal(r.buf.slice(0, 2).toString(), 'PK');
    const s = r.buf.toString('utf8');
    assert.ok(s.includes('xl/worksheets/sheet1.xml') && s.includes('xl/worksheets/sheet2.xml'));
    assert.ok(s.includes('예시: 선박관리사 정비 계약 구조'));
    assert.ok(s.includes('엘리베이터 피치') && s.includes('⑦ LG전자 진입 기회'));
  } finally { await t.srv.close(); }
});

test('산출물 받기는 out/ 안의 pptx·xlsx만 내려준다', async () => {
  const t = await boot();
  try {
    const out = path.join(t.dir, '.hunchtrail', 'out');
    fs.writeFileSync(path.join(out, 'a.pptx'), 'x');
    fs.writeFileSync(path.join(t.dir, '.hunchtrail', 'trail.json.bak'), 'x');
    assert.equal((await t.get('/api/files/a.pptx')).status, 200);
    assert.equal((await t.get('/api/files/..%2Ftrail.json')).status, 404);
    assert.equal((await t.get('/api/files/..%5Ctrail.json')).status, 404);
    assert.equal((await t.get('/api/files/nope.pptx')).status, 404);
    assert.equal((await t.get('/api/files/a.txt')).status, 404);
  } finally { await t.srv.close(); }
});

test('다른 사이트에서 오는 요청은 막는다', async () => {
  const t = await boot();
  try {
    assert.equal((await t.get('/api/state', { Host: 'evil.example:80' })).status, 403);
    assert.equal((await t.post('/api/actions', { type: 'approveAll' }, { Origin: 'http://evil.example' })).status, 403);
    const plain = await t.call('POST', '/api/actions', undefined, { 'Content-Type': 'text/plain' });
    assert.equal(plain.status, 415);
    assert.equal((await t.post('/api/actions', { type: '없는동작' })).status, 400);
  } finally { await t.srv.close(); }
});

test('SSE: 연결하면 현재 상태를 받고, 다른 곳에서 승인하면 바로 밀려온다', async () => {
  const t = await boot();
  try {
    const events = [];
    const req = http.get({ host: '127.0.0.1', port: t.srv.port, path: '/api/events', headers: { Host: `127.0.0.1:${t.srv.port}` } });
    await new Promise(resolve => req.on('response', res => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n\n')) >= 0) { const blk = buf.slice(0, i); buf = buf.slice(i + 2); const m = blk.match(/^event: (\w+)\ndata: (.*)$/m); if (m) events.push({ name: m[1], data: JSON.parse(m[2]) }); } });
      resolve();
    }));
    await waitFor(() => events.some(e => e.name === 'trail') && events.some(e => e.name === 'chat') && events.some(e => e.name === 'engine'));
    const before = events.filter(e => e.name === 'trail').length;
    await t.post('/api/actions', { type: 'exclude', id: 'p3' });
    await waitFor(() => events.filter(e => e.name === 'trail').length > before);
    const last = events.filter(e => e.name === 'trail').pop().data;
    assert.equal(last.nodes.find(n => n.id === 'p3').status, 'excluded');
    req.destroy();
  } finally { await t.srv.close(); }
});

test('깨진 trail.json은 덮어쓰지 않고 시작을 거부한다', async () => {
  const dir = tmpDir();
  fs.mkdirSync(path.join(dir, '.hunchtrail'));
  fs.writeFileSync(path.join(dir, '.hunchtrail', 'trail.json'), '{ 깨짐');
  await assert.rejects(() => start({ dir, port: 0, promptsDir: require('./helpers').FIXTURE_PROMPTS }), StoreError);
  assert.equal(fs.readFileSync(path.join(dir, '.hunchtrail', 'trail.json'), 'utf8'), '{ 깨짐');
});

test('trail.json을 서버 밖에서 바꾸면 경고만 하고 되돌리지는 않는다', async () => {
  const t = await boot();
  try {
    await t.srv.app.store.flush();
    let warned = null;
    t.srv.app.on('warn', w => { warned = w; });
    const f = path.join(t.dir, '.hunchtrail', 'trail.json');
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    j.nodes.find(n => n.id === 'p1').title = '손으로 고침';
    fs.writeFileSync(f, JSON.stringify(j));
    await waitFor(() => warned, 4000);
    assert.match(warned.text, /서버 밖에서 바뀌었어요/);
    assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).nodes.find(n => n.id === 'p1').title, '손으로 고침');
  } finally { await t.srv.close(); }
});

test('우리가 쓴 저장은 경고로 오인하지 않는다', async () => {
  const t = await boot();
  try {
    let warned = false;
    t.srv.app.on('warn', () => { warned = true; });
    for (let i = 0; i < 5; i++) await t.post('/api/actions', { type: 'edit', id: 'p1', patch: { title: 't' + i } });
    await t.srv.app.store.flush();
    await new Promise(r => setTimeout(r, 600));
    assert.equal(warned, false);
  } finally { await t.srv.close(); }
});

test('새로 시작·새 대화·엔진 전환', async () => {
  const t = await boot();
  try {
    let r = await t.post('/api/project', { seed: '' });
    assert.equal(r.status, 400);
    r = await t.post('/api/project', { seed: '가구 단위 의류 통합 관리' });
    let st = (await t.get('/api/state')).json;
    assert.equal(st.trail.nodes.length, 1);
    assert.equal(st.trail.nodes[0].fields.main, '가구 단위 의류 통합 관리');
    const n0 = st.engine.session;
    await t.post('/api/session', {});
    st = (await t.get('/api/state')).json;
    assert.equal(st.engine.session, n0 + 1);
    assert.equal(st.engine.fresh, true);
    const r2 = await t.post('/api/intents', { type: 'free', target: 's', text: '관점을 넓혀줘' });
    const it = await waitFor(async () => { const i = (await t.get('/api/state')).json.chat.intents.find(x => x.id === r2.json.id); return i && i.status === 'review' ? i : null; });
    assert.ok(it.payload.includes('[새 세션 · trail 요약]'));          // 새 세션 첫 턴에만
    const r3 = await t.post('/api/intents', { type: 'free', target: 's', text: '또' });
    await waitFor(async () => (await t.get('/api/state')).json.chat.intents.find(x => x.id === r3.json.id).status !== 'running' && (await t.get('/api/state')).json.chat.intents.find(x => x.id === r3.json.id).status !== 'queued');
    assert.ok(!(await t.get('/api/state')).json.chat.intents.find(x => x.id === r3.json.id).payload.includes('trail 요약'));
    await waitFor(async () => (await t.get('/api/state')).json.engine.status === 'ready');
    assert.equal((await t.post('/api/session', { engine: 'hermes' })).status, 200);  // 헤르메스도 연결됨 (고르기만 한다. 상태 확인은 healthCheck:false라 건너뜀)
    assert.equal((await t.post('/api/session', { engine: '없음' })).status, 400);
  } finally { await t.srv.close(); }
});

test('payload 순서: 약속 → 규칙 → 요약 → 판단 → 대상 → 요청', () => {
  const T = { nodes: require('../server/sample').sampleNodes(), brief: {}, judgments: [], mut: 0 };
  const it = { type: 'research', target: 'q2', text: '찾아줘', withSummary: true };
  const P = { always: 'A', research: 'R' };
  const out = buildPayload({ T, it, js: [{ t: '승인', id: 'e1', label: 'E1 x', detail: '' }], prompts: P });
  const idx = ['A', 'R', '[새 세션 · trail 요약]', '[지난 턴 이후 사람의 판단]', '[대상] q2', '[요청] 찾아줘'].map(s => out.indexOf(s));
  assert.ok(idx.every(i => i >= 0), JSON.stringify(idx));
  assert.deepEqual([...idx].sort((a, b) => a - b), idx);
  const free = buildPayload({ T, it: { type: 'free', target: 'q2', text: '말', withSummary: false }, js: [], prompts: { always: 'A' } });
  assert.ok(!free.includes('R'));        // 자유 대화에는 명령 규칙이 없다
});

test('빈 곳 판정·rows는 시안과 같은 기준이다', () => {
  const T = { nodes: require('../server/sample').sampleNodes(), brief: {}, judgments: [], mut: 0 };
  const g = id => (core.gapOf(T, core.node(T, id)) || {}).text;
  assert.equal(g('h1'), '연결 비어 있음');
  assert.equal(g('h3'), '반증 조건 비어 있음');
  assert.equal(g('q1'), '근거 없음');
  assert.equal(g('e2'), '연결 비어 있음');
  assert.equal(g('h2'), '반박 미탐색');
  assert.equal(core.rows(T).length, 2);
  assert.equal(core.rows(T)[0].stl, '✅ 확보');
});
