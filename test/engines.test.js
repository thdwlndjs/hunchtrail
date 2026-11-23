'use strict';
/*
 * Claude 어댑터(가짜 SDK) · 엔진 선택 · 로그와 진단 · 헤르메스/Claude + 서버.
 * 가짜 SDK는 query()가 정해진 메시지를 흘려 주는 것이다. 실제 모델 동작은 따로 실제 호출로 확인했다 (README/보고 참고).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createClaude, bashAllowed } = require('../server/engines/claude');
const { redact, redactString, maskSecrets } = require('../server/logger');
const { OPS_SCHEMA } = require('../server/ops');
const { boot, tmpDir, waitFor } = require('./helpers');

const FAKE_CODEX = path.join(__dirname, 'fixtures', 'fake-codex.js');
const FAKE_ACP = path.join(__dirname, 'fixtures', 'fake-acp.js');
const EMPTY_OPS = { reply: 'ok', create: [], revise: [], brief: null, suggest: null };

/* ---------- 가짜 SDK ---------- */
function fakeSdk(script, known) {
  const calls = [];
  const sessions = new Set(known || []);
  return {
    calls,
    query(params) {
      calls.push(params);
      const n = calls.length;
      return (async function* gen() {
        for (const m of await script(n, params)) { if (m instanceof Error) throw m; yield m; }
      })();
    },
    async getSessionInfo(id) { return sessions.has(id) ? { sessionId: id } : undefined; },
  };
}
const initMsg = sid => ({ type: 'system', subtype: 'init', session_id: sid, model: 'fake-model', tools: ['Read'], apiKeySource: 'none' });
const resultOk = so => ({ type: 'result', subtype: 'success', is_error: false, result: '', structured_output: so, num_turns: 1, duration_ms: 5, total_cost_usd: 0.01, permission_denials: [] });
const toolUse = (name, input) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } });

function claudeSetup(script, extra) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hunchtrail-claude-'));
  const hDir = path.join(dir, '.hunchtrail'), outDir = path.join(hDir, 'out');
  fs.mkdirSync(outDir, { recursive: true });
  const sdk = fakeSdk(script || (() => [initMsg('s'), resultOk(EMPTY_OPS)]));
  const inside = (b, p) => { const r = path.relative(b, path.resolve(p)); return !r.startsWith('..') && !path.isAbsolute(r); };
  const adapter = createClaude(Object.assign({ outDir, sdk, canAccess: (p, m) => (m === 'write' ? inside(outDir, p) : inside(hDir, p)), env: { ANTHROPIC_API_KEY: 'x' } }, extra || {}));
  return { dir, hDir, outDir, sdk, adapter };
}

test('Claude: 새 세션은 sessionId로, 이어갈 때는 resume으로. 구조화 출력·격리 옵션을 준다', async () => {
  const t = claudeSetup();
  const { sessionId, resumed } = await t.adapter.open({});
  assert.equal(resumed, false);
  assert.match(sessionId, /^[0-9a-f-]{36}$/);
  const r = await t.adapter.send(sessionId, { text: '본문', schema: OPS_SCHEMA, mode: 'read' }, () => {});
  assert.equal(r.status, 'completed');
  assert.deepEqual(JSON.parse(r.finalText), EMPTY_OPS);                       // structured_output → JSON 문자열
  const o1 = t.sdk.calls[0].options;
  assert.equal(t.sdk.calls[0].prompt, '본문');
  assert.equal(o1.sessionId, sessionId); assert.equal(o1.resume, undefined);
  assert.deepEqual(o1.outputFormat, { type: 'json_schema', schema: OPS_SCHEMA });
  assert.deepEqual(o1.settingSources, []);                                      // 사용자 설정·CLAUDE.md·개인 스킬을 읽지 않는다
  assert.equal(o1.cwd, t.outDir);
  assert.equal(o1.permissionMode, 'default');
  assert.equal(o1.allowedTools, undefined);                                     // 자동 허용 목록 없이 canUseTool이 판정한다
  await t.adapter.send(sessionId, { text: '둘째', mode: 'read' }, () => {});
  const o2 = t.sdk.calls[1].options;
  assert.equal(o2.resume, sessionId); assert.equal(o2.sessionId, undefined);
  assert.equal(o2.outputFormat, undefined);                                      // 스키마가 없으면 안 준다
  const again = await t.adapter.open({ resumeId: sessionId });
  assert.deepEqual(again, { sessionId, resumed: true });
});

