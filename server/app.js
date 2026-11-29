'use strict';
/*
 * 서버의 본체. 상태(store)·판단(core)·엔진 요청(어댑터)을 묶는다.
 * 모든 변경은 이 안에서 한 번에 하나씩 일어난다 (JS 단일 스레드 + 동기 변경).
 * 사람의 동작과 엔진 제안 반영이 같은 길을 타므로 서로 덮어쓰지 않는다.
 */

const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const core = require('./core');
const { Store } = require('./store');
const { buildXlsx } = require('./xlsx');
const prompts = require('./prompts');
const { OPS_SCHEMA, parseOps, applyOps, schemaExampleLine } = require('./ops');
const { createMock } = require('./engines/mock');
const { createCodex } = require('./engines/codex');
const { createHermes } = require('./engines/hermes');
const { createClaude } = require('./engines/claude');
const { createLogger } = require('./logger');
const os = require('os');
const pkg = require('../package.json');
const { sampleNodes, sampleBrief, emptyBrief } = require('./sample');
const { TYPES, buildPayload, trailSummary } = require('./payload');
// /다시보기의 렌즈 칩 이름 (칩을 고르지 않으면 현실점검)
const LENS_LABEL = { reality: '현실점검', jobs: '잡스', musk: '머스크' };


// 엔진 표. mock은 개발용이라 dev 실행에서만 쓴다.
const ENGINES = {
  mock: { agent: 'Mock', via: 'dev', label: 'Mock · 개발용', desc: '개발용 가짜 엔진입니다. 실제 조사를 하지 않아요.' },
  codex: { agent: 'Codex', via: 'app-server', label: 'Codex', desc: 'ChatGPT 로그인으로 쓰는 Codex. 웹 검색과 출력 스키마를 지원해요.' },
  hermes: { agent: 'Hermes', via: 'ACP', label: '헤르메스 (GPT)', desc: 'hermes acp로 연결해요. 출력 스키마가 없어서 응답에서 JSON을 꺼내요.' },
  claude: { agent: 'Claude', via: 'Agent SDK', label: 'Claude', desc: 'Claude Code 로그인(구독)이나 API 키로 쓰는 Claude. 웹 검색과 구조화 출력을 지원해요.' },
};
const REAL_ENGINES = ['codex', 'hermes', 'claude'];
const FACTORIES = { mock: opts => createMock(opts), codex: opts => createCodex(opts), hermes: opts => createHermes(opts), claude: opts => createClaude(opts) };

class ActionError extends Error {}

class App extends EventEmitter {
  constructor(opts) {
    super();
    opts = opts || {};
    this.promptsDir = opts.promptsDir;
    this.forceEngine = opts.forceEngine || null;
    this.autoStart = opts.autoStart !== false;          // 직감을 넣어 프로젝트가 시작되면 첫 턴을 출발 정리(start.md)로 자동으로 돌린다
    this.dev = !!opts.dev;                               // mock 엔진은 개발용 실행(--dev)에서만 쓴다
    this.factories = Object.assign({}, FACTORIES, opts.factories || {});
    if (!this.dev) delete this.factories.mock;
    this.engineOpts = { mock: opts.mock || {}, codex: opts.codex || {}, hermes: opts.hermes || {}, claude: opts.claude || {} };
    this.healthCheck = opts.healthCheck !== false;
    this.healths = {};                                   // 엔진 id → { state, text }
    this.store = new Store(opts.dir || process.cwd(), {
      defaultEngine: opts.engine !== undefined ? opts.engine : (this.dev ? 'mock' : null),
      retryMs: opts.retryMs,
      onExternalChange: () => this.emit('warn', { text: '.hunchtrail/trail.json이 이 서버 밖에서 바뀌었어요. 서버는 이 변경을 읽지 않고, 다음 저장 때 덮어써요. 손으로 고쳤다면 서버를 껐다가 다시 켜세요.' }),
    });
    this.running = null;
    this.adapters = {};                                  // 엔진 id → 어댑터 (필요할 때 만든다)
    this.logger = null;
    this.boot = require('crypto').randomUUID();
    this.chatSeq = 0;
  }

  init() {
    this.store.init();
    this.logger = createLogger(path.join(this.store.dir, 'logs'));
    // 고른 엔진이 지금 실행에서 쓸 수 없는 것(예: 개발용 mock)이면 다시 고르게 한다
    if (!this.session.engine || !this.factories[this.session.engine]) { this.session.engine = this.dev ? 'mock' : null; this.store.touch('session'); }
    // --engine: 스킬을 부른 에이전트에 맞춰 엔진을 정한다. 저장된 엔진과 다르면 바꾸고 새 세션으로 시작한다
    const fe = this.forceEngine;
    if (fe && this.factories[fe] && this.session.engine !== fe) {
      const prev = this.session.engine;
      this.session.engine = fe; this.session.sessionId = null; this.session.fresh = this.T.nodes.length > 0;
      if (prev && this.T.nodes.length) this.chat.thread.push({ kind: 'note', text: '연결 · ' + ENGINES[fe].label });
      this.store.touch('session', 'chat');
    }
    this.logger.log('app', 'start', { version: pkg.version, node: process.version, platform: process.platform, engine: this.session.engine, dev: this.dev });
    this.refreshHealth(this.session.engine ? [this.session.engine] : REAL_ENGINES.filter(id => this.factories[id]));
    return this;
  }

