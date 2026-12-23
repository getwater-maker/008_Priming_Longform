'use strict';
/**
 * mp4-store.js — 🎬 다 구운 MP4 를 저장 폴더(대개 구글 드라이브 G:)에 넣는 **유일한 길** (v1.0.99 · 요청서 2026-12-23)
 *
 *   굽기는 몇 시간이고 저장은 몇 초다 — 저장이 안 된다고 구운 것을 버리지 않는다.
 *   ① 다 구우면 먼저 이 PC 의 보관 자리(~/.priming-maker/mp4-대기/<번호>/)로 옮긴다(같은 드라이브라 이름 바꾸기 = 즉시).
 *   ② 저장 폴더에 `<이름>.mp4.priming-part` 로 복사 → 크기 대조 → 이름 바꾸기. 최종 이름에는 온전한 파일만 나타난다
 *      (채널사업부 도구가 `*.mp4` 를 센다 — 임시 이름은 .mp4 로 끝나지 않는다).
 *   ③ 저장된 파일의 크기가 맞을 때만 보관본을 지운다. 드라이브가 안 보이면 돌아올 때까지 기다리고,
 *      앱이 꺼져도 보관본과 `job.json` 이 남아 다음에 켰을 때 이어서 옮긴다(main `_mp4Sweep`).
 *   ④ 우리가 온전하다고 확인한 파일은 `mp4-ok.json` 에 크기·시각으로 적는다. 기록이 없는 파일은 올리기 전에
 *      `checkWhole` 로 **끝까지 읽어 본다**(길이는 앞머리에 적혀 있어 반쪽 파일도 멀쩡해 보인다 — 실측 606.59초).
 *
 * ⛔ 보관본을 크기 대조 없이 지우지 않는다 · ⛔ 최종 이름에 직접 복사하지 않는다 · 동기 복사 금지(화면이 멈춘다)
 * 시험: test/mp4-store.test.js · test/drive-gap.smoke.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const DW = require('./drive-watch');
const fsp = fs.promises;

const PART = '.priming-part';
const CHUNK = 4 * 1024 * 1024;
const STALL_MS = 120000;                                  // 이만큼 한 조각도 못 쓰면 끊긴 것으로 본다
let RETRY = [1000, 2000, 4000, 8000, 15000];
const FULL = new Set(['ENOSPC', 'EDQUOT', 'EROFS']);      // 기다려도 안 풀리는 것 — 바로 보관으로

const baseDir = () => (process.env.PM_UI_SMOKE ? (process.env.PM_MP4_PARK || path.join(os.tmpdir(), 'priming-smoke-mp4')) : path.join(os.homedir(), '.priming-maker'));
const parkDir = () => path.join(baseDir(), 'mp4-대기');
const okFile = () => path.join(baseDir(), 'mp4-ok.json');
const key = (p) => path.resolve(String(p || '')).toLowerCase();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sizeOf = async (p) => { try { const s = await fsp.stat(p); return s.isFile() ? s.size : -1; } catch (_) { return -1; } };
const err = (msg, code) => Object.assign(new Error(msg), { code });

// ── 보관 기록 ──
const jobFile = (id) => path.join(parkDir(), id, 'job.json');
const mp4Of = (id) => path.join(parkDir(), id, 'final.mp4');
function writeJob(job) { require('./atomic-write').writeTextAtomicSync(jobFile(job.id), JSON.stringify(job, null, 1)); return job; }
function readJob(id) { try { const j = JSON.parse(fs.readFileSync(jobFile(id), 'utf8')); return j && j.dest ? { ...j, id } : null; } catch (_) { return null; } }
/** 보관 중인 것 전부(오래된 것부터) */
function list() {
  let names = []; try { names = fs.readdirSync(parkDir()); } catch (_) {}
  return names.map(readJob).filter(Boolean).sort((a, b) => a.renderedAt - b.renderedAt);
}
function update(id, patch) { const j = readJob(id); return j ? writeJob({ ...j, ...patch }) : null; }
/** 보관 폴더 정리 — 저장된 파일 크기가 맞을 때만(delivered) 부른다 */
function drop(id) { try { fs.rmSync(path.join(parkDir(), id), { recursive: true, force: true }); return true; } catch (_) { return false; } }
/** 이 저장 자리로 갈 보관본(가장 새것) — 옛 판(superseded)은 빼고 */
function findFor(dest) { return list().filter((j) => key(j.dest) === key(dest) && !j.superseded && !j.delivered).pop() || null; }

