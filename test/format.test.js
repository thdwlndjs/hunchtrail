'use strict';
/*
 * 응답 형식 · stance 위치 · 실패 처리 (2026-11-23 /지형 실패의 수정)
 *  - 실제로 실패한 응답 원문 15개가 자동으로 고쳐 읽히지 않는다
 *  - JSON 문법 실패와 스키마 실패를 구분한다. 재요청은 한 번만, 원문은 둘 다 남는다
 *  - stance는 fields.stance 하나. 예전 데이터(최상위 stance)와 섞여도 같은 결과
 *  - 빈 성공은 실패로 본다 (설명이 있는 빈 결과는 정상)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { boot, tmpDir, waitFor } = require('./helpers');
const core = require('../server/core');
const ops = require('../server/ops');
const { sampleNodes } = require('../server/sample');

const settled = (t, id) => waitFor(async () => { const i = (await t.get('/api/state')).json.chat.intents.find(x => x.id === id); return i && !['queued', 'running'].includes(i.status) ? i : null; }, 8000);
// 응답을 차례로 돌려주는 가짜 엔진 (schema 여부 선택). sends에 받은 요청이 쌓인다.
const scripted = (replies, schema, sends) => () => ({
  capabilities: { schema: !!schema }, async open() { return { sessionId: 'f' }; },
  async send(sid, req) { sends.push(req); const r = replies[Math.min(sends.length - 1, replies.length - 1)]; return { status: 'completed', finalText: typeof r === 'string' ? r : JSON.stringify(r), files: [] }; },
  cancel() {}, async close() {},
});
const GOOD = { reply: '찾았어요', create: [{ ref: 0, kind: 'question', parent: 'h1', title: '새 검증', fields: { main: 'm' } }], revise: [], brief: null, suggest: null };

/* ---------- 1. 실제 실패 원문 15개 ---------- */

test('실제로 실패한 /지형 응답 원문 15개는 모두 JSON 문법 오류이고, 어떤 것도 자동으로 고쳐 읽히지 않는다', () => {
  const fx = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'terrain-failures.json'), 'utf8'));
  assert.equal(fx.items.length, 15);
  for (const it of fx.items) {
    const p = ops.parseOps(it.raw);
    assert.equal(p.ok, false, '#' + it.n);
    assert.equal(p.kind, 'json', '#' + it.n);                                     // 스키마 문제가 아니라 문법 문제
    assert.match(p.error, /double-quoted property name/, '#' + it.n);               // 15번 모두 같은 자리의 같은 오류
    assert.equal(p.ops, undefined); assert.equal(p.repaired, undefined);
  }
  // 전체가 남아 있는 15번: 근거 항목에서 stance를 fields 안에 쓰고 닫는 중괄호 수가 항목마다 달랐다
  const last = fx.items[14];
  assert.equal(last.clipped, false);
  assert.deepEqual([...last.raw.matchAll(/"stance":"(?:supports|refutes)"(\}+)/g)].map(m => m[1].length), [1, 1, 2]);
  assert.equal(ops.recoverJson, undefined);
});

test('JSON 문법 실패와 스키마 실패는 다른 종류로 나온다 (스키마 검사는 문법이 통과한 뒤에만)', () => {
  const base = { reply: 'r', create: [{ ref: 0, kind: 'evidence', parent: 's', parentRef: null, title: 't', fields: { main: 'm', stance: 'supports' } }], revise: [], brief: null, suggest: null };
  assert.equal(ops.parseOps(JSON.stringify(base)).ok, true);
  const cases = {
    '최상위 stance(옛 위치)': { ...base, create: [{ ...base.create[0], stance: 'supports' }] },
    'stance 값 오류': { ...base, create: [{ ...base.create[0], fields: { main: 'm', stance: '지지' } }] },
    '숫자를 문자열 칸에': { ...base, create: [{ ...base.create[0], fields: { main: 'm', num: 700 } }] },
    'create가 배열 아님': { ...base, create: 'x' },
    'kind 오류': { ...base, create: [{ ...base.create[0], kind: 'idea' }] },
    '스키마에 없는 키': { ...base, extra: 1 },
    'brief 모양 오류': { ...base, brief: { sections: 'x', pitch: 1 } },
  };
  for (const [name, v] of Object.entries(cases)) {
    const p = ops.parseOps(JSON.stringify(v));
    assert.equal(p.ok, false, name); assert.equal(p.kind, 'schema', name); assert.ok(p.error.length > 0, name);
  }
  assert.equal(ops.parseOps('{"reply": ').kind, 'json');
  assert.equal(ops.parseOps('').kind, 'json');
  assert.equal(ops.parseOps('[1,2]').kind, 'json');
});