test('Claude: 도구 목록은 모드로 갈린다. read는 쓰기·실행 도구가 아예 없다', async () => {
  const t = claudeSetup();
  const { sessionId } = await t.adapter.open({});
  await t.adapter.send(sessionId, { text: 'x', mode: 'read' }, () => {});
  await t.adapter.send(sessionId, { text: 'x', mode: 'write' }, () => {});
  assert.deepEqual(t.sdk.calls[0].options.tools, ['WebSearch', 'WebFetch', 'Read', 'Grep', 'Glob']);
  assert.deepEqual(t.sdk.calls[1].options.tools, ['WebSearch', 'WebFetch', 'Read', 'Grep', 'Glob', 'Write', 'Edit', 'Bash']);
});

test('Claude canUseTool: 읽기는 .hunchtrail 안만, 쓰기는 write 모드의 out/ 안만', async () => {
  const t = claudeSetup();
  const { sessionId } = await t.adapter.open({});
  const events = [];
  await t.adapter.send(sessionId, { text: 'x', mode: 'read' }, e => events.push(e));
  const rd = t.sdk.calls[0].options.canUseTool;
  const ok = async (f, n, i) => (await f(n, i, {})).behavior === 'allow';
  assert.equal(await ok(rd, 'WebSearch', { query: 'q' }), true);
  assert.equal(await ok(rd, 'WebFetch', { url: 'https://example.com' }), true);
  assert.equal(await ok(rd, 'Read', { file_path: path.join(t.hDir, 'trail.json') }), true);
  assert.equal(await ok(rd, 'Read', { file_path: 'C:/Windows/win.ini' }), false);          // 프로젝트 밖
  assert.equal(await ok(rd, 'Read', { file_path: path.join(t.dir, 'secret.txt') }), false); // .hunchtrail 밖
  assert.equal(await ok(rd, 'Grep', { pattern: 'x' }), true);                               // 경로 없음 = cwd(out)
  assert.equal(await ok(rd, 'Grep', { pattern: 'x', path: t.dir }), false);
  assert.equal(await ok(rd, 'Glob', { pattern: '*', path: t.hDir }), true);
  assert.equal(await ok(rd, 'Write', { file_path: path.join(t.outDir, 'a.txt') }), false);   // read 모드: 쓰기 없음
  assert.equal(await ok(rd, 'Edit', { file_path: path.join(t.outDir, 'a.txt') }), false);
  assert.equal(await ok(rd, 'Bash', { command: 'echo hi' }), false);
  assert.equal(await ok(rd, 'Task', {}), false);                                             // 모르는 도구
  assert.match((await rd('Read', { file_path: 'C:/x' }, {})).message, /\.hunchtrail/);       // 모델에게 이유를 알려준다
  await t.adapter.send(sessionId, { text: 'x', mode: 'write' }, () => {});
  const wr = t.sdk.calls[1].options.canUseTool;
  assert.equal(await ok(wr, 'Write', { file_path: path.join(t.outDir, 'deck.pptx') }), true);
  assert.equal(await ok(wr, 'Write', { file_path: path.join(t.hDir, 'trail.json') }), false); // 상태 파일은 안 된다
  assert.equal(await ok(wr, 'Edit', { file_path: path.join(t.dir, 'elsewhere.txt') }), false);
  assert.equal(await ok(wr, 'Bash', { command: 'python build.py' }), true);
  assert.equal(await ok(wr, 'Bash', { command: 'pip install python-pptx' }), false);
  assert.equal(await ok(wr, 'Bash', { command: 'cat ../trail.json' }), false);
  assert.equal(await ok(wr, 'Read', { file_path: path.join(t.hDir, 'trail.json') }), true);   // write 모드에서도 읽기는 .hunchtrail 안만
  assert.ok(events.every(e => e.kind), 'canUseTool 판정이 이벤트로도 흐른다');
});

test('Claude Bash 어림 규칙: out/ 안의 작업만 통과', () => {
  const out = 'C:/x/.hunchtrail/out';
  const B = String.fromCharCode(92);
  const yes = ['python -I build_pptx.py && ls', 'node make.js', 'ls -la .', 'echo hi > deck.txt', 'python -I -c "import zipfile; print(1)"', 'cd C:/x/.hunchtrail/out && python a.py'];
  const no = ['ls ..', 'ls ../trail.json', 'cat ~/.ssh/id_rsa', 'cat $HOME/x', 'type %USERPROFILE%' + B + 'a', 'pip install x', 'curl https://x', 'rm -rf out', 'python a.py ..' + B + 'x', 'python -c "open(' + "'C:/other/a'" + ')"', 'Remove-Item deck.txt', 'git push', 'npm install -g x'];
  for (const c of yes) assert.equal(bashAllowed(c, out).ok, true, c);
  for (const c of no) assert.equal(bashAllowed(c, out).ok, false, c);
});

