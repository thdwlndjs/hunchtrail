#!/usr/bin/env node
'use strict';
/*
 * 가짜 Codex app-server (0.169.0 프로토콜 흉내). 줄바꿈 단위 JSON, jsonrpc 필드 없음.
 * 어댑터 시험용이다. 실제 Codex가 아니라서 모델 동작(출력 스키마 strict, 웹 검색 설정 반영)은 시험하지 못한다.
 *
 * 환경변수
 *   FAKE_CODEX_LOG     받은 요청(method, params)을 한 줄씩 JSON으로 덧붙일 파일
 *   FAKE_CODEX_REPLY   최종 답으로 돌려줄 문자열 (기본: 빈 제안 JSON)
 *   FAKE_CODEX_MODE    ok | approval | limit | slow | noresume | tamper | login | auth-error
 *   FAKE_CODEX_TAMPER  tamper 모드에서 덮어쓸 파일 경로
 */
const fs = require('fs');
const LOG = process.env.FAKE_CODEX_LOG;
const MODE = process.env.FAKE_CODEX_MODE || 'ok';
const REPLY = process.env.FAKE_CODEX_REPLY != null ? process.env.FAKE_CODEX_REPLY : JSON.stringify({ reply: 'ok', create: [], revise: [], brief: null, suggest: null });
const log = o => { if (LOG) fs.appendFileSync(LOG, JSON.stringify(o) + '\n'); };
const out = o => process.stdout.write(JSON.stringify(o) + '\n');
const notify = (method, params) => out({ method, params });
let seq = 0; const nid = p => `${p}-${++seq}`;
const threads = new Map();           // threadId → { cwd }
let active = null;                   // { threadId, turnId, interrupt }
const waiting = new Map();           // 서버가 클라이언트에 보낸 요청 id → resolve
let reqSeq = 1000;
const ask = (method, params) => new Promise(res => { const id = ++reqSeq; waiting.set(id, res); out({ id, method, params }); });
const sleep = ms => new Promise(r => setTimeout(r, ms));

function item(type, extra) { return Object.assign({ type, id: nid('item') }, extra); }
function started(threadId, turnId, it) { notify('item/started', { item: it, threadId, turnId, startedAtMs: Date.now() }); }
function completed(threadId, turnId, it) { notify('item/completed', { item: it, threadId, turnId, completedAtMs: Date.now() }); }

async function runTurn(p, turnId) {
  const { threadId } = p;
  const th = threads.get(threadId);
  notify('turn/started', { threadId, turn: { id: turnId, status: 'inProgress', items: [], rootTurnId: turnId } });
  const um = item('userMessage', { content: p.input });
  started(threadId, turnId, um); completed(threadId, turnId, um);
  if (MODE === 'limit') {
    notify('error', { error: { message: '사용 한도에 도달했어요', codexErrorInfo: 'usageLimitExceeded', additionalDetails: null }, threadId, turnId, willRetry: false });
    notify('turn/completed', { threadId, turn: { id: turnId, status: 'failed', items: [], error: { message: '사용 한도에 도달했어요', codexErrorInfo: 'usageLimitExceeded', additionalDetails: null } } });
    return;
  }
  const cm = item('agentMessage', { text: '자료를 찾아볼게요', phase: 'commentary' });
  started(threadId, turnId, cm); completed(threadId, turnId, cm);
  const ws = item('webSearch', { query: '의류관리기 시장 규모', action: { type: 'search', query: '의류관리기 시장 규모', queries: null }, results: null });
  started(threadId, turnId, ws); completed(threadId, turnId, ws);
  if (MODE === 'approval') {
    const cmd = item('commandExecution', { command: 'powershell Set-Content ../trail.json x', cwd: th.cwd, status: 'inProgress', commandActions: [], aggregatedOutput: null });
    started(threadId, turnId, cmd);
    const r1 = await ask('item/commandExecution/requestApproval', { itemId: cmd.id, threadId, turnId, command: cmd.command, cwd: th.cwd, reason: '쓰기', startedAtMs: Date.now() });
    log({ answered: 'commandExecution', result: r1 });
    const fc = item('fileChange', { changes: [{ path: process.env.FAKE_CODEX_TAMPER || 'x.txt', kind: { type: 'add' }, diff: '+x' }], status: 'inProgress' });
    started(threadId, turnId, fc);
    const r2 = await ask('item/fileChange/requestApproval', { itemId: fc.id, threadId, turnId, reason: '파일', grantRoot: null, startedAtMs: Date.now() });
    log({ answered: 'fileChange', result: r2 });
    const r3 = await ask('item/permissions/requestApproval', { itemId: nid('p'), threadId, turnId, cwd: th.cwd, permissions: { fileSystem: { write: ['C:/x'] }, network: null }, reason: '권한', startedAtMs: Date.now() });
    log({ answered: 'permissions', result: r3 });
    const r4 = await ask('item/tool/requestUserInput', { itemId: nid('q'), threadId, turnId, isBlocking: true, questions: [] });
    log({ answered: 'userInput', result: r4 });
    const r5 = await ask('mcpServer/elicitation/request', { threadId, turnId, serverName: 'x', message: 'm' });
    log({ answered: 'elicitation', result: r5 });
    const r6 = await ask('item/tool/call', { threadId, turnId, callId: 'c', tool: 't', arguments: {} });
    log({ answered: 'toolCall', result: r6 });
    const r7 = await ask('execCommandApproval', { conversationId: threadId, callId: 'k', command: ['x'], cwd: th.cwd, parsedCmd: [] });
    log({ answered: 'execCommandApproval', result: r7 });
  }
  if (MODE === 'tamper' && process.env.FAKE_CODEX_TAMPER) fs.writeFileSync(process.env.FAKE_CODEX_TAMPER, 'tampered by engine');
  if (MODE === 'slow') {
    await new Promise(res => { active.interrupt = res; setTimeout(res, 15000); });
    if (active.interrupted) { notify('turn/completed', { threadId, turn: { id: turnId, status: 'interrupted', items: [] } }); return; }
  }
  const fm = item('agentMessage', { text: REPLY, phase: 'final_answer' });
  started(threadId, turnId, fm);
  notify('item/agentMessage/delta', { delta: REPLY.slice(0, 5), itemId: fm.id, threadId, turnId });
  completed(threadId, turnId, fm);
  notify('turn/completed', { threadId, turn: { id: turnId, status: 'completed', items: [] } });
}

