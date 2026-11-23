'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { start } = require('../server');

// 테스트 전용 프롬프트. 실제 문구는 prompts/가 기준이고, 여기 내용은 서버 동작 확인에만 쓴다.
const FIXTURE_PROMPTS = path.join(__dirname, 'fixtures', 'prompts');

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'hunchtrail-test-')); }

async function boot(dir, extra) {
  const srv = await start(Object.assign({ dir: dir || tmpDir(), port: 0, promptsDir: FIXTURE_PROMPTS, mock: { delay: 0 }, healthCheck: false, dev: true, autoStart: false }, extra || {}));
  // 첫 실행은 빈 프로젝트다. 대부분의 테스트는 예시 데이터가 필요해서, 비어 있으면 예시를 불러 온다. { empty: true }면 그대로 둔다.
  if (!(extra && extra.empty) && !srv.app.T.nodes.length) srv.app.startProject({ sample: true });
  const call = (method, p, body, headers) => new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port: srv.port, path: p, method, headers: Object.assign({ Host: `127.0.0.1:${srv.port}` }, data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}, headers || {}) }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        let json = null; try { json = JSON.parse(buf.toString('utf8')); } catch (_) { /* 본문이 JSON이 아님 */ }
        resolve({ status: res.statusCode, headers: res.headers, buf, json });
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
  const post = (p, body, headers) => call('POST', p, body, headers);
  const get = (p, headers) => call('GET', p, undefined, headers);
  return { srv, call, post, get, dir: srv.app.store.root };
}

async function waitFor(fn, ms) {
  const end = Date.now() + (ms || 3000);
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('waitFor 시간 초과');
    await new Promise(r => setTimeout(r, 15));
  }
}

module.exports = { boot, tmpDir, waitFor, FIXTURE_PROMPTS };