test('Claude: 진행 이벤트(검색·도구)와 실패 결과를 옮긴다', async () => {
  const t = claudeSetup(n => (n === 1
    ? [initMsg('s'), toolUse('WebSearch', { query: '의류관리기 시장' }), toolUse('WebFetch', { url: 'https://a.example' }), toolUse('Read', { file_path: 'trail.json' }), toolUse('StructuredOutput', {}), resultOk(EMPTY_OPS)]
    : n === 2 ? [initMsg('s'), { type: 'result', subtype: 'error_max_structured_output_retries', is_error: true, result: '' }]
      : n === 3 ? [initMsg('s'), { type: 'result', subtype: 'error_max_turns', is_error: true, result: '' }]
        : [initMsg('s'), { type: 'result', subtype: 'success', is_error: true, result: 'Claude usage limit reached. Try again later.' }]));
  const { sessionId } = await t.adapter.open({});
  const ev = [];
  const r1 = await t.adapter.send(sessionId, { text: 'x', schema: OPS_SCHEMA, mode: 'read' }, e => ev.push(e));
  assert.equal(r1.status, 'completed');
  assert.ok(ev.some(e => e.kind === 'search' && /웹 검색 · 의류관리기 시장/.test(e.text)));
  assert.ok(ev.some(e => e.kind === 'search' && /가져오기 · https:\/\/a\.example/.test(e.text)));
  assert.ok(ev.some(e => e.kind === 'tool' && /읽기 · trail\.json/.test(e.text)));
  assert.ok(!ev.some(e => /StructuredOutput/.test(e.text)));
  const r2 = await t.adapter.send(sessionId, { text: 'x', schema: OPS_SCHEMA, mode: 'read' }, () => {});
  assert.equal(r2.status, 'failed'); assert.match(r2.error, /JSON 스키마/);
  const r3 = await t.adapter.send(sessionId, { text: 'x', mode: 'read' }, () => {});
  assert.equal(r3.status, 'failed'); assert.match(r3.error, /턴 횟수/);
  const r4 = await t.adapter.send(sessionId, { text: 'x', mode: 'read' }, () => {});
  assert.equal(r4.status, 'failed'); assert.equal(r4.code, 'usageLimitExceeded');
});

test('Claude: SDK가 스키마 재시도를 다 써도 마지막 응답은 그대로 서버에 넘기고, 읽을 수 있는지는 서버가 판단한다', async () => {
  const ops = { reply: '조사했어요', create: [{ ref: 0, kind: 'evidence', parent: 's', parentRef: null, title: '지형 근거', fields: { main: 'm', stance: 'supports' } }], revise: [], brief: null, suggest: null };
  const t = claudeSetup(n => (n === 1
    ? [initMsg('s'), toolUse('StructuredOutput', { reply: 'x', create: 'not-an-array' }), toolUse('StructuredOutput', ops), { type: 'result', subtype: 'error_max_structured_output_retries', is_error: true, result: '' }]
    : [initMsg('s'), { type: 'result', subtype: 'error_max_structured_output_retries', is_error: true, result: '' }]));
  const { sessionId } = await t.adapter.open({});
  const r = await t.adapter.send(sessionId, { text: 'x', schema: OPS_SCHEMA, mode: 'read' }, () => {});
  assert.equal(r.status, 'completed');                                       // 마지막 응답으로 이어간다 (판단은 서버가)
  assert.deepEqual(JSON.parse(r.finalText), ops);
  assert.match(r.note, /다시 확인/);
  const r2 = await t.adapter.send(sessionId, { text: 'x', schema: OPS_SCHEMA, mode: 'read' }, () => {});
  assert.equal(r2.status, 'failed');                                         // 건질 응답이 아예 없으면 그대로 실패
  assert.match(r2.error, /JSON 스키마/);
});

