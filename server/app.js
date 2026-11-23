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
const { OPS_SCHEMA, parseOps, applyOps } = require('./ops');
const { createMock } = require('./engines/mock');
const { createCodex } = require('./engines/codex');
const { sampleNodes, sampleBrief, emptyBrief } = require('./sample');
const { TYPES, buildPayload, trailSummary } = require('./payload');


// 엔진 표. 5-1에서는 mock만 연결되어 있다 (Codex는 5-2).
const ENGINES = {
  mock: { agent: 'Mock', via: 'dev', label: 'Mock · 개발용', desc: '개발용 가짜 엔진입니다. 실제 조사를 하지 않아요.' },
  codex: { agent: 'Codex', via: 'app-server', label: 'Codex · app-server', desc: 'codex app-server(stdio JSON-RPC)로 스레드를 이어 받아 턴을 실행합니다.' },
  hermes: { agent: 'Hermes', via: 'ACP', label: 'Hermes · ACP', desc: 'hermes acp로 세션을 이어 받아 턴을 실행합니다.' },
  claude: { agent: 'Claude Code', via: 'Agent SDK', label: 'Claude Code · Agent SDK', desc: 'Claude Agent SDK로 세션을 이어가며 턴을 실행합니다.' },
};
const FACTORIES = { mock: opts => createMock(opts), codex: opts => createCodex(opts) };

class ActionError extends Error {}

class App extends EventEmitter {
  constructor(opts) {
    super();
    opts = opts || {};
    this.promptsDir = opts.promptsDir;
    this.factories = Object.assign({}, FACTORIES, opts.factories || {});
    this.mockOpts = opts.mock || {};
    this.codexOpts = opts.codex || {};
    this.healthCheck = opts.healthCheck !== false;
    this.health = { state: 'unknown', text: '' };
    this.store = new Store(opts.dir || process.cwd(), {
      defaultEngine: opts.engine || 'mock',
      retryMs: opts.retryMs,
      onExternalChange: () => this.emit('warn', { text: '.hunchtrail/trail.json이 이 서버 밖에서 바뀌었어요. 서버는 이 변경을 읽지 않고, 다음 저장 때 덮어써요. 손으로 고쳤다면 서버를 껐다가 다시 켜세요.' }),
    });
    this.running = null;
    this.adapter = null;
    this.adapterId = null;
    this.boot = require('crypto').randomUUID();
    this.chatSeq = 0;
  }

  init() {
    this.store.init();
    if (!this.factories[this.store.session.engine]) { this.store.session.engine = 'mock'; this.store.touch('session'); }
    this.refreshHealth();
    return this;
  }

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
    return {
      id: s.engine, available: Object.keys(this.factories), session: s.n, sessionId: s.sessionId,
      status: this.running ? 'busy' : 'ready', fresh: !!s.fresh, health: this.health,
      table: Object.fromEntries(Object.entries(ENGINES).map(([k, v]) => [k, { label: v.label, desc: v.desc, agent: v.agent, via: v.via }])),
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
    return this.createIntent(body.type, body.target, body.text);
  }

  _needSeed() { if (!core.node(this.T, 's')) throw new ActionError('먼저 직감 한 줄로 시작하세요'); }

