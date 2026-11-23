'use strict';
/*
 * 헤르메스 어댑터: `hermes acp` (Agent Client Protocol, stdio JSON-RPC 2.0).
 * 헤르메스는 이 개발 PC에 설치되어 있지 않아서, 표준 ACP 모양(initialize · session/new|load · session/prompt ·
 * session/update · session/request_permission · session/cancel)으로 만들고 가짜 ACP 서버로 시험했다.
 * 실제 헤르메스와의 차이(GPT 연결 방식, 웹 검색 도구 이름, PPT 가능 여부)는 설치된 PC에서 확인해야 한다.
 *
 * ACP에는 출력 스키마가 없다. 그래서 capabilities.schema = false이고, 최종 텍스트에서 JSON을 서버가 꺼낸다 (ops.parseOps).
 * ACP에는 샌드박스 모드도 없다. 읽기 전용은 권한 요청에 대한 우리 답으로 지킨다:
 *   read  : read·search·fetch·think 종류만 허용 (읽는 경로는 .hunchtrail/ 안만). 편집·삭제·이동·실행은 거절.
 *   write : 위에 더해 edit 종류를 out/ 안 경로에만 허용.
 * 헤르메스의 자체 메모리와 스킬은 건드리지 않는다. 기준은 항상 trail.json과 판단 기록이다 (CLAUDE.md).
 */
const fs = require('fs');
const path = require('path');
const pkg = require('../../package.json');
const { Rpc, EngineError } = require('./rpc');

const clip = (s, n) => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };
const READ_KINDS = new Set(['read', 'search', 'fetch', 'think']);

function resolveHermes(env) {
  env = env || process.env;
  if (env.HUNCHTRAIL_HERMES) return { command: env.HUNCHTRAIL_HERMES, args: ['acp'] };
  const dirs = String(env.PATH || env.Path || '').split(path.delimiter).filter(Boolean);
  const names = process.platform === 'win32' ? ['hermes.exe', 'hermes.cmd', 'hermes.bat'] : ['hermes'];
  for (const d of dirs) for (const n of names) {
    const p = path.join(d, n);
    if (fs.existsSync(p)) return /\.(cmd|bat)$/i.test(p) ? { command: process.env.ComSpec || 'cmd.exe', args: ['/c', p, 'acp'] } : { command: p, args: ['acp'] };
  }
  return null;
}