test('Claude: 모델이 낸 JSON이 깨져 있으면(__unparsedToolInput) 원문을 그대로 넘기고, 서버는 고쳐 읽지 않는다', async () => {
  const good = { ref: 0, kind: 'evidence', parent: 's', parentRef: null, title: '온전한 근거', fields: { main: 'm', stance: 'supports' } };
  const broken = '{"reply":"조사","create":[' + JSON.stringify(good) + ',{"ref":1,"kind":"evidence","parent":"s","title":"잘린 근거","fields":{"main":"끝이 안 닫';
  for (const unparsed of [broken, { raw: broken, len: broken.length }]) {          // SDK는 글 그대로 또는 { raw, len } 모양으로 담는다 (실제 실행에서 확인)
    const t = claudeSetup(() => [initMsg('s'), toolUse('StructuredOutput', { __unparsedToolInput: unparsed }), { type: 'result', subtype: 'error_max_structured_output_retries', is_error: true, result: '' }]);
    const { sessionId } = await t.adapter.open({});
    const r = await t.adapter.send(sessionId, { text: 'x', schema: OPS_SCHEMA, mode: 'read' }, () => {});
    assert.equal(r.status, 'completed'); assert.equal(r.finalText, broken); assert.match(r.note, /다시 확인/);
    assert.equal(t.sdk.calls[0].options.maxBudgetUsd, undefined);               // 상한은 명시했을 때만 (하드 상한이 아니라서 기본으로 걸지 않는다)
    const p = require('../server/ops').parseOps(r.finalText);
    assert.equal(p.ok, false); assert.equal(p.kind, 'json'); assert.equal(p.ops, undefined); assert.equal(p.repaired, undefined);   // 앞의 온전한 항목도 건지지 않는다
  }
});

test('parseOps: 문법이 깨진 JSON은 어떻게 깨졌든 고쳐 읽지 않는다 (앞부분 건지기·괄호 맞추기 없음)', () => {
  const ops = require('../server/ops');
  assert.equal(ops.recoverJson, undefined);                                      // 복구 함수 자체가 없다
  const item = n => ({ ref: n, kind: 'evidence', parent: 's', title: '근거 ' + n + ' {괄호} [대괄호] "따옴표"', fields: { main: 'm', stance: 'supports' } });
  const full = JSON.stringify({ reply: '답', create: [item(0), item(1), item(2)], revise: [], brief: null, suggest: null });
  assert.equal(ops.parseOps(full).ok, true);                                     // 멀쩡하면 그대로
  for (const cut of [full.length - 40, Math.floor(full.length * 0.7), Math.floor(full.length * 0.45), 10]) {
    const p = ops.parseOps(full.slice(0, cut));
    assert.equal(p.ok, false, 'cut ' + cut); assert.equal(p.kind, 'json'); assert.equal(p.ops, undefined); assert.equal(p.repaired, undefined);
  }
  const at = full.lastIndexOf('"main":"m"');
  assert.equal(ops.parseOps(full.slice(0, at) + '"main":"m \\" 깨짐 ' + full.slice(at + 10)).kind, 'json');
  assert.equal(ops.parseOps(full.replace('"create":[', '"create":[{"ref":9},')).kind === 'json', false);   // 문법은 맞고 스키마만 틀린 것과 구분된다
  assert.equal(ops.parseOps('쓸 수 있는 JSON이 전혀 없는 글').kind, 'json');
  assert.equal(ops.parseOps('설명 {"reply":"x","create":[],"revise":[],"brief":null,"suggest":null} 설명').ok, false);   // 첫 { ~ 마지막 } 잘라 읽기는 하지 않는다
  assert.equal(ops.parseOps('설명\n```json\n{"reply":"x","create":[],"revise":[],"brief":null,"suggest":null}\n```\n끝').ok, true);   // 코드 블록 안의 글은 그대로 읽는다
});

test('Claude: 스키마가 없으면 최종 텍스트를 돌려준다', async () => {
  const t = claudeSetup(() => [initMsg('s'), { type: 'result', subtype: 'success', is_error: false, result: '```json\n{"reply":"a"}\n```' }]);
  const { sessionId } = await t.adapter.open({});
  const r = await t.adapter.send(sessionId, { text: 'x', mode: 'read' }, () => {});
  assert.equal(r.finalText, '```json\n{"reply":"a"}\n```');
});

