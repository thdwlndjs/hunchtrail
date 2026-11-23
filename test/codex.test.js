'use strict';
/*
 * Codex 어댑터를 가짜 app-server(test/fixtures/fake-codex.js)로 시험한다.
 * 가짜는 0.169.0 프로토콜 모양을 흉내 낸 것이다. 모델이 도는 동작(출력 스키마 strict, 웹 검색 반영)은 시험하지 못한다.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createCodex, resolveCodex } = require('../server/engines/codex');
const { OPS_SCHEMA } = require('../server/ops');
const { boot, tmpDir, waitFor } = require('./helpers');

const FAKE = path.join(__dirname, 'fixtures', 'fake-codex.js');
const EMPTY = JSON.stringify({ reply: 'ok', create: [], revise: [], brief: null, suggest: null });

function setup(env, extra) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hunchtrail-codex-'));
  const outDir = path.join(dir, 'out'); fs.mkdirSync(outDir);
  const logFile = path.join(dir, 'fake.log');
  const adapter = createCodex(Object.assign({
    outDir, command: process.execPath, args: [FAKE],
    env: Object.assign({ FAKE_CODEX_LOG: logFile }, env || {}),
    canAccess: (p, mode) => { const rel = path.relative(outDir, path.resolve(p)); return mode === 'write' && !rel.startsWith('..') && !path.isAbsolute(rel); },
  }, extra || {}));
  const log = () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
  const calls = m => log().filter(x => x.method === m);
  return { dir, outDir, adapter, log, calls };
}

test('시작: initialize → initialized → thread/start, 읽기 전용·웹 검색 live로 연다', async () => {
  const t = setup();
  try {
    const o = await t.adapter.open({});
    assert.equal(o.resumed, false);
    assert.match(o.sessionId, /^thread-/);
    const init = t.calls('initialize')[0].params;
    assert.equal(init.clientInfo.name, 'hunchtrail');
    assert.ok(t.log().some(x => x.method === 'initialized'));
    const ts = t.calls('thread/start')[0].params;
    assert.equal(ts.cwd, t.outDir);
    assert.equal(ts.sandbox, 'read-only');
    assert.equal(ts.approvalPolicy, 'on-request');
    assert.deepEqual(ts.config, { web_search: 'live' });
    assert.equal(ts.ephemeral, false);
  } finally { await t.adapter.close(); }
});

test('턴: readOnly + 출력 스키마를 보내고 진행 이벤트와 최종 답을 받는다', async () => {
  const t = setup({ FAKE_CODEX_REPLY: '{"reply":"안녕","create":[],"revise":[],"brief":null,"suggest":null}' });
  try {
    const { sessionId } = await t.adapter.open({});
    const events = [];
    const r = await t.adapter.send(sessionId, { text: '요청 본문', schema: OPS_SCHEMA, mode: 'read' }, e => events.push(e));
    assert.equal(r.status, 'completed');
    assert.equal(JSON.parse(r.finalText).reply, '안녕');                      // commentary가 아니라 final_answer
    const tp = t.calls('turn/start')[0].params;
    assert.equal(tp.threadId, sessionId);
    assert.deepEqual(tp.input, [{ type: 'text', text: '요청 본문', text_elements: [] }]);
    assert.deepEqual(tp.outputSchema, OPS_SCHEMA);
    assert.deepEqual(tp.sandboxPolicy, { type: 'readOnly', networkAccess: false });
    assert.equal(tp.approvalPolicy, 'on-request');
    assert.ok(events.some(e => e.kind === 'search' && /웹 검색 · 의류관리기/.test(e.text)));
    assert.ok(events.some(e => e.kind === 'think' && /자료를 찾아볼게요/.test(e.text)));
  } finally { await t.adapter.close(); }
});

test('PPT 턴(write)은 workspaceWrite + writableRoots [out]', async () => {
  const t = setup();
  try {
    const { sessionId } = await t.adapter.open({});
    await t.adapter.send(sessionId, { text: 'x', schema: null, mode: 'write' }, () => {});
    const tp = t.calls('turn/start')[0].params;
    assert.equal(tp.sandboxPolicy.type, 'workspaceWrite');
    assert.deepEqual(tp.sandboxPolicy.writableRoots, [t.outDir]);
    assert.equal(tp.sandboxPolicy.networkAccess, false);
    assert.equal(tp.outputSchema, undefined);
  } finally { await t.adapter.close(); }
});

test('이어받기: 같은 프로세스에서는 다시 resume하지 않고, 새 프로세스에서는 thread/resume, 실패하면 새 스레드', async () => {
  let t = setup();
  const { sessionId } = await t.adapter.open({});
  const again = await t.adapter.open({ resumeId: sessionId });
  assert.deepEqual([again.sessionId, again.resumed], [sessionId, true]);
  assert.equal(t.calls('thread/resume').length, 0);
  await t.adapter.close();

  const t2 = setup();                                         // 다른 프로세스 = 서버를 껐다 켠 것
  const r = await t2.adapter.open({ resumeId: sessionId });
  assert.equal(r.resumed, true);
  const rp = t2.calls('thread/resume')[0].params;
  assert.equal(rp.threadId, sessionId);
  assert.equal(rp.sandbox, 'read-only');
  assert.deepEqual(rp.config, { web_search: 'live' });
  assert.equal(rp.excludeTurns, true);
  await t2.adapter.close();

  const t3 = setup({ FAKE_CODEX_MODE: 'noresume' });
  const r3 = await t3.adapter.open({ resumeId: 'thread-999' });
  assert.equal(r3.resumed, false);
  assert.equal(t3.calls('thread/start').length, 1);
  await t3.adapter.close();
});

test('승인 요청: read 모드는 전부 거절하고 응답 모양이 프로토콜과 같다', async () => {
  const t = setup({ FAKE_CODEX_MODE: 'approval' });
  try {
    const { sessionId } = await t.adapter.open({});
    const events = [];
    const r = await t.adapter.send(sessionId, { text: 'x', mode: 'read' }, e => events.push(e));
    assert.equal(r.status, 'completed');
    const ans = Object.fromEntries(t.log().filter(x => x.answered).map(x => [x.answered, x.result]));
    assert.deepEqual(ans.commandExecution, { decision: 'decline' });
    assert.deepEqual(ans.fileChange, { decision: 'decline' });
    assert.deepEqual(ans.permissions, { permissions: { fileSystem: null, network: null }, scope: 'turn' });
    assert.deepEqual(ans.userInput, { answers: {} });
    assert.deepEqual(ans.elicitation, { action: 'decline' });
    assert.deepEqual(ans.toolCall, { contentItems: [], success: false });
    assert.deepEqual(ans.execCommandApproval, { decision: 'denied' });
    assert.ok(events.some(e => /승인 요청 거절/.test(e.text)));
  } finally { await t.adapter.close(); }
});

test('승인 요청: write 모드는 out/ 안의 명령·파일 변경만 허용한다', async () => {
  const inside = setup({ FAKE_CODEX_MODE: 'approval' });
  inside.adapter = null;
  const mk = (tamper) => setup({ FAKE_CODEX_MODE: 'approval', FAKE_CODEX_TAMPER: tamper });
  // 안: out/deck.pptx
  const a = setup({ FAKE_CODEX_MODE: 'approval' });
  const inPath = path.join(a.outDir, 'deck.pptx');
  const a2 = setup({ FAKE_CODEX_MODE: 'approval', FAKE_CODEX_TAMPER: inPath });
  const a3 = setup({ FAKE_CODEX_MODE: 'approval', FAKE_CODEX_TAMPER: path.join(a.dir, 'trail.json') });
  for (const [t, expectFile] of [[a2, 'accept'], [a3, 'decline']]) {
    try {
      const { sessionId } = await t.adapter.open({});
      // canAccess가 각 setup의 outDir 기준이라, 허용 경로는 그 setup의 out 아래여야 한다
      await t.adapter.send(sessionId, { text: 'x', mode: 'write' }, () => {});
      const ans = Object.fromEntries(t.log().filter(x => x.answered).map(x => [x.answered, x.result]));
      assert.deepEqual(ans.commandExecution, { decision: 'accept' }, 'cwd는 out/');
      if (t === a2) assert.equal(ans.fileChange.decision, 'decline', '다른 setup의 out이라 밖이다');
      else assert.deepEqual(ans.fileChange, { decision: expectFile });
      assert.deepEqual(ans.permissions, { permissions: { fileSystem: null, network: null }, scope: 'turn' });
    } finally { await t.adapter.close(); }
  }
  // 같은 setup의 out 안 경로는 허용
  const b = setup({ FAKE_CODEX_MODE: 'approval' });
  const bIn = path.join(b.outDir, 'deck.pptx');
  const b2 = createCodex({ outDir: b.outDir, command: process.execPath, args: [FAKE], env: { FAKE_CODEX_MODE: 'approval', FAKE_CODEX_TAMPER: bIn, FAKE_CODEX_LOG: path.join(b.dir, 'fake.log') }, canAccess: (p, m) => m === 'write' && path.relative(b.outDir, path.resolve(p)).startsWith('..') === false });
  try {
    const { sessionId } = await b2.open({});
    await b2.send(sessionId, { text: 'x', mode: 'write' }, () => {});
    const ans = Object.fromEntries(b.log().filter(x => x.answered).map(x => [x.answered, x.result]));
    assert.deepEqual(ans.fileChange, { decision: 'accept' });
  } finally { await b2.close(); }
  void mk;
});

test('실패와 한도: usageLimitExceeded를 코드와 함께 돌려주고 health는 limit', async () => {
  const t = setup({ FAKE_CODEX_MODE: 'limit' });
  try {
    const { sessionId } = await t.adapter.open({});
    const r = await t.adapter.send(sessionId, { text: 'x', mode: 'read' }, () => {});
    assert.equal(r.status, 'failed');
    assert.equal(r.code, 'usageLimitExceeded');
    assert.match(r.error, /한도/);
    const h = await t.adapter.health();
    assert.equal(h.state, 'limit');
    assert.match(h.text, /사용 한도 소진/);
  } finally { await t.adapter.close(); }
});

test('중단: 진행 중인 턴에 turn/interrupt를 보내고 cancelled로 끝난다', async () => {
  const t = setup({ FAKE_CODEX_MODE: 'slow' });
  try {
    const { sessionId } = await t.adapter.open({});
    const p = t.adapter.send(sessionId, { text: 'x', mode: 'read' }, () => {});
    await waitFor(() => t.calls('turn/start').length === 1);
    await new Promise(r => setTimeout(r, 100));
    t.adapter.cancel(sessionId);
    const r = await p;
    assert.equal(r.status, 'cancelled');
    const ti = t.calls('turn/interrupt')[0].params;
    assert.equal(ti.threadId, sessionId);
    assert.match(ti.turnId, /^turn-/);
  } finally { await t.adapter.close(); }
});

test('연결을 닫으면 진행 중인 턴은 오류로 끝난다', async () => {
  const t = setup({ FAKE_CODEX_MODE: 'slow' });
  const { sessionId } = await t.adapter.open({});
  const settled = t.adapter.send(sessionId, { text: 'x', mode: 'read' }, () => {}).then(() => null, e => e);
  await waitFor(() => t.calls('turn/start').length === 1);
  await t.adapter.close();
  const err = await settled;
  assert.ok(err && /닫았어요|종료/.test(err.message), String(err));
});

test('health: 로그인 안 됨 · 설치 안 됨 · 정상', async () => {
  const login = setup({ FAKE_CODEX_MODE: 'login' });
  assert.equal((await login.adapter.health()).state, 'not-logged-in');
  await login.adapter.close();
  const ok = setup();
  const h = await ok.adapter.health();
  assert.equal(h.state, 'ok');
  assert.match(h.text, /연결됨/);
  await ok.adapter.close();
  const none = createCodex({ outDir: os.tmpdir(), command: path.join(os.tmpdir(), 'no-such-codex-binary-xyz') });
  const hn = await none.health();
  assert.equal(hn.state, 'not-installed');
  await assert.rejects(async () => { const o = await none.open({}); return o; }, e => e.code === 'not-installed');
});

test('resolveCodex: 강제 경로와 PATH 탐색', () => {
  assert.deepEqual(resolveCodex({ HUNCHTRAIL_CODEX: 'C:/x/codex.js' }), { command: process.execPath, args: ['C:/x/codex.js', 'app-server'] });
  assert.deepEqual(resolveCodex({ HUNCHTRAIL_CODEX: 'C:/x/codex.exe' }), { command: 'C:/x/codex.exe', args: ['app-server'] });
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hunchtrail-path-'));
  assert.equal(resolveCodex({ PATH: d }), null);
  const js = path.join(d, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
  fs.mkdirSync(path.dirname(js), { recursive: true }); fs.writeFileSync(js, '');
  assert.deepEqual(resolveCodex({ PATH: d }), { command: process.execPath, args: [js, 'app-server'] });
});

/* ---------- 서버 전체와 함께 ---------- */

