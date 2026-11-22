'use strict';
// 프롬프트 문구의 기준은 prompts/ 폴더다. 문구를 코드 안에 두지 않는다 (CLAUDE.md).
// 매 턴 파일을 다시 읽는다. 서버를 껐다 켜지 않고도 문구를 고쳐 쓸 수 있다.

const fs = require('fs');
const path = require('path');

const FILES = { always: 'always.md', research: 'research.md', brief: 'brief.md', ppt: 'ppt.md' };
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

// type: research | brief | ppt | free. 해당하는 파일만 읽는다. 파일이 없으면 PromptError.
function loadFor(type, dir) {
  dir = resolveDir(dir);
  const out = { always: readOne(dir, 'always') };
  if (type === 'research' || type === 'brief' || type === 'ppt') out[type] = readOne(dir, type);
  return out;
}

// 시작할 때 한 번 확인해서 없는 파일을 알려준다. 없어도 서버는 뜬다. 해당 요청이 실패할 뿐이다.
function missing(dir) {
  dir = resolveDir(dir);
  return Object.keys(FILES).filter(k => {
    try { readOne(dir, k); return false; } catch (_) { return true; }
  }).map(k => path.join(dir, FILES[k]));
}

module.exports = { loadFor, missing, resolveDir, PromptError, FILES };
