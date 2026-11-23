'use strict';
/*
 * 줄바꿈 단위 JSON-RPC 클라이언트 (stdio). Codex app-server(jsonrpc 필드 없음)와 ACP(jsonrpc: "2.0") 어댑터가 함께 쓴다.
 * 서버가 우리에게 묻는 요청(승인 등)은 handlers.onRequest가 답하고, 알림은 handlers.onNotification으로 간다.
 * handlers.onLog(방향, 메시지)가 있으면 오가는 메시지를 로그로 넘긴다 (server/logger.js가 걸러서 쓴다).
 */
const { spawn } = require('child_process');

class EngineError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

class Rpc {
  // spec: { command, args, cwd, env }, opts: { jsonrpc: bool, label }
  constructor(spec, handlers, opts) {
    this.spec = spec; this.h = handlers || {}; this.opts = opts || {};
    this.nextId = 1; this.pending = new Map(); this.buf = ''; this.alive = false; this.cp = null; this.dead = false;
    this.lastStderr = '';
  }

  start() {
    return new Promise((resolve, reject) => {
      let settled = false;
      let cp;
      try {
        cp = spawn(this.spec.command, this.spec.args, { stdio: ['pipe', 'pipe', 'pipe'], cwd: this.spec.cwd, env: this.spec.env || process.env, windowsHide: true });
      } catch (e) { return reject(new EngineError('엔진을 띄우지 못했어요: ' + e.message, 'spawn')); }
      this.cp = cp;
      cp.on('error', e => {
        const err = e.code === 'ENOENT' ? new EngineError(`${this.opts.label || "엔진"}를 찾지 못했어요 (설치되어 있나요?)`, 'not-installed') : new EngineError('엔진을 띄우지 못했어요: ' + e.message, 'spawn');
        if (!settled) { settled = true; reject(err); } else this._die(err);
      });
      cp.on('spawn', () => { this.alive = true; if (!settled) { settled = true; resolve(); } });
      cp.on('exit', (code, sig) => this._die(new EngineError(`엔진이 종료됐어요 (${sig || code})${this.lastStderr ? ' · ' + this.lastStderr.trim().slice(-160) : ''}`, 'exited')));
      cp.stdin.on('error', () => { /* 종료 처리는 exit에서 */ });
      cp.stderr.on('data', d => { this.lastStderr = String(d).slice(-500); if (this.h.onLog) this.h.onLog('stderr', { text: String(d).slice(0, 400) }); });
      cp.stdout.on('data', d => {
        this.buf += d.toString('utf8');
        let i;
        while ((i = this.buf.indexOf('\n')) >= 0) {
          const line = this.buf.slice(0, i).trim(); this.buf = this.buf.slice(i + 1);
          if (!line) continue;
          let m; try { m = JSON.parse(line); } catch (_) { continue; }
          this._onMessage(m);
        }
      });
    });
  }

  _die(err) {
    if (this.dead) return;
    this.alive = false; this.dead = true;
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
    if (this.h.onLog) this.h.onLog('exit', { message: err.message });
    if (this.h.onExit) this.h.onExit(err);
  }

  _write(o) {
    if (this.opts.jsonrpc) o = Object.assign({ jsonrpc: '2.0' }, o);
    if (this.h.onLog) this.h.onLog('send', o);
    try { this.cp.stdin.write(JSON.stringify(o) + '\n'); } catch (_) { /* exit 처리에서 정리 */ }
  }

  request(method, params, timeoutMs) {
    return new Promise((resolve, reject) => {
      if (!this.alive) return reject(new EngineError('엔진과 연결되어 있지 않아요', 'exited'));
      const id = this.nextId++;
      const timer = timeoutMs ? setTimeout(() => { this.pending.delete(id); reject(new EngineError(`${method} 응답이 없어요 (${timeoutMs}ms)`, 'timeout')); }, timeoutMs) : null;
      this.pending.set(id, {
        resolve: v => { if (timer) clearTimeout(timer); resolve(v); },
        reject: e => { if (timer) clearTimeout(timer); reject(e); },
        method,
      });
      this._write(params === undefined ? { id, method } : { id, method, params });
    });
  }

  notify(method, params) { this._write(params === undefined ? { method } : { method, params }); }

  _onMessage(m) {
    if (this.h.onLog) this.h.onLog('recv', m);
    if (m.id != null && m.method == null) {             // 우리 요청에 대한 응답
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      if (m.error) p.reject(new EngineError(`${p.method}: ${m.error.message || JSON.stringify(m.error)}`, 'rpc'));
      else p.resolve(m.result);
      return;
    }
    if (m.id != null && m.method) {                     // 서버가 우리에게 묻는 요청
      Promise.resolve().then(() => this.h.onRequest(m)).then(
        result => this._write({ id: m.id, result: result === undefined ? {} : result }),
        err => this._write({ id: m.id, error: { code: (err && err.rpcCode) || -32601, message: (err && err.message) || '지원하지 않는 요청이에요' } }));
      return;
    }
    if (m.method && this.h.onNotification) this.h.onNotification(m);
  }

  close() {
    this.alive = false;
    try { this.cp.stdin.end(); } catch (_) { /* 이미 닫힘 */ }
    try { this.cp.kill(); } catch (_) { /* 이미 종료 */ }
  }
}

module.exports = { Rpc, EngineError };