  get health() { return this.healths[this.session.engine] || { state: 'unknown', text: '' }; }

  get T() { return this.store.T; }
  get chat() { return this.store.chat; }
  get session() { return this.store.session; }

  /* ---------- 화면에 내려줄 상태 ---------- */
  snapshot() {
    return { trail: this.trailView(), chat: this.chatView(), engine: this.engineView() };
  }
  // boot·rev·seq: 화면이 오래된 상태로 새 상태를 덮어쓰지 않게 하는 순서표. 서버가 다시 켜지면 boot가 바뀐다.
  trailView() { const T = this.T; return { boot: this.boot, rev: this.store.rev, nodes: T.nodes, brief: T.brief, briefSections: core.BRIEF_SECTIONS, judgments: T.judgments, mut: T.mut }; }
  chatView() { return { boot: this.boot, seq: this.chatSeq, thread: this.chat.thread, intents: this.chat.intents }; }
  engineView() {
    const s = this.session;
    const ids = Object.keys(this.factories).filter(id => ENGINES[id]);
    return {
      id: s.engine, available: ids, session: s.n, sessionId: s.sessionId,
      status: this.running ? 'busy' : 'ready', fresh: !!s.fresh, health: this.health, healths: this.healths, dev: this.dev,
      table: Object.fromEntries(ids.map(k => [k, { label: ENGINES[k].label, desc: ENGINES[k].desc, agent: ENGINES[k].agent, via: ENGINES[k].via }])),
    };
  }
  _emitTrail() { this.emit('trail', this.trailView()); }
  _emitChat() { this.chatSeq++; this.emit('chat', this.chatView()); }
  _emitEngine() { this.emit('engine', this.engineView()); }

  /* ---------- 변경 공통 ---------- */
  // fn(fx)가 trail을 고친다. 끝나면 대화 항목·요청 상태를 정리하고 저장·알림을 한다.
  _mutate(fn) {
    const fx = { thread: [], toast: null };
    const res = fn(fx) || {};
    fx.thread.forEach(t => this.chat.thread.push(t));
    this._refreshIntents();
    this.store.touch('trail', 'chat');
    this._emitTrail();
    this._emitChat();
    if (fx.toast && !res.toast) res.toast = fx.toast;
    return res;
  }
  _chatOnly(fn) {
    const res = fn() || {};
    this.store.touch('chat');
    this._emitChat();
    return res;
  }
  _trimChat() {
    const c = this.chat;
    if (c.intents.length > 60) c.intents = c.intents.slice(-60);
    const ids = new Set(c.intents.map(i => i.id));
    c.thread = c.thread.filter(m => m.kind !== 'agent' || ids.has(m.id)).slice(-200);
  }
  // 시안의 refreshIntents: 승인할 제안이 모두 처리된 요청은 done으로
  _refreshIntents() {
    const T = this.T;
    this.chat.intents.forEach(it => {
      if (it.status !== 'review') return;
      const hasDraft = (it.results || []).some(r => { const m = core.node(T, r); return m && m.status === 'draft'; });
      const hasRev = (it.revs || []).some(r => { const m = core.node(T, r); return m && m.rev; });
      if (!hasDraft && !hasRev) it.status = 'done';
    });
  }
  activeFor(id) { return this.chat.intents.find(i => i.target === id && (i.status === 'queued' || i.status === 'running')); }

