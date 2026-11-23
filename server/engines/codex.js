'use strict';
/*
 * Codex 어댑터: `codex app-server`를 직접 띄우고 stdio JSON-RPC(줄바꿈 단위 JSON)로 통신한다.
 * 어댑터는 trail을 모른다. 텍스트를 보내고, 진행 이벤트를 흘리고, 최종 텍스트를 돌려준다.
 *
 * 프로토콜은 codex-cli 0.169.0 기준이다 (docs/stage3-plan.md 8절).
 *   initialize → initialized → thread/start | thread/resume → turn/start → (알림 스트림) → turn/completed
 *   서버가 묻는 승인 요청은 canAccess 판정 함수에 따라 답한다. 모르는 요청은 거절한다.
 *
 * 인터페이스: open({resumeId}) · send(sid, {text, schema, mode}, onEvent) · cancel(sid) · close() · health()
 *   mode 'read'  → sandbox readOnly         (/조사·/정리·자유 대화)
 *   mode 'write' → sandbox workspaceWrite   (PPT 턴만. out/ 에 .pptx를 만든다)
 */

const fs = require('fs');
const path = require('path');
const pkg = require('../../package.json');
const { Rpc, EngineError } = require('./rpc');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const clip = (s, n) => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };

const CodexError = EngineError;

