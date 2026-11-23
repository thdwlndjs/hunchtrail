'use strict';
/* 헤르메스(ACP) 어댑터를 가짜 ACP 에이전트로 시험한다. 실제 hermes 동작은 시험하지 못한다 (이 PC에 설치되어 있지 않다). */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createHermes, resolveHermes } = require('../server/engines/hermes');
const { parseOps } = require('../server/ops');
const { waitFor } = require('./helpers');

const FAKE = path.join(__dirname, 'fixtures', 'fake-acp.js');

const inside = (base, p) => { const rel = path.relative(base, path.resolve(p)); return !rel.startsWith('..') && !path.isAbsolute(rel); };

// env는 함수로 받아서 이 setup의 폴더 경로를 쓸 수 있게 한다
function setup(envFn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hunchtrail-hermes-'));
  const hDir = path.join(dir, '.hunchtrail'); const outDir = path.join(hDir, 'out');
  fs.mkdirSync(outDir, { recursive: true });
  const logFile = path.join(dir, 'fake.log');
  const extra = typeof envFn === 'function' ? envFn({ dir, hDir, outDir }) : (envFn || {});
  const adapter = createHermes({
    outDir, command: process.execPath, args: [FAKE], env: Object.assign({ FAKE_ACP_LOG: logFile }, extra),
    canAccess: (p, mode) => (mode === 'write' ? inside(outDir, p) : inside(hDir, p)),
  });
  const log = () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
  const answers = () => Object.fromEntries(log().filter(x => x.answered).map(x => [x.answered, x.result.outcome.optionId]));
  return { dir, hDir, outDir, adapter, log, answers, calls: m => log().filter(x => x.method === m) };
}

test('시작: initialize(능력은 내주지 않음) → session/new, 출력 스키마는 없다', async () => {
  const t = setup();
  try {
    assert.equal(t.adapter.capabilities.schema, false);
    const o = await t.adapter.open({});
    assert.equal(o.resumed, false);
    assert.match(o.sessionId, /^sess-/);
    const init = t.calls('initialize')[0].params;
    assert.equal(init.protocolVersion, 1);
    assert.deepEqual(init.clientCapabilities, { fs: { readTextFile: false, writeTextFile: false }, terminal: false });
    assert.equal(t.calls('session/new')[0].params.cwd, t.outDir);
    assert.deepEqual(t.calls('session/new')[0].params.mcpServers, []);
  } finally { await t.adapter.close(); }
});

test('턴: 조각난 응답을 이어 붙이고 진행 이벤트를 흘린다. JSON은 서버가 꺼낸다', async () => {
  const reply = '```json\n' + JSON.stringify({ reply: '안녕', create: [], revise: [], brief: null, suggest: null }) + '\n```';
  const t = setup({ FAKE_ACP_REPLY: reply, FAKE_ACP_SPLIT: '1' });
  try {
    const { sessionId } = await t.adapter.open({});
    const events = [];
    const r = await t.adapter.send(sessionId, { text: '요청', schema: { ignored: true }, mode: 'read' }, e => events.push(e));
    assert.equal(r.status, 'completed');
    assert.equal(r.finalText, reply);
    assert.equal(parseOps(r.finalText).ops.reply, '안녕');
    assert.deepEqual(t.calls('session/prompt')[0].params, { sessionId, prompt: [{ type: 'text', text: '요청' }] });   // 스키마·모드는 ACP에 없다
    assert.ok(events.some(e => e.kind === 'search' && /검색 · 웹 검색/.test(e.text)));
    assert.ok(events.some(e => e.kind === 'think' && /살펴보는 중/.test(e.text)));
  } finally { await t.adapter.close(); }
});

test('권한 요청: read 모드는 .hunchtrail 안 읽기·웹 가져오기만 허용하고 실행·편집은 거절', async () => {
  const t = setup(({ hDir, outDir }) => ({ FAKE_ACP_MODE: 'permission', FAKE_ACP_READ: path.join(hDir, 'trail.json'), FAKE_ACP_PATHS: [path.join(outDir, 'deck.pptx'), path.join(hDir, 'trail.json')].join(',') }));
  try {
    const { sessionId } = await t.adapter.open({});
    const events = [];
    await t.adapter.send(sessionId, { text: 'x', mode: 'read' }, e => events.push(e));
    const a = t.answers();
    assert.equal(a.read, 'a1');                                                    // .hunchtrail 안 읽기 허용
    assert.equal(a.fetch, 'a1');                                                   // 웹 가져오기 허용
    assert.equal(a.execute, 'r1');                                                 // 실행 거절
    assert.equal(a['edit:' + path.join(t.outDir, 'deck.pptx')], 'r1');             // read 모드에서는 out/ 편집도 거절
    assert.equal(a['edit:' + path.join(t.hDir, 'trail.json')], 'r1');
    assert.ok(events.some(e => /권한 요청 거절 · execute/.test(e.text)));
  } finally { await t.adapter.close(); }
});

test('권한 요청: 프로젝트 밖 읽기는 read 모드에서도 거절한다', async () => {
  const t = setup(() => ({ FAKE_ACP_MODE: 'permission', FAKE_ACP_READ: path.join(os.tmpdir(), 'somewhere-else.txt') }));
  try {
    const { sessionId } = await t.adapter.open({});
    await t.adapter.send(sessionId, { text: 'x', mode: 'read' }, () => {});
    assert.equal(t.answers().read, 'r1');
  } finally { await t.adapter.close(); }
});

