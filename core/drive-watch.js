'use strict';
/**
 * drive-watch.js — 💽 저장 폴더(구글 드라이브 G: 등)가 보이는지 지켜보고, 안 보이면 돌아올 때까지 기다린다 (v1.0.99)
 *
 *   구글 드라이브는 네트워크가 흔들리면 드라이브 문자째 사라졌다가 수십 초~몇 시간 뒤 돌아온다.
 *   그동안 파일은 「지워진 것」이 아니라 「안 보이는 것」이다 — 다시 만들거나(유료 그림) 실패로 세지 않는다.
 *
 * - 「안 보임」(`missing`) = 그 폴더가 있는 **드라이브**가 없다(구글 드라이브는 「공유 드라이브\\<이름>」·「내 드라이브」까지 본다).
 *   드라이브는 있는데 폴더만 없는 것은 끊김이 아니다(지웠거나 아직 안 만든 폴더 → 그냥 만든다 · 영영 기다리지 않는다).
 * - 폴더를 묻는 일은 모두 비동기(끊긴 드라이브는 답이 늦다 — 화면이 멈추지 않게) · 5초 안에 답이 없으면 안 보이는 것으로 본다.
 * - 기다림은 사람이 멈출 수 있다(isAborted). 화면은 `onChange` 로 「기다리는 중」을 받는다.
 * ⛔ 다른 앱 모듈을 부르지 않는다(core/pipeline·core/mp4-store 가 같이 쓴다). 시험: test/drive-gap.test.js
 */
const fs = require('fs');
const path = require('path');

const STAT_MS = 5000;
let POLL_MS = 2000;
const GOOGLE_TOP = new Set(['공유 드라이브', '내 드라이브', 'shared drives', 'my drive']);

const key = (p) => path.resolve(String(p || '')).toLowerCase();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const _inflight = new Map();   // 답이 안 오는 드라이브에 같은 질문을 쌓지 않는다
/** 폴더(파일)가 보이는가 — 5초 안에 답이 없으면 false */
function visible(p) {
  const k = key(p);
  let q = _inflight.get(k);
  if (!q) {
    q = fs.promises.stat(p).then(() => true, () => false).finally(() => _inflight.delete(k));
    _inflight.set(k, q);
  }
  let t;
  return Promise.race([q, new Promise((r) => { t = setTimeout(() => r(false), STAT_MS); })]).finally(() => clearTimeout(t));
}

// 🧪 시험만 — 임시 폴더를 드라이브처럼 본다(이름을 바꿔 「끊김」을 흉내 낸다 · 진짜 드라이브는 건드리지 않는다)
let _testMount = process.env.PM_UI_SMOKE ? (process.env.PM_DRIVE_MOUNT || '') : '';
/** 드라이브가 붙어 있는지 알려 주는 폴더(뿌리 · 구글 드라이브면 공유 드라이브 이름까지) */
function mountOf(p) {
  const abs = path.resolve(p);
  if (_testMount && (key(abs) + path.sep).startsWith(key(_testMount) + path.sep)) return _testMount;
  const root = path.parse(abs).root;
  const seg = abs.slice(root.length).split(/[\\/]/).filter(Boolean);
  const top = (seg[0] || '').toLowerCase();
  if (!GOOGLE_TOP.has(top)) return root;
  return path.join(root, ...seg.slice(0, /내 드라이브|my drive/.test(top) ? 1 : 2));
}
/** 이 경로의 드라이브가 끊겨 있는가 */
async function missing(p) { return !!p && !(await visible(mountOf(p))); }

// ── 기다림(화면·로그 알림) ──
const _waits = new Map();      // 드라이브 → { dir, since, n }
let _onChange = null;
const _emit = () => { if (_onChange) { try { _onChange(waiting()); } catch (_) {} } };
function onChange(fn) { _onChange = fn; }
function waiting() { return [..._waits.values()].map((w) => ({ dir: w.dir, since: w.since })); }
const _mins = (ms) => (ms < 60000 ? `${Math.round(ms / 1000)}초` : `${Math.round(ms / 60000)}분`);
const _drv = (dir) => { const r = path.parse(path.resolve(dir)).root.replace(/[\\/]+$/, ''); return r || dir; };

/**
 * 폴더가 돌아올 때까지 기다린다 → 'ok'(기다리지 않음) | 'back'(기다렸다 돌아옴) | 'aborted' | 'timeout'
 *   maxMs 0 = 사람이 멈출 때까지
 */
