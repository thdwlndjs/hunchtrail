#!/usr/bin/env node
'use strict';
// 사용: npx hunchtrail [--dir <프로젝트 폴더>] [--port <번호>] [--no-open]
const { spawn } = require('child_process');
const path = require('path');
const { start, StoreError } = require('../server');

function parseArgs(argv) {
  const o = { open: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--no-open') o.open = false;
    else if (a === '--dev') o.dev = true;
    else if (a === '--dir') o.dir = argv[++i];
    else if (a === '--port') o.port = Number(argv[++i]);
    else if (a === '-h' || a === '--help') o.help = true;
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

(async () => {
  const a = parseArgs(process.argv.slice(2));
  if (a.help) { console.log('hunchtrail [--dir <폴더>] [--port <번호>] [--no-open] [--dev]\n  --dev  개발용 mock 엔진을 쓴다 (팀원용 실행에서는 쓰지 않는다)'); return; }
  const dev = !!a.dev || process.env.HUNCHTRAIL_DEV === '1';
  if (a.port != null && !(a.port > 0 && a.port < 65536)) { console.error('--port는 1~65535 사이여야 해요'); process.exit(2); }
  const dir = path.resolve(a.dir || process.cwd());
  let srv;
  try { srv = await start({ dir, port: a.port, dev, engine: dev ? (process.env.HUNCHTRAIL_ENGINE || 'mock') : undefined }); }
  catch (e) {
    if (e instanceof StoreError) { console.error('\n' + e.message + '\n'); process.exit(1); }
    throw e;
  }
  console.log(`hunchtrail · ${srv.url}`);
  console.log(`프로젝트 폴더: ${dir}  (상태는 .hunchtrail/ 에 저장돼요)`);
  if (srv.missingPrompts.length) console.warn('\n경고: 프롬프트 파일이 없거나 비어 있어요. 엔진 요청은 이 파일들이 있어야 실행돼요:\n  ' + srv.missingPrompts.join('\n  ') + '\n');
  if (a.open) openBrowser(srv.url);
  const bye = async () => { try { await srv.close(); } finally { process.exit(0); } };
  process.on('SIGINT', bye); process.on('SIGTERM', bye);
})().catch(e => { console.error(e); process.exit(1); });