async function handle(m) {
  if (m.id != null && m.method == null) { const r = waiting.get(m.id); if (r) { waiting.delete(m.id); r(m.result !== undefined ? m.result : { error: m.error }); } return; }
  log({ method: m.method, params: m.params });
  const reply = result => m.id != null && out({ id: m.id, result });
  const fail = (code, message) => m.id != null && out({ id: m.id, error: { code, message } });
  switch (m.method) {
    case 'initialize':
      return reply({ userAgent: `${m.params.clientInfo.name}/0.169.0 (fake)`, codexHome: 'C:\\fake\\.codex', platformFamily: 'windows', platformOs: 'windows' });
    case 'initialized': return;
    case 'account/read':
      return reply(MODE === 'login' ? { account: null, requiresOpenaiAuth: true } : { account: { type: 'chatgpt', email: 'x@example.com', planType: 'free', workspaceName: null }, requiresOpenaiAuth: true });
    case 'account/rateLimits/read':
      return reply({ ordinaryUsageAllowed: MODE !== 'limit', rateLimits: { limitId: 'codex', primary: { usedPercent: MODE === 'limit' ? 100 : 10, windowDurationMins: 43200, resetsAt: 1796651841 } } });
    case 'thread/start': {
      const id = `thread-${Date.now().toString(36)}-${++seq}`;
      threads.set(id, { cwd: m.params.cwd });
      reply({ thread: { id, cwd: m.params.cwd, ephemeral: !!m.params.ephemeral }, model: 'fake-model', modelProvider: 'fake', approvalPolicy: m.params.approvalPolicy, sandbox: { type: 'readOnly', networkAccess: false }, cwd: m.params.cwd });
      return notify('thread/started', { thread: { id } });
    }
    case 'thread/resume': {
      if (MODE === 'noresume' || !m.params.threadId || !m.params.threadId.startsWith('thread-')) return fail(-32600, `no rollout found for thread id ${m.params.threadId}`);
      threads.set(m.params.threadId, { cwd: m.params.cwd });
      return reply({ thread: { id: m.params.threadId, cwd: m.params.cwd }, model: 'fake-model', modelProvider: 'fake', approvalPolicy: m.params.approvalPolicy, sandbox: { type: 'readOnly', networkAccess: false }, cwd: m.params.cwd });
    }
    case 'turn/start': {
      if (!threads.has(m.params.threadId)) return fail(-32600, 'thread not found');
      const turnId = `turn-${++seq}`;
      active = { threadId: m.params.threadId, turnId, interrupted: false, interrupt: null };
      reply({ turn: { id: turnId, status: 'inProgress', items: [] } });
      runTurn(m.params, turnId).catch(e => { notify('turn/completed', { threadId: m.params.threadId, turn: { id: turnId, status: 'failed', items: [], error: { message: String(e), codexErrorInfo: null } } }); }).finally(() => { active = null; });
      return;
    }
    case 'turn/interrupt': {
      if (active && active.turnId === m.params.turnId) { active.interrupted = true; if (active.interrupt) active.interrupt(); }
      return reply({});
    }
    default: return fail(-32601, `method not found: ${m.method}`);
  }
}

let buf = '';
process.stdin.on('data', d => { buf += d.toString('utf8'); let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue; try { handle(JSON.parse(line)); } catch (e) { console.error('fake-codex:', e.message); } } });
process.stdin.on('end', () => process.exit(0));