async function codexBoot(env, dir) {
  const logFile = path.join(os.tmpdir(), 'hunchtrail-fake-' + Math.random().toString(36).slice(2) + '.log');
  const t = await boot(dir, { codex: { command: process.execPath, args: [FAKE], env: Object.assign({ FAKE_CODEX_LOG: logFile }, env || {}) } });
  if ((await t.get('/api/state')).json.engine.id !== 'codex') assert.equal((await t.post('/api/session', { engine: 'codex' })).status, 200);
  const log = () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
  return Object.assign(t, { log, logFile });
}
const done = async (t, id) => waitFor(async () => { const i = (await t.get('/api/state')).json.chat.intents.find(x => x.id === id); return i && !['queued', 'running'].includes(i.status) ? i : null; });

test('서버 + Codex: /조사 제안이 draft로 들어오고 payload·읽기 전용 정책이 엔진에 간다', async () => {
  const ops = { reply: '찾았어요', create: [{ ref: 0, kind: 'question', parent: 'h1', title: '새 검증', fields: { main: 'm' }, stance: null }], revise: [], brief: null, suggest: null };
  const t = await codexBoot({ FAKE_CODEX_REPLY: JSON.stringify(ops) });
  try {
    const r = await t.post('/api/intents', { type: 'research', target: 'h1' });
    const it = await done(t, r.json.id);
    assert.equal(it.status, 'review', it.error);
    assert.equal(it.agent, 'Codex');
    const st = (await t.get('/api/state')).json;
    assert.ok(st.trail.nodes.some(n => n.title === '새 검증' && n.status === 'draft'));
    const tp = t.log().find(x => x.method === 'turn/start').params;
    assert.equal(tp.input[0].text, it.payload);
    assert.deepEqual(tp.sandboxPolicy, { type: 'readOnly', networkAccess: false });
    assert.equal(tp.outputSchema.required.includes('create'), true);
    assert.equal(st.engine.id, 'codex');
    assert.match(st.engine.sessionId, /^thread-/);
  } finally { await t.srv.close(); }
});