test('Claude: 취소는 abort로 cancelled, 로그인 오류는 not-logged-in', async () => {
  const t = claudeSetup(async (n, params) => {
    if (n === 1) {
      await new Promise(res => params.options.abortController.signal.addEventListener('abort', res));
      return [Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })];
    }
    return [Object.assign(new Error('Invalid API key · Please run /login'), {})];
  });
  const { sessionId } = await t.adapter.open({});
  const p = t.adapter.send(sessionId, { text: 'x', mode: 'read' }, () => {});
  await waitFor(() => t.sdk.calls.length === 1);
  t.adapter.cancel(sessionId);
  assert.equal((await p).status, 'cancelled');
  await assert.rejects(() => t.adapter.send(sessionId, { text: 'x', mode: 'read' }, () => {}), e => e.code === 'not-logged-in');
});

test('Claude: 세션 파일이 있으면 이어받고 없으면 새 세션. health는 API 키 또는 claude auth status', async () => {
  const known = '11111111-1111-4111-8111-111111111111';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hunchtrail-claude-'));
  const sdk = fakeSdk(() => [], [known]);
  const a = createClaude({ outDir: dir, sdk, canAccess: () => false, env: {} });
  assert.deepEqual(await a.open({ resumeId: known }), { sessionId: known, resumed: true });
  const fresh = await a.open({ resumeId: '22222222-2222-4222-8222-222222222222' });
  assert.equal(fresh.resumed, false);
  const script = path.join(dir, 'auth.js');
  fs.writeFileSync(script, 'console.log(JSON.stringify({loggedIn:process.argv[2]!=="out",authMethod:"claude.ai"}))');
  const ok = createClaude({ outDir: dir, sdk, claudePath: process.execPath, claudeArgs: [script, 'in'], env: {} });
  assert.match((await ok.health()).text, /Claude 계정/);
  const no = createClaude({ outDir: dir, sdk, claudePath: process.execPath, claudeArgs: [script, 'out'], env: {} });
  assert.equal((await no.health()).state, 'not-logged-in');
  assert.equal((await createClaude({ outDir: dir, sdk, env: { ANTHROPIC_API_KEY: 'sk-test' } }).health()).text, '연결됨 · API 키');
});

/* ---------- 로그 마스킹 ---------- */

test('로그 마스킹: 키·토큰·이메일·비밀 필드를 가리고 긴 문자열은 자른다', () => {
  const secrets = ['sk-ant-abcdefghij1234567890', 'Bearer abcdefgh12345678', 'ghp_abcdefghijklmnop1234', 'me@example.com'];
  const s = redactString(`키 ${secrets[0]} 헤더 ${secrets[1]} 깃 ${secrets[2]} 메일 ${secrets[3]}`);
  for (const x of secrets) assert.ok(!s.includes(x), x);
  const o = redact({ apiKey: 'abc', Authorization: 'Bearer zzzzzzzzzzzz', nested: { access_token: 'tok', ok: '안녕' }, list: ['sk-abcdefghijklmnop'], long: 'x'.repeat(1000) });
  assert.equal(o.apiKey, '[redacted]'); assert.equal(o.Authorization, '[redacted]'); assert.equal(o.nested.access_token, '[redacted]');
  assert.equal(o.nested.ok, '안녕'); assert.equal(o.list[0], '[key]');
  assert.ok(o.long.length < 300 && /\+\d+자/.test(o.long));
  assert.ok(!maskSecrets('password: hunter2hunter2').includes('hunter2hunter2'));
});

/* ---------- 엔진 선택 (팀원용 실행: mock 없음) ---------- */

function realEngines(extra) {
  const logs = path.join(os.tmpdir(), 'ht-eng-' + Math.random().toString(36).slice(2));
  fs.mkdirSync(logs);
  return Object.assign({
    dev: false, healthCheck: true,
    codex: { command: process.execPath, args: [FAKE_CODEX], env: { FAKE_CODEX_LOG: path.join(logs, 'codex.log'), FAKE_CODEX_REPLY: JSON.stringify(EMPTY_OPS) } },
    hermes: { command: process.execPath, args: [FAKE_ACP], env: { FAKE_ACP_LOG: path.join(logs, 'acp.log'), FAKE_ACP_REPLY: JSON.stringify(EMPTY_OPS) } },
    claude: { sdk: fakeSdk(() => [initMsg('s'), resultOk(EMPTY_OPS)]), env: { ANTHROPIC_API_KEY: 'test' } },
  }, extra || {});
}

