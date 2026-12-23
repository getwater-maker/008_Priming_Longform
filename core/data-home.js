'use strict';
/**
 * data-home.js — 💽 작업 데이터(설정·채널·작업본·캐시·임시 파일)를 둘 드라이브 (v1.0.95 · 로이 2026-12-23)
 *
 *   C 하나뿐인 PC   → 지금처럼 사용자 폴더(~/.priming-maker · ~/.shots-maker · ~/.flow-app)
 *   D 가 있는 PC    → D:\PrimingData 에 두고, 사용자 폴더에는 그곳을 가리키는 **연결 폴더(정션)** 만 남긴다
 *                     (저장 경로를 적은 코드 80여 곳과 다른 회사 도구가 같은 경로로 계속 읽는다)
 *
 * - 처음 설치한 PC(세 폴더가 하나도 없음)는 첫 실행 때 저절로 정한다(`autoPlace`). 이미 쓰던 PC 는 ⚙ 설정 → 📁 폴더 에서 사람이 옮긴다.
 * - 고를 수 있는 곳 = **내장 고정 디스크 + NTFS** 뿐. 구글 드라이브는 윈도우에 고정 디스크로 보이지만 FAT32 라 걸러진다
 *   (⛔ 작업 데이터를 구글 드라이브에 두지 않는다 — 잠깐 끊길 때 작업본이 깨지고 두 PC 가 서로 덮는다).
 * - 옮기기는 bootstrap 이 다른 것을 부르기 전에 한다: 복사 → 대조(개수·크기 · 캐시가 아닌 것은 내용까지) → 이름 바꾸기 → 연결.
 *   어느 단계든 실패하면 옛 자리로 되돌린다. 옛 폴더는 `….옛_<시각>` 으로 남기고, 지우는 것은 사람이 단추를 누를 때만.
 * - 드라이브가 빠져 있으면 앱을 켜지 않고 알린다(빈 화면으로 새로 시작하지 않게).
 * - 임시 폴더(TEMP)도 같은 드라이브의 `tmp` 로 — ffmpeg 같은 자식 프로그램까지 따라온다.
 * ⚠ bootstrap 이 업데이트 전에 부른다 — 다른 앱 모듈을 require 하지 않는다. 테스트: test/data-home.test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile, execFileSync } = require('child_process');

const NAMES = ['.priming-maker', '.shots-maker', '.flow-app'];
const FOLDER = 'PrimingData';
const STATE = '.priming-data.json';
const OWNER = 'owner.json';
const MOVING = '.옮기는중';
const MIN_FREE = 20 * 1024 ** 3;
// 내용까지 대조하지 않는 곳 = 다시 만들 수 있는 캐시(개수·크기만)
const CACHE_RE = /(^|[\\/])(media-cache|tts-cache|tsv-tts-cache|cache|Cache|Code Cache|GPUCache|logs)([\\/]|$)/;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lst = (p) => { try { return fs.lstatSync(p); } catch (_) { return null; } };
const isLink = (p) => { const s = lst(p); return !!s && s.isSymbolicLink(); };
const linkTarget = (p) => path.resolve(path.dirname(p), fs.readlinkSync(p)).replace(/[\\/]+$/, '');
const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const link = (target, at) => fs.symlinkSync(target, at, 'junction');
const dropLink = (at) => { if (!isLink(at)) throw new Error('연결 폴더가 아닙니다: ' + at); fs.rmdirSync(at); };   // 연결만 끊는다(원본은 그대로)

function readState(home) { try { return JSON.parse(fs.readFileSync(path.join(home, STATE), 'utf8')) || {}; } catch (_) { return {}; } }
function writeState(home, patch) {
  const f = path.join(home, STATE), next = { ...readState(home), ...patch };
  for (const k of Object.keys(next)) if (next[k] === null) delete next[k];
  fs.writeFileSync(f + '.tmp', JSON.stringify(next, null, 2));
  fs.renameSync(f + '.tmp', f);
  return next;
}

/** 지금 작업 데이터가 있는 다른 드라이브의 폴더(사용자 폴더 그대로면 null) */
function currentRoot(home) {
  const at = path.join(home, NAMES[0]);
  return isLink(at) ? path.dirname(linkTarget(at)) : null;
}
/** 연결은 있는데 그 드라이브·폴더가 없는 것 */
function brokenLinks(home) {
  return NAMES.map((n) => path.join(home, n)).filter((p) => isLink(p) && !fs.existsSync(p)).map((p) => linkTarget(p));
}

