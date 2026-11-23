'use strict';
/*
 * .hunchtrail/ 읽기·쓰기. trail.json을 쓰는 건 이 서버 하나뿐이다.
 *   trail.json   { version, rev, nodes, brief, judgments, mut }
 *   chat.json    { thread, intents }
 *   session.json { engine, sessionId, fresh, n }
 *   out/         엑셀·PPT 산출물 (엔진이 쓸 수 있는 유일한 곳)
 * 쓰기는 임시 파일에 쓴 뒤 이름을 바꾸는 방식이고, 파일마다 한 번에 하나씩 순서대로 한다.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { emptyBrief } = require('./sample');
const { normalizeBrief, normalizeTrail } = require('./core');

const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const sleep = ms => new Promise(r => setTimeout(r, ms));

class StoreError extends Error {}

class Store {
  constructor(projectDir, opts) {
    opts = opts || {};
    this.root = path.resolve(projectDir);
    this.dir = path.join(this.root, '.hunchtrail');
    this.outDir = path.join(this.dir, 'out');
    this.rawDir = path.join(this.dir, 'raw');          // 읽지 못한 엔진 응답의 원문 (요청 id-시도 번호.raw)
    this.file = { trail: path.join(this.dir, 'trail.json'), chat: path.join(this.dir, 'chat.json'), session: path.join(this.dir, 'session.json') };
    this.onExternalChange = opts.onExternalChange || (() => {});
    this.defaultEngine = opts.defaultEngine === undefined ? 'mock' : opts.defaultEngine;
    this.rev = 0;
    this.T = null; this.chat = null; this.session = null;
    this._dirty = new Set();
    this._chain = Promise.resolve();
    this._scheduled = false;
    this._raw = {};              // 마지막으로 읽거나 쓴 파일 내용. 턴이 끝난 뒤 엔진이 바꿨는지 비교한다
    this.quiet = false;
    this.tampered = new Set();   // 엔진 턴 중에 서버가 쓰려는 순간 이미 달라져 있던 파일 (쓰기가 덮어쓰기 전에 잡는다)          // 엔진 턴이 도는 동안에는 바깥 변경 경고를 내지 않는다 (턴 뒤 verify가 맡는다)
    this._written = [];          // 최근에 우리가 쓴 trail.json 내용의 해시
    this._watcher = null;
    this._extT = null;
    this._retryMs = opts.retryMs != null ? opts.retryMs : 30;
  }

  /* ---------- 읽기 ---------- */
  init() {
    fs.mkdirSync(this.outDir, { recursive: true });
    const trail = this._readJson('trail');
    if (trail) {
      // 빈 프로젝트(nodes: [])는 "직감 한 줄로 시작" 화면을 기다리는 상태라서 허용한다
      if (!Array.isArray(trail.nodes) || (trail.nodes.length && !trail.nodes.some(n => n && n.id === 's'))) {
        throw new StoreError(`${this.file.trail} 형식이 맞지 않아요. 출발 노드('s')가 없어요. 파일을 고치거나 옮긴 뒤 다시 실행하세요.`);
      }
      this.T = { nodes: normalizeTrail(trail.nodes), brief: normalizeBrief(trail.brief || emptyBrief()), judgments: Array.isArray(trail.judgments) ? trail.judgments : [], mut: Number(trail.mut) || 0 };
      this.rev = Number(trail.rev) || 0;
    } else {
      this.T = { nodes: [], brief: emptyBrief(), judgments: [], mut: 0 };
      this._dirty.add('trail');
    }
    const chat = this._readJson('chat');
    this.chat = {
      thread: chat && Array.isArray(chat.thread) && chat.thread.length ? chat.thread : (this.T.nodes.length ? [{ kind: 'welcome' }] : []),
      intents: chat && Array.isArray(chat.intents) ? chat.intents : [],
    };
    // 서버가 꺼질 때 진행 중이던 요청은 끝난 것으로 본다 (시안과 같다)
    this.chat.intents.forEach(i => {
      if (i.status === 'running' || i.status === 'queued') { i.status = 'done'; i.steps = (i.steps || []).concat('서버가 다시 시작되어 멈췄어요'); }
    });
    const se = this._readJson('session');
    this.session = Object.assign({ engine: this.defaultEngine, sessionId: null, fresh: false, n: 1 }, se || {});
    this.T.nodes.forEach(n => { delete n.appear; });
    if (!trail || !chat || !se) this.touch('trail', 'chat', 'session');
    this._watch();
    return this;
  }

  _readJson(key) {
    let raw;
    try { raw = fs.readFileSync(this.file[key], 'utf8'); }
    catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    this._raw[key] = raw;
    try { return JSON.parse(raw.replace(/^﻿/, '')); }
    catch (e) {
      // 깨진 파일은 덮어쓰지 않는다. 사람이 고치거나 옮기게 한다.
      throw new StoreError(`${this.file[key]}를 읽지 못했어요 (${e.message}). 파일을 고치거나 옮긴 뒤 다시 실행하세요. 서버는 이 파일을 덮어쓰지 않았어요.`);
    }
  }

  /* ---------- 쓰기 ---------- */
  touch(...keys) {
    for (const k of keys) {
      this._dirty.add(k);
      if (k === 'trail') this.rev++;
    }
    if (this._scheduled) return;
    this._scheduled = true;
    setImmediate(() => { this._scheduled = false; this._chain = this._chain.then(() => this._flush()).catch(e => this._onWriteError(e)); });
  }

  _onWriteError(e) { console.error('[hunchtrail] 저장 실패:', e.message); }

  flush() {
    this._chain = this._chain.then(() => this._flush()).catch(e => this._onWriteError(e));
    return this._chain;
  }

  // 진행 중이거나 예약된 쓰기가 모두 끝날 때까지 기다린다 (새 쓰기를 시작하지는 않는다)
  async idle() {
    for (let i = 0; i < 200 && (this._scheduled || this._flushing); i++) {
      await this._chain;
      await new Promise(r => setImmediate(r));
    }
  }

  async _flush() {
    this._flushing = true;
    try { await this._flushInner(); } finally { this._flushing = false; }
  }

  async _flushInner() {
    const keys = [...this._dirty];
    this._dirty.clear();
    for (const k of keys) {
      if (this.quiet && this._raw[k] != null) {
        let cur = null;
        try { cur = fs.readFileSync(this.file[k], 'utf8'); } catch (_) { /* 없어졌다 */ }
        if (cur !== this._raw[k]) this.tampered.add(k);
      }
      let obj;
      if (k === 'trail') obj = { version: 1, rev: this.rev, nodes: this.T.nodes, brief: this.T.brief, judgments: this.T.judgments, mut: this.T.mut };
      else if (k === 'chat') obj = this.chat;
      else obj = this.session;
      const data = JSON.stringify(obj, null, 2);
      if (k === 'trail') { this._written.push(sha(data)); if (this._written.length > 12) this._written.shift(); }
      await this._atomicWrite(this.file[k], data);
      this._raw[k] = data;
    }
  }

  async _atomicWrite(file, data) {
    const tmp = file + '.tmp';
    await fs.promises.writeFile(tmp, data, 'utf8');
    // Windows에서는 다른 프로세스가 대상 파일을 열고 있으면 rename이 EPERM·EBUSY로 실패할 수 있다
    for (let i = 0; ; i++) {
      try { await fs.promises.rename(tmp, file); return; }
      catch (e) {
        if (i >= 6 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
        await sleep(this._retryMs * (i + 1));
      }
    }
  }

  /* ---------- 바깥 변경 감지 (경고만 한다. 되돌리지 않는다) ---------- */
  _watch() {
    try {
      this._watcher = fs.watch(this.dir, { persistent: false }, (_ev, name) => {
        if (name !== 'trail.json') return;
        clearTimeout(this._extT);
        this._extT = setTimeout(() => this._checkExternal(), 250);
      });
      this._watcher.on('error', () => {});
    } catch (_) { /* 감시를 못 해도 서버는 동작한다 */ }
  }

  // 서버가 마지막으로 쓴(읽은) 내용과 디스크가 다른 상태 파일 목록. 엔진이 읽기 전용 약속을 어겼는지 보는 용도다.
  verify() {
    const bad = [];
    for (const k of Object.keys(this.file)) {
      if (this._raw[k] == null) continue;
      let cur = null;
      try { cur = fs.readFileSync(this.file[k], 'utf8'); } catch (_) { /* 없어졌다 */ }
      if (cur !== this._raw[k]) bad.push(k);
    }
    return bad;
  }

  // 메모리 상태로 다시 쓴다 (rev는 올리지 않는다)
  async restore(keys) {
    for (const k of keys) this._dirty.add(k);
    await this.flush();
  }

  _checkExternal() {
    if (this.quiet) return;
    if (this._dirty.has('trail')) return;           // 우리 쓰기가 아직 안 끝났다
    let raw;
    try { raw = fs.readFileSync(this.file.trail, 'utf8'); } catch (_) { return; }
    const h = sha(raw);
    if (this._written.includes(h)) return;
    if (this._lastExternal === h) return;
    this._lastExternal = h;
    this.onExternalChange();
  }

  /* ---------- 엔진 응답 원문 (.hunchtrail/raw/) ---------- */
  static rawName(name) { return typeof name === 'string' && /^[A-Za-z0-9_-]{1,64}-[12]\.raw$/.test(name) ? name : null; }
  writeRaw(id, attempt, text) {
    const name = Store.rawName(`${id}-${attempt}.raw`);
    if (!name) return null;
    fs.mkdirSync(this.rawDir, { recursive: true });
    fs.writeFileSync(path.join(this.rawDir, name), String(text == null ? '' : text), 'utf8');
    return name;
  }
  readRaw(name) {
    if (!Store.rawName(name)) return null;
    try { return fs.readFileSync(path.join(this.rawDir, name), 'utf8'); } catch (_) { return null; }
  }
  clearRaw() { try { fs.rmSync(this.rawDir, { recursive: true, force: true }); } catch (_) { /* 없다 */ } }

  close() { clearTimeout(this._extT); if (this._watcher) this._watcher.close(); this._watcher = null; }
}

module.exports = { Store, StoreError };