  /* ---------- 사람의 판단: POST /api/actions ---------- */
  act(body) {
    body = body || {};
    const id = typeof body.id === 'string' ? body.id : null;
    const T = this.T;
    const need = () => { if (!id || !core.node(T, id)) throw new ActionError('없는 항목이에요'); return core.node(T, id); };
    switch (body.type) {
      case 'approve': {
        need();
        return this._mutate(fx => ({ lastApproved: core.approve(T, fx, id, false) }));
      }
      case 'undoApprove': {
        need();
        return this._mutate(() => { core.undoApprove(T, id); return { toast: '승인을 취소했어요' }; });
      }
      case 'reject': {
        need();
        return this._mutate(() => ({ parent: core.reject(T, id), toast: '거절했어요' }));
      }
      case 'keep': need(); return this._mutate(() => { core.keep(T, id); });
      case 'exclude': {
        const n = need();
        if (n.id === 's') throw new ActionError('출발 관찰은 제외할 수 없어요');
        if (core.isStruct(n)) throw new ActionError('지형과 갈래는 자리라서 제외할 수 없어요');
        return this._mutate(() => { core.exclude(T, id); return { toast: '제외했어요. Brief와 근거표에서 빠집니다' }; });
      }
      case 'restore': need(); return this._mutate(() => { core.restoreNode(T, id); });
      case 'approveAll': return this._mutate(fx => { core.approveAll(T, fx); return { toast: '모두 승인했어요' }; });
      case 'rejectAll': return this._mutate(() => { core.rejectAll(T); return { toast: '모두 거절했어요' }; });
      case 'add': {
        need();
        const nid = (() => { let r = null; this._mutate(() => { r = core.addDirect(T, id); }); return r; })();
        if (!nid) throw new ActionError('여기에는 하위 항목을 추가할 수 없어요');
        return { id: nid };
      }
      case 'remove': {
        const n = need();
        if (n.id === 's') throw new ActionError('출발 관찰은 삭제할 수 없어요');
        if (core.isStruct(n)) throw new ActionError('지형과 갈래는 자리라서 삭제할 수 없어요');
        return this._mutate(() => ({ parent: core.removeNode(T, id) }));
      }
      case 'edit': {
        need();
        return this._mutate(fx => { core.edit(T, fx, id, body.patch || {}); });
      }
      case 'editBrief': return this._mutate(() => { core.editBrief(T, body.patch || {}); return { toast: 'Brief를 저장했어요' }; });
      default: throw new ActionError('알 수 없는 동작이에요: ' + body.type);
    }
  }

  /* ---------- 엔진 요청: POST /api/intents ---------- */
  requestIntents(body) {
    body = body || {};
    if (body.type === 'research' && body.targets === 'gaps') return this.fillGaps();
    return this.createIntent(body.type, body.target, body.text, { lens: body.lens, variant: body.variant });
  }

  _needEngine() { if (!this.session.engine) throw new ActionError('먼저 엔진을 골라주세요'); }
  _needSeed() { if (!core.node(this.T, 's')) throw new ActionError('먼저 직감 한 줄로 시작하세요'); }

  fillGaps() {
    this._needEngine();
    this._needSeed();
    const T = this.T;
    const ts = core.gapTargets(T, id => this.activeFor(id));
    if (!ts.length) throw new ActionError('/조사로 채울 빈 곳이 없어요');
    const { r } = core.counts(T);
    const gr = T.nodes.filter(n => { const g = core.gapOf(T, n); return g && g.type === 'research'; }).length;
    const js = core.drainJudgments(T);
    const ids = [];
    try {
      ts.forEach((id, i) => ids.push(this._createIntent('research', id, '빈 곳·재확인 채우기', { noUser: true, js: i === 0 ? js : [] }).id));
    } catch (e) {
      // 하나도 만들지 못했으면 꺼낸 판단을 돌려놓는다
      if (!ids.length) T.judgments = js.concat(T.judgments);
      if (!ids.length) throw e;
    }
    // 사용자 메시지는 첫 요청 앞에 한 번만 붙인다
    const first = this.chat.thread.findIndex(m => m.kind === 'agent' && m.id === ids[0]);
    this.chat.thread.splice(first, 0, { kind: 'user', text: `/조사 · 빈 곳 ${gr}개 · 재확인 ${r}개 채워줘`, type: 'research', js: js.map(core.fmtJ) });
    this._afterCreate();
    return { ids };
  }

  createIntent(type, targetId, text, extra) {
    if (!TYPES[type]) throw new ActionError('알 수 없는 요청이에요');
    this._needEngine();
    this._needSeed();
    const it = this._createIntent(type, targetId, text, Object.assign({}, extra || {}));
    this._afterCreate();
    return { id: it.id };
  }