// ── 드라이브 ──
const PS = "$ErrorActionPreference='Stop';$p=@{};$b=@{};try{$n='root/Microsoft/Windows/Storage';"
  + 'Get-CimInstance -Namespace $n -ClassName MSFT_Disk|%{$b[[string]$_.Number]=[int]$_.BusType};'
  + 'Get-CimInstance -Namespace $n -ClassName MSFT_Partition|?{[int]$_.DriveLetter -ne 0}|%{$p[[string]$_.DriveLetter]=[string]$_.DiskNumber}}catch{};'
  + 'ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_LogicalDisk|%{$l=$_.DeviceID.Substring(0,1);$x=$null;if($p.ContainsKey($l)){$x=$b[$p[$l]]};'
  + '[pscustomobject]@{letter=$l;type=[int]$_.DriveType;fs=[string]$_.FileSystem;free=[double]$_.FreeSpace;size=[double]$_.Size;bus=$x}})';
const psExe = () => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const PS_ARGS = ['-NoProfile', '-NonInteractive', '-Command', PS];
const EXTERNAL = new Set([4, 7, 12, 13]);   // 1394 · USB · SD · MMC — 빼 갈 수 있는 디스크

/** 드라이브 목록에 「작업 데이터를 둘 수 있나」를 붙인다. sure = 내장 디스크로 확인됨(저절로 고를 때는 이것만) */
function judge(list, sys = (process.env.SystemDrive || 'C:')[0]) {
  return (Array.isArray(list) ? list : []).map((d) => {
    let why = '';
    if (d.type !== 3) why = '고정 디스크가 아님';
    else if (String(d.fs).toUpperCase() !== 'NTFS') why = '구글 드라이브처럼 작업 데이터를 둘 수 없는 형식';
    else if (EXTERNAL.has(d.bus)) why = '빼 갈 수 있는 외장 디스크';
    const system = d.letter.toUpperCase() === sys.toUpperCase();
    return { ...d, system, ok: !why, why, sure: !why && typeof d.bus === 'number' };
  });
}
const parse = (s) => judge(JSON.parse(String(s || '').trim() || '[]'));
function drivesSync() { try { return parse(execFileSync(psExe(), PS_ARGS, { encoding: 'utf8', windowsHide: true, timeout: 20000 })); } catch (_) { return []; } }
function drives() {
  return new Promise((res) => execFile(psExe(), PS_ARGS, { encoding: 'utf8', windowsHide: true, timeout: 20000 }, (e, out) => { try { res(e ? [] : parse(out)); } catch (_) { res([]); } }));
}