/* ---------- codex 실행 파일 찾기 ---------- */
// Windows의 npm 전역 설치는 codex.cmd 래퍼라서 셸 없이는 못 띄운다. 래퍼 옆의 codex.js를 node로 직접 띄운다.
function resolveCodex(env) {
  env = env || process.env;
  const forced = env.HUNCHTRAIL_CODEX;
  if (forced) return /\.js$/i.test(forced) ? { command: process.execPath, args: [forced, 'app-server'] } : { command: forced, args: ['app-server'] };
  const dirs = String(env.PATH || env.Path || '').split(path.delimiter).filter(Boolean);
  for (const d of dirs) {
    const js = path.join(d, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
    if (fs.existsSync(js)) return { command: process.execPath, args: [js, 'app-server'] };
    for (const exe of process.platform === 'win32' ? ['codex.exe'] : ['codex']) {
      const p = path.join(d, exe);
      if (fs.existsSync(p)) return { command: p, args: ['app-server'] };
    }
  }
  return null;
}

/* ---------- 어댑터 ---------- */
function createCodex(opts) {
  opts = opts || {};
  const outDir = opts.outDir || process.cwd();
  const canAccess = opts.canAccess || (() => false);
  const webSearch = opts.webSearch || 'live';
  let closed = false;
  let rpc = null, starting = null, active = null;
  const loaded = new Set();

  const spec = () => {
    const base = opts.command ? { command: opts.command, args: opts.args || ['app-server'] } : resolveCodex(opts.env);
    if (!base) throw new CodexError('codex를 찾지 못했어요 (설치되어 있나요?)', 'not-installed');
    return Object.assign({ cwd: outDir, env: opts.env ? Object.assign({}, process.env, opts.env) : undefined }, base);
  };

  async function ensure() {
    if (rpc && rpc.alive) return rpc;
    if (starting) return starting;
    starting = (async () => {
      const r = new Rpc(spec(), { onRequest, onNotification, onExit, onLog: opts.logger ? opts.logger.rpc('codex') : null }, { label: 'codex' });
      loaded.clear();
      await r.start();
      try {
        await r.request('initialize', { clientInfo: { name: 'hunchtrail', title: 'HunchTrail', version: pkg.version }, capabilities: null }, 20000);
      } catch (e) { r.close(); throw e; }
      r.notify('initialized');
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

  const threadParams = () => ({ cwd: outDir, sandbox: 'read-only', approvalPolicy: 'on-request', config: { web_search: webSearch } });

  const policy = mode => mode === 'write'
    ? { type: 'workspaceWrite', writableRoots: [outDir], networkAccess: false, excludeSlashTmp: true, excludeTmpdirEnvVar: true }
    : { type: 'readOnly', networkAccess: false };

  async function open(o) {
    o = o || {};
    const r = await ensure();
    if (o.resumeId) {
      if (loaded.has(o.resumeId)) return { sessionId: o.resumeId, resumed: true };
      try {
        const t = await r.request('thread/resume', Object.assign({ threadId: o.resumeId, excludeTurns: true }, threadParams()), 30000);
        loaded.add(t.thread.id);
        return { sessionId: t.thread.id, resumed: true };
      } catch (e) {
        if (e.code !== 'rpc') throw e;                  // 이어받지 못한 것(스레드가 없음 등)만 새 스레드로 넘어간다
      }
    }
    const t = await r.request('thread/start', Object.assign({ ephemeral: false }, threadParams()), 30000);
    loaded.add(t.thread.id);
    return { sessionId: t.thread.id, resumed: false };
  }

  async function send(sid, req, onEvent) {
    if (active) throw new CodexError('이미 진행 중인 턴이 있어요', 'busy');
    const emit = ev => { try { onEvent && onEvent(ev); } catch (_) { /* 화면 쪽 오류가 턴을 막지 않게 */ } };
    const r = await ensure();
    const st = { threadId: sid, turnId: null, mode: req.mode === 'write' ? 'write' : 'read', messages: [], fileChanges: new Map(), emit, cancelPending: false, lastError: null };
    const done = new Promise((resolve, reject) => { st.finish = resolve; st.fail = reject; });
    done.catch(() => {});
    active = st;
    const params = {
      threadId: sid, input: [{ type: 'text', text: req.text, text_elements: [] }],
      approvalPolicy: 'on-request', sandboxPolicy: policy(st.mode), cwd: outDir,
    };
    if (req.schema) params.outputSchema = req.schema;
    if (opts.effort) params.effort = opts.effort;
    try {
      const res = await r.request('turn/start', params, 30000);
      st.turnId = res.turn.id;
      if (st.cancelPending) r.request('turn/interrupt', { threadId: sid, turnId: st.turnId }).catch(() => {});
    } catch (e) { if (active === st) active = null; throw e; }
    let turn;
    try { turn = await done; } finally { if (active === st) active = null; }
    return result(turn, st);
  }

  function result(turn, st) {
    if (turn.status === 'interrupted') return { status: 'cancelled', finalText: '', files: [] };
    if (turn.status === 'failed') {
      const e = turn.error || st.lastError || {};
      return { status: 'failed', finalText: '', files: [], error: e.message || '턴이 실패했어요', code: e.codexErrorInfo || null };
    }
    const fin = st.messages.filter(m => m.phase === 'final_answer').pop() || st.messages.filter(m => m.phase !== 'commentary').pop();
    let text = fin ? fin.text : '';
    if (!text && Array.isArray(turn.items)) {
      const m = turn.items.filter(i => i && i.type === 'agentMessage' && i.phase !== 'commentary').pop();
      if (m) text = m.text || '';
    }
    return { status: 'completed', finalText: text, files: [] };
  }

  function onNotification(m) {
    const st = active;
    if (!st) return;
    const p = m.params || {};
    if (p.threadId !== st.threadId) return;
    if (st.turnId && p.turnId && p.turnId !== st.turnId) return;
    switch (m.method) {
      case 'turn/started': st.emit({ kind: 'think', text: 'Codex가 턴을 시작했어요' }); break;
      case 'item/started': {
        const it = p.item || {};
        if (it.type === 'webSearch') st.emit({ kind: 'search', text: '웹 검색 · ' + clip(it.query, 120) });
        else if (it.type === 'commandExecution') st.emit({ kind: 'tool', text: '명령 · ' + clip(it.command, 120) });
        else if (it.type === 'fileChange') {
          const paths = (it.changes || []).map(c => c.path).filter(Boolean);
          st.fileChanges.set(it.id, paths);
          st.emit({ kind: 'tool', text: '파일 변경 · ' + clip(paths.join(', '), 120) });
        }
        break;
      }
      case 'item/completed': {
        const it = p.item || {};
        if (it.type === 'agentMessage') {
          st.messages.push({ phase: it.phase || null, text: it.text || '' });
          if (it.phase === 'commentary') st.emit({ kind: 'think', text: clip(it.text, 200) });
        } else if (it.type === 'reasoning') {
          const s = Array.isArray(it.summary) ? it.summary.join(' ') : '';
          if (s.trim()) st.emit({ kind: 'think', text: clip(s, 200) });
        } else if (it.type === 'webSearch' && it.action && Array.isArray(it.action.queries) && it.action.queries.length) {
          st.emit({ kind: 'search', text: '검색어 · ' + clip(it.action.queries.join(' / '), 160) });
        }
        break;
      }
      case 'error': {
        if (p.error) st.lastError = p.error;
        if (p.willRetry) st.emit({ kind: 'think', text: '오류로 다시 시도 · ' + clip(p.error && p.error.message, 120) });
        break;
      }
      case 'turn/completed': st.finish(p.turn || { status: 'failed' }); break;
      default: break;
    }
  }

  // 서버가 묻는 요청. 쓰기는 write 모드 턴에서 out/ 안만 허용하고, 나머지는 모두 거절한다.
  async function onRequest(m) {
    const st = active;
    const p = m.params || {};
    const write = !!st && st.mode === 'write';
    const say = (ok, what) => { if (st) st.emit({ kind: 'tool', text: `승인 요청 ${ok ? '허용' : '거절'} · ${what}` }); };
    switch (m.method) {
      case 'item/commandExecution/requestApproval': {
        const ok = write && !!p.cwd && canAccess(p.cwd, 'write');
        say(ok, clip(p.command, 100));
        return { decision: ok ? 'accept' : 'decline' };
      }
      case 'item/fileChange/requestApproval': {
        const paths = (st && st.fileChanges.get(p.itemId)) || [];
        const ok = write && !p.grantRoot && paths.length > 0 && paths.every(x => canAccess(path.resolve(outDir, x), 'write'));
        say(ok, clip(paths.join(', ') || '(경로 모름)', 100));
        return { decision: ok ? 'accept' : 'decline' };
      }
      case 'item/permissions/requestApproval': say(false, '추가 권한'); return { permissions: { fileSystem: null, network: null }, scope: 'turn' };
      case 'item/tool/requestUserInput': say(false, '사용자 입력'); return { answers: {} };
      case 'mcpServer/elicitation/request': say(false, 'MCP 질문'); return { action: 'decline' };
      case 'item/tool/call': say(false, '동적 도구'); return { contentItems: [], success: false };
      case 'applyPatchApproval':
      case 'execCommandApproval': say(false, m.method); return { decision: 'denied' };
      default: {
        const e = new Error('지원하지 않는 요청이에요: ' + m.method); e.rpcCode = -32601; throw e;
      }
    }
  }

  function cancel(sid) {
    const st = active;
    if (!st || st.threadId !== sid) return;
    if (st.turnId && rpc && rpc.alive) rpc.request('turn/interrupt', { threadId: sid, turnId: st.turnId }).catch(() => {});
    else st.cancelPending = true;
  }

  async function close() {
    closed = true;
    const r = rpc; rpc = null; loaded.clear();
    if (active) { const a = active; active = null; a.fail(new CodexError('Codex 연결을 닫았어요', 'closed')); }
    if (r) r.close();
    await sleep(0);
  }

  // 엔진 상태: 설치 안 됨 · 로그인 안 됨 · 한도 소진 · 연결됨
  async function health() {
    try {
      const r = await ensure();
      const a = await r.request('account/read', { refreshToken: false }, 15000);
      if (!a || !a.account) return { state: 'not-logged-in', text: '로그인 안 됨 (터미널에서 codex login)' };
      let lim = null;
      try { lim = await r.request('account/rateLimits/read', undefined, 15000); } catch (_) { /* 한도 조회는 없어도 된다 */ }
      if (lim && lim.ordinaryUsageAllowed === false) {
        const at = lim.rateLimits && lim.rateLimits.primary && lim.rateLimits.primary.resetsAt;
        return { state: 'limit', text: '사용 한도 소진' + (at ? ` · ${new Date(at * 1000).toLocaleString('ko-KR')} 이후 가능` : '') };
      }
      return { state: 'ok', text: '연결됨' + (a.account.planType ? ` · ChatGPT ${a.account.planType}` : '') };
    } catch (e) {
      if (e.code === 'not-installed') return { state: 'not-installed', text: '설치 안 됨 (codex를 찾지 못했어요)' };
      return { state: 'error', text: clip(e.message, 160) };
    }
  }

  return { id: 'codex', capabilities: { schema: true, webSearch: true }, open, send, cancel, close, health };
}

module.exports = { createCodex, resolveCodex, CodexError };