  _createIntent(type, targetId, text, opt) {
    const T = this.T;
    let t = core.node(T, targetId) || core.node(T, 's');
    if (type === 'research' || type === 'free' || type === 'lens') {
      if (t.status === 'draft' || t.rev) throw new ActionError('먼저 승인하거나 거절한 뒤 요청할 수 있어요');
      if (!core.alive(T, t)) throw new ActionError('제외된 항목이에요. 되살린 뒤 요청하세요');
      const d = this.activeFor(t.id);
      if (d && d.type === type) throw new ActionError('같은 요청이 이미 진행 중이에요');
    } else {
      t = core.node(T, 's');                              // 출발 정리·지형·정리·PPT는 늘 출발 관찰이 대상이다 (지형 결과의 부모는 항상 출발 관찰)
      if (type === 'start' || type === 'terrain') {
        const d = this.activeFor(t.id);
        if (d && d.type === type) throw new ActionError('같은 요청이 이미 진행 중이에요');
      }
      if (type === 'terrain') core.ensureLandscape(T);      // 결과를 받을 지형·갈래 자리를 먼저 만든다 (엔진이 갈래 id를 보고 붙인다)
    }
    const js = opt.js !== undefined ? opt.js : core.drainJudgments(T);
    const s = this.session;
    const it = {
      id: core.uid('i'), type, target: t.id, text: String(text || '').trim().slice(0, 4000), status: 'queued', created: core.now(),
      steps: [], results: [], revs: [], progress: 0, withSummary: !!s.fresh, js: js.map(x => x),
    };
    if (type === 'lens') it.lens = Object.prototype.hasOwnProperty.call(LENS_LABEL, opt.lens) ? opt.lens : 'reality';   // 칩을 안 고르면 현실점검
    if (opt.variant === 'expand' && type === 'start') it.variant = 'expand';
    s.fresh = false;
    const ruleLabel = type === 'free' ? null : type === 'lens' ? `/다시보기 · ${LENS_LABEL[it.lens]} 규칙` : type === 'terrain' ? '/지형 규칙 + 근거 결과·출처 규칙' : TYPES[type].label + ' 규칙';
    it.sum = ['trail 약속', ruleLabel,
      (type === 'research' || type === 'free' || type === 'lens') ? '@' + core.short(t.title, 10) : null,
      it.withSummary ? 'trail 요약' : null, js.length ? `판단 ${js.length}건` : null].filter(Boolean).join(' + ');
    this.chat.intents.push(it);
    if (!opt.noUser) this.chat.thread.push({ kind: 'user', text: it.text, type, lens: it.lens, target: (type === 'research' || type === 'free' || type === 'lens') ? t.id : null, js: js.map(core.fmtJ) });
    this.chat.thread.push({ kind: 'agent', id: it.id });
    return it;
  }

  _afterCreate() {
    this._trimChat();
    this.store.touch('trail', 'chat', 'session');
    this._emitTrail(); this._emitChat();
    this.pump();
  }

  cancelIntent(id) {
    const it = this.chat.intents.find(i => i.id === id);
    if (!it) throw new ActionError('없는 요청이에요');
    if (it.status === 'queued') {
      this.T.judgments = (it.js || []).concat(this.T.judgments);
      this.chat.intents = this.chat.intents.filter(x => x !== it);
      this.chat.thread = this.chat.thread.filter(x => !(x.kind === 'agent' && x.id === it.id));
      this.store.touch('trail', 'chat');
      this._emitTrail(); this._emitChat();
      return {};
    }
    if (it.status === 'running') {
      it.cancel = true;
      this._cancelRunning();
      return {};
    }
    throw new ActionError('이미 끝난 요청이에요');
  }

  pump() {
    if (this.running) return;
    const nx = this.chat.intents.find(i => i.status === 'queued');
    if (!nx) { this._emitEngine(); return; }
    this.run(nx).catch(e => console.error('[hunchtrail] 요청 처리 중 오류:', e));
  }

  _cancelRunning() {
    const ad = this.adapters[this.session.engine];
    if (ad && this.session.sessionId) { try { ad.cancel(this.session.sessionId); } catch (_) { /* 이미 끝났다 */ } }
  }

  async _adapterFor(id) {
    if (this.closed) throw new Error('서버가 닫혔어요');
    if (this.adapters[id]) return this.adapters[id];
    const f = this.factories[id];
    if (!f) throw new Error(`${ENGINES[id] ? ENGINES[id].label : id} 연결은 아직 만들지 않았어요`);
    this.adapters[id] = f(Object.assign({ dir: this.store.dir, outDir: this.store.outDir, canAccess: (p, mode) => this.canAccess(p, mode), logger: this.logger }, this.engineOpts[id] || {}));
    return this.adapters[id];
  }
  _adapter() { return this._adapterFor(this.session.engine); }

  // 엔진 상태(설치·로그인·한도). ids를 주면 그 엔진들을, 안 주면 지금 고른 엔진을 확인한다.
  // 고르지 않은 엔진은 확인한 뒤 프로세스를 닫는다 (엔진 선택 화면에서 세 엔진을 한꺼번에 보여주기 위해 띄웠을 뿐이다).
  async refreshHealth(ids) {
    if (this.healthCheck === false) return;
    ids = (ids && ids.length ? ids : [this.session.engine]).filter(id => id && this.factories[id]);
    await Promise.all(ids.map(async id => {
      if (id === 'mock') { this.healths[id] = { state: 'ok', text: '개발용' }; return; }
      this.healths[id] = { state: 'checking', text: '확인하는 중…' };
      this._emitEngine();
      try {
        const ad = await this._adapterFor(id);
        this.healths[id] = ad.health ? await ad.health() : { state: 'ok', text: '연결됨' };
        if (this.closed) { try { await ad.close(); } catch (_) { /* 무시 */ } return; }
      } catch (e) { this.healths[id] = { state: 'error', text: e.message }; }
      if (this.logger) this.logger.log('app', 'health', { engine: id, state: this.healths[id].state, text: this.healths[id].text });
      if (id !== this.session.engine && this.adapters[id]) { try { await this.adapters[id].close(); } catch (_) { /* 무시 */ } delete this.adapters[id]; }
    }));
    this._emitEngine();
  }