// ── 새 자리 ──
const _user = () => { try { return os.userInfo().username; } catch (_) { return process.env.USERNAME || 'user'; } };
const _ownerOf = (root) => { try { return JSON.parse(fs.readFileSync(path.join(root, OWNER), 'utf8')).user || null; } catch (_) { return null; } };
/** 드라이브 안에서 쓸 폴더 — 남(다른 윈도우 사용자·다른 프로그램)의 폴더면 사용자 이름을 붙인 자리로 */
function rootOn(base, user = _user()) {
  for (const n of [FOLDER, `${FOLDER}-${user.replace(/[\\/:*?"<>|\s]+/g, '_')}`]) {
    const r = path.join(base, n);
    if (!fs.existsSync(r) || !fs.readdirSync(r).length || _ownerOf(r) === user) return r;
  }
  return null;
}
/** 폴더를 만들고 **이 사용자만** 읽게 한다 — 드라이브 맨 위 폴더는 원래 이 PC 의 모든 사용자가 읽고 고칠 수 있다(로그인·키가 들어간다) */
function prepareRoot(root, { user = _user(), secure = secureRoot } = {}) {
  const fresh = !fs.existsSync(path.join(root, OWNER));
  fs.mkdirSync(root, { recursive: true });
  if (!fresh) return;
  secure(root);
  fs.writeFileSync(path.join(root, OWNER), JSON.stringify({ app: '프라이밍 롱폼', user }));
  fs.writeFileSync(path.join(root, '읽어주세요.txt'), '\ufeff프라이밍 롱폼의 작업 데이터(설정 · 채널 · 작업 저장본 · 캐시)입니다.\r\n지우거나 이름을 바꾸면 프로그램이 켜지지 않습니다.\r\n옮기려면 프로그램의 ⚙ 설정 → 📁 폴더 → 「작업 데이터」 를 쓰세요.\r\n');
}
function secureRoot(root) {
  const sys = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
  const who = execFileSync(path.join(sys, 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { encoding: 'latin1', windowsHide: true, timeout: 15000 });
  const sid = (/S-1-[0-9-]+/.exec(who) || [])[0];
  if (!sid) throw new Error('윈도우 사용자를 확인하지 못했습니다');
  execFileSync(path.join(sys, 'icacls.exe'), [root, '/inheritance:r', '/grant:r', `*${sid}:(OI)(CI)F`, '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F'], { stdio: 'ignore', windowsHide: true, timeout: 15000 });
}

/** 처음 설치한 PC 면 D드라이브에 자리를 잡는다. 정한 것이 있으면 root, 아니면 null(= C 그대로) */
function autoPlace({ home, list, base = 'D:\\', prepare = prepareRoot } = {}) {
  if (NAMES.some((n) => lst(path.join(home, n))) || lst(path.join(home, STATE))) return null;   // 이미 쓰던 PC — 묻지 않고 옮기지 않는다
  const d = (list || drivesSync()).find((x) => x.letter.toUpperCase() === 'D');
  if (!d || !d.sure || d.system || d.free < MIN_FREE) return null;
  const root = rootOn(base);
  if (!root) return null;
  const made = [];
  try {
    prepare(root);
    for (const n of NAMES) {
      fs.mkdirSync(path.join(root, n), { recursive: true });
      link(path.join(root, n), path.join(home, n)); made.push(path.join(home, n));
    }
    writeState(home, { root, notice: `작업 데이터를 D드라이브(${root})에 저장합니다 — 바꾸려면 ⚙ 설정 → 📁 폴더` });
    return root;
  } catch (e) {
    for (const p of made) { try { dropLink(p); } catch (_) {} }
    return null;
  }
}

// ── 옮기기 ──
async function _scan(dir) {   // 상대경로 → {size, mtime} | {link}
  const out = new Map();
  const walk = async (d, rel) => {
    const es = await fs.promises.readdir(d, { withFileTypes: true });
    for (let i = 0; i < es.length; i += 32) {
      await Promise.all(es.slice(i, i + 32).map(async (e) => {
        const p = path.join(d, e.name), r = rel ? path.join(rel, e.name) : e.name;
        if (e.isSymbolicLink()) out.set(r, { link: await fs.promises.readlink(p) });
        else if (e.isDirectory()) { out.set(r, { dir: true }); await walk(p, r); }
        else { const s = await fs.promises.stat(p); out.set(r, { size: s.size, mtime: Math.round(s.mtimeMs) }); }
      }));
    }
  };
  await walk(dir, '');
  return out;
}
const _hash = (p) => new Promise((res, rej) => { const h = crypto.createHash('sha1'); fs.createReadStream(p).on('error', rej).on('data', (b) => h.update(b)).on('end', () => res(h.digest('hex'))); });
async function _pool(items, n, fn) { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) await fn(items[i++]); })); }
async function _rename(a, b, ms) {
  const t0 = Date.now();
  for (;;) {
    try { return fs.renameSync(a, b); } catch (e) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code) || Date.now() - t0 > ms) throw new Error(`다른 프로그램이 「${a}」 를 쓰는 중이라 옮기지 못했습니다`);
      await sleep(500);
    }
  }
}
async function _free(dir) {
  let d = dir; while (!fs.existsSync(d) && path.dirname(d) !== d) d = path.dirname(d);
  const s = await fs.promises.statfs(d); return s.bavail * s.bsize;
}

