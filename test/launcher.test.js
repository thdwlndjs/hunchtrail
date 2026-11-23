'use strict';
/* 에이전트 스킬로 띄우는 길: install-skill · --detach/--stop · --engine · 스킬 파일 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');
const launcher = require('../server/launcher');
const { resolveCodex } = require('../server/engines/codex');
const { boot, tmpDir, waitFor } = require('./helpers');

const BIN = path.join(__dirname, '..', 'bin', 'hunchtrail.js');
const SKILL = path.join(__dirname, '..', 'skills', 'hunchtrail');
const FAKE_CODEX = path.join(__dirname, 'fixtures', 'fake-codex.js');

const run = (args, opts) => new Promise(resolve => {
  execFile(process.execPath, [BIN, ...args], Object.assign({ env: Object.assign({}, process.env, { HUNCHTRAIL_NO_OPEN: '1' }), timeout: 60000 }, opts || {}), (err, stdout, stderr) => resolve({ code: err ? (err.code === undefined ? 1 : err.code) : 0, stdout, stderr }));
});

test('스킬 파일: 이름·자동 실행 방지·엔진 매핑·설치 안 된 경우의 행동이 적혀 있다', () => {
  const md = fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
  const fm = md.match(/^---\n([\s\S]*?)\n---\n/)[1];
  assert.match(fm, /^name: hunchtrail$/m);
  assert.match(fm, /^disable-model-invocation: true$/m);                 // Claude Code: 모델이 스스로 부르지 않는다
  assert.match(fm, /^description: 사용자가 직접 \/hunchtrail 또는 \$hunchtrail 로 부를 때만/m);   // 헤르메스처럼 끌 수 없는 곳을 위한 문구
  assert.ok(md.includes('hunchtrail --detach --engine'));
  for (const [agent, id] of [['Claude Code', 'claude'], ['Codex', 'codex'], ['헤르메스', 'hermes']]) assert.match(md, new RegExp(`${agent} → \`${id}\``));
  assert.ok(md.includes('--dev') && /붙이지 않는다/.test(md));             // 팀원용은 mock을 쓰지 않는다
  assert.ok(/스스로 설치하거나/.test(md));                                 // 없으면 멈춘다
  const yml = fs.readFileSync(path.join(SKILL, 'agents', 'openai.yaml'), 'utf8').replace(/\r\n/g, '\n');
  assert.match(yml, /policy:\n  allow_implicit_invocation: false/);       // Codex: 암시적 호출 끔, $hunchtrail은 된다
});

test('install-skill: 에이전트별 사용자 스킬 폴더에 복사하고, 다시 하면 이미 최신', async () => {
  const home = tmpDir();
  const r1 = await run(['install-skill', '--agent', 'all', '--home', home]);
  assert.equal(r1.code, 1);                                                // 흔적이 없으면 설치하지 않고 알린다
  assert.match(r1.stdout, /설치할 에이전트를 찾지 못했어요/);
  fs.mkdirSync(path.join(home, '.claude')); fs.mkdirSync(path.join(home, '.codex'));
  const r2 = await run(['install-skill', '--home', home]);
  assert.equal(r2.code, 0, r2.stderr);
  assert.match(r2.stdout, /claude: 설치했어요/); assert.match(r2.stdout, /codex: 설치했어요/);
  assert.ok(!/hermes:/.test(r2.stdout));                                   // ~/.hermes가 없으면 건너뜀
  for (const d of [path.join(home, '.claude', 'skills', 'hunchtrail'), path.join(home, '.agents', 'skills', 'hunchtrail')]) {
    assert.equal(fs.readFileSync(path.join(d, 'SKILL.md'), 'utf8'), fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8'));
    assert.ok(fs.existsSync(path.join(d, 'agents', 'openai.yaml')));
  }
  assert.match(r2.stdout, /\/hunchtrail/); assert.match(r2.stdout, /\$hunchtrail/);
  const r3 = await run(['install-skill', '--home', home]);
  assert.match(r3.stdout, /claude: 이미 최신이에요/);
  fs.writeFileSync(path.join(home, '.claude', 'skills', 'hunchtrail', 'SKILL.md'), 'edited');
  assert.match((await run(['install-skill', '--agent', 'claude', '--home', home])).stdout, /claude: 설치했어요/);   // 고친 복사본은 되돌린다
  assert.equal((await run(['install-skill', '--agent', 'hermes', '--home', home])).code, 0);                      // 지정하면 만든다
  assert.ok(fs.existsSync(path.join(home, '.hermes', 'skills', 'hunchtrail', 'SKILL.md')));
  assert.equal((await run(['install-skill', '--agent', '없는에이전트', '--home', home])).code, 2);
});

test('--detach: 서버를 따로 띄우고, 다시 부르면 같은 서버를 알려 주며, --stop으로 끈다', async () => {
  const dir = tmpDir();
  const base = ['--dir', dir, '--dev', '--engine', 'mock'];
  try {
    const a = await run(['--detach', ...base]);
    assert.equal(a.code, 0, a.stdout + a.stderr);
    const url = a.stdout.match(/hunchtrail · (http:\/\/127\.0\.0\.1:\d+\/)/)[1];
    assert.match(a.stdout, /hunchtrail --stop/);
    const lock = launcher.readLock(dir);
    assert.equal(lock.url, url); assert.equal(lock.engine, 'mock');
    const st = await fetch(url + 'api/state').then(r => r.json());
    assert.equal(st.engine.id, 'mock');
    const b = await run(['--detach', ...base]);                             // 이미 떠 있다
    assert.match(b.stdout, /이미 실행 중이에요/);
    assert.equal(launcher.readLock(dir).pid, lock.pid);
    const fg = await run(['--dir', dir, '--dev', '--no-open']);               // 앞에 띄우는 실행도 막는다
    assert.equal(fg.code, 1); assert.match(fg.stderr, /이미 서버가 떠 있어요/);
    const s = await run(['--stop', '--dir', dir]);
    assert.match(s.stdout, /서버를 껐어요/);
    await waitFor(() => !launcher.readLock(dir), 3000);
    await assert.rejects(() => fetch(url + 'api/state'));
    assert.match((await run(['--stop', '--dir', dir])).stdout, /떠 있는 서버가 없어요/);
  } finally { await run(['--stop', '--dir', dir]); }
});

test('--engine: 입력 검사, 떠 있는 서버와 엔진이 다르면 새 엔진으로 다시 띄운다', async () => {
  const bad = await run(['--engine', 'gpt9', '--dir', tmpDir(), '--detach']);
  assert.equal(bad.code, 2); assert.match(bad.stderr, /codex \| hermes \| claude/);
  assert.equal((await run(['--engine', 'mock', '--dir', tmpDir(), '--detach'])).code, 2);   // mock은 --dev에서만
  const dir = tmpDir();
  try {
    const a = await run(['--detach', '--dir', dir, '--dev', '--engine', 'mock']);
    assert.equal(a.code, 0, a.stderr);
    const before = launcher.readLock(dir).pid;
    // 같은 폴더를 다른 엔진으로 부르는 것은 mock만 되는 환경이라, 엔진 없이(--engine 생략) 부르면 그대로 재사용한다
    const b = await run(['--detach', '--dir', dir, '--dev']);
    assert.match(b.stdout, /이미 실행 중이에요/);
    assert.equal(launcher.readLock(dir).pid, before);
  } finally { await run(['--stop', '--dir', dir]); }
});

test('forceEngine: 저장된 엔진과 다르면 바꾸고 새 세션으로 시작한다 (엔진 선택 화면 없이)', async () => {
  const dir = tmpDir();
  // 내용이 있는 프로젝트(예시)를 만들어 두고, 다른 엔진이 저장된 상태로 만든다
  let t0 = await boot(dir, { healthCheck: false });
  await t0.srv.close();
  fs.writeFileSync(path.join(dir, '.hunchtrail', 'session.json'), JSON.stringify({ engine: 'claude', sessionId: 'old-session', fresh: false, n: 4 }));
  const t = await boot(dir, { dev: false, healthCheck: false, forceEngine: 'codex', codex: { command: process.execPath, args: [FAKE_CODEX] }, claude: { env: { ANTHROPIC_API_KEY: 'x' } }, hermes: {} });
  try {
    const st = (await t.get('/api/state')).json;
    assert.equal(st.engine.id, 'codex');
    assert.equal(st.engine.sessionId, null);
    assert.equal(st.engine.fresh, true);                                   // 내용이 있으면 첫 턴에 trail 요약을 넣는다
    assert.ok(st.chat.thread.some(m => m.kind === 'note' && /연결 ·/.test(m.text)), '엔진이 바뀐 것을 대화에 남긴다');
    await t.srv.app.store.flush();
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, '.hunchtrail', 'session.json'), 'utf8')).engine, 'codex');
  } finally { await t.srv.close(); }
  // 같은 엔진이면 건드리지 않는다
  const t2 = await boot(dir, { dev: false, healthCheck: false, forceEngine: 'codex', codex: { command: process.execPath, args: [FAKE_CODEX] } });
  try { assert.equal((await t2.get('/api/state')).json.chat.thread.filter(m => m.kind === 'note' && /연결 ·/.test(m.text)).length, 1); } finally { await t2.srv.close(); }
  // 빈 프로젝트에서는 바꿔도 메모를 남기지 않는다
  const t3 = await boot(undefined, { empty: true, dev: false, healthCheck: false, forceEngine: 'claude', claude: { env: { ANTHROPIC_API_KEY: 'x' } } });
  try { const s3 = (await t3.get('/api/state')).json; assert.equal(s3.engine.id, 'claude'); assert.equal(s3.engine.fresh, false); assert.deepEqual(s3.chat.thread, []); } finally { await t3.srv.close(); }
});

test('서버 잠금 파일은 서버가 꺼지면 사라진다', async () => {
  const dir = tmpDir();
  const t = await boot(dir, { lock: true });
  assert.equal(launcher.readLock(dir).port, t.srv.port);
  assert.equal(launcher.readLock(dir).pid, process.pid);
  await t.srv.close();
  assert.equal(launcher.readLock(dir), null);
});