  // 진단 정보: 팀원이 문제를 알려줄 때 붙여 넣는 글. 노드 제목·근거 같은 사업 내용은 넣지 않는다 (개수와 오류만).
  diagnostics() {
    const T = this.T, s = this.session;
    const count = st => T.nodes.filter(n => n.status === st).length;
    const lines = [];
    lines.push(`HunchTrail 진단 정보 · ${new Date().toISOString()}`);
    lines.push(`버전 ${pkg.version} · node ${process.version} · ${process.platform} ${process.arch} ${os.release()}${this.dev ? ' · dev' : ''}`);
    lines.push(`프로젝트 폴더: ${this.store.root.split(os.homedir()).join('~')}`);   // 사용자 이름이 든 홈 경로는 가린다
    lines.push(`노드 ${T.nodes.length}개 (확정 ${count('accepted')} · 승인 대기 ${count('draft')} · 재확인 ${count('recheck')} · 제외 ${count('excluded')}) · 판단 기록 ${T.judgments.length}건 · rev ${this.store.rev}`);
    lines.push(`Brief: ${T.brief && T.brief.updated ? T.brief.updated : '정리 전'}`);
    lines.push('');
    lines.push(`엔진: ${s.engine || '(아직 고르지 않음)'} · 세션 ${s.n} · 세션 id ${s.sessionId ? String(s.sessionId).slice(0, 8) + '…' : '없음'} · ${this.running ? '작업 중' : '대기'}`);
    for (const id of Object.keys(this.factories).filter(k => ENGINES[k])) { const h = this.healths[id]; lines.push(`  ${id}: ${h ? h.state + ' · ' + h.text : '확인 전'}`); }
    const missing = prompts.missing(this.promptsDir);
    lines.push(`프롬프트 파일: ${missing.length ? '없음/빈 파일 ' + missing.length + '개' : '모두 있음'}`);
    lines.push('');
    lines.push('최근 요청 (최대 10개)');
    for (const it of this.chat.intents.slice(-10)) {
      lines.push(`  ${it.created || ''} ${it.type} ${it.status} · ${it.agent || '-'} · 제안 ${(it.results || []).length + (it.revs || []).length} · 못 넣음 ${(it.rejected || []).reduce((n, r) => n + (r.n || 1), 0)}${it.error ? ' · 오류: ' + String(it.error).slice(0, 200) : ''}`);
      if (it.status === 'failed' && it.steps && it.steps.length) lines.push('    마지막 단계: ' + String(it.steps[it.steps.length - 1]).slice(0, 200));
    }
    lines.push('');
    lines.push('최근 엔진 로그 (토큰·키·이메일은 가려져 있어요)');
    for (const l of (this.logger ? this.logger.tail(40) : [])) lines.push(l.length > 400 ? l.slice(0, 400) + '…' : l);
    return lines.join('\n');
  }