/** 바꿔치기 한 폴더를 옛 모습으로(중간에 꺼졌어도 어디서든 되돌린다) */
function _undo(it) {
  if (isLink(it.at)) { if (it.wasLink && same(linkTarget(it.at), it.src)) return; dropLink(it.at); }
  else if (same(it.dest, it.at) && lst(it.at) && (lst(it.backup) || (it.wasLink && lst(it.src)))) fs.renameSync(it.at, it.staging);
  if (it.wasLink) { if (!lst(it.src) && lst(it.backup)) fs.renameSync(it.backup, it.src); link(it.src, it.at); }
  else if (lst(it.backup) && !lst(it.at)) fs.renameSync(it.backup, it.at);
  if (!same(it.dest, it.at) && lst(it.dest) && !lst(it.staging)) fs.renameSync(it.dest, it.staging);
}
function recover(home) {
  const st = readState(home);
  if (!st.swap) return false;
  for (const it of [...st.swap].reverse()) _undo(it);
  writeState(home, { swap: null });
  return true;
}

/**
 * 작업 데이터 옮기기. toRoot = 새 폴더(예: D:\PrimingData) · null = 사용자 폴더(C)로 되돌리기.
 * 성공하면 { root, files, bytes } · 실패하면 옛 자리로 되돌린 뒤 throw.
 */
async function move({ home, toRoot, onProgress = () => {}, prepare = prepareRoot, waitMs = 30000, free = _free, hook = () => {} }) {
  recover(home);
  const stamp = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 19).replace(/\D/g, '');
  const cur = currentRoot(home);
  if (toRoot ? (cur && same(cur, toRoot)) : !cur) throw new Error('이미 그 자리에 있습니다');
  const items = NAMES.map((n) => {
    const at = path.join(home, n), wasLink = isLink(at), src = wasLink ? linkTarget(at) : at;
    const dest = toRoot ? path.join(toRoot, n) : at;
    return { name: n, at, wasLink, src, dest, staging: dest + MOVING, backup: `${src}.옛_${stamp}`, has: fs.existsSync(src) };
  });
  if (toRoot) for (const it of items) if (lst(it.dest)) throw new Error(`「${it.dest}」 가 이미 있습니다 — 예전 데이터일 수 있어 덮지 않습니다`);

  onProgress({ phase: '파일 세는 중', done: 0, total: 0 });
  let bytes = 0, files = 0;
  for (const it of items) { it.tree = it.has ? await _scan(it.src) : new Map(); for (const v of it.tree.values()) if (v.size != null) { bytes += v.size; files++; } }
  const room = await free(toRoot || home);
  if (room < bytes * 1.2) throw new Error(`새 드라이브의 빈 공간이 모자랍니다(필요 ${(bytes * 1.2 / 1e9).toFixed(1)}GB · 남은 ${(room / 1e9).toFixed(1)}GB)`);
  if (toRoot) prepare(toRoot);

  const clean = async () => { for (const it of items) if (lst(it.staging)) await fs.promises.rm(it.staging, { recursive: true, force: true }); };
  const done = [];
  try {
    await clean();   // 지난번에 하다 만 사본(우리가 만든 이름만)
    let n = 0, b = 0;
    for (const it of items) {
      await fs.promises.mkdir(it.staging, { recursive: true });
      const all = [...it.tree.entries()];
      for (const [r, v] of all) if (v.dir) await fs.promises.mkdir(path.join(it.staging, r), { recursive: true });
      for (const [r, v] of all) if (v.link != null) fs.symlinkSync(v.link, path.join(it.staging, r), 'junction');
      await _pool(all.filter(([, v]) => v.size != null), 8, async ([r, v]) => {
        const a = path.join(it.src, r), z = path.join(it.staging, r);
        await fs.promises.copyFile(a, z);
        if ((await fs.promises.stat(z)).size !== v.size) throw new Error('복사한 파일의 크기가 다릅니다: ' + a);
        if (!CACHE_RE.test(r) && !CACHE_RE.test(it.name) && await _hash(a) !== await _hash(z)) throw new Error('복사한 파일의 내용이 다릅니다: ' + a);
        n++; b += v.size; if (n % 50 === 0 || n === files) onProgress({ phase: '옮기는 중', done: n, total: files, bytes: b, totalBytes: bytes });
      });
      const got = await _scan(it.staging);
      if (got.size !== it.tree.size) throw new Error(`복사한 파일 수가 다릅니다(${it.name}: ${got.size}/${it.tree.size})`);
    }
    hook('copied');
    onProgress({ phase: '마무리하는 중', done: files, total: files, bytes, totalBytes: bytes });
    writeState(home, { swap: items.map(({ tree, ...x }) => x) });
    for (const it of items) {
      done.push(it);
      if (it.has) {
        if (it.wasLink) dropLink(it.at);
        await _rename(it.src, it.backup, waitMs);
        // 옮기는 사이 다른 프로그램이 고친 것이 있으면 새 사본은 낡았다 → 되돌린다
        const now = await _scan(it.backup);
        for (const [r, v] of now) { const w = it.tree.get(r); if (!w || w.size !== v.size || w.mtime !== v.mtime) throw new Error('옮기는 동안 파일이 바뀌었습니다: ' + path.join(it.src, r)); }
      } else if (it.wasLink) dropLink(it.at);
      await _rename(it.staging, it.dest, waitMs);
      if (!same(it.dest, it.at)) link(it.dest, it.at);
      hook('swapped', it);
    }
    const old = [...(readState(home).old || []), ...items.filter((it) => it.has).map((it) => it.backup)];
    writeState(home, { swap: null, move: null, root: toRoot || null, old, last: null, notice: `작업 데이터를 ${toRoot ? `「${toRoot}」` : 'C드라이브(사용자 폴더)'} 로 옮겼습니다 — 옛 폴더는 그대로 있습니다(⚙ 설정 → 📁 폴더 → 「옛 폴더 지우기」)` });
    return { root: toRoot || null, files, bytes };
  } catch (e) {
    for (const it of done.reverse()) _undo(it);
    writeState(home, { swap: null });
    try { await clean(); } catch (_) {}
    throw e;
  }
}

