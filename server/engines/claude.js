'use strict';
/*
 * Claude 어댑터: Claude Agent SDK (@anthropic-ai/claude-agent-sdk).
 *
 * 로그인: SDK가 Claude Code의 로그인(claude.ai 구독, ~/.claude 자격 증명)이나 ANTHROPIC_API_KEY를 그대로 쓴다.
 *   hunchtrail은 키나 토큰을 다루지 않는다.
 * 격리: settingSources: [] 로 사용자 설정·CLAUDE.md·훅·개인 스킬을 읽지 않는다. 누가 돌리든 같은 동작이어야 한다.
 * 출력: outputFormat json_schema → 결과 메시지의 structured_output을 JSON 문자열로 돌려준다 (없으면 최종 텍스트).
 * 도구와 쓰기 제한 (canUseTool로 지킨다):
 *   read  : WebSearch·WebFetch(자동 허용), Read·Grep·Glob(.hunchtrail/ 안만). 쓰기·실행 도구는 아예 없다.
 *   write : 위에 더해 Write·Edit(out/ 안만), Bash(out/ 안에서만 도는 명령으로 보이는 것만).
 *           Bash는 경로를 읽어 판정하는 어림 규칙이라 샌드박스가 아니다. 마지막 안전망은 턴 종료 상태 파일 검증이다.
 * 세션: 새 세션은 우리가 만든 UUID를 sessionId로 주고, 이어갈 때는 resume으로 준다. 세션 기록은 SDK가 디스크에 둔다.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { EngineError } = require('./rpc');

const clip = (s, n) => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };
const READ_TOOLS = ['WebSearch', 'WebFetch', 'Read', 'Grep', 'Glob'];
const WRITE_TOOLS = READ_TOOLS.concat(['Write', 'Edit', 'Bash']);
const DENY_BASH = /(^|[\s"'=;&|(\\/])\.\.($|[\s"'\\/;&|)])|(^|[\s"'=])~|\$HOME|\$env:|%[A-Za-z_]+%|(^|[\s;&|(])(rm|del|erase|rmdir|rd|format|shutdown|reboot|chmod|chown|sudo|mkfs|dd|ssh|scp|curl|wget|pip3?|pipx|conda|winget|choco|scoop|brew|apt|apt-get)(\s|$)|Remove-Item|Invoke-WebRequest|Invoke-RestMethod|python3?\s+-m\s+pip|git\s+(push|clone|remote)|reg(\.exe)?\s+(add|delete)|net\s+user|npm\s+(i|install)\s+(-g|--global)|taskkill|Stop-Process|Set-ExecutionPolicy/i;

const inside = (base, p) => { const rel = path.relative(base, path.resolve(p)); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); };

// Bash 명령이 out/ 안에서만 도는지 어림으로 본다. 절대 경로는 모두 out/ 안이어야 하고, .. 와 위험한 명령은 거절한다.
function bashAllowed(cmd, outDir) {
  if (typeof cmd !== 'string' || !cmd.trim()) return { ok: false, why: '빈 명령이에요' };
  if (DENY_BASH.test(cmd)) return { ok: false, why: '이 명령은 허용하지 않아요 (삭제·설치·네트워크·상위 경로)' };
  const abs = (cmd.match(/[A-Za-z]:[\\/][^\s"'`;|&)]*/g) || []).concat((cmd.match(/(?:^|[\s"'=(])\/[^\s"'`;|&)]+/g) || []).map(x => x.trim().replace(/^["'=(]/, '')));
  const bad = abs.find(a => !inside(outDir, a));
  if (bad) return { ok: false, why: `out/ 밖 경로는 쓸 수 없어요: ${clip(bad, 80)}` };
  return { ok: true };
}

function createClaude(opts) {
  opts = opts || {};
  const outDir = opts.outDir || process.cwd();
  const canAccess = opts.canAccess || (() => false);
  const log = (kind, data) => { if (opts.logger) opts.logger.log('claude', kind, data); };
  let sdk = opts.sdk || null;
  let active = null;
  const started = new Set();                // 이 프로세스에서 이미 만든(또는 이어받은) 세션 id

  async function loadSdk() {
    if (sdk) return sdk;
    try { sdk = await import('@anthropic-ai/claude-agent-sdk'); }
    catch (e) { throw new EngineError('Claude Agent SDK를 불러오지 못했어요 (npm install이 되었나요?): ' + e.message, 'not-installed'); }
    return sdk;
  }

  async function open(o) {
    o = o || {};
    const s = await loadSdk();
    if (o.resumeId) {
      if (started.has(o.resumeId)) return { sessionId: o.resumeId, resumed: true };
      let info;
      try { info = s.getSessionInfo ? await s.getSessionInfo(o.resumeId, { dir: outDir }) : undefined; } catch (_) { info = undefined; }
      if (info) { started.add(o.resumeId); return { sessionId: o.resumeId, resumed: true }; }
    }
    return { sessionId: crypto.randomUUID(), resumed: false };       // 세션 파일은 첫 턴에 만들어진다
  }

  // 도구 호출 하나를 허용할지 정한다. 허용 목록에 넣지 않은 도구는 모두 여기로 온다.
  function makeCanUseTool(mode, emit) {
    const say = (ok, name, what) => { emit({ kind: 'tool', text: `도구 ${ok ? '허용' : '거절'} · ${name} ${clip(what, 90)}` }); log('tool', { name, ok, what: clip(what, 120) }); };
    const deny = (name, what, message) => { say(false, name, what); return { behavior: 'deny', message }; };
    const allow = (name, what, input) => { say(true, name, what); return { behavior: 'allow', updatedInput: input }; };
    return async (name, input) => {
      input = input || {};
      switch (name) {
        case 'WebSearch': case 'WebFetch': return { behavior: 'allow', updatedInput: input };
        case 'Read': {
          const p = input.file_path;
          return p && canAccess(path.resolve(outDir, String(p)), 'read') ? allow(name, p, input) : deny(name, p, 'Read는 .hunchtrail/ 안의 파일만 읽을 수 있어요. 필요한 상태는 요청 본문에 들어 있어요.');
        }
        case 'Grep': case 'Glob': {
          const p = input.path ? path.resolve(outDir, String(input.path)) : outDir;
          return canAccess(p, 'read') ? allow(name, input.pattern || p, input) : deny(name, p, `${name}는 .hunchtrail/ 안에서만 찾을 수 있어요.`);
        }
        case 'Write': case 'Edit': case 'NotebookEdit': {
          const p = input.file_path || input.notebook_path;
          if (mode !== 'write') return deny(name, p, '이 턴은 읽기 전용이에요. 결과는 최종 응답 JSON으로 내세요.');
          return p && canAccess(path.resolve(outDir, String(p)), 'write') ? allow(name, p, input) : deny(name, p, '쓰기는 .hunchtrail/out/ 안에서만 할 수 있어요.');
        }
        case 'Bash': {
          if (mode !== 'write') return deny(name, input.command, '이 턴은 읽기 전용이에요. 명령은 실행할 수 없어요.');
          const b = bashAllowed(input.command, outDir);
          return b.ok ? allow(name, input.command, input) : deny(name, input.command, b.why + '. .hunchtrail/out/ 안에서만 작업하세요.');
        }
        default: return deny(name, '', `${name} 도구는 이 앱에서 쓰지 않아요.`);
      }
    };
  }

  function describeTool(b) {
    const i = b.input || {};
    switch (b.name) {
      case 'WebSearch': return { kind: 'search', text: '웹 검색 · ' + clip(i.query, 120) };
      case 'WebFetch': return { kind: 'search', text: '가져오기 · ' + clip(i.url, 120) };
      case 'Read': return { kind: 'tool', text: '읽기 · ' + clip(i.file_path, 100) };
      case 'Bash': return { kind: 'tool', text: '명령 · ' + clip(i.command, 120) };
      case 'Write': case 'Edit': return { kind: 'tool', text: '쓰기 · ' + clip(i.file_path, 100) };
      case 'StructuredOutput': return null;
      default: return { kind: 'tool', text: `${b.name} · ${clip(i.pattern || i.path || '', 100)}` };
    }
  }

  async function send(sid, req, onEvent) {
    if (active) throw new EngineError('이미 진행 중인 턴이 있어요', 'busy');
    const s = await loadSdk();
    const emit = ev => { try { onEvent && onEvent(ev); } catch (_) { /* 화면 쪽 오류가 턴을 막지 않게 */ } };
    const mode = req.mode === 'write' ? 'write' : 'read';
    const ac = new AbortController();
    const st = { ac, cancelled: false };
    active = st;
    const options = {
      cwd: outDir,
      tools: (mode === 'write' ? WRITE_TOOLS : READ_TOOLS).slice(),
      canUseTool: makeCanUseTool(mode, emit),
      permissionMode: 'default',
      settingSources: [],
      systemPrompt: { type: 'preset', preset: 'claude_code' },
      maxTurns: opts.maxTurns || 40,
      abortController: ac,
      persistSession: true,
      stderr: d => log('stderr', { text: String(d).slice(0, 300) }),
    };
    // 비용 상한은 기본으로 걸지 않는다. SDK의 maxBudgetUsd는 하드 상한이 아니었다 (2.5로 걸었는데 4.6이 나갔다). 명시한 경우에만 넘긴다.
    const cap = opts.maxBudgetUsd || Number(process.env.HUNCHTRAIL_MAX_BUDGET_USD);
    if (cap > 0) options.maxBudgetUsd = cap;
    if (opts.model) options.model = opts.model;
    if (opts.effort) options.effort = opts.effort;
    if (started.has(sid)) options.resume = sid; else options.sessionId = sid;
    if (req.schema) options.outputFormat = { type: 'json_schema', schema: req.schema };
    log('turn', { mode, resume: !!options.resume, schema: !!req.schema, chars: String(req.text || '').length });

    let result = null;
    let lastStructured = null;          // 모델이 StructuredOutput 도구로 낸 마지막 응답 (SDK의 스키마 검증을 못 넘겨도 우리가 다시 검증한다)
    try {
      const q = s.query({ prompt: req.text, options });
      for await (const m of q) {
        if (m.type === 'system' && m.subtype === 'init') {
          started.add(sid);
          log('init', { model: m.model, tools: (m.tools || []).length, apiKeySource: m.apiKeySource });
          emit({ kind: 'think', text: `Claude 세션 시작 · ${m.model || ''}` });
        } else if (m.type === 'assistant' && m.message && Array.isArray(m.message.content)) {
          for (const b of m.message.content) {
            if (b.type === 'tool_use') { if (b.name === 'StructuredOutput' && b.input && typeof b.input === 'object') lastStructured = b.input; const d = describeTool(b); if (d) emit(d); }
            else if (b.type === 'text' && b.text && b.text.trim() && !req.schema) emit({ kind: 'think', text: clip(b.text, 160) });
          }
        } else if (m.type === 'result') { result = m; break; }
      }
    } catch (e) {
      if (st.cancelled || (e && (e.name === 'AbortError' || /abort/i.test(String(e.message))))) { if (active === st) active = null; return { status: 'cancelled', finalText: '', files: [] }; }
      if (active === st) active = null;
      const msg = String((e && e.message) || e);
      log('error', { message: clip(msg, 300) });
      if (/not logged in|please run \/login|authentication|invalid api key|unauthorized|401/i.test(msg)) throw new EngineError('Claude 로그인이 필요해요 (터미널에서 claude 로 로그인하세요)', 'not-logged-in');
      throw new EngineError('Claude 호출에 실패했어요: ' + clip(msg, 200), 'sdk');
    }
    if (active === st) active = null;
    if (st.cancelled) return { status: 'cancelled', finalText: '', files: [] };
    if (!result) return { status: 'failed', finalText: '', files: [], error: 'Claude가 결과 없이 끝났어요' };
    log('result', { subtype: result.subtype, is_error: result.is_error, turns: result.num_turns, ms: result.duration_ms, cost: result.total_cost_usd, denials: (result.permission_denials || []).length });
    return toResult(result, lastStructured);
  }

  // lastStructured: SDK가 스키마 재시도를 다 써서 실패로 끝낸 경우에도, 조사해 온 마지막 응답은 버리지 않는다.
  // 서버가 제안을 하나씩 다시 검증해서 맞는 것만 받고 어긋난 것은 이유와 함께 버린다 (ops.applyOps).
  function toResult(r, lastStructured) {
    const text = typeof r.result === 'string' ? r.result : '';
    if (r.subtype === 'success' && !r.is_error) {
      const so = r.structured_output;
      return { status: 'completed', finalText: so != null ? (typeof so === 'string' ? so : JSON.stringify(so)) : text, files: [] };
    }
    if ((r.subtype === 'error_max_structured_output_retries' || r.subtype === 'error_max_budget_usd') && lastStructured) {
      // 모델이 낸 도구 입력이 JSON으로 읽히지 않으면 SDK는 원문을 __unparsedToolInput에 담아 둔다. 그 글을 서버가 앞부분이라도 건져 본다.
      const raw0 = lastStructured.__unparsedToolInput;
      const unparsed = raw0 == null ? null : (typeof raw0 === 'string' ? raw0 : JSON.stringify(raw0));   // 실제로는 문자열이 아닌 값이 올 수도 있었다 (세 번째 실제 실행)
      log('salvage', { reason: r.subtype, unparsed: !!unparsed, rawType: raw0 == null ? 'none' : typeof raw0, chars: unparsed ? unparsed.length : 0, keys: unparsed ? '' : Object.keys(lastStructured).join(',') });
      return { status: 'completed', finalText: unparsed != null ? unparsed : JSON.stringify(lastStructured), files: [], note: unparsed != null ? 'Claude의 응답 JSON이 깨져 있어서 서버가 읽을 수 있는 부분만 받으려고 했어요' : 'Claude의 스키마 검증은 못 넘겼지만 마지막 응답을 서버가 다시 검증해서 받았어요' };
    }
    let error = text || '턴이 실패했어요', code = r.subtype || null;
    if (r.subtype === 'error_max_turns') error = 'Claude가 턴 횟수 한도에 걸렸어요';
    else if (r.subtype === 'error_max_structured_output_retries') error = 'Claude가 출력 형식(JSON 스키마)을 맞추지 못했어요';
    else if (r.subtype === 'error_max_budget_usd') error = 'Claude가 비용 한도에 걸렸어요';
    if (/usage limit|limit reached|rate limit|out of (extra )?usage|quota/i.test(text)) code = 'usageLimitExceeded';
    return { status: 'failed', finalText: '', files: [], error: clip(error, 300), code };
  }

  function cancel(sid) { void sid; if (active) { active.cancelled = true; try { active.ac.abort(); } catch (_) { /* 이미 끝남 */ } } }
  async function close() { if (active) { active.cancelled = true; try { active.ac.abort(); } catch (_) { /* 무시 */ } active = null; } }

  // 로그인 상태: API 키가 있으면 그대로 연결됨. 없으면 SDK가 쓰는 claude 실행 파일의 `auth status`로 본다.
  async function health() {
    try { await loadSdk(); } catch (e) { return { state: 'not-installed', text: '설치 안 됨 (Claude Agent SDK를 불러오지 못했어요)' }; }
    const env = opts.env || process.env;
    if (env.ANTHROPIC_API_KEY) return { state: 'ok', text: '연결됨 · API 키' };
    const exe = opts.claudePath || resolveClaudeExe();
    if (!exe) return { state: 'error', text: 'claude 실행 파일을 찾지 못했어요' };
    return new Promise(resolve => {
      let out = '', done = false;
      const fin = v => { if (!done) { done = true; resolve(v); } };
      let cp;
      try { cp = spawn(exe, opts.claudeArgs || ['auth', 'status'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: opts.env }); }
      catch (e) { return fin({ state: 'error', text: clip(e.message, 160) }); }
      const timer = setTimeout(() => { try { cp.kill(); } catch (_) { /* 무시 */ } fin({ state: 'error', text: '로그인 상태를 확인하지 못했어요 (시간 초과)' }); }, 20000);
      cp.stdout.on('data', d => { out += d; });
      cp.on('error', e => { clearTimeout(timer); fin({ state: 'error', text: clip(e.message, 160) }); });
      cp.on('close', () => {
        clearTimeout(timer);
        let j = null; try { j = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1)); } catch (_) { /* JSON이 아님 */ }
        if (j && j.loggedIn) fin({ state: 'ok', text: '연결됨 · ' + (j.authMethod === 'claude.ai' ? 'Claude 계정' : (j.authMethod || '로그인됨')) });
        else fin({ state: 'not-logged-in', text: '로그인 안 됨 (터미널에서 claude 로 로그인하세요)' });
      });
    });
  }

  return { id: 'claude', capabilities: { schema: true, webSearch: true }, open, send, cancel, close, health };
}

// SDK가 함께 설치하는 플랫폼별 claude 실행 파일
function resolveClaudeExe() {
  const plat = `${process.platform}-${process.arch}`;
  for (const pkg of [`@anthropic-ai/claude-agent-sdk-${plat}`, `@anthropic-ai/claude-agent-sdk-${plat}-musl`]) {
    try {
      const dir = path.dirname(require.resolve(pkg + '/package.json'));
      for (const n of ['claude.exe', 'claude']) { const p = path.join(dir, n); if (fs.existsSync(p)) return p; }
    } catch (_) { /* 이 플랫폼 패키지가 아니다 */ }
  }
  return null;
}

module.exports = { createClaude, bashAllowed, resolveClaudeExe };
