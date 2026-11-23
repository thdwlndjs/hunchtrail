#!/usr/bin/env node
'use strict';
/*
 * 가짜 ACP 에이전트 (Agent Client Protocol, JSON-RPC 2.0 over stdio). 헤르메스 어댑터 시험용이다.
 * 실제 hermes가 아니라서 GPT 연결, 웹 검색 도구, PPT 생성 같은 실제 동작은 시험하지 못한다.
 *
 * 환경변수
 *   FAKE_ACP_LOG     받은 요청을 한 줄씩 JSON으로 덧붙일 파일
 *   FAKE_ACP_REPLY   최종 답 텍스트 (기본: 빈 제안 JSON). FAKE_ACP_SPLIT=1이면 여러 조각으로 나눠 보낸다
 *   FAKE_ACP_MODE    ok | permission | slow | noload | auth | refusal | maxtokens
 *   FAKE_ACP_PATHS   permission 모드에서 edit 요청에 쓸 경로(쉼표 구분)
 */
const fs = require('fs');
const LOG = process.env.FAKE_ACP_LOG;
const MODE = process.env.FAKE_ACP_MODE || 'ok';
const REPLY = process.env.FAKE_ACP_REPLY != null ? process.env.FAKE_ACP_REPLY : JSON.stringify({ reply: 'ok', create: [], revise: [], brief: null, suggest: null });
const log = o => { if (LOG) fs.appendFileSync(LOG, JSON.stringify(o) + '\n'); };
const out = o => process.stdout.write(JSON.stringify(Object.assign({ jsonrpc: '2.0' }, o)) + '\n');
const notify = (method, params) => out({ method, params });
let seq = 0, reqSeq = 1000;
const sessions = new Set();
const waiting = new Map();
let current = null;
const ask = (method, params) => new Promise(res => { const id = ++reqSeq; waiting.set(id, res); out({ id, method, params }); });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const upd = (sessionId, update) => notify('session/update', { sessionId, update });

async function prompt(m) {
  const { sessionId } = m.params;
  current = { id: m.id, sessionId, cancelled: false, wake: null };
  upd(sessionId, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: '요청을 살펴보는 중입니다. ' } });
  upd(sessionId, { sessionUpdate: 'tool_call', toolCallId: 'tc-1', title: '웹 검색: 의류관리기 시장 규모', kind: 'search', status: 'pending' });
  upd(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'tc-1', status: 'completed' });
  if (MODE === 'permission') {
    const ph = (kind, title, locations, toolCallId) => ask('session/request_permission', {
      sessionId, toolCall: { toolCallId, title, kind, status: 'pending', locations: locations.map(path => ({ path })) },
      options: [{ optionId: 'a1', name: '허용', kind: 'allow_once' }, { optionId: 'a2', name: '항상 허용', kind: 'allow_always' }, { optionId: 'r1', name: '거절', kind: 'reject_once' }],
    });
    const rr = await ph('read', 'trail.json 읽기', [process.env.FAKE_ACP_READ || 'trail.json'], 'tc-r');
    log({ answered: 'read', result: rr });
    const rx = await ph('execute', '명령 실행', [], 'tc-x');
    log({ answered: 'execute', result: rx });
    const rf = await ph('fetch', '웹 가져오기', ['https://example.com/a'], 'tc-f');
    log({ answered: 'fetch', result: rf });
    for (const [i, p] of (process.env.FAKE_ACP_PATHS || '').split(',').filter(Boolean).entries()) {
      const re = await ph('edit', '파일 편집', [p], 'tc-e' + i);
      log({ answered: 'edit:' + p, result: re });
    }
  }
  if (MODE === 'slow') {
    await new Promise(res => { current.wake = res; setTimeout(res, 15000); });
    if (current.cancelled) { out({ id: m.id, result: { stopReason: 'cancelled' } }); current = null; return; }
  }
  if (MODE === 'refusal') { out({ id: m.id, result: { stopReason: 'refusal' } }); current = null; return; }
  const text = REPLY;
  const parts = process.env.FAKE_ACP_SPLIT ? [text.slice(0, 7), text.slice(7, 20), text.slice(20)] : [text];
  for (const t of parts) { if (t) upd(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: t } }); await sleep(1); }
  out({ id: m.id, result: { stopReason: MODE === 'maxtokens' ? 'max_tokens' : 'end_turn' } });
  current = null;
}

function handle(m) {
  if (m.id != null && m.method == null) { const r = waiting.get(m.id); if (r) { waiting.delete(m.id); r(m.result !== undefined ? m.result : { error: m.error }); } return; }
  log({ method: m.method, params: m.params });
  const reply = result => m.id != null && out({ id: m.id, result });
  const fail = (code, message) => m.id != null && out({ id: m.id, error: { code, message } });
  switch (m.method) {
    case 'initialize': return reply({ protocolVersion: 1, agentCapabilities: { loadSession: MODE !== 'noload', promptCapabilities: { image: false, audio: false, embeddedContext: false } }, authMethods: [] });
    case 'session/new': {
      if (MODE === 'auth') return fail(-32000, 'Authentication required');
      const id = `sess-${Date.now().toString(36)}-${++seq}`; sessions.add(id); return reply({ sessionId: id });
    }
    case 'session/load': {
      if (MODE === 'noload' || !String(m.params.sessionId).startsWith('sess-')) return fail(-32602, 'unknown session');
      sessions.add(m.params.sessionId); return reply(null);
    }
    case 'session/prompt': if (!sessions.has(m.params.sessionId)) return fail(-32602, 'unknown session'); prompt(m).catch(e => out({ id: m.id, error: { code: -32603, message: String(e) } })); return;
    case 'session/cancel': if (current) { current.cancelled = true; if (current.wake) current.wake(); } return;
    default: return fail(-32601, `method not found: ${m.method}`);
  }
}
let buf = '';
process.stdin.on('data', d => { buf += d.toString('utf8'); let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue; try { handle(JSON.parse(line)); } catch (e) { console.error('fake-acp:', e.message); } } });
process.stdin.on('end', () => process.exit(0));