/** 남아 있는 옛 폴더(옮긴 뒤 이름만 바꿔 둔 것) — 기록에 있고 이름이 맞는 것만 */
const OLD_RE = /^\.(priming-maker|shots-maker|flow-app)\.옛_\d{14}$/;
const oldFolders = (home) => (readState(home).old || []).filter((p) => OLD_RE.test(path.basename(p)) && lst(p) && !isLink(p));
async function dropOld(home) {
  if (brokenLinks(home).length) throw new Error('지금 쓰는 작업 데이터를 찾지 못해 지우지 않았습니다');
  const list = oldFolders(home);
  for (const p of list) await fs.promises.rm(p, { recursive: true, force: true, maxRetries: 3 });   // 연결 폴더는 따라가지 않는다
  // C 로 되돌린 뒤 남은 빈 껍데기(우리 표시가 있는 폴더의 임시 파일·안내 글)까지
  const cur = currentRoot(home);
  for (const r of new Set(list.map((p) => path.dirname(p)))) {
    if (same(r, home) || (cur && same(r, cur)) || _ownerOf(r) !== _user() || NAMES.some((n) => lst(path.join(r, n)))) continue;
    for (const n of ['tmp', OWNER, '읽어주세요.txt']) await fs.promises.rm(path.join(r, n), { recursive: true, force: true });
    try { fs.rmdirSync(r); } catch (_) {}   // 다른 것이 들어 있으면 남긴다
  }
  writeState(home, { old: oldFolders(home) });
  return list.length;
}

