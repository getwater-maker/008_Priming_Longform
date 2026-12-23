'use strict';
/**
 * default-out.js — 📁 채널에 저장 폴더를 정하지 않았을 때의 결과물 폴더(v1.0.94 · 로이 2026-12-23)
 *
 *   <다운로드>\프라이밍 롱폼\<대본 이름>\   그림·음성·자막·.vrew
 *   <다운로드>\프라이밍 롱폼\<대본 이름>.mp4  완성 MP4
 *
 * 🔴 예전 기본값은 **설치 폴더 안**(resources\app\output)이었다 — 프로그램을 지우거나 다시 깔면 결과물까지 지워진다
 *    (electron-builder 제거 스크립트가 설치 폴더를 통째로 비운다). ⛔ 앱 폴더(__dirname) 아래로 되돌리지 말 것.
 * 채널 이름은 경로에 넣지 않는다 — 채널 이름을 바꾸면 옛 결과물을 못 찾는다.
 * 테스트: test/default-out.test.js
 */
const fs = require('fs');
const path = require('path');

const FOLDER = '프라이밍 롱폼';
const baseDir = (downloads) => path.join(downloads, FOLDER);

/** 완성 MP4 자리(채널에 정한 폴더가 없을 때) — 예전 자리(다운로드 바로 아래)에 이미 있으면 그 파일을 그대로 쓴다(다시 만들거나 두 번 올리지 않게) */
function mp4Path(downloads, baseName) {
  const old = path.join(downloads, `${baseName}.mp4`);
  try { if (fs.existsSync(old)) return old; } catch (_) {}
  return path.join(baseDir(downloads), `${baseName}.mp4`);
}

const _esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** JSON 글 안의 옛 폴더 경로 → 새 폴더 경로. 역슬래시(JSON 에선 두 개)·슬래시 둘 다 · 폴더 이름이 끝나는 자리에서만(이름이 비슷한 폴더는 그대로) */
function rewritePaths(text, moves) {
  let out = text;
  for (const [from, to] of moves) {
    const forms = [[JSON.stringify(from).slice(1, -1), JSON.stringify(to).slice(1, -1)], [from.replace(/\\/g, '/'), to.replace(/\\/g, '/')]];
    for (const [a, b] of forms) out = out.replace(new RegExp(_esc(a) + '(?=["\\\\/])', 'gi'), () => b);
  }
  return out;
}

async function _tree(dir) {
  const out = new Map();
  const walk = async (d, rel) => {
    for (const e of await fs.promises.readdir(d, { withFileTypes: true })) {
      const p = path.join(d, e.name), r = path.join(rel, e.name);
      if (e.isDirectory()) await walk(p, r); else out.set(r, (await fs.promises.stat(p)).size);
    }
  };
  if ((await fs.promises.stat(dir)).isDirectory()) await walk(dir, ''); else out.set('', (await fs.promises.stat(dir)).size);
  return out;
}
const _same = (a, b) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);

/** 한 항목 옮기기 — 같은 드라이브면 이름 바꾸기, 아니면 복사 → 파일 수·크기 대조 → 원본 지우기. 대조가 어긋나면 원본을 남기고 던진다. */
async function _move(src, dst, rename = fs.promises.rename) {
  try { await rename(src, dst); return; } catch (e) { if (e.code !== 'EXDEV') throw e; }
  try {
    await fs.promises.cp(src, dst, { recursive: true, errorOnExist: true, force: false });
    if (!_same(await _tree(src), await _tree(dst))) throw new Error('복사한 파일이 원본과 다릅니다');
  } catch (e) { await fs.promises.rm(dst, { recursive: true, force: true }).catch(() => {}); throw e; }
  await fs.promises.rm(src, { recursive: true, force: true });
}

/**
 * 설치 폴더 안에 쌓인 옛 결과물(from)을 새 기본 폴더(to)로 옮기고, 작업본·큐 파일(jsonFiles)이 가리키는 경로를 고친다.
 *   옮긴 것이 없으면 아무것도 쓰지 않는다. 한 항목이 실패해도 나머지는 계속한다(실패한 것은 제자리 · 다음 시작 때 다시).
 * @returns {{moved:number, failed:number, rewritten:number}}
 */
async function migrate({ from, to, jsonFiles = () => [], writeText, log = () => {}, rename }) {
  const r = { moved: 0, failed: 0, rewritten: 0 };
  let names;
  try { names = await fs.promises.readdir(from); } catch (_) { return r; }
  if (!names.length) return r;
  await fs.promises.mkdir(to, { recursive: true });
  const moves = [];
  for (const n of names) {
    const src = path.join(from, n);
    let dst = path.join(to, n);
    for (let i = 2; fs.existsSync(dst); i++) dst = path.join(to, `${n} (${i})`);
    try { await _move(src, dst, rename); moves.push([src, dst]); r.moved++; }
    catch (e) { r.failed++; log(`⚠ 📁 옛 결과물 「${n}」 을 옮기지 못했습니다(제자리에 둡니다): ${e.message}`); }
  }
  if (moves.length) for (const f of jsonFiles()) {
    try {
      const t = await fs.promises.readFile(f, 'utf8');
      const t2 = rewritePaths(t, moves);
      if (t2 === t) continue;
      JSON.parse(t2);   // 깨진 JSON 은 쓰지 않는다
      writeText(f, t2); r.rewritten++;
    } catch (e) { log(`⚠ 📁 작업본 경로를 고치지 못했습니다 — ${path.basename(f)}: ${e.message}`); }
  }
  if (!r.failed) await fs.promises.rmdir(from).catch(() => {});
  return r;
}

module.exports = { FOLDER, baseDir, mp4Path, rewritePaths, migrate };