test('권한 요청: write 모드는 out/ 안 편집만 허용하고 실행은 여전히 거절', async () => {
  const t = setup(({ dir, hDir, outDir }) => ({ FAKE_ACP_MODE: 'permission', FAKE_ACP_READ: path.join(hDir, 'trail.json'), FAKE_ACP_PATHS: [path.join(outDir, 'deck.pptx'), path.join(hDir, 'trail.json'), path.join(dir, 'elsewhere.txt')].join(',') }));
  try {
    const { sessionId } = await t.adapter.open({});
    await t.adapter.send(sessionId, { text: 'x', mode: 'write' }, () => {});
    const a = t.answers();
    assert.equal(a['edit:' + path.join(t.outDir, 'deck.pptx')], 'a1');
    assert.equal(a['edit:' + path.join(t.hDir, 'trail.json')], 'r1');              // 상태 파일은 거절
    assert.equal(a['edit:' + path.join(t.dir, 'elsewhere.txt')], 'r1');
    assert.equal(a.execute, 'r1');
  } finally { await t.adapter.close(); }
});

test('이어받기: loadSession이 되면 session/load, 안 되면 새 세션', async () => {
  const t = setup();
  const { sessionId } = await t.adapter.open({});
  assert.deepEqual(await t.adapter.open({ resumeId: sessionId }), { sessionId, resumed: true });
  assert.equal(t.calls('session/load').length, 0);                  // 같은 프로세스에서는 다시 load하지 않는다
  await t.adapter.close();

  const t2 = setup();
  const r = await t2.adapter.open({ resumeId: sessionId });
  assert.equal(r.resumed, true);
  assert.equal(t2.calls('session/load')[0].params.sessionId, sessionId);
  assert.equal(t2.calls('session/load')[0].params.cwd, t2.outDir);
  await t2.adapter.close();

  const t3 = setup({ FAKE_ACP_MODE: 'noload' });
  const r3 = await t3.adapter.open({ resumeId: sessionId });
  assert.equal(r3.resumed, false);
  assert.equal(t3.calls('session/new').length, 1);
  await t3.adapter.close();

  const t4 = setup();
  assert.equal((await t4.adapter.open({ resumeId: 'unknown-session' })).resumed, false);   // load가 거절되면 새 세션
  await t4.adapter.close();
});

test('중단: session/cancel 알림을 보내고 cancelled로 끝난다', async () => {
  const t = setup({ FAKE_ACP_MODE: 'slow' });
  try {
    const { sessionId } = await t.adapter.open({});
    const p = t.adapter.send(sessionId, { text: 'x', mode: 'read' }, () => {});
    await waitFor(() => t.calls('session/prompt').length === 1);
    await new Promise(r => setTimeout(r, 100));
    t.adapter.cancel(sessionId);
    const r = await p;
    assert.equal(r.status, 'cancelled');
    assert.deepEqual(t.calls('session/cancel')[0].params, { sessionId });
  } finally { await t.adapter.close(); }
});

test('stopReason이 end_turn이 아니면 failed와 이유', async () => {
  for (const [mode, re] of [['refusal', /거절/], ['maxtokens', /길이 한도/]]) {
    const t = setup({ FAKE_ACP_MODE: mode });
    try {
      const { sessionId } = await t.adapter.open({});
      const r = await t.adapter.send(sessionId, { text: 'x', mode: 'read' }, () => {});
      assert.equal(r.status, 'failed');
      assert.match(r.error, re);
    } finally { await t.adapter.close(); }
  }
});

test('로그인이 필요하면 not-logged-in, 설치 안 됐으면 not-installed', async () => {
  const t = setup({ FAKE_ACP_MODE: 'auth' });
  await assert.rejects(() => t.adapter.open({}), e => e.code === 'not-logged-in');
  await t.adapter.close();
  const ok = setup();
  assert.equal((await ok.adapter.health()).state, 'ok');
  await ok.adapter.close();
  const none = createHermes({ outDir: os.tmpdir(), command: path.join(os.tmpdir(), 'no-such-hermes-xyz') });
  assert.equal((await none.health()).state, 'not-installed');
  await assert.rejects(() => none.open({}), e => e.code === 'not-installed');
});

test('연결을 닫으면 진행 중인 턴은 오류로 끝난다', async () => {
  const t = setup({ FAKE_ACP_MODE: 'slow' });
  const { sessionId } = await t.adapter.open({});
  const settled = t.adapter.send(sessionId, { text: 'x', mode: 'read' }, () => {}).then(() => null, e => e);
  await waitFor(() => t.calls('session/prompt').length === 1);
  await t.adapter.close();
  const err = await settled;
  assert.ok(err && /닫았어요|종료/.test(err.message), String(err));
});

test('resolveHermes: 강제 경로와 PATH 탐색', () => {
  assert.deepEqual(resolveHermes({ HUNCHTRAIL_HERMES: 'C:/x/hermes.exe' }), { command: 'C:/x/hermes.exe', args: ['acp'] });
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hunchtrail-hpath-'));
  assert.equal(resolveHermes({ PATH: d }), null);
  const n = process.platform === 'win32' ? 'hermes.exe' : 'hermes';
  fs.writeFileSync(path.join(d, n), '');
  assert.deepEqual(resolveHermes({ PATH: d }), { command: path.join(d, n), args: ['acp'] });
});
