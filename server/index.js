'use strict';
/*
 * HTTP 서버. 화면(HTML) · 상태 조회 · SSE · 동작/요청 POST · 산출물 받기.
 * 127.0.0.1에만 열고, 다른 사이트가 이 서버에 요청을 보내지 못하게 Host·Origin을 확인한다.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { App, ActionError } = require('./app');
const { StoreError } = require('./store');
const prompts = require('./prompts');
const launcher = require('./launcher');

const PUBLIC = path.join(__dirname, '..', 'public');
const MAX_BODY = 2 * 1024 * 1024;
const MIME = {
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

function send(res, code, body, headers) {
  const isStr = typeof body === 'string' || Buffer.isBuffer(body) || body instanceof Uint8Array;
  const data = isStr ? body : JSON.stringify(body);
  res.writeHead(code, Object.assign({ 'Content-Type': isStr ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }, headers || {}));
  res.end(data);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > MAX_BODY) { reject(Object.assign(new Error('요청이 너무 커요'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch (_) { reject(Object.assign(new Error('JSON을 읽지 못했어요'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

// 시작: { dir, port, host, promptsDir, engine, mock } → { app, server, url, close() }
async function start(opts) {
  opts = opts || {};
  const host = '127.0.0.1';
  const app = new App(opts).init();
  const clients = new Set();
  let port = opts.port || 0;

  const allowedHosts = () => new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const allowedOrigins = () => new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`]);

  const sse = (name, data) => {
    const msg = `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const c of clients) { try { c.write(msg); } catch (_) { clients.delete(c); } }
  };
  ['trail', 'chat', 'engine', 'warn', 'toast', 'file'].forEach(ev => app.on(ev, d => sse(ev, d)));

  const server = http.createServer(async (req, res) => {
    try {
      if (!allowedHosts().has(req.headers.host)) return send(res, 403, '허용되지 않은 Host예요');
      const url = new URL(req.url, `http://${req.headers.host}`);
      const p = url.pathname;
      const method = req.method;

      if (method === 'POST') {
        const origin = req.headers.origin;
        if (origin && !allowedOrigins().has(origin)) return send(res, 403, '허용되지 않은 Origin이에요');
        if (!/^application\/json/i.test(req.headers['content-type'] || '')) return send(res, 415, 'Content-Type은 application/json이어야 해요');
      }

      if (method === 'GET' && (p === '/' || p === '/index.html')) {
        let html;
        try { html = fs.readFileSync(path.join(PUBLIC, 'index.html')); } catch (_) { return send(res, 500, 'public/index.html이 없어요'); }
        return send(res, 200, html, { 'Content-Type': 'text/html; charset=utf-8' });
      }
      if (method === 'GET' && p === '/api/state') return send(res, 200, app.snapshot());

      if (method === 'GET' && p === '/api/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
        res.write('retry: 2000\n\n');
        clients.add(res);
        // 연결(재연결 포함)될 때마다 현재 상태를 한 번 보낸다. 끊긴 사이에 놓친 변경을 메운다.
        const snap = app.snapshot();
        res.write(`event: trail\ndata: ${JSON.stringify(snap.trail)}\n\n`);
        res.write(`event: chat\ndata: ${JSON.stringify(snap.chat)}\n\n`);
        res.write(`event: engine\ndata: ${JSON.stringify(snap.engine)}\n\n`);
        const hb = setInterval(() => { try { res.write(': hb\n\n'); } catch (_) { /* 닫힘 */ } }, 25000);
        req.on('close', () => { clearInterval(hb); clients.delete(res); });
        return;
      }

      // 응답에도 최신 상태를 실어 보낸다. 화면은 rev·seq로 순서를 맞추므로 SSE와 겹쳐도 안전하다.
      const done = r => Object.assign({ ok: true }, r, { rev: app.store.rev, trail: app.trailView(), chat: app.chatView() });
      if (method === 'POST' && p === '/api/actions') return send(res, 200, done(app.act(await readBody(req))));
      if (method === 'POST' && p === '/api/intents') return send(res, 200, done(app.requestIntents(await readBody(req))));
      let m;
      if (method === 'POST' && (m = p.match(/^\/api\/intents\/([^/]+)\/cancel$/))) { await readBody(req); return send(res, 200, done(app.cancelIntent(decodeURIComponent(m[1])))); }
      if (method === 'POST' && p === '/api/session') return send(res, 200, done(app.newSession(await readBody(req))));
      if (method === 'POST' && p === '/api/engine/health') { await readBody(req); app.refreshHealth(app.session.engine ? [app.session.engine] : require('./app').REAL_ENGINES.filter(id => app.factories[id])); return send(res, 200, { ok: true }); }
      if (method === 'GET' && p === '/api/diagnostics') return send(res, 200, { ok: true, text: app.diagnostics() });
      if (method === 'POST' && p === '/api/shutdown') { await readBody(req); send(res, 200, { ok: true }); setTimeout(() => { if (opts.onShutdown) opts.onShutdown(); }, 50); return; }
      if (method === 'POST' && p === '/api/project') return send(res, 200, done(app.startProject(await readBody(req))));

      if (method === 'GET' && p === '/api/export/xlsx') {
        const bytes = Buffer.from(app.xlsxBytes());
        return send(res, 200, bytes, { 'Content-Type': MIME['.xlsx'], 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(app.xlsxName())}` });
      }
      if (method === 'GET' && (m = p.match(/^\/api\/raw\/([^/]+)$/))) {
        let rn; try { rn = decodeURIComponent(m[1]); } catch (_) { return send(res, 400, '잘못된 이름이에요'); }
        const text = app.store.readRaw(rn);
        return text == null ? send(res, 404, '원문이 없어요') : send(res, 200, text);
      }
      if (method === 'GET' && (m = p.match(/^\/api\/files\/(.+)$/))) {
        let name; try { name = decodeURIComponent(m[1]); } catch (_) { return send(res, 400, '잘못된 파일 이름이에요'); }
        const file = app.outFile(name);
        if (!file) return send(res, 404, '파일이 없어요');
        const ext = path.extname(file).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME[ext], 'Content-Length': fs.statSync(file).size, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
        return fs.createReadStream(file).pipe(res);
      }
      return send(res, 404, { ok: false, error: '없는 주소예요' });
    } catch (e) {
      if (e instanceof ActionError) return send(res, 400, { ok: false, error: e.message });
      if (e && e.status) return send(res, e.status, { ok: false, error: e.message });
      console.error('[hunchtrail]', e);
      return send(res, 500, { ok: false, error: '서버 오류: ' + (e && e.message) });
    }
  });

  await new Promise((resolve, reject) => {
    const tryListen = p0 => {
      server.once('error', e => {
        if (e.code === 'EADDRINUSE' && !opts.port) return tryListen(p0 + 1);   // 포트를 지정하지 않았으면 다음 번호로
        reject(e);
      });
      server.listen(p0, host, () => { server.removeAllListeners('error'); port = server.address().port; resolve(); });
    };
    tryListen(opts.port === 0 ? 0 : (opts.port || 4177));
  });

  const missing = prompts.missing(opts.promptsDir);
  // 에이전트 스킬이 이 폴더의 서버가 떠 있는지 알 수 있게 잠금 파일을 둔다 (테스트처럼 끄고 싶으면 lock:false)
  const dirForLock = app.store.root;
  if (opts.lock !== false) { try { launcher.writeLock(dirForLock, { port, url: `http://127.0.0.1:${port}/`, engine: app.session.engine }); } catch (_) { /* 잠금 실패는 서버를 막지 않는다 */ } }
  return {
    app, server, port, url: `http://127.0.0.1:${port}/`, missingPrompts: missing,
    async close() {
      if (opts.lock !== false) launcher.removeLock(dirForLock, process.pid);
      for (const c of clients) { try { c.end(); } catch (_) { /* 무시 */ } }
      clients.clear();
      await new Promise(r => server.close(r));
      await app.close();
    },
  };
}

module.exports = { start, StoreError };