function createHermes(opts) {
  opts = opts || {};
  const outDir = opts.outDir || process.cwd();
  const canAccess = opts.canAccess || (() => false);
  let closed = false;
  let rpc = null, starting = null, active = null, agentCaps = {}, authMethods = [];
  const loaded = new Set();

  const spec = () => {
    const base = opts.command ? { command: opts.command, args: opts.args || ['acp'] } : resolveHermes(opts.env);
    if (!base) throw new EngineError('hermes를 찾지 못했어요 (설치되어 있나요?)', 'not-installed');
    return Object.assign({ cwd: outDir, env: opts.env ? Object.assign({}, process.env, opts.env) : undefined }, base);
  };

  async function ensure() {
    if (rpc && rpc.alive) return rpc;
    if (starting) return starting;
    starting = (async () => {
      const r = new Rpc(spec(), { onRequest, onNotification, onExit, onLog: opts.logger ? opts.logger.rpc('hermes') : null }, { jsonrpc: true, label: 'hermes' });
      loaded.clear();
      await r.start();
      let init;
      try {
        // fs·terminal 능력은 내주지 않는다: 헤르메스가 파일을 읽고 쓰는 일을 우리 쪽으로 끌어오지 않는다
        init = await r.request('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: 'hunchtrail', title: 'HunchTrail', version: pkg.version } }, 30000);
      } catch (e) { r.close(); throw e; }
      agentCaps = (init && init.agentCapabilities) || {};
      authMethods = (init && init.authMethods) || [];
      if (closed) { r.close(); throw new EngineError('연결을 닫았어요', 'closed'); }   // 시작하는 동안 close()가 불렸다
      rpc = r;
      return r;
    })();
    try { return await starting; } finally { starting = null; }
  }

  function onExit(err) {
    loaded.clear();
    if (active) { const a = active; active = null; a.fail(err); }
  }

  const sessionParams = () => ({ cwd: outDir, mcpServers: [] });

  async function open(o) {
    o = o || {};
    const r = await ensure();
    if (o.resumeId) {
      if (loaded.has(o.resumeId)) return { sessionId: o.resumeId, resumed: true };
      if (agentCaps.loadSession) {
        try {
          await r.request('session/load', Object.assign({ sessionId: o.resumeId }, sessionParams()), 30000);
          loaded.add(o.resumeId);
          return { sessionId: o.resumeId, resumed: true };
        } catch (e) { if (e.code !== 'rpc') throw e; }
      }
    }
    let s;
    try { s = await r.request('session/new', sessionParams(), 30000); }
    catch (e) { if (e.code === 'rpc' && /auth|login|sign.?in|credential/i.test(e.message)) throw new EngineError('hermes 로그인이 필요해요', 'not-logged-in'); throw e; }
    loaded.add(s.sessionId);
    return { sessionId: s.sessionId, resumed: false };
  }

  async function send(sid, req, onEvent) {
    if (active) throw new EngineError('이미 진행 중인 턴이 있어요', 'busy');
    const emit = ev => { try { onEvent && onEvent(ev); } catch (_) { /* 화면 쪽 오류가 턴을 막지 않게 */ } };
    const r = await ensure();
    const st = { sessionId: sid, mode: req.mode === 'write' ? 'write' : 'read', chunks: [], toolKinds: new Map(), emit, thought: '' };
    const done = new Promise((resolve, reject) => { st.finish = resolve; st.fail = reject; });
    done.catch(() => {});
    active = st;
    let res;
    try {
      res = await Promise.race([r.request('session/prompt', { sessionId: sid, prompt: [{ type: 'text', text: req.text }] }), done]);
    } catch (e) { if (active === st) active = null; throw e; }
    if (active === st) active = null;
    return result(res, st);
  }

  function result(res, st) {
    const stop = res && res.stopReason;
    if (stop === 'cancelled') return { status: 'cancelled', finalText: '', files: [] };
    if (stop && stop !== 'end_turn') {
      const why = { refusal: '엔진이 요청을 거절했어요', max_tokens: '응답이 길이 한도에서 잘렸어요', max_turn_requests: '엔진이 턴 횟수 한도에 걸렸어요' }[stop] || `엔진이 중간에 멈췄어요 (${stop})`;
      return { status: 'failed', finalText: '', files: [], error: why, code: stop };
    }
    return { status: 'completed', finalText: st.chunks.join(''), files: [] };
  }

  function onNotification(m) {
    const st = active;
    if (!st || m.method !== 'session/update') return;
    const p = m.params || {};
    if (p.sessionId !== st.sessionId) return;
    const u = p.update || {};
    switch (u.sessionUpdate) {
      case 'agent_message_chunk':
        if (u.content && u.content.type === 'text') st.chunks.push(u.content.text || '');
        break;
      case 'agent_thought_chunk':
        if (u.content && u.content.type === 'text') {
          st.thought += u.content.text || '';
          if (/[.!?。\n]\s*$/.test(st.thought) && st.thought.trim().length > 12) { st.emit({ kind: 'think', text: clip(st.thought, 200) }); st.thought = ''; }
        }
        break;
      case 'tool_call': {
        st.toolKinds.set(u.toolCallId, u.kind || 'other');
        const k = u.kind || 'other';
        st.emit({ kind: k === 'search' || k === 'fetch' ? 'search' : 'tool', text: `${k === 'search' ? '검색' : k === 'fetch' ? '가져오기' : '도구'} · ${clip(u.title, 120)}` });
        break;
      }
      case 'plan': st.emit({ kind: 'think', text: '계획 · ' + clip((u.entries || []).map(e => e.content).join(' / '), 160) }); break;
      default: break;
    }
  }

  // 권한 요청: 종류와 경로로 판정한다. 허용하는 옵션이 없으면 거절 옵션, 그것도 없으면 취소.
  async function onRequest(m) {
    const st = active;
    const p = m.params || {};
    if (m.method === 'session/request_permission') {
      const tc = p.toolCall || {};
      const kind = tc.kind || (st && st.toolKinds.get(tc.toolCallId)) || 'other';
      const paths = (tc.locations || []).map(x => x && x.path).filter(Boolean);
      let ok = false;
      if (st) {
        if (READ_KINDS.has(kind)) ok = paths.every(x => canAccess(path.resolve(outDir, x), 'read') || canAccess(path.resolve(outDir, x), 'write') || /^https?:/i.test(x));
        else if (kind === 'edit' && st.mode === 'write') ok = paths.length > 0 && paths.every(x => canAccess(path.resolve(outDir, x), 'write'));
      }
      const opts2 = p.options || [];
      const pick = ok ? opts2.find(o => o.kind === 'allow_once') : (opts2.find(o => o.kind === 'reject_once') || opts2.find(o => o.kind === 'reject_always'));
      if (st) st.emit({ kind: 'tool', text: `권한 요청 ${ok ? '허용' : '거절'} · ${kind} · ${clip(tc.title || paths.join(', '), 100)}` });
      return { outcome: pick ? { outcome: 'selected', optionId: pick.optionId } : { outcome: 'cancelled' } };
    }
    const e = new Error('지원하지 않는 요청이에요: ' + m.method); e.rpcCode = -32601; throw e;   // fs/*, terminal/*: 능력을 내주지 않았다
  }

  function cancel(sid) {
    if (active && active.sessionId === sid && rpc && rpc.alive) rpc.notify('session/cancel', { sessionId: sid });
  }

  async function close() {
    closed = true;
    const r = rpc; rpc = null; loaded.clear();
    if (active) { const a = active; active = null; a.fail(new EngineError('헤르메스 연결을 닫았어요', 'closed')); }
    if (r) r.close();
  }

  async function health() {
    try {
      await ensure();
      const needAuth = authMethods.length > 0 && opts.requireAuth;
      if (needAuth) return { state: 'not-logged-in', text: '로그인 안 됨 (hermes 로그인을 먼저 하세요)' };
      return { state: 'ok', text: '연결됨' };
    } catch (e) {
      if (e.code === 'not-installed') return { state: 'not-installed', text: '설치 안 됨 (hermes를 찾지 못했어요)' };
      return { state: 'error', text: clip(e.message, 160) };
    }
  }

  return { id: 'hermes', capabilities: { schema: false, webSearch: true }, open, send, cancel, close, health };
}

module.exports = { createHermes, resolveHermes };