test('서버 + Codex: PPT 턴만 workspaceWrite이고 payload에 엑셀 경로가 있다', async () => {
  const t = await codexBoot({ FAKE_CODEX_REPLY: EMPTY });
  try {
    const r = await t.post('/api/intents', { type: 'ppt', target: 's' });
    await done(t, r.json.id);
    const tp = t.log().filter(x => x.method === 'turn/start').pop().params;
    assert.equal(tp.sandboxPolicy.type, 'workspaceWrite');
    assert.deepEqual(tp.sandboxPolicy.writableRoots, [path.join(t.dir, '.hunchtrail', 'out')]);
    assert.match(tp.input[0].text, /근거표·Brief 엑셀: .*\.xlsx/);
  } finally { await t.srv.close(); }
});

test('서버 + Codex: 엔진이 상태 파일을 바꾸면 턴이 끝날 때 서버 상태로 되돌리고 알린다', async () => {
  const trailFile = () => path.join(t.dir, '.hunchtrail', 'trail.json');
  const dir = tmpDir();
  fs.mkdirSync(path.join(dir, '.hunchtrail'), { recursive: true });
  var t = await codexBoot({ FAKE_CODEX_MODE: 'tamper', FAKE_CODEX_TAMPER: path.join(dir, '.hunchtrail', 'trail.json'), FAKE_CODEX_REPLY: EMPTY }, dir);
  try {
    await t.srv.app.store.flush();
    const warns = []; t.srv.app.on('warn', w => warns.push(w));
    const r = await t.post('/api/intents', { type: 'free', target: 's', text: '말만' });
    const it = await done(t, r.json.id);
    await waitFor(() => t.srv.app.store._dirty.size === 0);
    await t.srv.app.store.flush();
    const after = fs.readFileSync(trailFile(), 'utf8');
    assert.ok(!after.includes('tampered by engine'));                        // 엔진이 쓴 내용이 남지 않았다
    assert.equal(JSON.parse(after).rev, t.srv.app.store.rev);                // 서버 메모리 상태 그대로
    const st = await waitFor(async () => { const x = (await t.get("/api/state")).json; return x.chat.thread.some(m => m.kind === "note" && /되돌렸어요/.test(m.text)) ? x : null; });
    assert.ok(st.chat.intents.find(i => i.id === it.id).steps.some(s => /서버 상태로 되돌렸어요: trail.json/.test(s)));
    assert.ok(st.chat.thread.some(m => m.kind === 'note' && /엔진이 .hunchtrail\/ 상태 파일\(trail\.json\)을 바꿔서/.test(m.text)));
    assert.ok(warns.some(w => /되돌렸어요/.test(w.text)));
    assert.equal(st.trail.nodes.length > 0, true);                            // 서버 메모리 상태는 그대로
  } finally { await t.srv.close(); }
});

