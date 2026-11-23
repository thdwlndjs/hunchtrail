'use strict';
/*
 * 엔진 로그: .hunchtrail/logs/engine-YYYY-MM-DD.log (한 줄에 JSON 하나).
 * 팀원이 문제를 알려줄 때 쓰는 진단용이라서, 쓰기 전에 토큰·키·이메일을 가리고 긴 문자열은 잘라낸다.
 * 프롬프트·근거 본문 같은 사업 내용은 통째로 남기지 않는다 (긴 문자열은 앞부분만).
 */
const fs = require('fs');
const path = require('path');

const MAX_STR = 240;
const MAX_FILE = 5 * 1024 * 1024;
const KEEP_DAYS = 7;
const SECRET_KEY = /token|secret|passw|api[_-]?key|authorization|cookie|credential|session[_-]?key|bearer/i;
const PATTERNS = [
  [/sk-[A-Za-z0-9_-]{10,}/g, '[key]'],
  [/\b(?:ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{10,}/g, '[key]'],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, '[key]'],
  [/\bAKIA[0-9A-Z]{12,}\b/g, '[key]'],
  [/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [token]'],
  [/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g, '[jwt]'],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]'],
  [/(api[_-]?key|token|secret|password)(["'\s:=]+)([^\s"',}]{6,})/gi, '$1$2[redacted]'],
];

function maskSecrets(s) {
  s = String(s);
  for (const [re, to] of PATTERNS) s = s.replace(re, to);
  return s;
}
function redactString(s) {
  s = maskSecrets(s);
  return s.length > MAX_STR ? s.slice(0, MAX_STR) + `…(+${s.length - MAX_STR}자)` : s;
}

// 객체를 깊이 복사하면서 비밀 키는 가리고, 문자열은 걸러서 자른다
function redact(v, depth) {
  depth = depth || 0;
  if (v == null || typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v === 'string') return redactString(v);
  if (depth > 6) return '[깊음]';
  if (Array.isArray(v)) return v.slice(0, 20).map(x => redact(x, depth + 1)).concat(v.length > 20 ? [`…(+${v.length - 20}개)`] : []);
  if (typeof v === 'object') {
    const o = {};
    for (const [k, x] of Object.entries(v)) o[k] = SECRET_KEY.test(k) ? '[redacted]' : redact(x, depth + 1);
    return o;
  }
  return String(v);
}

function createLogger(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const day = () => new Date().toISOString().slice(0, 10);
  const fileOf = () => path.join(dir, `engine-${day()}.log`);
  try { // 오래된 로그 정리
    const cutoff = Date.now() - KEEP_DAYS * 86400000;
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f);
      if (/^engine-.*\.log(\.1)?$/.test(f) && fs.statSync(p).mtimeMs < cutoff) fs.unlinkSync(p);
    }
  } catch (_) { /* 정리 실패는 무시 */ }

  function write(engine, kind, data) {
    try {
      const f = fileOf();
      try { if (fs.statSync(f).size > MAX_FILE) fs.renameSync(f, f + '.1'); } catch (_) { /* 아직 없음 */ }
      fs.appendFileSync(f, JSON.stringify({ t: new Date().toISOString(), engine, kind, data: redact(data) }) + '\n');
    } catch (_) { /* 로그 실패가 작업을 막지 않게 */ }
  }
  // 오가는 JSON-RPC 메시지는 소음이 큰 알림(델타 등)을 빼고 남긴다
  const NOISE = /delta|Delta|tokenUsage|rateLimits\/updated|thread\/status|mcpServer\/|remoteControl|skills\/changed|session\/update/;
  return {
    dir,
    log: (engine, kind, data) => write(engine, kind, data),
    rpc: engine => (dir2, msg) => {
      if (dir2 === 'recv' && msg && msg.method && !msg.id && NOISE.test(msg.method)) {
        if (/session\/update/.test(msg.method)) { const u = msg.params && msg.params.update; write(engine, 'recv', { method: msg.method, update: u && u.sessionUpdate }); }
        return;
      }
      write(engine, dir2, msg);
    },
    // 최근 로그 줄 (진단 정보용). 이미 걸러서 썼지만 한 번 더 가린다.
    tail(n) {
      try {
        const files = fs.readdirSync(dir).filter(f => /^engine-.*\.log$/.test(f)).sort();
        const out = [];
        for (let i = files.length - 1; i >= 0 && out.length < n; i--) {
          const lines = fs.readFileSync(path.join(dir, files[i]), 'utf8').split('\n').filter(Boolean);
          out.unshift(...lines.slice(-(n - out.length)));
        }
        return out.slice(-n).map(maskSecrets);
      } catch (_) { return []; }
    },
  };
}

module.exports = { createLogger, redact, redactString, maskSecrets };
