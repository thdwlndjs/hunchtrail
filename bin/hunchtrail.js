#!/usr/bin/env node
'use strict';
/*
 * hunchtrail [옵션]            서버를 띄우고 브라우저를 연다 (지금 폴더가 프로젝트)
 * hunchtrail install-skill     에이전트(Claude Code · Codex · 헤르메스)에 hunchtrail 스킬을 설치한다
 *
 * 옵션
 *   --dir <폴더>      프로젝트 폴더 (기본: 지금 폴더)
 *   --port <번호>     포트 (기본: 4177부터 빈 곳)
 *   --engine <id>     엔진을 정한다: codex | hermes | claude (스킬이 부른 에이전트로 자동 선택할 때 쓴다)
 *   --detach          서버를 따로 띄워 두고 바로 돌아온다. 이미 떠 있으면 그 주소를 알려 준다
 *   --stop            이 폴더에서 떠 있는 서버를 끈다
 *   --no-open         브라우저를 열지 않는다 (HUNCHTRAIL_NO_OPEN=1 도 같다)
 *   --dev             개발용 mock 엔진을 쓴다 (팀원용 실행에서는 쓰지 않는다)
 *   --version, -h
 */
const { spawn } = require('child_process');
const path = require('path');
const pkg = require('../package.json');
const launcher = require('../server/launcher');

const ENGINE_IDS = ['codex', 'hermes', 'claude'];

function parseArgs(argv) {
  const o = { open: process.env.HUNCHTRAIL_NO_OPEN !== '1', rest: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--no-open') o.open = false;
    else if (a === '--dev') o.dev = true;
    else if (a === '--detach') o.detach = true;
    else if (a === '--stop') o.stop = true;
    else if (a === '--dir') o.dir = argv[++i];
    else if (a === '--port') o.port = Number(argv[++i]);
    else if (a === '--engine') o.engine = argv[++i];
    else if (a === '--agent') o.agent = argv[++i];
    else if (a === '--home') o.home = argv[++i];
    else if (a === '--version' || a === '-v') o.version = true;
    else if (a === '-h' || a === '--help') o.help = true;
    else if (!a.startsWith('-')) o.rest.push(a);
    else { console.error('알 수 없는 옵션: ' + a); process.exit(2); }
  }
  return o;
}

function openBrowser(url) {
  try {
    const cmd = process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
    spawn(cmd[0], cmd[1], { stdio: 'ignore', detached: true, windowsVerbatimArguments: process.platform === 'win32' }).on('error', () => {}).unref();
  } catch (_) { /* 브라우저를 못 열어도 주소는 출력했다 */ }
}

function usage() {
  const lines = require('fs').readFileSync(__filename, 'utf8').split('\n');
  const end = lines.findIndex((l, i) => i > 3 && l.trim() === '*/');
  console.log(lines.slice(3, end).map(l => l.replace(/^ ?\* ?/, '')).join('\n'));
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  if (a.version) { console.log(pkg.version); return; }
  if (a.help) { usage(); return; }

  if (a.rest[0] === 'install-skill') {
    const agent = a.agent || a.rest[1] || 'all';
    let res;
    try { res = launcher.installSkill(agent, { home: a.home }); } catch (e) { console.error(e.message); process.exit(2); }
    if (!res.length) { console.log('설치할 에이전트를 찾지 못했어요. Claude Code·Codex·헤르메스를 한 번이라도 실행한 PC에서 다시 하거나 --agent claude|codex|hermes 로 골라 주세요.'); process.exit(1); }
    for (const r of res) console.log(`${r.agent}: ${r.changed ? '설치했어요' : '이미 최신이에요'} → ${r.dir}   (부르는 법: ${r.call})`);
    console.log('\n에이전트를 다시 시작하면 스킬 목록에 나와요 (이미 켜 둔 세션은 목록을 새로 읽지 않을 수 있어요).');
    return;
  }
  if (a.rest.length) { console.error('알 수 없는 명령: ' + a.rest[0]); process.exit(2); }

  if (a.port != null && !(a.port > 0 && a.port < 65536)) { console.error('--port는 1~65535 사이여야 해요'); process.exit(2); }
  if (a.engine && !(ENGINE_IDS.includes(a.engine) || (a.dev && a.engine === 'mock'))) { console.error(`--engine은 ${ENGINE_IDS.join(' | ')} 중 하나여야 해요`); process.exit(2); }
  const dir = path.resolve(a.dir || process.cwd());

  if (a.stop) {
    const r = await launcher.stop(dir);
    console.log(r.stopped ? `서버를 껐어요 (${r.info.url})` : '이 폴더에서 떠 있는 서버가 없어요');
    return;
  }

  if (a.detach) {
    const running = await launcher.isRunning(dir);
    if (running && (!a.engine || running.engine === a.engine)) {
      console.log(`이미 실행 중이에요 · ${running.url}  (엔진: ${running.engine || '아직 안 골랐어요'})`);
      if (a.open) openBrowser(running.url);
      return;
    }
    if (running) { await launcher.stop(dir); console.log(`엔진을 ${running.engine || '-'} → ${a.engine}로 바꾸려고 서버를 다시 띄워요`); }
    const child = ['--dir', dir];
    if (a.port) child.push('--port', String(a.port));
    if (a.engine) child.push('--engine', a.engine);
    if (a.dev) child.push('--dev');
    child.push('--no-open');
    let r;
    try { r = await launcher.detach(dir, __filename, child); } catch (e) { console.error(e.message); process.exit(1); }
    console.log(`hunchtrail · ${r.info.url}`);
    console.log(`프로젝트 폴더: ${dir}  (엔진: ${r.info.engine || '화면에서 고르세요'})`);
    console.log('끄려면: hunchtrail --stop');
    if (a.open) openBrowser(r.info.url);
    return;
  }

  // 앞에 띄우는 기본 실행
  const { start, StoreError } = require('../server');
  const dev = !!a.dev || process.env.HUNCHTRAIL_DEV === '1';
  let srv;
  const running = await launcher.isRunning(dir);
  if (running) { console.error(`이 폴더에서 이미 서버가 떠 있어요 · ${running.url}\n끄려면: hunchtrail --stop`); if (a.open) openBrowser(running.url); process.exit(1); }
  const bye = async () => { try { await srv.close(); } finally { process.exit(0); } };
  try {
    srv = await start({ dir, port: a.port, dev, forceEngine: a.engine || undefined, engine: dev ? (process.env.HUNCHTRAIL_ENGINE || 'mock') : undefined, onShutdown: () => bye() });
  } catch (e) {
    if (e instanceof StoreError) { console.error('\n' + e.message + '\n'); process.exit(1); }
    throw e;
  }
  console.log(`hunchtrail · ${srv.url}`);
  console.log(`프로젝트 폴더: ${dir}  (상태는 .hunchtrail/ 에 저장돼요)`);
  if (srv.missingPrompts.length) console.warn('\n경고: 프롬프트 파일이 없거나 비어 있어요. 엔진 요청은 이 파일들이 있어야 실행돼요:\n  ' + srv.missingPrompts.join('\n  ') + '\n');
  if (a.open) openBrowser(srv.url);
  process.on('SIGINT', bye); process.on('SIGTERM', bye);
}

main().catch(e => { console.error(e); process.exit(1); });