test('엔진 선택: 팀원용 실행은 엔진을 고르기 전까지 요청을 받지 않고, mock은 보이지 않는다', async () => {
  const t = await boot(undefined, realEngines({ empty: true }));
  try {
    const st = (await t.get('/api/state')).json;
    assert.equal(st.engine.id, null);
    assert.deepEqual(st.engine.available.sort(), ['claude', 'codex', 'hermes']);
    assert.equal(st.engine.dev, false);
    assert.ok(!('mock' in st.engine.table));
    // 세 엔진 상태가 한꺼번에 확인된다
    const healths = (await waitFor(async () => { const e = (await t.get('/api/state')).json.engine; return ['codex', 'hermes', 'claude'].every(k => e.healths[k] && e.healths[k].state === 'ok') ? e : null; })).healths;
    assert.match(healths.codex.text, /연결됨/); assert.match(healths.claude.text, /API 키/);
    // 고르기 전에는 요청 거절, 개발용 엔진은 고를 수 없다
    const r = await t.post('/api/intents', { type: 'free', target: 's', text: 'x' });
    assert.equal(r.status, 400); assert.match(r.json.error, /먼저 엔진을 골라주세요|먼저 직감/);
    assert.equal((await t.post('/api/session', { engine: 'mock' })).status, 400);
    assert.equal((await t.post('/api/session', { engine: '없는엔진' })).status, 400);
    // 고른다 → 저장된다
    assert.equal((await t.post('/api/session', { engine: 'claude' })).status, 200);
    assert.equal((await t.get('/api/state')).json.engine.id, 'claude');
    await t.srv.app.store.flush();
    assert.equal(JSON.parse(fs.readFileSync(path.join(t.dir, '.hunchtrail', 'session.json'), 'utf8')).engine, 'claude');
    // 첫 선택은 "바꿈"이 아니라서 대화에 연결 메모가 붙지 않는다
    assert.ok(!(await t.get('/api/state')).json.chat.thread.some(m => m.kind === 'note' && /연결 ·/.test(m.text)));
  } finally { await t.srv.close(); }
});

test('엔진 선택: 고른 엔진은 재시작 후에도 남고, 저장된 mock은 팀원용 실행에서 다시 고르게 한다', async () => {
  const dir = tmpDir();
  let t = await boot(dir, realEngines({ empty: true }));
  await t.post('/api/session', { engine: 'hermes' });
  await t.srv.close();
  t = await boot(dir, realEngines({ empty: true }));
  assert.equal((await t.get('/api/state')).json.engine.id, 'hermes');
  await t.srv.close();
  // 개발용으로 쓰던 폴더(session.json에 mock)를 팀원용으로 열면
  const d2 = tmpDir();
  fs.mkdirSync(path.join(d2, '.hunchtrail'));
  fs.writeFileSync(path.join(d2, '.hunchtrail', 'session.json'), JSON.stringify({ engine: 'mock', sessionId: 'mock-1', fresh: false, n: 3 }));
  t = await boot(d2, realEngines({ empty: true }));
  try { assert.equal((await t.get('/api/state')).json.engine.id, null); } finally { await t.srv.close(); }
});

test('개발용 실행(dev)에서는 mock이 보이고 기본 엔진이다', async () => {
  const t = await boot(undefined, { empty: true });
  try {
    const e = (await t.get('/api/state')).json.engine;
    assert.equal(e.id, 'mock'); assert.equal(e.dev, true); assert.ok('mock' in e.table);
  } finally { await t.srv.close(); }
});

test('엔진 선택: 설치 안 된 엔진은 상태에 이유가 뜨고, 다시 확인할 수 있다', async () => {
  const t = await boot(undefined, realEngines({ empty: true, hermes: { command: path.join(os.tmpdir(), 'no-such-hermes-zzz') } }));
  try {
    const e = (await waitFor(async () => { const x = (await t.get('/api/state')).json.engine; return x.healths.hermes && x.healths.hermes.state !== 'checking' && x.healths.codex && x.healths.codex.state === 'ok' ? x : null; }));
    assert.equal(e.healths.hermes.state, 'not-installed');
    assert.match(e.healths.hermes.text, /설치 안 됨/);
    assert.equal((await t.post('/api/engine/health', {})).status, 200);
  } finally { await t.srv.close(); }
});

/* ---------- 헤르메스 · Claude + 서버 ---------- */

const done = async (t, id) => waitFor(async () => { const i = (await t.get('/api/state')).json.chat.intents.find(x => x.id === id); return i && !['queued', 'running'].includes(i.status) ? i : null; });

