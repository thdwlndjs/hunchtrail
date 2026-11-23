'use strict';
/*
 * 서버를 에이전트의 스킬에서 띄울 수 있게 해 주는 도우미.
 *   .hunchtrail/server.json  { pid, port, url, engine, startedAt }  서버가 켜져 있는 동안만 있다
 *   readLock / isRunning     이미 떠 있는지 (프로세스가 살아 있고 HTTP가 답한다)
 *   detach                   서버를 따로 띄워 두고 바로 돌아온다 (에이전트의 셸이 서버에 묶이지 않게)
 *   stop                     /api/shutdown으로 정상 종료, 안 되면 프로세스 종료
 *   installSkill             skills/hunchtrail을 각 에이전트의 사용자 스킬 폴더에 복사
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const lockFile = dir => path.join(path.resolve(dir), '.hunchtrail', 'server.json');
const sleep = ms => new Promise(r => setTimeout(r, ms));

function readLock(dir) {
  try { const j = JSON.parse(fs.readFileSync(lockFile(dir), 'utf8')); return j && j.pid && j.port ? j : null; } catch (_) { return null; }
}
function writeLock(dir, info) {
  fs.mkdirSync(path.dirname(lockFile(dir)), { recursive: true });
  fs.writeFileSync(lockFile(dir), JSON.stringify(Object.assign({ pid: process.pid, startedAt: new Date().toISOString() }, info), null, 2));
}
function removeLock(dir, onlyIfPid) {
  try {
    const j = readLock(dir);
    if (!onlyIfPid || (j && j.pid === onlyIfPid)) fs.unlinkSync(lockFile(dir));
  } catch (_) { /* 이미 없다 */ }
}
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

function httpCall(port, method, p, timeoutMs) {
  return new Promise(resolve => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method, headers: Object.assign({ Host: `127.0.0.1:${port}` }, method === 'POST' ? { 'Content-Type': 'application/json', 'Content-Length': 2 } : {}) }, res => {
      let n = 0; res.on('data', c => { n += c.length; }); res.on('end', () => resolve({ status: res.statusCode, bytes: n }));
    });
    req.setTimeout(timeoutMs || 2500, () => { req.destroy(); resolve(null); });
    req.on('error', () => resolve(null));
    if (method === 'POST') req.write('{}');
    req.end();
  });
}

// 이 폴더에서 서버가 떠 있으면 그 정보를, 아니면 null (죽은 흔적은 지운다)
async function isRunning(dir) {
  const j = readLock(dir);
  if (!j) return null;
  if (alive(j.pid)) { const r = await httpCall(j.port, 'GET', '/api/state'); if (r && r.status === 200) return j; }
  removeLock(dir);
  return null;
}

async function stop(dir) {
  const j = await isRunning(dir);
  if (!j) return { stopped: false };
  await httpCall(j.port, 'POST', '/api/shutdown', 4000);
  for (let i = 0; i < 40 && alive(j.pid); i++) await sleep(100);
  if (alive(j.pid)) { try { process.kill(j.pid); } catch (_) { /* 이미 끝남 */ } for (let i = 0; i < 20 && alive(j.pid); i++) await sleep(100); }
  removeLock(dir);
  return { stopped: true, info: j };
}

// 서버를 따로 띄운다. args: bin에 넘길 인자(--detach 제외). 반환: { info } 또는 throw(Error: 이유와 로그 끝부분)
async function detach(dir, binPath, args, waitMs) {
  const logDir = path.join(path.resolve(dir), '.hunchtrail', 'logs');
  fs.mkdirSync(logDir, { recursive: true });
  const logPath = path.join(logDir, 'server.log');
  const fd = fs.openSync(logPath, 'a');
  fs.writeSync(fd, `\n--- ${new Date().toISOString()} detach ${args.join(' ')}\n`);
  const cp = spawn(process.execPath, [binPath, ...args], { cwd: path.resolve(dir), detached: true, stdio: ['ignore', fd, fd], windowsHide: true });
  let exited = null;
  cp.on('exit', code => { exited = code; });
  cp.unref();
  const end = Date.now() + (waitMs || 25000);
  while (Date.now() < end) {
    const j = readLock(dir);
    if (j && j.pid === cp.pid && alive(j.pid)) { const r = await httpCall(j.port, 'GET', '/api/state'); if (r && r.status === 200) { fs.closeSync(fd); return { info: j, logPath }; } }
    if (exited != null) break;
    await sleep(150);
  }
  let tail = '';
  try { tail = fs.readFileSync(logPath, 'utf8').split('\n').slice(-12).join('\n'); } catch (_) { /* 로그 없음 */ }
  try { fs.closeSync(fd); } catch (_) { /* 무시 */ }
  const err = new Error(`서버가 ${exited != null ? '바로 종료됐어요' : '제시간에 뜨지 않았어요'}.\n${tail}`);
  err.logPath = logPath;
  throw err;
}

/* ---------- 에이전트 스킬 설치 ---------- */
const SKILL_SRC = path.join(__dirname, '..', 'skills', 'hunchtrail');

// 사용자 스킬 폴더. codex는 ~/.agents/skills (Codex가 읽는 사용자 위치, 다른 에이전트와 공용)
function agentTargets(home) {
  return {
    claude: { dir: path.join(home, '.claude', 'skills', 'hunchtrail'), probe: path.join(home, '.claude'), call: '/hunchtrail', verified: 'Claude Code' },
    codex: { dir: path.join(home, '.agents', 'skills', 'hunchtrail'), probe: path.join(home, '.codex'), call: '$hunchtrail', verified: 'Codex CLI' },
    hermes: { dir: path.join(home, '.hermes', 'skills', 'hunchtrail'), probe: path.join(home, '.hermes'), call: '/hunchtrail', verified: '헤르메스 (문서 기준, 설치된 PC에서 확인 필요)' },
  };
}

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  let changed = false;
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) changed = copyDir(s, d) || changed;
    else {
      const a = fs.readFileSync(s);
      let same = false;
      try { same = fs.readFileSync(d).equals(a); } catch (_) { /* 없다 */ }
      if (!same) { fs.writeFileSync(d, a); changed = true; }
    }
  }
  return changed;
}

// agent: 'claude'|'codex'|'hermes'|'all'. all은 설치된 흔적(설정 폴더)이 있는 에이전트에만 설치한다.
function installSkill(agent, opts) {
  opts = opts || {};
  const home = opts.home || process.env.HUNCHTRAIL_HOME || os.homedir();
  const T = agentTargets(home);
  if (!fs.existsSync(path.join(SKILL_SRC, 'SKILL.md'))) throw new Error('skills/hunchtrail/SKILL.md를 찾지 못했어요 (설치가 깨졌어요)');
  const which = agent === 'all' || !agent ? Object.keys(T).filter(k => fs.existsSync(T[k].probe) || fs.existsSync(path.dirname(path.dirname(T[k].dir)))) : [agent];
  const out = [];
  for (const k of which) {
    if (!T[k]) throw new Error(`알 수 없는 에이전트예요: ${k} (claude, codex, hermes, all)`);
    const changed = copyDir(SKILL_SRC, T[k].dir);
    out.push({ agent: k, dir: T[k].dir, call: T[k].call, changed });
  }
  return out;
}

module.exports = { readLock, writeLock, removeLock, isRunning, stop, detach, installSkill, agentTargets, lockFile, SKILL_SRC };