test('OPS_SCHEMA: stance는 fields 안에만 있고, 짧은 근거 응답(⑦ 표시 포함)이 통과한다', () => {
  const create = ops.OPS_SCHEMA.properties.create.items;
  assert.equal(create.properties.stance, undefined);
  assert.ok(create.properties.fields.properties.stance);
  assert.ok(create.properties.fields.required.includes('stance'));
  const short = { reply: '지형', create: [{ ref: 1, kind: 'evidence', parent: 's', parentRef: null, title: 'LG 특허 3건', fields: { main: 'm', why: null, link: '⑦ LG 진입 기회', falsify: null, source: 'KIPRIS 2025', num: '3건', limit: '출원만', stance: 'supports' } }], revise: [], brief: null, suggest: null };
  assert.equal(ops.parseOps(JSON.stringify(short)).ok, true);
});

test('스키마를 못 받는 엔진에 붙이는 예시 한 줄은 OPS_SCHEMA에서 만들고, 사람이 쓴 예시는 프롬프트에 없다', () => {
  const line = ops.schemaExampleLine();
  assert.ok(!line.includes('\n'));
  const ex = JSON.parse(line);
  assert.deepEqual(Object.keys(ex), Object.keys(ops.OPS_SCHEMA.properties));
  assert.deepEqual(Object.keys(ex.create[0].fields), core.FIELD_KEYS);
  assert.equal(ex.create[0].fields.stance, 'supports|refutes|null');
  assert.equal(ex.create[0].stance, undefined);
  for (const f of ['always.md', 'research.md']) {
    const text = fs.readFileSync(path.join(__dirname, '..', 'prompts', f), 'utf8');
    assert.ok(!/fields의 키|stance\s*\(|stance supports|"stance"|\{\s*"?reply/.test(text), f + '에 모양 설명이 남아 있다');
  }
});

/* ---------- 2. stance는 fields.stance 하나 ---------- */

test('정규화: 예전 최상위 stance는 fields.stance로 옮기고, 둘 다 있으면 fields.stance가 이긴다', () => {
  const ev = (o, f) => ({ id: 'e', kind: 'evidence', parent: 's', title: 't', fields: f, ...o });
  const n1 = core.normalizeNode(ev({ stance: 'refutes' }, { main: 'm' }));
  assert.equal(n1.fields.stance, 'refutes'); assert.equal('stance' in n1, false);
  const n2 = core.normalizeNode(ev({ stance: 'refutes' }, { main: 'm', stance: 'supports' }));      // 양쪽 모두: fields 우선
  assert.equal(n2.fields.stance, 'supports'); assert.equal('stance' in n2, false);
  const n3 = core.normalizeNode(ev({ stance: 'refutes' }, { main: 'm', stance: '이상한 값' }));     // fields 값이 올바르지 않으면 최상위 값
  assert.equal(n3.fields.stance, 'refutes');
  const n4 = core.normalizeNode(ev({ stance: 'x' }, { main: 'm', stance: 'y' }));                    // 둘 다 올바르지 않으면 없음
  assert.equal('stance' in n4.fields, false); assert.equal('stance' in n4, false);
  const n5 = core.normalizeNode(ev({}, { main: 'm', stance: 'supports' }));                           // 새 데이터는 그대로
  assert.equal(n5.fields.stance, 'supports');
  const h = core.normalizeNode({ id: 'h', kind: 'hypothesis', parent: 'p', title: 't', fields: { main: 'm', stance: 'supports' }, stance: 'refutes' });   // 근거가 아니면 버린다
  assert.equal('stance' in h.fields, false); assert.equal('stance' in h, false);
  const r = core.normalizeNode(ev({ rev: { title: 't', fields: { main: 'm2' }, stance: 'refutes' } }, { main: 'm', stance: 'supports' }));          // 제안(rev)도 같다
  assert.equal(r.rev.fields.stance, 'refutes'); assert.equal('stance' in r.rev, false);
  const again = JSON.stringify(n3); core.normalizeNode(n3); assert.equal(JSON.stringify(n3), again);   // 여러 번 돌려도 같다
  assert.equal(core.normalizeNode(ev({}, null)).fields.main, undefined);                               // fields가 깨져 있어도 죽지 않는다
});

test('예전(최상위 stance)과 새(fields.stance) 근거가 한 파일에 섞여 있어도 조회·근거표·엑셀·판단이 같다', async () => {
  const dir = tmpDir();
  fs.mkdirSync(path.join(dir, '.hunchtrail'), { recursive: true });
  const nodes = sampleNodes().filter(n => n.kind !== 'evidence');
  nodes.push(
    { id: 'old-r', kind: 'evidence', parent: 'q2', title: '옛 반박', fields: { main: 'm', source: 's', link: '① 연결' }, stance: 'refutes', status: 'accepted', origin: 'human', prov: { by: 'human' } },
    { id: 'new-s', kind: 'evidence', parent: 'q2', title: '새 지지', fields: { main: 'm', source: 's', link: '① 연결', stance: 'supports' }, status: 'accepted', origin: 'human', prov: { by: 'human' } },
    { id: 'both', kind: 'evidence', parent: 'q2', title: '양쪽 다', fields: { main: 'm', source: 's', link: '① 연결', stance: 'supports' }, stance: 'refutes', status: 'accepted', origin: 'human', prov: { by: 'human' } },
    { id: 'old-s', kind: 'evidence', parent: 'q2', title: '옛 지지', fields: { main: 'm', source: 's', link: '① 연결' }, stance: 'supports', status: 'draft', origin: 'agent', prov: { by: 'agent' } },
  );
  fs.writeFileSync(path.join(dir, '.hunchtrail', 'trail.json'), JSON.stringify({ version: 1, rev: 3, nodes, brief: {}, judgments: [], mut: 0 }));
  const t = await boot(dir);
  try {
    const st = (await t.get('/api/state')).json;
    const by = Object.fromEntries(st.trail.nodes.filter(n => n.kind === 'evidence').map(n => [n.id, n]));
    assert.equal(by['old-r'].fields.stance, 'refutes'); assert.equal(by['new-s'].fields.stance, 'supports');
    assert.equal(by.both.fields.stance, 'supports'); assert.equal(by['old-s'].fields.stance, 'supports');
    assert.ok(Object.values(by).every(n => !('stance' in n)));                       // 화면이 받는 데이터에 최상위 stance가 없다
    const T = t.srv.app.T;
    const rows = core.rows(T);
    assert.deepEqual(rows.map(r => r.ev), ['[반박] 옛 반박', '새 지지', '양쪽 다']);        // draft는 근거표에 없다
    assert.equal(core.gapOf(T, core.node(T, 'h2')), null);                                   // 예전 모양의 반박 근거도 "반박 탐색함"으로 센다
    core.node(T, 'old-r').fields.stance = 'supports';
    assert.equal(core.gapOf(T, core.node(T, 'h2')).text, '반박 미탐색');
    core.node(T, 'old-r').fields.stance = 'refutes';
    const xlsx = Buffer.from(t.srv.app.xlsxBytes());
    assert.ok(xlsx.length > 500);
    // 저장 후에는 새 구조만 남는다
    await t.srv.app.store.flush();
    const saved = JSON.parse(fs.readFileSync(path.join(dir, '.hunchtrail', 'trail.json'), 'utf8'));
    t.srv.app.store.touch('trail'); await t.srv.app.store.flush();
    const saved2 = JSON.parse(fs.readFileSync(path.join(dir, '.hunchtrail', 'trail.json'), 'utf8'));
    assert.ok(saved2.nodes.every(n => !('stance' in n)));
    assert.equal(saved2.nodes.find(n => n.id === 'old-r').fields.stance, 'refutes');
    void saved;
  } finally { await t.srv.close(); }
});

test('사람이 지지/반박을 바꾸면 fields.stance만 바뀌고, 바꿔 보내지 않으면 그대로 둔다', async () => {
  const t = await boot();
  try {
    const T = () => t.srv.app.T;
    const e1 = () => core.node(T(), 'e1');
    assert.equal(e1().fields.stance, 'supports');
    const r = await t.post('/api/actions', { type: 'edit', id: 'e1', patch: { title: e1().title, fields: { ...e1().fields, stance: 'refutes' } } });
    assert.equal(r.status, 200);
    assert.equal(e1().fields.stance, 'refutes'); assert.equal('stance' in e1(), false);
    assert.ok(T().judgments.some(j => j.t === '수정' && /반박으로 변경/.test(j.detail)));
    const f = { ...e1().fields }; delete f.stance;                                  // stance 없이 fields만 보낸 수정: 지우지 않는다
    await t.post('/api/actions', { type: 'edit', id: 'e1', patch: { fields: { ...f, num: '새 수치' } } });
    assert.equal(e1().fields.stance, 'refutes'); assert.equal(e1().fields.num, '새 수치');
    await t.post('/api/actions', { type: 'edit', id: 'e1', patch: { fields: { ...f, stance: '엉뚱한 값' } } });
    assert.equal(e1().fields.stance, 'refutes');                                    // 올바르지 않은 값은 받지 않는다
    assert.equal(core.rows(T()).find(r2 => r2.id === 'e1').ev.startsWith('[반박]'), true);
  } finally { await t.srv.close(); }
});

test('엔진이 만드는 근거의 stance는 fields.stance로 저장되고, 밝히지 않으면 지지다. 최상위 stance는 스키마 위반이다', async () => {
  const T = { nodes: sampleNodes(), brief: {}, judgments: [], mut: 0 };
  const it = { id: 'i-s', type: 'research', steps: [], results: [], revs: [], out: {} };
  ops.applyOps(T, it, { create: [
    { ref: 0, kind: 'evidence', parent: 'q2', title: '반박', fields: { main: 'm', stance: 'refutes' } },
    { ref: 1, kind: 'evidence', parent: 'q2', title: '안 밝힘', fields: { main: 'm', stance: null } },
    { ref: 2, kind: 'evidence', parent: 'q2', title: '이상한 값', fields: { main: 'm', stance: '지지' } },
  ] }, { agent: 'T' });
  const g = t => T.nodes.find(n => n.title === t);
  assert.equal(g('반박').fields.stance, 'refutes'); assert.equal(g('안 밝힘').fields.stance, 'supports'); assert.equal(g('이상한 값').fields.stance, 'supports');
  assert.ok(T.nodes.every(n => !('stance' in n)));
  const p = ops.parseOps(JSON.stringify({ reply: 'r', create: [{ ref: 0, kind: 'evidence', parent: 's', parentRef: null, title: 't', fields: {}, stance: 'supports' }], revise: [], brief: null, suggest: null }));
  assert.equal(p.kind, 'schema'); assert.match(p.error, /stance: 스키마에 없는 키/);
});

test('확정된 근거의 지지/반박을 엔진이 바꾸려 하면 rev로 돌아가고, 승인해야 바뀐다', () => {
  const T = { nodes: sampleNodes(), brief: {}, judgments: [], mut: 0 };
  const it = { id: 'i-r', type: 'research', steps: [], results: [], revs: [], out: {} };
  ops.applyOps(T, it, { revise: [{ id: 'e1', title: null, fields: { stance: 'refutes' }, verdict: null, note: null }] }, { agent: 'T' });
  const e1 = core.node(T, 'e1');
  assert.equal(e1.fields.stance, 'supports');                                       // 확정 노드는 그대로
  assert.equal(e1.rev.fields.stance, 'refutes');
  core.approve(T, { thread: [] }, 'e1');
  assert.equal(core.node(T, 'e1').fields.stance, 'refutes');
});

test('화면 코드는 fields.stance만 읽고, 실패한 요청에는 원문 보기가 있다', async () => {
  const t = await boot();
  try {
    const html = (await t.get('/')).buf.toString('utf8');
    assert.ok(!/\bn\.stance\b|\be\.stance\b/.test(html));
    assert.ok(html.includes('fields.stance'));
    assert.ok(html.includes("api/raw/") && html.includes('원문 보기'));
  } finally { await t.srv.close(); }
});

/* ---------- 3. 실패 처리: 한 번만 다시 요청 ---------- */

test('JSON이 깨진 응답: 오류를 담아 한 번 다시 요청하고, 두 번째가 맞으면 그것만 반영한다. 첫 원문은 남는다', async () => {
  const sends = [];
  const broken = '{"reply":"찾았어요","create":[{"ref":0,"kind":"question","parent":"h1","title":"x","fields":{"main":"m"},"stance":null}],"revise":[],"brief":null,"suggest":null';   // 닫는 } 하나 빠짐
  const t = await boot(undefined, { factories: { mock: scripted([broken, GOOD], true, sends) } });
  try {
    const r = await t.post('/api/intents', { type: 'research', target: 'h1' });
    const it = await settled(t, r.json.id);
    assert.equal(it.status, 'review', it.error);
    assert.equal(sends.length, 2);
    assert.match(sends[1].text, /JSON 문법 오류/);
    assert.ok(sends[1].text.includes(ops.parseOps(broken).error));                     // 오류 메시지 원문이 그대로 실린다
    assert.ok(!sends[1].text.includes('[trail 약속]'));                                // 재요청은 새 조사가 아니라 형식 바로잡기만 청한다
    assert.equal(sends[1].schema, ops.OPS_SCHEMA);
    assert.ok((await t.get('/api/state')).json.trail.nodes.some(n => n.title === '새 검증' && n.status === 'draft'));
    assert.ok(!(await t.get('/api/state')).json.trail.nodes.some(n => n.title === 'x'));        // 깨진 응답의 내용은 반영되지 않았다
    assert.equal(it.rawFiles.length, 1);
    assert.equal(it.rawFiles[0].kind, 'json');
    assert.equal((await t.get('/api/raw/' + it.rawFiles[0].name)).buf.toString('utf8'), broken);
  } finally { await t.srv.close(); }
});

test('스키마 위반 응답도 한 번만 다시 요청한다. 종류는 "스키마 위반"으로 구분되고, 두 번 다 틀리면 실패한다', async () => {
  const sends = [];
  const bad = { ...GOOD, create: [{ ...GOOD.create[0], stance: 'supports' }] };           // 문법은 맞고 스키마만 틀림
  const t = await boot(undefined, { factories: { mock: scripted([bad, bad, GOOD], true, sends) } });
  try {
    const before = JSON.stringify((await t.get('/api/state')).json.trail.nodes);
    const r = await t.post('/api/intents', { type: 'research', target: 'h1' });
    const it = await settled(t, r.json.id);
    assert.equal(it.status, 'failed');
    assert.equal(it.failKind, 'schema');
    assert.equal(sends.length, 2);                                                      // 세 번째 응답(GOOD)은 요청하지 않았다
    assert.match(sends[1].text, /스키마 위반/); assert.match(sends[1].text, /stance: 스키마에 없는 키/);
    assert.match(it.error, /스키마 위반/);
    assert.equal(it.rawFiles.length, 2);
    assert.deepEqual(it.rawFiles.map(f => f.attempt), [1, 2]);
    assert.equal(JSON.stringify((await t.get('/api/state')).json.trail.nodes), before);
    assert.equal((await t.get('/api/raw/' + it.rawFiles[1].name)).buf.toString('utf8'), JSON.stringify(bad));
  } finally { await t.srv.close(); }
});

test('원문 조회: 파일은 .hunchtrail/raw/에 실제로 있고, 서버를 다시 켜도 읽히며, 이름을 조작해도 다른 파일은 못 읽는다', async () => {
  const dir = tmpDir();
  const sends = [];
  const mk = () => ({ factories: { mock: scripted(['{"reply":', '{"reply":"둘째'], true, sends) } });
  let t = await boot(dir, mk());
  const r = await t.post('/api/intents', { type: 'research', target: 'h1' });
  const it = await settled(t, r.json.id);
  assert.equal(it.status, 'failed');
  for (const f of it.rawFiles) assert.ok(fs.existsSync(path.join(dir, '.hunchtrail', 'raw', f.name)), f.name);
  await t.srv.app.store.flush(); await t.srv.close();
  t = await boot(dir, mk());
  try {
    const saved = (await t.get('/api/state')).json.chat.intents.find(i => i.id === it.id);
    assert.equal(saved.rawFiles.length, 2);
    assert.equal((await t.get('/api/raw/' + saved.rawFiles[1].name)).buf.toString('utf8'), '{"reply":"둘째');
    for (const bad of ['..%2Ftrail.json', '..%5C..%5Ctrail.json', 'trail.json', encodeURIComponent('x/../../trail.json'), 'i-1-3.raw']) assert.equal((await t.get('/api/raw/' + bad)).status, 404, bad);
    await t.post('/api/project', { seed: '새 프로젝트' });                                // 새로 시작하면 옛 원문은 지운다
    assert.ok(!fs.existsSync(path.join(dir, '.hunchtrail', 'raw')));
  } finally { await t.srv.close(); }
});

test('스키마를 못 받는 엔진에는 payload와 재요청에 OPS_SCHEMA로 만든 예시 한 줄이 붙고, 받는 엔진에는 붙지 않는다', async () => {
  const line = ops.schemaExampleLine();
  for (const [schema, expectLine] of [[false, true], [true, false]]) {
    const sends = [];
    const t = await boot(undefined, { factories: { mock: scripted(['JSON 아님', GOOD], schema, sends) } });
    try {
      const r = await t.post('/api/intents', { type: 'research', target: 'h1' });
      const it = await settled(t, r.json.id);
      assert.equal(it.status, 'review', it.error);
      assert.equal(sends[0].text.includes(line), expectLine);
      assert.equal(sends[1].text.includes(line), expectLine);
      assert.equal(sends[0].text.includes('[응답 형식 예시]'), expectLine);
      assert.equal(!!sends[0].schema, schema);
    } finally { await t.srv.close(); }
  }
});

/* ---------- 4. 빈 성공 ---------- */

test('제안도 설명도 없이 끝나면 실패이고, 설명이 있는 빈 결과는 정상 완료다', async () => {
  const cases = [
    [{ reply: '', create: [], revise: [], brief: null, suggest: null }, 'failed', 'empty'],
    [{ create: [], revise: [] }, 'failed', 'empty'],
    [{ reply: '   ', create: [], revise: [], brief: null, suggest: null }, 'failed', 'empty'],
    [{ reply: '이 가설에 붙일 새 근거는 찾지 못했어요. 이유: …', create: [], revise: [], brief: null, suggest: null }, 'done', undefined],
  ];
  for (const [ops0, status, kind] of cases) {
    const t = await boot(undefined, { factories: { mock: scripted([ops0], true, []) } });
    try {
      const nodes0 = JSON.stringify((await t.get('/api/state')).json.trail.nodes);
      const r = await t.post('/api/intents', { type: 'research', target: 'h1' });
      const it = await settled(t, r.json.id);
      assert.equal(it.status, status, JSON.stringify(ops0));
      assert.equal(it.failKind, kind);
      if (status === 'failed') assert.match(it.error, /빈 응답|설명도 없이/);
      else assert.equal(it.reply, ops0.reply);
      assert.equal(JSON.stringify((await t.get('/api/state')).json.trail.nodes), nodes0);
    } finally { await t.srv.close(); }
  }
});

test('실패 상태는 대화 데이터·진단 정보·후속 요청에 그대로 이어진다', async () => {
  const t = await boot(undefined, { factories: { mock: scripted(['{"reply":', '{"reply":'], true, []) } });
  try {
    const r = await t.post('/api/intents', { type: 'research', target: 'h1' });
    const it = await settled(t, r.json.id);
    assert.equal(it.status, 'failed');
    const d = (await t.get('/api/diagnostics')).json.text;
    assert.match(d, /research failed/); assert.match(d, /두 번 받았지만 읽지 못했어요/);
    assert.equal((await t.get('/api/state')).json.trail.nodes.filter(n => n.status === 'draft').length, 0);
    assert.equal((await t.post('/api/intents', { type: 'research', target: 'h1' })).status, 200);   // 실패는 다음 요청을 막지 않는다
  } finally { await t.srv.close(); }
});

/* ---------- suggest는 자유 대화에서만 ---------- */

test('suggest 안내 문장은 always.md가 아니라 free.md에 있고, 자유 대화 payload에만 붙는다', async () => {
  const real = n => fs.readFileSync(path.join(__dirname, '..', 'prompts', n), 'utf8');
  assert.ok(!/suggest/.test(real('always.md')));
  assert.match(real('free.md'), /suggest: 근거를 찾아야 하는 요청이면/);
  const sends = [];
  const t = await boot(undefined, { promptsDir: undefined, factories: { mock: scripted([{ reply: '네', create: [], revise: [], brief: null, suggest: null }], true, sends) } });
  try {
    const mark = '근거를 찾아야 하는 요청이면';
    for (const body of [{ type: 'free', target: 's', text: '안녕' }, { type: 'research', target: 'h1' }, { type: 'terrain', target: 's' }, { type: 'lens', target: 'h1' }]) {
      const r = await t.post('/api/intents', body);
      const it = await settled(t, r.json.id);
      assert.notEqual(it.status, 'failed', body.type + ' ' + it.error);
      assert.equal(it.payload.includes(mark), body.type === 'free', body.type);
      await t.post('/api/actions', { type: 'approveAll' });
    }
  } finally { await t.srv.close(); }
});

test('자유 대화가 아닌 턴에 suggest가 와도 조용히 무시하고 "넣지 못했어요"에 세지 않는다. 자유 대화에서는 그대로 쓴다', async () => {
  const ev = { ref: 0, kind: 'evidence', parent: 'LA', parentRef: null, title: '지형 근거', fields: { main: 'm', stance: 'supports' } };
  for (const [type, target, expectOut] of [['terrain', 's', undefined], ['research', 'q2', undefined], ['free', 's', 'suggest']]) {
    const body0 = { reply: '확인했어요', create: type === 'terrain' ? [ev] : [], revise: [], brief: null, suggest: 'research' };
    const t = await boot(undefined, { promptsDir: undefined, factories: { mock: scripted([body0], true, []) } });
    try {
      const r = await t.post('/api/intents', { type, target, text: type === 'free' ? '근거 찾아줘' : '' });
      const it = await settled(t, r.json.id);
      assert.notEqual(it.status, 'failed', type + ' ' + it.error);
      assert.equal((it.rejected || []).length, 0, type);
      assert.ok(!it.steps.some(s => /suggest/.test(s)), type);
      assert.equal(it.out && it.out.kind, type === 'free' ? 'suggest' : (type === 'terrain' ? 'terrain' : undefined), type);
      void expectOut;
    } finally { await t.srv.close(); }
  }
});