test('서버 + 헤르메스: 출력 스키마 없이 코드 블록 JSON을 읽어 제안을 반영한다', async () => {
  const ops = { reply: '찾았어요', create: [{ ref: 0, kind: 'question', parent: 'h1', title: '헤르메스 검증', fields: { main: 'm' } }], revise: [], brief: null, suggest: null };
  const logFile = path.join(os.tmpdir(), 'ht-acp-' + Math.random().toString(36).slice(2) + '.log');
  const t = await boot(undefined, realEngines({ hermes: { command: process.execPath, args: [FAKE_ACP], env: { FAKE_ACP_LOG: logFile, FAKE_ACP_SPLIT: '1', FAKE_ACP_REPLY: '결과입니다\n```json\n' + JSON.stringify(ops) + '\n```' } } }));
  try {
    assert.equal((await t.post('/api/session', { engine: 'hermes' })).status, 200);
    const r = await t.post('/api/intents', { type: 'research', target: 'h1' });
    const it = await done(t, r.json.id);
    assert.equal(it.status, 'review', it.error);
    assert.equal(it.agent, 'Hermes');
    assert.ok((await t.get('/api/state')).json.trail.nodes.some(n => n.title === '헤르메스 검증' && n.status === 'draft'));
    const sent = fs.readFileSync(logFile, 'utf8').trim().split('\n').map(l => JSON.parse(l)).find(x => x.method === 'session/prompt').params;
    assert.equal(sent.prompt[0].text, it.payload);
  } finally { await t.srv.close(); }
});

test('서버 + Claude: 제안이 반영되고 PPT 턴만 write 모드다', async () => {
  const sdk = fakeSdk(n => [initMsg('s'), toolUse('WebSearch', { query: 'q' }), resultOk(n === 1 ? { reply: '찾았어요', create: [{ ref: 0, kind: 'question', parent: 'h1', title: 'Claude 검증', fields: { main: 'm' } }], revise: [], brief: null, suggest: null } : EMPTY_OPS)]);
  const t = await boot(undefined, realEngines({ claude: { sdk, env: { ANTHROPIC_API_KEY: 'test' } } }));
  try {
    assert.equal((await t.post('/api/session', { engine: 'claude' })).status, 200);
    const r = await t.post('/api/intents', { type: 'research', target: 'h1' });
    const it = await done(t, r.json.id);
    assert.equal(it.status, 'review', it.error);
    assert.equal(it.agent, 'Claude');
    assert.ok(it.steps.some(s => /웹 검색 · q/.test(s)));
    assert.ok((await t.get('/api/state')).json.trail.nodes.some(n => n.title === 'Claude 검증' && n.status === 'draft'));
    assert.deepEqual(sdk.calls[0].options.tools, ['WebSearch', 'WebFetch', 'Read', 'Grep', 'Glob']);
    assert.equal(sdk.calls[0].prompt, it.payload);
    const r2 = await t.post('/api/intents', { type: 'ppt', target: 's' });
    await done(t, r2.json.id);
    assert.ok(sdk.calls[1].options.tools.includes('Write'));
    assert.equal(sdk.calls[1].options.resume, sdk.calls[0].options.sessionId);    // 같은 세션을 이어간다
    assert.match(sdk.calls[1].prompt, /근거표·Brief 엑셀: .*\.xlsx/);
  } finally { await t.srv.close(); }
});

/* ---------- 로그 · 진단 ---------- */