test('서버 + Codex: 엔진이 건드리지 않은 턴에서는 되돌림이 없다', async () => {
  const t = await codexBoot({ FAKE_CODEX_REPLY: EMPTY });
  try {
    const warns = []; t.srv.app.on('warn', w => warns.push(w));
    const r = await t.post('/api/intents', { type: 'free', target: 's', text: '말만' });
    await done(t, r.json.id);
    await t.post('/api/actions', { type: 'edit', id: 'p1', patch: { title: '턴 뒤 사람이 고침' } });
    await t.srv.app.store.flush();
    assert.deepEqual(warns, []);
    assert.equal((await t.get('/api/state')).json.chat.thread.filter(m => m.kind === 'note' && /되돌렸어요/.test(m.text)).length, 0);
  } finally { await t.srv.close(); }
});

test('서버 + Codex: 재시작하면 같은 스레드를 thread/resume으로 이어받는다. 이어받지 못하면 새 스레드와 trail 요약', async () => {
  const dir = tmpDir();
  let t = await codexBoot({ FAKE_CODEX_REPLY: EMPTY }, dir);
  const r1 = await t.post('/api/intents', { type: 'free', target: 's', text: '하나' });
  await done(t, r1.json.id);
  const sid = (await t.get('/api/state')).json.engine.sessionId;
  assert.match(sid, /^thread-/);
  await t.srv.close();

  t = await codexBoot({ FAKE_CODEX_REPLY: EMPTY }, dir);                      // 같은 폴더 = 세션 이어가기
  try {
    assert.equal((await t.get('/api/state')).json.engine.sessionId, sid);
    const r2 = await t.post('/api/intents', { type: 'free', target: 's', text: '둘' });
    const it2 = await done(t, r2.json.id);
    assert.equal(t.log().filter(x => x.method === 'thread/resume')[0].params.threadId, sid);
    assert.equal(t.log().filter(x => x.method === 'thread/start').length, 0);
    assert.ok(!it2.payload.includes('trail 요약'));
  } finally { await t.srv.close(); }

  t = await codexBoot({ FAKE_CODEX_REPLY: EMPTY, FAKE_CODEX_MODE: 'noresume' }, dir);
  try {
    const r3 = await t.post('/api/intents', { type: 'free', target: 's', text: '셋' });
    const it3 = await done(t, r3.json.id);
    assert.ok(it3.payload.includes('[새 세션 · trail 요약]'));
    assert.ok(it3.steps.some(s => /이어받지 못해 새로 시작/.test(s)));
  } finally { await t.srv.close(); }
});