let _seq = 0;
/** 구운 파일을 보관 자리로 옮긴다 → job */
async function park(src, dest, info = {}) {
  const id = new Date(Date.now() + 9 * 3600e3).toISOString().replace(/[-:T]/g, '').slice(0, 14) + '-' + process.pid + '-' + (++_seq);
  const dir = path.join(parkDir(), id);
  await fsp.mkdir(dir, { recursive: true });
  const size = await sizeOf(src);
  if (!(size > 0)) throw err('구운 MP4 가 비어 있습니다', 'EMPTY');
  // 기록을 먼저 쓴다 — 옮기는 도중 꺼져도 무엇인지 안다(파일이 없는 기록은 훑기가 정리한다)
  const job = writeJob({ v: 1, id, dest: path.resolve(dest), size, renderedAt: Date.now(), ...info });
  try {
    try { await fsp.rename(src, mp4Of(id)); }
    catch (e) { if (e.code !== 'EXDEV') throw e; await copyFile(src, mp4Of(id) + PART, {}); await fsp.rename(mp4Of(id) + PART, mp4Of(id)); }
    if (await sizeOf(mp4Of(id)) !== size) throw err('보관 자리에 옮긴 크기가 다릅니다', 'SIZE');
  } catch (e) { if (await sizeOf(src) === size) drop(id); throw e; }
  for (const j of list()) if (j.id !== id && key(j.dest) === key(dest) && !j.superseded && !j.delivered) update(j.id, { superseded: true });   // 같은 자리로 갈 옛 판은 저절로 옮기지 않는다(파일은 남긴다)
  return job;
}

// ── 복사(비동기 · 중단 가능 · 멎으면 끊김) ──
function _race(p, what) {
  let t;
  return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(err(`${what} — ${STALL_MS / 1000}초 동안 답이 없습니다`, 'EIO')), STALL_MS); })]).finally(() => clearTimeout(t));
}
async function copyFile(src, dst, { isAborted = () => false, onBytes = null } = {}) {
  const r = await fsp.open(src, 'r');
  let w = null;
  try {
    w = await _race(fsp.open(dst, 'w'), '저장 폴더에 쓰기');
    const buf = Buffer.allocUnsafe(CHUNK);
    let pos = 0;
    for (;;) {
      if (isAborted()) throw err('중단됨', 'ABORT');
      const { bytesRead } = await r.read(buf, 0, CHUNK, pos);
      if (!bytesRead) break;
      for (let off = 0; off < bytesRead;) off += (await _race(w.write(buf, off, bytesRead - off, pos + off), '저장 폴더에 쓰기')).bytesWritten;
      pos += bytesRead;
      if (onBytes) await onBytes(pos);
    }
    await _race(w.sync(), '저장 폴더에 쓰기');
  } finally {
    await r.close().catch(() => {});
    if (w) await _race(w.close(), '파일 닫기').catch(() => {});
  }
}

/** src → dest 한 번 시도. 같은 드라이브면 이름 바꾸기, 아니면 임시 이름 복사 → 크기 대조 → 이름 바꾸기. 성공하면 src 는 남아 있을 수 있다(복사) */
async function placeOnce(src, dest, size, o = {}) {
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  try { await fsp.rename(src, dest); }
  catch (e) {
    if (e.code !== 'EXDEV' && !o.forceCopy) throw e;
    const part = dest + PART;
    try {
      await copyFile(src, part, o);
      const got = await sizeOf(part);
      if (got !== size) throw err(`복사한 크기가 다릅니다(${got} / ${size}바이트)`, 'EIO');
      await fsp.rename(part, dest);
    } catch (e2) { await fsp.unlink(part).catch(() => {}); throw e2; }
  }
  const now = await sizeOf(dest);
  if (now !== size) throw err(`저장된 크기가 다릅니다(${now} / ${size}바이트)`, 'EIO');
}
const _transient = (e) => !FULL.has(e && e.code) && e.code !== 'ABORT' && e.code !== 'EMPTY';