test('엔진 로그: .hunchtrail/logs에 남고 비밀은 가려지며, 사업 내용은 통째로 남지 않는다. 진단 정보에도 내용이 없다', async () => {
  const secretReply = JSON.stringify({ reply: '키는 sk-ant-abcdefghij1234567890 이고 연락처는 me@example.com, Bearer abcdefgh12345678', create: [], revise: [], brief: null, suggest: null });
  const t = await boot(undefined, realEngines({ codex: { command: process.execPath, args: [FAKE_CODEX], env: { FAKE_CODEX_REPLY: secretReply } } }));
  try {
    assert.equal((await t.post('/api/session', { engine: 'codex' })).status, 200);
    const r = await t.post('/api/intents', { type: 'research', target: 'q2' });
    await done(t, r.json.id);
    await t.srv.app.guardState({ steps: [] });
    const logDir = path.join(t.dir, '.hunchtrail', 'logs');
    const files = fs.readdirSync(logDir).filter(f => /^engine-.*\.log$/.test(f));
    assert.equal(files.length, 1);
    const text = fs.readFileSync(path.join(logDir, files[0]), 'utf8');
    const lines = text.trim().split('\n').map(l => JSON.parse(l));
    assert.ok(lines.some(l => l.engine === 'codex' && l.kind === 'send' && l.data.method === 'turn/start'));
    assert.ok(lines.some(l => l.engine === 'app' && l.kind === 'intent-end' && l.data.type === 'research'));
    for (const secret of ['sk-ant-abcdefghij1234567890', 'me@example.com', 'abcdefgh12345678']) assert.ok(!text.includes(secret), secret);
    assert.ok(!text.includes('선박관리사 정비 계약 구조'), '요청 본문(노드 내용)이 로그에 통째로 남으면 안 된다');
    const d = (await t.get('/api/diagnostics')).json.text;
    assert.match(d, /HunchTrail 진단 정보/);
    assert.match(d, /엔진: codex/);
    assert.match(d, /codex: ok · 연결됨/);
    assert.match(d, /research (review|done)/);
    assert.match(d, /최근 엔진 로그/);
    for (const secret of ['sk-ant-abcdefghij1234567890', 'me@example.com']) assert.ok(!d.includes(secret), secret);
    for (const content of ['선박관리사', '선원 생활 변화', '원격 정비가']) assert.ok(!d.includes(content), '진단 정보에 사업 내용이 있으면 안 된다: ' + content);
  } finally { await t.srv.close(); }
});

/* ---------- Brief 제안을 통째로 버릴 때 ---------- */

test('Brief 제안을 통째로 버리면 이유가 남고 이전 Brief가 그대로이며, 화면은 "갱신하지 못했어요"로 말한다', async () => {
  const bad = { reply: '정리했어요', create: [], revise: [], suggest: null, brief: { sections: ['a', 'b', 'c'], pitch: 'p' } };
  const sdk = fakeSdk(() => [initMsg('s'), resultOk(bad)]);
  const t = await boot(undefined, realEngines({ claude: { sdk, env: { ANTHROPIC_API_KEY: 'test' } } }));
  try {
    await t.post('/api/session', { engine: 'claude' });
    const before = JSON.stringify((await t.get('/api/state')).json.trail.brief);
    const r = await t.post('/api/intents', { type: 'brief' });
    const it = await done(t, r.json.id);
    assert.equal(it.status, 'done');
    assert.equal(it.rejected.length, 1);
    assert.equal(it.rejected[0].what, 'brief');
    assert.match(it.rejected[0].why, /7개여야 해요 \(받은 개수: 3\)/);
    assert.notEqual(it.out && it.out.kind, 'brief');
    assert.equal(JSON.stringify((await t.get('/api/state')).json.trail.brief), before);
    const html = (await t.get('/')).buf.toString('utf8');
    assert.ok(html.includes('Brief를 갱신하지 못했어요'));                      // "갱신했어요"로 거짓말하지 않는다
    assert.ok(html.includes('제안 ${tot}개는 넣지 못했어요'));                  // 이유 목록은 같은 말풍선에 뜬다
  } finally { await t.srv.close(); }
});

test('Brief 제안: pitch가 없으면 버리고, 7칸+pitch가 맞으면 반영한다', async () => {
  const good = { reply: '', create: [], revise: [], suggest: null, brief: { sections: ['1', '2', '3', '4', '5', '6', '7'], pitch: '피치' } };
  const noPitch = { reply: '', create: [], revise: [], suggest: null, brief: { sections: ['1', '2', '3', '4', '5', '6', '7'] } };
  let n = 0;
  const sdk = fakeSdk(() => [initMsg('s'), resultOk(++n === 1 ? noPitch : good)]);
  const t = await boot(undefined, realEngines({ claude: { sdk, env: { ANTHROPIC_API_KEY: 'test' } } }));
  try {
    await t.post('/api/session', { engine: 'claude' });
    const a = await done(t, (await t.post('/api/intents', { type: 'brief' })).json.id);
    assert.match(a.rejected[0].why, /pitch/);
    const b = await done(t, (await t.post('/api/intents', { type: 'brief' })).json.id);
    assert.equal(b.rejected.length, 0);
    assert.equal(b.out.kind, 'brief');
    const br = (await t.get('/api/state')).json.trail.brief;
    assert.deepEqual(br.s, ['1', '2', '3', '4', '5', '6', '7']); assert.equal(br.pitch, '피치');
  } finally { await t.srv.close(); }
});
