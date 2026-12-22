'use strict';

/**
 * cache-prune.js — 재활용 캐시(그림·영상 media-cache · 문장 음성 tts-cache) 자동 정리.
 *
 * 로이 2026-12-22: 지우는 기능이 없어 6개월 만에 81GB(그림 3만 6천 · 음성 13만 3천)가 C 드라이브에 쌓였다
 *   → **마지막으로 쓴 지 7일**이 넘은 캐시만 지운다. 캐시는 복사본이라 출력 폴더의 그림·음성은 그대로다.
 *
 * 규칙
 *   - 나이 = 파일의 수정 시각. 넣을 때(put)·꺼낼 때(get) 캐시가 touch 로 새로 찍는다.
 *   - 캐시가 만든 이름(sha1 40자.확장자)만 지운다 — index.json·그 밖의 파일은 건드리지 않는다.
 *   - 🔴 지우기 직전에 시각을 다시 읽고 **한 번에(동기로)** 지운다. 떼어 놓으면 제작이 방금 꺼낸 캐시를 지워
 *     음성 복사가 30초를 기다리다 없는 파일을 가리킨다(pipeline 의 retryFs 는 ENOENT 를 일시 장애로 본다).
 *   - 파일이 10만 개가 넘는다 → 훑기는 비동기, 지우기는 짧게 끊어(SLICE_MS) 화면이 얼지 않게.
 */

const fs = require('fs');
const path = require('path');
const { writeTextAtomicSync } = require('./atomic-write');

const KEEP_DAYS = 7;
const DAY = 86400000;
const NAME_RE = /^([0-9a-f]{40})\.[0-9a-z]{2,5}$/;
const STAT_BATCH = 64;
const SLICE_MS = 8;

const _yield = () => new Promise((r) => setImmediate(r));

/** 캐시 파일을 「지금 썼다」로 표시 — 실패해도 캐시 동작에는 영향이 없다. */
function touch(file) {
  try { const t = new Date(); fs.utimesSync(file, t, t); } catch (_) {}
}

/** 폴더 하나 정리 → { files, bytes }. 폴더가 없으면 0. */
async function pruneDir(dir, { days = KEEP_DAYS, now = Date.now() } = {}) {
  const out = { files: 0, bytes: 0 };
  const started = Date.now();
  const lim = now - days * DAY;
  let names;
  try { names = (await fs.promises.readdir(dir)).filter((n) => NAME_RE.test(n)); } catch (_) { return out; }

  const old = [];
  for (let i = 0; i < names.length; i += STAT_BATCH) {
    await Promise.all(names.slice(i, i + STAT_BATCH).map(async (n) => {
      try { if ((await fs.promises.stat(path.join(dir, n))).mtimeMs < lim) old.push(n); } catch (_) {}
    }));
  }

  const gone = [];
  let t = Date.now();
  for (const n of old) {
    const p = path.join(dir, n);
    try {
      const st = fs.statSync(p);
      if (st.isFile() && st.mtimeMs < lim) { fs.unlinkSync(p); out.files++; out.bytes += st.size; gone.push(n); }
    } catch (_) {}
    if (Date.now() - t >= SLICE_MS) { await _yield(); t = Date.now(); }
  }
  if (gone.length) _dropIndex(path.join(dir, 'index.json'), gone, started);
  return out;
}

// 지운 파일의 색인 줄을 뺀다. 정리하는 사이 같은 열쇠로 새로 넣은 것(ts ≥ 시작)은 남긴다.
//   읽기~쓰기가 한 번에(동기) 돌아야 한다 — 사이에 put 이 끼면 그 줄을 잃는다.
function _dropIndex(file, gone, started) {
  try {
    const idx = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const n of gone) {
      const dot = n.indexOf('.');
      const key = n.slice(0, dot), e = idx[key];
      if (e && e.ext === n.slice(dot + 1) && !(e.ts >= started)) delete idx[key];
    }
    writeTextAtomicSync(file, JSON.stringify(idx));
  } catch (_) {}   // 색인이 남아도 get 이 파일 실재를 확인하므로 틀린 재활용은 없다
}

let _running = null;
/** 두 캐시를 정리하고 한 줄 로그. 이미 도는 중이면 그 결과를 같이 기다린다. */
function pruneAll({ log = () => {}, days = KEEP_DAYS } = {}) {
  if (_running) return _running;
  _running = (async () => {
    const media = await pruneDir(require('./media-cache').DIR, { days });
    const tts = await pruneDir(require('./tts-cache').DIR, { days });
    if (media.files + tts.files) {
      log(`🧹 캐시 정리 — ${days}일 넘게 안 쓴 그림·영상 ${media.files.toLocaleString()}개 · 음성 ${tts.files.toLocaleString()}개를 지웠습니다`
        + `(${((media.bytes + tts.bytes) / 1024 ** 3).toFixed(1)}GB). 출력 폴더의 그림·음성은 그대로입니다.`);
    }
    return { media, tts };
  })().finally(() => { _running = null; });
  return _running;
}

module.exports = { KEEP_DAYS, touch, pruneDir, pruneAll };