/** 저장(드라이브가 안 보이면 기다린다) → { ok } | { ok:false, aborted } | { ok:false, error, gone } */
async function place(src, dest, size, { log = () => {}, isAborted = () => false, wait = true, what = '', forceCopy = false, onBytes = null } = {}) {
  let last = null;
  for (let i = 0; ;) {
    if (isAborted()) return { ok: false, aborted: true, error: '중단됨' };
    if (await DW.missing(dest)) {
      if (!wait) return { ok: false, gone: true, error: '저장 드라이브가 안 보입니다' };
      const r = await DW.wait(path.dirname(dest), { log, isAborted, maxMs: DW.maxWait(), what });
      if (r === 'aborted') return { ok: false, aborted: true, error: '중단됨' };
      if (r === 'timeout') return { ok: false, gone: true, error: '저장 드라이브가 돌아오지 않았습니다' };
      i = 0;
    }
    try { await placeOnce(src, dest, size, { isAborted, forceCopy: forceCopy || module.exports._forceCopy, onBytes }); return { ok: true }; }
    catch (e) { last = e; }
    if (last.code === 'ABORT') return { ok: false, aborted: true, error: '중단됨' };
    if (await DW.missing(dest)) continue;                        // 복사하는 도중 끊겼다 → 위에서 기다린다
    if (!_transient(last) || i >= RETRY.length) return { ok: false, error: `${last.message}${last.code ? ` (${last.code})` : ''}` };
    const w = RETRY[i++];
    log(`💽 MP4 저장 실패(${last.code || last.message}) — ${w / 1000}초 뒤 다시 시도 ${i}/${RETRY.length}${/EPERM|EBUSY|EACCES/.test(last.code || '') ? ' · 그 MP4 가 재생기에 열려 있으면 닫아 주세요' : ''}`);
    await sleep(w);
  }
}

const _busy = new Map();   // 보관 번호 → 옮기는 중(두 곳이 같은 것을 옮기지 않게)
const isBusy = (id) => _busy.has(id);
/**
 * 보관본 → 저장 폴더 → { ok, output } | { ok:false, aborted|gone|newer, error }
 *   fresh = 방금 구운 것(있던 파일을 덮는다) · 아니면 저장 자리에 더 새 파일이 있을 때 덮지 않는다
 *   keep = 옮긴 뒤에도 기록을 남긴다(업로드까지 이어 가야 하는 것 — 파일은 지운다)
 */
async function deliver(id, o = {}) {
  while (_busy.has(id)) await _busy.get(id).catch(() => {});
  const run = _deliver(id, o);
  _busy.set(id, run);
  try { return await run; } finally { _busy.delete(id); }
}
async function _deliver(id, { fresh = false, keep = false, log = () => {}, ...o } = {}) {
  const job = readJob(id);
  if (!job) return { ok: false, error: '보관 기록이 없습니다' };
  if (job.delivered) return { ok: true, output: job.dest };
  const src = mp4Of(id);
  if (!(await DW.missing(job.dest))) {
    let st = null; try { st = await fsp.stat(job.dest); } catch (_) {}
    // 옮긴 직후 기록을 지우기 전에 꺼졌던 것 — 이미 온전히 있다
    if (st && !fresh && st.size === job.size && st.mtimeMs >= job.renderedAt - 2000 && (isNoted(job.dest, st) || await sizeOf(src) < 0)) return _done(job, keep);
    if (st && !fresh && st.mtimeMs > job.renderedAt + 2000 && !(st.size === job.size)) { update(id, { superseded: true }); return { ok: false, newer: true, error: '저장 폴더에 더 새 파일이 있어 덮지 않았습니다' }; }
  }
  if (await sizeOf(src) !== job.size) return { ok: false, lost: true, error: '보관한 MP4 의 크기가 기록과 다릅니다' };
  const r = await place(src, job.dest, job.size, { log, what: '구운 MP4 는 이 PC 에 보관했습니다', ...o });
  if (!r.ok) { if (r.aborted) update(id, { hold: true }); return r; }
  return _done(job, keep);
}
async function _done(job, keep) {
  if (await sizeOf(job.dest) !== job.size) return { ok: false, error: '저장된 크기가 기록과 다릅니다' };   // 지우기 전 마지막 대조
  await note(job.dest);
  if (keep) { writeJob({ ...job, delivered: true }); await fsp.unlink(mp4Of(job.id)).catch(() => {}); } else drop(job.id);
  return { ok: true, output: job.dest };
}

