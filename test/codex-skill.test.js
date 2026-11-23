'use strict';
/*
 * Codex가 이 스킬 파일(SKILL.md + agents/openai.yaml)을 오류 없이 읽는지 본다 (app-server skills/list, 모델 호출 없음).
 * 사용자 스킬 폴더(~/.agents/skills)는 Windows에서 실제 홈 폴더만 읽어서 테스트가 가리킬 수 없다
 * (사용자 범위 위치는 같은 PC의 다른 스킬 aim·buildlog가 user 범위로 잡히는 것으로 확인했다).
 * 같은 형식의 파일을 저장소 범위(.agents/skills)에 두고 읽힌다는 것만 시험한다.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { resolveCodex } = require('../server/engines/codex');
const { tmpDir } = require('./helpers');

const SKILL = path.join(__dirname, '..', 'skills', 'hunchtrail');

test('Codex: hunchtrail 스킬을 오류 없이 읽고 agents/openai.yaml의 표시 이름을 읽는다', { skip: !resolveCodex() }, async () => {
  const work = path.join(tmpDir(), 'work');
  fs.mkdirSync(work, { recursive: true });
  fs.cpSync(SKILL, path.join(work, '.agents', 'skills', 'hunchtrail'), { recursive: true });
  const spec = resolveCodex();
  const cp = spawn(spec.command, spec.args, { stdio: ['pipe', 'pipe', 'ignore'], cwd: work });
  const NL = String.fromCharCode(10);
  let id = 1; const pend = new Map(); let buf = '';
  cp.stdout.on('data', d => {
    buf += d;
    let i;
    while ((i = buf.indexOf(NL)) >= 0) {
      const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!l) continue;
      const m = JSON.parse(l);
      if (m.id != null && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); p(m); }
    }
  });
  const send = o => cp.stdin.write(JSON.stringify(o) + NL);
  const call = (method, params) => new Promise(r => { const i = id++; pend.set(i, r); send({ id: i, method, params }); });
  try {
    await call('initialize', { clientInfo: { name: 'ht-test', title: null, version: '0' }, capabilities: null });
    send({ method: 'initialized' });
    const r = await call('skills/list', { cwds: [work], forceReload: true });
    const e = r.result.data[0];
    assert.deepEqual(e.errors, []);                                          // Claude용 키(disable-model-invocation)가 Codex를 깨지 않는다
    const s = e.skills.find(x => x.name === 'hunchtrail');
    assert.ok(s, 'Codex가 hunchtrail 스킬을 찾아야 한다');
    assert.equal(s.enabled, true);
    assert.ok(s.description.includes('$hunchtrail'));
    assert.equal(s.interface && s.interface.displayName, 'HunchTrail');      // agents/openai.yaml을 읽었다
  } finally { cp.kill(); }
});