  // 엔진이 파일 접근을 물으면 어댑터가 이 함수에 묻는다: 읽기는 .hunchtrail/ 안, 쓰기는 .hunchtrail/out/ 안만
  canAccess(p, mode) {
    const abs = path.resolve(p);
    const inside = (dir) => { const rel = path.relative(dir, abs); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); };
    return mode === 'write' ? inside(this.store.outDir) : inside(this.store.dir);
  }

  async run(it) {
    const s = this.session;
    const eng = ENGINES[s.engine] || ENGINES.mock;
    this.running = it;
    const t0 = Date.now();
    if (this.logger) this.logger.log('app', 'intent-start', { id: it.id, type: it.type, engine: s.engine, mode: it.type === 'ppt' ? 'write' : 'read' });
    it.status = 'running'; it.agent = eng.agent; it.via = eng.via; it.steps = []; it.results = []; it.revs = []; it.out = it.out || {};
    this.store.touch('chat'); this._emitChat(); this._emitEngine();
    this.store.quiet = true;
    const started = Date.now();
    let delivered = false;
    const onEvent = ev => {
      if (!ev || !ev.text) return;
      it.steps.push(String(ev.text).slice(0, 300));
      if (it.steps.length > 80) it.steps.splice(0, it.steps.length - 80);
      this._emitChat();
    };
    try {
      const P = prompts.loadFor(it.type, this.promptsDir, { lens: it.lens });
      const ad = await this._adapter();
      const o = await ad.open(s.sessionId ? { resumeId: s.sessionId } : {});
      if (s.sessionId && !o.resumed) {                // 이전 스레드를 이어받지 못해 새로 열렸다: 첫 턴처럼 trail 요약을 넣는다
        it.withSummary = true;
        it.steps.push('이전 세션을 이어받지 못해 새로 시작했어요');
        it.sum = it.sum.includes('trail 요약') ? it.sum : it.sum + ' + trail 요약';
      }
      if (o.sessionId !== s.sessionId) { s.sessionId = o.sessionId; this.store.touch('session'); }
      let xlsxPath = null;
      if (it.type === 'ppt') xlsxPath = this.writeOutXlsx();
      const hasSchema = !!(ad.capabilities && ad.capabilities.schema);
      const example = hasSchema ? null : schemaExampleLine();      // 스키마를 못 받는 엔진에는 OPS_SCHEMA에서 만든 응답 형식 예시를 붙인다
      it.payload = buildPayload({ T: this.T, it, js: it.js || [], prompts: P, xlsxPath, schemaExample: example });
      this._emitChat();
      await this.store.flush();                       // 엔진이 읽을 trail.json을 최신으로
      it.steps.push(`전송 · ${eng.via} · 세션 ${s.n} · ${it.sum}`);
      this._emitChat();
      delivered = true;
      const req = {
        text: it.payload, schema: hasSchema ? OPS_SCHEMA : null,
        mode: it.type === 'ppt' ? 'write' : 'read',      // PPT 턴만 out/에 쓴다. 나머지는 읽기 전용
        meta: { type: it.type, targetId: it.target, request: it.text, lens: it.lens, variant: it.variant },
      };
      let res = await ad.send(s.sessionId, req, onEvent);
      if (!this.chat.intents.includes(it)) return;    // 그사이 프로젝트가 새로 시작됐다
      let read = null;
      if (res.status === 'completed' && !it.cancel) {
        if (res.note) it.steps.push(res.note);
        read = this._read(it, res, 1);
        if (!read.ok) {
          // 읽지 못했으면 이유와 오류 메시지를 담아 딱 한 번만 다시 요청한다
          it.steps.push(`응답을 읽지 못했어요 · ${read.label}: ${String(read.error).slice(0, 200)} · 한 번만 다시 요청해요`);
          this._emitChat();
          const again = prompts.retryText(this.promptsDir, read.label, read.error) + (example ? '\n\n[응답 형식 예시] ' + example : '');
          res = await ad.send(s.sessionId, Object.assign({}, req, { text: again }), onEvent);
          if (!this.chat.intents.includes(it)) return;
          if (res.status === 'completed' && !it.cancel) { if (res.note) it.steps.push(res.note); read = this._read(it, res, 2); }
        }
      }
      if (res.status === 'cancelled' || it.cancel) {
        this._mutate(() => { it.steps.push('사용자가 취소했어요'); it.status = 'done'; });
        this.T.judgments = (it.js || []).concat(this.T.judgments);
        this._emitTrail();
      } else if (res.status !== 'completed') {
        const err = new Error(res.error || '엔진이 턴을 끝내지 못했어요'); err.code = res.code; throw err;
      } else if (!read.ok) {
        this._failRead(it, read);
      } else {
        this._finish(it, read.ops, eng, started);
      }
    } catch (e) {
      if (this.chat.intents.includes(it)) {
        // 엔진에 전달되지 못한 판단은 되돌려 놓는다 (다음 요청에 다시 실린다)
        if (!delivered) this.T.judgments = (it.js || []).concat(this.T.judgments);
        this._mutate(() => { it.status = 'failed'; it.error = e.message || String(e); it.steps.push('실패: ' + it.error); });
        if (this.logger) this.logger.log('app', 'intent-error', { id: it.id, type: it.type, engine: s.engine, code: e.code || null, message: String(e.message || e).slice(0, 300) });
        if (e.code === 'usageLimitExceeded') { this.healths[s.engine] = { state: 'limit', text: '사용 한도 소진' }; this._emitEngine(); }
        else if (e.code === 'not-installed') { this.healths[s.engine] = { state: 'not-installed', text: '설치 안 됨 (' + (ENGINES[s.engine] ? ENGINES[s.engine].agent : s.engine) + '를 찾지 못했어요)' }; this._emitEngine(); }
        else if (e.code === 'not-logged-in') { this.healths[s.engine] = { state: 'not-logged-in', text: '로그인 안 됨' }; this._emitEngine(); }
      }
    } finally {
      if (this.logger) this.logger.log('app', 'intent-end', { id: it.id, type: it.type, status: it.status, ms: Date.now() - t0, results: (it.results || []).length, revs: (it.revs || []).length, rejected: (it.rejected || []).length });
      await this.guardState(it);
      this.running = null;
      it.progress = 1;
      this.store.touch('chat', 'trail', 'session');
      this._emitChat(); this._emitEngine();
      this.pump();
    }
  }

  // 모든 턴이 끝날 때마다: .hunchtrail/ 상태 파일을 엔진이 바꿨으면 서버 메모리 상태로 덮어쓴다.
  // 샌드박스가 쓰기를 막아 주는지는 환경마다 다르다 (Windows workspaceWrite는 out/ 밖도 쓸 수 있었다). 그래서 샌드박스에 기대지 않는다.
  async guardState(it) {
    try {
      // 서버가 쓰기를 모두 마친 뒤에, 디스크가 서버가 마지막으로 쓴 내용과 같은지 본다. (먼저 flush하면 엔진이 바꾼 파일을 조용히 덮어써서 알릴 수 없다)
      await this.store.idle();
      const bad = [...new Set([...this.store.verify(), ...this.store.tampered])];
      this.store.tampered.clear();
      if (bad.length) {
        await this.store.restore(bad);
        const names = bad.map(k => k + '.json').join(', ');
        it.steps.push('엔진이 바꾼 상태 파일을 서버 상태로 되돌렸어요: ' + names);
        this.chat.thread.push({ kind: 'note', text: `⚠ 엔진이 .hunchtrail/ 상태 파일(${names})을 바꿔서 서버 상태로 되돌렸어요` });
        this.store.touch('chat');
        this.emit('warn', { text: `엔진이 상태 파일(${names})을 바꿔서 서버 상태로 되돌렸어요.` });
      }
    } catch (e) { console.error('[hunchtrail] 상태 파일 검증 실패:', e.message); }
    finally { this.store.quiet = false; }
  }

  // 엔진의 최종 응답을 읽는다 (JSON 문법 → 스키마). 읽지 못한 응답의 원문은 .hunchtrail/raw/에 남긴다.
  _read(it, res, attempt) {
    const text = typeof res.finalText === 'string' ? res.finalText : (res.finalText == null ? '' : JSON.stringify(res.finalText));
    const p = parseOps(text);
    if (p.ok) return p;
    const label = p.kind === 'schema' ? '스키마 위반' : 'JSON 문법 오류';
    const name = this.store.writeRaw(it.id, attempt, text);
    it.rawFiles = (it.rawFiles || []).concat({ attempt, name, len: text.length, kind: p.kind, error: String(p.error).slice(0, 500) });
    return { ok: false, kind: p.kind, label, error: p.error, attempt };
  }

  // 두 번 모두 읽지 못했다. 아무것도 반영하지 않고 실패로 둔다 (원문 두 개는 raw/에 있다).
  _failRead(it, read) {
    it.status = 'failed'; it.failKind = read.kind;
    it.error = `엔진 응답을 두 번 받았지만 읽지 못했어요 (${read.label}): ${String(read.error).slice(0, 300)}`;
    it.steps.push(it.error);
    this._mutate(() => {});
  }

  _finish(it, ops, eng, started) {
    let result = { applied: 0, skipped: 0 };
    this._mutate(() => { result = applyOps(this.T, it, ops, { agent: eng.agent }); });
    let files = [];
    if (it.type === 'ppt') {
      files = this.newOutFiles(started, '.pptx');
      it.out = { kind: 'ppt', files };
      if (files.length) this.emit('file', { files });
      else it.steps.push('엔진이 .pptx를 만들지 않았어요');
    }
    const requested = (ops.create || []).length + (ops.revise || []).length;
    const productive = !!(it.results.length || it.revs.length || (it.type === 'brief' && it.out && it.out.kind === 'brief') || files.length);
    if (requested && !productive && result.skipped) {
      it.status = 'failed'; it.failKind = 'rejected'; it.error = `제안 ${result.skipped}개를 모두 넣지 못했어요`;
    } else if (!productive && !requested && !(typeof ops.reply === 'string' && ops.reply.trim())) {
      // 제안도 설명(reply)도 없이 끝난 것은 "할 일이 없다고 판단한 것"이 아니라 아무 말이 없는 것이다. 설명이 있으면 정상으로 본다.
      it.status = 'failed'; it.failKind = 'empty'; it.error = '엔진이 제안도 설명도 없이 끝났어요 (빈 응답). 반영한 것은 없어요';
    } else it.status = productive ? 'review' : 'done';
    this._mutate(() => {});
    const k = it.results.length + it.revs.length;
    if (k || result.skipped) this.emit('toast', { text: `${eng.agent}: 제안 ${k}개 · 승인 대기` + (result.skipped ? ` · ${result.skipped}개는 넣지 못했어요` : '') });
  }

  newOutFiles(sinceMs, ext) {
    try {
      return fs.readdirSync(this.store.outDir)
        .filter(f => f.toLowerCase().endsWith(ext))
        .filter(f => fs.statSync(path.join(this.store.outDir, f)).mtimeMs >= sinceMs - 1000);
    } catch (_) { return []; }
  }

  /* ---------- 새 대화 · 엔진 전환 · 새 프로젝트 ---------- */
  newSession(body) {
    body = body || {};
    const s = this.session;
    const eid = body.engine;
    if (eid && eid !== s.engine) {
      if (!ENGINES[eid]) throw new ActionError('알 수 없는 엔진이에요');
      if (!this.factories[eid]) throw new ActionError(eid === 'mock' ? '개발용 엔진은 --dev로 실행할 때만 쓸 수 있어요' : `${ENGINES[eid].label} 연결은 아직 만들지 않았어요`);
      if (this.running) throw new ActionError('진행 중인 요청이 끝난 뒤에 바꿀 수 있어요');
      const first = !s.engine;                          // 처음 고르는 것이면 바꾼 게 아니라 정한 것이다
      s.engine = eid; s.sessionId = null; s.fresh = this.T.nodes.length > 0;
      if (this.logger) this.logger.log('app', 'engine-chosen', { engine: eid, first });
      if (!first) this.chat.thread.push({ kind: 'note', text: '연결 · ' + ENGINES[eid].label });
      this.refreshHealth([eid]);
    } else {
      s.n++; s.sessionId = null; s.fresh = true;
      const a = this.T.nodes.filter(n => n.status === 'accepted' && core.alive(this.T, n)).length;
      const { g, r } = core.counts(this.T);
      this.chat.thread.push({ kind: 'note', text: `— 새 대화 · 세션 ${s.n} · 확정 ${a}개 · 빈 곳 ${g} · 재확인 ${r}을 첫 턴에 넣어 시작해요 —` }, { kind: 'welcome' });
    }
    this._trimChat();
    this.store.touch('chat', 'session');
    this._emitChat(); this._emitEngine();
    return {};
  }

  // seed: 직감 한 줄. sample: 예시 데이터로 되돌리기. blank: 빈 프로젝트("직감 한 줄로 시작" 화면)로 되돌리기
  startProject(body) {
    body = body || {};
    if (this.running) { this.running.cancel = true; this._cancelRunning(); }
    const s = this.session;
    if (body.sample) {
      this.store.T = { nodes: sampleNodes(), brief: sampleBrief(), judgments: [], mut: 0 };
    } else if (body.blank) {
      this.store.T = { nodes: [], brief: emptyBrief(), judgments: [], mut: 0 };
    } else {
      const v = String(body.seed || '').trim().slice(0, 500);
      if (!v) throw new ActionError('직감 한 줄을 적어주세요');
      this.store.T = {
        nodes: [core.mk('s', 'seed', null, core.short(v, 28), { main: v })],
        brief: Object.assign(emptyBrief(), { title: core.short(v, 28) }),
        judgments: [], mut: 0,
      };
    }
    this.store.chat = { thread: body.blank ? [] : [{ kind: 'welcome' }], intents: [] };
    this.store.clearRaw();
    s.n++; s.sessionId = null; s.fresh = false;
    this.store.touch('trail', 'chat', 'session');
    // 직감을 넣어 시작하면 첫 엔진 턴을 출발 정리로 자동으로 돌린다 (예시 데이터와 엔진을 아직 안 골랐을 때는 건너뛴다)
    if (!body.sample && !body.blank && this.autoStart && s.engine) {
      this.chat.thread.push({ kind: 'user', text: core.node(this.T, 's').fields.main, type: 'start', target: null, js: [] });
      this._createIntent('start', 's', '', { noUser: true, js: [] });
      this._afterCreate();
    }
    this._emitTrail(); this._emitChat(); this._emitEngine();
    return {};
  }

  /* ---------- 결과물 ---------- */
  xlsxBytes() { return buildXlsx(core.rows(this.T), this.T.brief); }
  xlsxName() { return `${(this.T.brief.title || 'hunchtrail').replace(/[\\/:*?"<>|]/g, '_')}_근거표.xlsx`; }
  writeOutXlsx() {
    const file = path.join(this.store.outDir, this.xlsxName());
    fs.writeFileSync(file, this.xlsxBytes());
    return file;
  }
  outFile(name) {
    if (typeof name !== 'string' || !name || /[\\/]/.test(name) || name.includes('..') || name.includes('\0')) return null;
    if (!/\.(pptx|xlsx)$/i.test(name)) return null;
    const p = path.join(this.store.outDir, name);
    if (!this.canAccess(p, 'write')) return null;
    try { return fs.statSync(p).isFile() ? p : null; } catch (_) { return null; }
  }

  async close() {
    this.closed = true;
    await this.store.flush();
    this.store.close();
    for (const ad of Object.values(this.adapters)) { try { await ad.close(); } catch (_) { /* 무시 */ } }
    this.adapters = {};
  }
}

module.exports = { App, ActionError, buildPayload, trailSummary, ENGINES, TYPES, REAL_ENGINES, LENS_LABEL };