/**
 * 렌더 끝 → 저장. info = 보관 기록에 실을 것(업로드 정보 등) · info 가 없으면 보관 없이 바로 저장(도구·시험)
 *   → { ok:true, output } | { ok:false, cancelled?, parked?, error }
 */
async function save(src, dest, { info = null, log = () => {}, isAborted = () => false, onBytes = null } = {}) {
  const size = await sizeOf(src);
  if (!(size > 0)) return { ok: false, error: '구운 MP4 가 비어 있습니다' };
  let job = null;
  if (info) {
    try { job = await park(src, dest, typeof info === 'function' ? info() : info); }
    catch (e) { log(`⚠ 구운 MP4 를 보관 자리에 두지 못했습니다(${e.message}) — 저장 폴더로 바로 옮깁니다`); }
  }
  if (!job) {
    const r = await place(src, dest, size, { log, isAborted, onBytes });
    if (r.ok) { if (info) await note(dest); return { ok: true, output: dest }; }
    return { ok: false, cancelled: !!r.aborted, error: r.error };
  }
  const r = await deliver(job.id, { fresh: true, log, isAborted, onBytes });
  if (r.ok) return { ok: true, output: r.output };
  log(`📦 구운 MP4 는 버리지 않고 이 PC 에 보관했습니다 — ${mp4Of(job.id)}${r.aborted ? ' · ⚡ 만들기를 다시 누르면 굽지 않고 이것을 씁니다' : ' · 저장할 수 있게 되면 저절로 옮깁니다'}`);
  return { ok: false, cancelled: !!r.aborted, parked: true, jobId: job.id, error: r.aborted ? '중단됨' : `MP4 저장을 기다립니다 — ${r.error}` };
}

// ── 온전한 파일 기록 ──
function _notes() { try { const j = JSON.parse(fs.readFileSync(okFile(), 'utf8')); return j && typeof j === 'object' ? j : {}; } catch (_) { return {}; } }
/** 이 파일은 온전하다고 적는다(크기·시각이 바뀌면 다시 확인) */
async function note(file) {
  try {
    const st = await fsp.stat(file);
    const all = _notes(); all[key(file)] = { size: st.size, mtimeMs: Math.floor(st.mtimeMs), at: Date.now() };
    const keys = Object.keys(all); if (keys.length > 2000) keys.sort((a, b) => all[a].at - all[b].at).slice(0, keys.length - 2000).forEach((k) => delete all[k]);
    fs.mkdirSync(baseDir(), { recursive: true });
    require('./atomic-write').writeTextAtomicSync(okFile(), JSON.stringify(all));
  } catch (_) {}
}
function isNoted(file, st) { const n = _notes()[key(file)]; return !!n && n.size === st.size && n.mtimeMs === Math.floor(st.mtimeMs); }