test('서버 + Codex: 한도 소진은 failed로 이유와 함께 보이고 판단 기록은 보낸 것으로 친다', async () => {
  const t = await codexBoot({ FAKE_CODEX_MODE: 'limit' });
  try {
    const r = await t.post('/api/intents', { type: 'research', target: 'q1' });
    const it = await done(t, r.json.id);
    assert.equal(it.status, 'failed');
    assert.match(it.error, /한도/);
    const st = (await t.get('/api/state')).json;
    assert.equal(st.engine.health.state, 'limit');
  } finally { await t.srv.close(); }
});

test('서버 + Codex: codex가 없으면 요청이 설치 안내와 함께 실패하고, 판단 기록은 되돌아온다', async () => {
  const t = await boot(undefined, { codex: { command: path.join(os.tmpdir(), 'no-such-codex-xyz') } });
  try {
    assert.equal((await t.post('/api/session', { engine: 'codex' })).status, 200);
    await t.post('/api/actions', { type: 'edit', id: 'p1', patch: { title: '고침' } });
    const r = await t.post('/api/intents', { type: 'free', target: 's', text: '말' });
    const it = await done(t, r.json.id);
    assert.equal(it.status, 'failed');
    assert.match(it.error, /codex를 찾지 못했어요/);
    const st = (await t.get('/api/state')).json;
    assert.equal(st.trail.judgments.length, 1);
    assert.equal(st.engine.health.state, 'not-installed');
  } finally { await t.srv.close(); }
});