async function wait(dir, { log = () => {}, isAborted = () => false, what = '', maxMs = 0 } = {}) {
  if (!(await missing(dir))) return 'ok';
  const k = key(mountOf(dir)), t0 = Date.now();
  let w = _waits.get(k);
  if (w) { w.n++; log = () => {}; }   // 같은 드라이브를 여럿이 기다려도 알림은 한 번만
  else { w = { dir, since: t0, n: 1 }; _waits.set(k, w); }
  log(`💽 ${_drv(dir)} 드라이브가 안 보여 기다리는 중${what ? ` — ${what}` : ''} (${dir}) · 돌아오면 저절로 이어 갑니다(멈추려면 ■ 중단)`);
  _emit();
  let next = 60000;
  try {
    for (;;) {
      if (isAborted()) return 'aborted';
      await sleep(POLL_MS);
      if (isAborted()) return 'aborted';
      if (!(await missing(dir))) {
        log(`💽 ${_drv(dir)} 드라이브가 돌아왔습니다(${_mins(Date.now() - t0)} 만) — 이어 갑니다`);
        return 'back';
      }
      const el = Date.now() - t0;
      if (maxMs && el >= maxMs) { log(`💽 ${_drv(dir)} 드라이브가 ${_mins(el)} 동안 돌아오지 않았습니다`); return 'timeout'; }
      if (el >= next) { log(`💽 ${_drv(dir)} 드라이브가 안 보여 기다리는 중 — ${_mins(el)} 지남${what ? ` · ${what}` : ''}`); next = el + (el < 600000 ? 120000 : 600000); }
    }
  } finally { if (--w.n <= 0) _waits.delete(k); _emit(); }
}

// ── 제작 한 편의 지킴이 — 2초마다 폴더를 보고 「중간에 끊겼나」를 기억한다 ──
const _guards = new Set();
function guard(dirs) {
  const list = [...new Map((dirs || []).filter(Boolean).map((d) => [key(mountOf(d)), d])).values()];   // 같은 드라이브는 한 번만 본다
  const g = { dirs: list, gone: false, stopped: false };
  let busy = false;
  const look = async () => {
    if (busy) return; busy = true;
    try { for (const d of list) if (await missing(d)) g.gone = true; } finally { busy = false; }
  };
  const timer = setInterval(look, POLL_MS);
  if (timer.unref) timer.unref();
  g.look = async () => { for (const d of list) if (await missing(d)) g.gone = true; return g.gone; };
  g.reset = () => { g.gone = false; };
  /** 폴더가 다 보일 때까지 → true(이어 감) | false(멈춤·시간 넘김) */
  g.ready = async (o = {}) => {
    for (const d of list) {
      const r = await wait(d, o);
      if (r === 'back') g.gone = true;
      if (r === 'aborted' || r === 'timeout') { g.gone = true; return false; }
    }
    return true;
  };
  g.stop = () => { g.stopped = true; clearInterval(timer); _guards.delete(g); };
  _guards.add(g);
  return g;
}

/** 쓰기가 실패한 경로의 드라이브가 끊긴 것이면 돌아올 때까지 기다린다 → true = 다시 해 볼 것 (core/pipeline.retryFs) */
async function waitForPath(p, { log, isAborted, maxMs = _maxWait } = {}) {
  if (!p || !(await missing(p))) return false;
  const m = key(mountOf(p));
  for (const g of _guards) if (g.dirs.some((d) => key(mountOf(d)) === m)) g.gone = true;
  const r = await wait(path.dirname(p), { log, isAborted, maxMs });
  return r === 'back' || r === 'ok';
}
/** 지금 제작 중인 편의 저장 폴더가 다 보일 때까지(없으면 바로) — 유료 그림을 부르기 직전 등 */
async function hold({ log, isAborted, maxMs = _maxWait } = {}) {
  for (const g of [..._guards]) if (!(await g.ready({ log, isAborted, maxMs }))) return false;
  return true;
}
let _maxWait = 0;              // 0 = 사람이 멈출 때까지 · 화면 없는 무인 실행만 상한을 준다(main)

module.exports = { visible, missing, mountOf, wait, waiting, onChange, guard, hold, waitForPath, setMaxWait: (ms) => { _maxWait = ms; }, maxWait: () => _maxWait,
  _setPoll: (ms) => { POLL_MS = ms; }, _setMount: (p) => { _testMount = p || ''; } };
