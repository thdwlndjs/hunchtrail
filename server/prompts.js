'use strict';
// 프롬프트 문구의 기준은 prompts/ 폴더다. 문구를 코드 안에 두지 않는다 (CLAUDE.md).
// 매 턴 파일을 다시 읽는다. 서버를 껐다 켜지 않고도 문구를 고쳐 쓸 수 있다.

const fs = require('fs');
const path = require('path');

const FILES = {
  always: 'always.md', research: 'research.md', brief: 'brief.md', ppt: 'ppt.md',
  start: 'start.md', terrain: 'terrain.md', retry: 'retry.md', free: 'free.md',
  'lens-reality': 'lens-reality.md', 'lens-jobs': 'lens-jobs.md', 'lens-musk': 'lens-musk.md',
};
// /다시보기의 렌즈 칩 → 파일. 칩을 고르지 않으면 현실점검.
const LENSES = { reality: 'lens-reality', jobs: 'lens-jobs', musk: 'lens-musk' };
const DEFAULT_LENS = 'reality';
const DEFAULT_DIR = path.join(__dirname, '..', 'prompts');

class PromptError extends Error {}

function resolveDir(dir) { return dir || process.env.HUNCHTRAIL_PROMPTS || DEFAULT_DIR; }

function readOne(dir, key) {
  const file = path.join(dir, FILES[key]);
  let text;
  try { text = fs.readFileSync(file, 'utf8'); }
  catch (e) { throw new PromptError(`프롬프트 파일을 읽지 못했어요: ${file} (${e.code || e.message})`); }
  text = text.replace(/^﻿/, '').trim();
  if (!text) throw new PromptError(`프롬프트 파일이 비어 있어요: ${file}`);
  return text;
}

// research.md의 4번(결과 보고 형식)과 5번(출처 및 최종 검증)을 문장 그대로 잘라 낸다. /지형이 함께 붙인다.
// 1~3번(조사 대상·방법·원칙)과 끝의 [재확인] 단락은 붙이지 않는다.
function researchTail(text) {
  const i = text.search(/^4\. /m);
  const five = text.search(/^5\. /m);
  if (i < 0 || five < i) throw new PromptError('research.md에서 4번(결과 보고 형식)과 5번(출처 및 최종 검증)을 찾지 못했어요');
  const j = text.search(/^\[재확인\]/m);
  return text.slice(i, j > five ? j : text.length).trim();
}

// type: research | brief | ppt | start | terrain | lens | free. 해당하는 파일만 읽는다. 파일이 없으면 PromptError.
//   terrain은 terrain.md + research.md의 4·5번, lens는 opts.lens(reality|jobs|musk, 기본 reality)에 맞는 렌즈 파일 하나.
//   lens에는 근거 규칙(research.md)을 붙이지 않는다.
function loadFor(type, dir, opts) {
  dir = resolveDir(dir);
  opts = opts || {};
  const out = { always: readOne(dir, 'always') };
  if (type === 'research' || type === 'brief' || type === 'ppt' || type === 'start' || type === 'free') out[type] = readOne(dir, type);
  else if (type === 'terrain') { out.terrain = readOne(dir, 'terrain'); out.researchTail = researchTail(readOne(dir, 'research')); }
  else if (type === 'lens') out.lens = readOne(dir, LENSES[opts.lens] || LENSES[DEFAULT_LENS]);
  return out;
}

// 형식 오류로 한 번 다시 요청할 때 보내는 글. {종류}와 {오류}를 채운다.
function retryText(dir, kind, error) {
  return readOne(resolveDir(dir), 'retry').split('{종류}').join(kind).split('{오류}').join(error);
}

// 시작할 때 한 번 확인해서 없는 파일을 알려준다. 없어도 서버는 뜬다. 해당 요청이 실패할 뿐이다.
function missing(dir) {
  dir = resolveDir(dir);
  return Object.keys(FILES).filter(k => {
    try { readOne(dir, k); return false; } catch (_) { return true; }
  }).map(k => path.join(dir, FILES[k]));
}

module.exports = { loadFor, retryText, missing, resolveDir, researchTail, PromptError, FILES, LENSES, DEFAULT_LENS };