// ── 임시 폴더 ──
function restoreTemp(env = process.env) { if (env.PM_TEMP_ORIG) { env.TEMP = env.TMP = env.PM_TEMP_ORIG; delete env.PM_TEMP_ORIG; } }   // 다시 켤 때 물려받은 값을 되돌린다
function applyTemp(home, env = process.env) {
  restoreTemp(env);
  const root = currentRoot(home);
  if (!root) return null;
  try {
    const t = path.join(root, 'tmp');
    fs.mkdirSync(t, { recursive: true });
    env.PM_TEMP_ORIG = env.TEMP || os.tmpdir(); env.TEMP = env.TMP = t;
    return t;
  } catch (_) { return null; }
}
/** 우리 tmp 폴더에서 7일 동안 아무것도 안 바뀐 것만 지운다(윈도우가 치워 주지 않는 자리라) */
async function pruneTmp(home, days = 7, now = Date.now()) {
  const root = currentRoot(home); if (!root) return 0;
  const t = path.join(root, 'tmp'); let n = 0;
  for (const e of await fs.promises.readdir(t, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(t, e.name);
    try {
      let last = (await fs.promises.lstat(p)).mtimeMs;
      if (e.isDirectory()) for (const v of (await _scan(p)).values()) if (v.mtime > last) last = v.mtime;
      if (now - last > days * 86400e3) { await fs.promises.rm(p, { recursive: true, force: true }); n++; }
    } catch (_) {}
  }
  return n;
}

// ── bootstrap 입구 ── true = 여기서 처리했으니 앱을 켜지 말 것
function boot({ app, headless = false }) {
  const home = os.homedir();
  restoreTemp();
  const missing = brokenLinks(home);
  if (missing.length) {
    if (headless) { process.stderr.write(`[priming] 작업 데이터 폴더를 찾지 못했습니다: ${missing[0]}\n`); app.exit(3); return true; }
    app.setPath('userData', path.join(os.tmpdir(), 'priming-data-move'));
    app.whenReady().then(() => {
      const { dialog } = require('electron');
      for (;;) {
        const r = dialog.showMessageBoxSync({ type: 'warning', title: '프라이밍 롱폼', message: '작업 데이터가 있는 드라이브를 찾지 못했습니다', detail: `찾는 곳: ${path.dirname(missing[0])}\n\n드라이브가 연결돼 있는지 확인한 뒤 「다시 찾기」를 눌러 주세요. 설정과 작업은 그 드라이브에 그대로 있습니다.`, buttons: ['다시 찾기', '끝내기'], defaultId: 0, cancelId: 1, noLink: true });
        if (r !== 0) { app.exit(0); return; }
        if (!brokenLinks(home).length) { app.relaunch(); app.exit(0); return; }
      }
    });
    return true;
  }
  const st = readState(home);
  if (st.move) {
    if (headless) { process.stderr.write('[priming] 작업 데이터를 옮기는 중입니다 — 끝난 뒤 다시 실행하세요\n'); app.exit(3); return true; }
    app.setPath('userData', path.join(os.tmpdir(), 'priming-data-move'));
    if (!app.requestSingleInstanceLock()) { app.exit(0); return true; }
    app.whenReady().then(() => runMover(app, home, st.move));
    return true;
  }
  if (app.isPackaged && !headless) autoPlace({ home });
  applyTemp(home);
  return false;
}

async function runMover(app, home, req) {
  const { BrowserWindow, dialog } = require('electron');
  const win = new BrowserWindow({ width: 480, height: 210, resizable: false, minimizable: true, maximizable: false, closable: false, title: '프라이밍 롱폼', autoHideMenuBar: true, webPreferences: { contextIsolation: true, sandbox: true } });
  const html = '<!doctype html><meta charset="utf-8"><title>프라이밍 롱폼</title><body style="font:14px \'Malgun Gothic\',sans-serif;margin:24px;background:#fff;color:#222"><b>작업 데이터를 옮기고 있습니다</b><p id="t">준비하는 중…</p><progress id="p" style="width:100%"></progress><p style="color:#666;font-size:12px">끝나면 프로그램이 저절로 켜집니다. PC 를 끄지 말아 주세요.</p>';
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch(() => {});
  const show = (o) => {
    const t = o.total ? `${o.phase} — ${o.done.toLocaleString()} / ${o.total.toLocaleString()}개 · ${((o.bytes || 0) / 1e9).toFixed(1)} / ${((o.totalBytes || 0) / 1e9).toFixed(1)}GB` : o.phase + '…';
    win.webContents.executeJavaScript(`t.textContent=${JSON.stringify(t)};${o.totalBytes ? `p.max=1;p.value=${(o.bytes || 0) / o.totalBytes}` : ''}`).catch(() => {});
  };
  try { await move({ home, toRoot: req.to || null, onProgress: show }); } catch (e) {
    writeState(home, { move: null, last: String(e.message || e) });
    if (!process.env.PM_DATA_TEST) dialog.showMessageBoxSync(win, { type: 'warning', title: '프라이밍 롱폼', message: '작업 데이터를 옮기지 못했습니다', detail: `${e.message}\n\n데이터는 원래 자리에 그대로 있습니다. 프로그램을 다시 켭니다.`, buttons: ['확인'], noLink: true });
  }
  if (!process.env.PM_DATA_TEST) app.relaunch();
  app.exit(0);
}

module.exports = { NAMES, FOLDER, STATE, MIN_FREE, judge, drives, drivesSync, rootOn, prepareRoot, secureRoot, autoPlace, currentRoot, brokenLinks, readState, writeState, move, recover, oldFolders, dropOld, applyTemp, pruneTmp, boot };