/** MP4 상자 구조 — 적힌 크기만큼 파일이 있는가(잘린 파일을 바로 잡는다) → '' | 까닭 */
async function checkBoxes(file) {
  const fh = await fsp.open(file, 'r');
  try {
    const size = (await fh.stat()).size, h = Buffer.alloc(16), have = new Set();
    let pos = 0;
    while (pos < size) {
      const { bytesRead } = await fh.read(h, 0, 16, pos);
      if (bytesRead < 8) return '파일 끝이 잘려 있습니다';
      let n = h.readUInt32BE(0); const type = h.toString('latin1', 4, 8);
      if (!/^[\x20-\x7e]{4}$/.test(type)) return '파일 구조가 깨져 있습니다';
      if (n === 1) { if (bytesRead < 16) return '파일 끝이 잘려 있습니다'; n = Number(h.readBigUInt64BE(8)); } else if (n === 0) n = size - pos;
      if (n < 8) return '파일 구조가 깨져 있습니다';
      if (pos + n > size) return `파일이 ${Math.round(size / 1048576)}MB 에서 잘려 있습니다(원래 ${Math.round((pos + n) / 1048576)}MB)`;
      have.add(type); pos += n;
    }
    return have.has('moov') && have.has('mdat') ? '' : '영상 자료가 들어 있지 않습니다';
  } finally { await fh.close().catch(() => {}); }
}
/** ffmpeg 로 끝까지 풀어 본다 → '' | 까닭 (크기는 맞는데 속이 빈 파일 — 윈도우 복사는 자리를 먼저 잡는다) */
function decodeAll(file, isAborted = () => false) {
  return new Promise((resolve) => {
    let ff = null; try { ff = require('./media-utils').getFfmpegPath(); } catch (_) {}
    if (!ff) return resolve('확인 도구(ffmpeg)를 찾지 못했습니다');
    const cp = spawn(ff, ['-hide_banner', '-nostdin', '-v', 'error', '-threads', '4', '-i', file, '-map', '0:v:0', '-map', '0:a?', '-f', 'null', '-'], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let out = '';
    cp.stderr.on('data', (b) => { if (out.length < 20000) out += b; });
    const t = setInterval(() => { if (isAborted()) { try { cp.kill(); } catch (_) {} } }, 500);
    cp.on('error', (e) => { clearInterval(t); resolve('확인하지 못했습니다 — ' + e.message); });
    cp.on('close', (code) => {
      clearInterval(t);
      if (isAborted()) return resolve('중단됨');
      const bad = out.split(/\r?\n/).filter((l) => l.trim() && !/non monoton|Last message repeated/i.test(l));   // 시각 간격 알림은 파일이 깨진 것이 아니다
      resolve(code === 0 && !bad.length ? '' : `끝까지 읽히지 않습니다${bad[0] ? ` (${bad[0].trim().slice(0, 120)})` : ''}`);
    });
  });
}
/** 온전한 MP4 인가 → { ok, noted?, error? } — 우리 기록이 있으면 바로, 없으면 끝까지 읽어 보고 맞으면 적어 둔다 */
async function checkWhole(file, { isAborted, log = () => {} } = {}) {
  let st; try { st = await fsp.stat(file); } catch (e) { return { ok: false, unseen: true, error: 'MP4 가 없습니다' }; }
  if (isNoted(file, st)) return { ok: true, noted: true };
  log(`🔎 만든 기록이 없는 MP4 라 끝까지 읽어 확인합니다(${Math.round(st.size / 1048576)}MB · 잠시 걸립니다) — ${path.basename(file)}`);
  let why = ''; try { why = await checkBoxes(file) || await decodeAll(file, isAborted); } catch (e) { why = '읽지 못했습니다 — ' + e.message; }
  if (why) return { ok: false, error: why };
  await note(file);
  log(`   ✓ 온전한 MP4 입니다 — ${path.basename(file)}`);
  return { ok: true };
}

module.exports = { save, park, deliver, list, update, drop, findFor, isBusy, readJob, mp4Of, parkDir, note, checkWhole, checkBoxes, decodeAll, place, PART,
  _forceCopy: false, _setRetry: (a) => { RETRY = a; } };