  fillGaps() {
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

  createIntent(type, targetId, text) {
    if (!TYPES[type]) throw new ActionError('알 수 없는 요청이에요');
    this._needSeed();
    const it = this._createIntent(type, targetId, text, {});
    this._afterCreate();
    return { id: it.id };
  }

  _createIntent(type, targetId, text, opt) {
    const T = this.T;
    let t = core.node(T, targetId) || core.node(T, 's');
    if (type === 'research' || type === 'free') {
      if (t.status === 'draft' || t.rev) throw new ActionError('먼저 승인하거나 거절한 뒤 요청할 수 있어요');
      if (!core.alive(T, t)) throw new ActionError('제외된 항목이에요. 되살린 뒤 요청하세요');
      const d = this.activeFor(t.id);
      if (d && d.type === type) throw new ActionError('같은 요청이 이미 진행 중이에요');
    } else t = core.node(T, 's');
    const js = opt.js !== undefined ? opt.js : core.drainJudgments(T);
    const s = this.session;
    const it = {
      id: core.uid('i'), type, target: t.id, text: String(text || '').trim().slice(0, 4000), status: 'queued', created: core.now(),
      steps: [], results: [], revs: [], progress: 0, withSummary: !!s.fresh, js: js.map(x => x),
    };
    s.fresh = false;
    it.sum = ['trail 약속', type !== 'free' ? TYPES[type].label + ' 규칙' : null,
      (type === 'research' || type === 'free') ? '@' + core.short(t.title, 10) : null,
      it.withSummary ? 'trail 요약' : null, js.length ? `판단 ${js.length}건` : null].filter(Boolean).join(' + ');
    this.chat.intents.push(it);
    if (!opt.noUser) this.chat.thread.push({ kind: 'user', text: it.text, type, target: (type === 'research' || type === 'free') ? t.id : null, js: js.map(core.fmtJ) });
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
      if (this.adapter && this.session.sessionId) { try { this.adapter.cancel(this.session.sessionId); } catch (_) { /* 이미 끝났다 */ } }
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

  async _adapter() {
    const id = this.session.engine;
    if (this.adapter && this.adapterId === id) return this.adapter;
    if (this.adapter) { try { await this.adapter.close(); } catch (_) { /* 정리 실패는 무시 */ } }
    const f = this.factories[id];
    if (!f) throw new Error(`${ENGINES[id] ? ENGINES[id].label : id} 연결은 아직 만들지 않았어요`);
    this.adapter = f(Object.assign({ dir: this.store.dir, outDir: this.store.outDir, canAccess: (p, mode) => this.canAccess(p, mode) }, id === 'mock' ? this.mockOpts : id === 'codex' ? this.codexOpts : {}));
    this.adapterId = id;
    return this.adapter;
  }

  // 엔진 상태(설치·로그인·한도). mock은 늘 연결됨이다. 시작할 때와 엔진을 바꿀 때, 한도 오류가 났을 때 갱신한다.
  async refreshHealth() {
    if (this.healthCheck === false) return;
    const id = this.session.engine;
    if (id === 'mock') { this.health = { state: 'ok', text: '개발용' }; return; }
    this.health = { state: 'checking', text: '확인하는 중…' };
    this._emitEngine();
    try {
      const ad = await this._adapter();
      const h = ad.health ? await ad.health() : { state: 'ok', text: '연결됨' };
      if (this.session.engine === id) this.health = h;
    } catch (e) { this.health = { state: 'error', text: e.message }; }
    this._emitEngine();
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
      const P = prompts.loadFor(it.type, this.promptsDir);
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
      it.payload = buildPayload({ T: this.T, it, js: it.js || [], prompts: P, xlsxPath });
      this._emitChat();
      await this.store.flush();                       // 엔진이 읽을 trail.json을 최신으로
      it.steps.push(`전송 · ${eng.via} · 세션 ${s.n} · ${it.sum}`);
      this._emitChat();
      delivered = true;
      const res = await ad.send(s.sessionId, {
        text: it.payload, schema: ad.capabilities && ad.capabilities.schema ? OPS_SCHEMA : null,
        mode: it.type === 'ppt' ? 'write' : 'read',      // PPT 턴만 out/에 쓴다. 나머지는 읽기 전용
        meta: { type: it.type, targetId: it.target, request: it.text },
      }, onEvent);
      if (!this.chat.intents.includes(it)) return;    // 그사이 프로젝트가 새로 시작됐다
      if (res.status === 'cancelled' || it.cancel) {
        this._mutate(() => { it.steps.push('사용자가 취소했어요'); it.status = 'done'; });
        this.T.judgments = (it.js || []).concat(this.T.judgments);
        this._emitTrail();
      } else if (res.status !== 'completed') {
        const err = new Error(res.error || '엔진이 턴을 끝내지 못했어요'); err.code = res.code; throw err;
      } else {
        this._finish(it, res, eng, started);
      }
    } catch (e) {
      if (this.chat.intents.includes(it)) {
        // 엔진에 전달되지 못한 판단은 되돌려 놓는다 (다음 요청에 다시 실린다)
        if (!delivered) this.T.judgments = (it.js || []).concat(this.T.judgments);
        this._mutate(() => { it.status = 'failed'; it.error = e.message || String(e); it.steps.push('실패: ' + it.error); });
        if (e.code === 'usageLimitExceeded') { this.health = { state: 'limit', text: '사용 한도 소진' }; this._emitEngine(); }
        else if (e.code === 'not-installed') { this.health = { state: 'not-installed', text: '설치 안 됨 (codex를 찾지 못했어요)' }; this._emitEngine(); }
      }
    } finally {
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

  _finish(it, res, eng, started) {
    const parsed = parseOps(res.finalText);
    if (!parsed.ok) {
      it.status = 'failed'; it.error = '제안을 읽지 못했어요. ' + parsed.error; it.raw = String(res.finalText || '').slice(0, 8000);
      it.steps.push(it.error);
      this._mutate(() => {});
      return;
    }
    let result = { applied: 0, skipped: 0 };
    this._mutate(() => { result = applyOps(this.T, it, parsed.ops, { agent: eng.agent }); });
    if (it.type === 'ppt') {
      const files = this.newOutFiles(started, '.pptx');
      it.out = { kind: 'ppt', files };
      if (files.length) this.emit('file', { files });
      else it.steps.push('엔진이 .pptx를 만들지 않았어요');
    }
    const requested = (parsed.ops.create || []).length + (parsed.ops.revise || []).length;
    if (requested && !result.applied && !(it.type === 'brief') && result.skipped) {
      it.status = 'failed'; it.error = `제안 ${result.skipped}개를 모두 넣지 못했어요`;
    } else it.status = (it.results.length || it.revs.length) ? 'review' : 'done';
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
      if (!this.factories[eid]) throw new ActionError(`${ENGINES[eid].label} 연결은 아직 만들지 않았어요`);
      if (this.running) throw new ActionError('진행 중인 요청이 끝난 뒤에 바꿀 수 있어요');
      s.engine = eid; s.sessionId = null; s.fresh = true;
      this.chat.thread.push({ kind: 'note', text: '연결 · ' + ENGINES[eid].label });
      this.refreshHealth();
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

  // seed: 직감 한 줄. sample: 예시 데이터로 되돌리기
  startProject(body) {
    body = body || {};
    if (this.running) { this.running.cancel = true; if (this.adapter && this.session.sessionId) { try { this.adapter.cancel(this.session.sessionId); } catch (_) { /* 무시 */ } } }
    const s = this.session;
    if (body.sample) {
      this.store.T = { nodes: sampleNodes(), brief: sampleBrief(), judgments: [], mut: 0 };
    } else {
      const v = String(body.seed || '').trim().slice(0, 500);
      if (!v) throw new ActionError('직감 한 줄을 적어주세요');
      this.store.T = {
        nodes: [core.mk('s', 'seed', null, core.short(v, 28), { main: v })],
        brief: Object.assign(emptyBrief(), { title: core.short(v, 28) }),
        judgments: [], mut: 0,
      };
    }
    this.store.chat = { thread: [{ kind: 'welcome' }], intents: [] };
    s.n++; s.sessionId = null; s.fresh = false;
    this.store.touch('trail', 'chat', 'session');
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
    await this.store.flush();
    this.store.close();
    if (this.adapter) { try { await this.adapter.close(); } catch (_) { /* 무시 */ } }
  }
}

module.exports = { App, ActionError, buildPayload, trailSummary, ENGINES, TYPES };
