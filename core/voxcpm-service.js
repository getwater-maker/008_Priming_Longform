'use strict';
/**
 * core/voxcpm-service.js — 🎙 VoxCPM2(이 PC 의 로컬 음성 엔진) 서버를 켜고·쓰고·내리는 한 곳 (v1.0.97 · 로이 2026-12-23)
 *
 *   서버 = voxcpm/voxcpm_server.py(127.0.0.1:23770) · 실행 환경 = <VOXCPM_HOME>\env · 모델 = HF 캐시의 openbmb/VoxCPM2(Apache-2.0)
 * - 필요할 때만 켠다(준비 1~6분) · 내리기 = 서버 프로세스를 끝낸다(VRAM 약 6.4GB 전부 반환) · 180초 쉬면 서버가 스스로 끝난다.
 * - 🚦 GPU 는 언제나 양보하는 쪽이다: 다른 작업(OmniVoice 합성·원격 PC·ComfyUI 그림·받아쓰기·음악)이 있으면 켜지 않고,
 *   켜져 있을 때 생기면 하던 문장까지만 하고 내린다 → 조용해지면 다시 켠다.
 * - 환경·모델이 없는 PC(아내 PC)에서는 info().installed=false — 화면은 「이 PC 에서는 쓸 수 없음」.
 * - ⛔ 음질 설정(걸음 10 · cfg 2.0)은 서버 파일에 고정 — 속도를 위해 낮추지 않는다.
 * - ⛔ E2E(PM_UI_SMOKE)는 PM_VOXCPM_PORT 의 가짜 서버만 쓴다(진짜 서버를 켜지 않는다).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFile } = require('child_process');

const PORT = 23770;
const APP = 'priming-voxcpm';
const NEED_FREE_MB = 6600;             // 켤 때 비어 있어야 하는 그래픽 메모리(실측 최대 6.1GB + 여유)
const START_LIMIT_MS = 25 * 60 * 1000; // 준비 상한 — 컴파일 결과가 지워졌으면 약 6분 걸린다
const VRAM_LIMIT_MS = 10 * 60 * 1000;  // 아무도 바쁘지 않은데 메모리가 안 비는 상태를 기다리는 상한
const TTS_LIMIT_MS = 180 * 1000;       // 한 문장 상한
const WATCH_MS = 5000;
const NOT_HERE = '이 PC 에서는 VoxCPM2 를 쓸 수 없습니다 — 실행 환경과 모델이 설치된 메인 PC 에서만 됩니다';

const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const err = (msg, more) => Object.assign(new Error(msg), more || {});

function _defaultHome() { try { return require('./studio-env').VOXCPM_HOME || ''; } catch (_) { return ''; } }

function createService(o = {}) {
  const env = o.env || process.env;
  // 🧪 PM_VOXCPM_REAL=1 = 진짜 엔진으로 하는 시험(test/voxcpm-ui.smoke.js --real) — 그때만 시험 실행에서도 서버를 켠다
  const smoke = (!!env.PM_UI_SMOKE || !!env.PM_VOXCPM_PORT) && !env.PM_VOXCPM_REAL;
  const port = Number(o.port || env.PM_VOXCPM_PORT) || PORT;
  const base = `http://127.0.0.1:${port}`;
  const f = o.fetchImpl || ((...a) => fetch(...a));
  const now = o.now || Date.now;
  const sleep = o.sleep || nap;
  const home = o.home != null ? o.home : _defaultHome();
  const serverPy = o.serverPy || path.join(__dirname, '..', 'voxcpm', 'voxcpm_server.py');
  const modelGlob = o.modelRoot || path.join(os.homedir(), '.cache', 'huggingface', 'hub', 'models--openbmb--VoxCPM2', 'snapshots');
  const dataDir = path.join(os.homedir(), '.priming-maker', 'voxcpm');
  const S = { up: false, child: null, phase: '', starting: null, releasing: null, inUse: 0, watch: null, checkedAt: 0 };

  async function call(p, { method = 'GET', body, ms = 4000, url = base, headers } = {}) {
    const r = await f(url + p, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(headers || {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(ms) });
    return r;
  }
  async function getJson(p, opt) { try { const r = await call(p, opt); return r.ok ? await r.json() : null; } catch (_) { return null; } }

  /** 이 PC 에 깔려 있나 — 파일만 본다(서버를 켜지 않는다) */
  function info() {
    if (env.PM_VOXCPM_PORT) return { installed: true, why: '', fake: true };
    if (smoke && o.home == null) return { installed: false, why: NOT_HERE };
    const miss = [];
    if (!home || !fs.existsSync(path.join(home, 'env', 'Scripts', 'python.exe'))) miss.push('실행 환경');
    let model = false;
    try { model = fs.readdirSync(modelGlob).some((d) => fs.existsSync(path.join(modelGlob, d, 'model.safetensors'))); } catch (_) { model = false; }
    if (!model) miss.push('모델 파일');
    if (!fs.existsSync(serverPy)) miss.push('서버 파일');
    return { installed: !miss.length, why: miss.length ? `${NOT_HERE} (없는 것: ${miss.join('·')})` : '' };
  }

  async function health() {
    const j = await getJson('/health', { ms: 4000 });
    const ok = !!(j && j.app === APP);
    if (!ok) { S.up = false; return null; }
    return j;
  }

  // ── GPU ─────────────────────────────────────────────
  function _omni() {
    try {
      const url = String((require('../tts/tts-config').getProvider('omnivoice') || {}).baseUrl || '').replace(/\/+$/, '');
      if (!url || !require('./gpu-share').isLocalBaseUrl(url)) return null;   // 다른 PC 의 서버 = 이 PC GPU 와 무관
      const h = { ...require('./gpu-share').procHeaders() };
      try { const s = require('../tts/secret-store').get('omnivoice'); if (s && s.apiKey) h['X-API-Key'] = s.apiKey; } catch (_) {}
      return { url, headers: h };
    } catch (_) { return null; }
  }
  const COMFY = 'http://127.0.0.1:8188', ASR = 'http://127.0.0.1:8766';
  async function freeMb() {
    if (o.freeMb) return o.freeMb();
    return new Promise((res) => execFile('nvidia-smi', ['--query-gpu=memory.free', '--format=csv,noheader,nounits'], { windowsHide: true, timeout: 8000 }, (e, out) => { const n = parseInt(String(out || ''), 10); res(e || !isFinite(n) ? null : n); }));
  }
  /** 이 PC 의 그래픽카드를 지금 다른 작업이 쓰나 → 사람 말('' = 비어 있음) */
  async function othersBusy() {
    if (o.othersBusy) return o.othersBusy();
    if (smoke) return '';
    const om = _omni();
    const [g, q] = await Promise.all([om ? getJson('/gpu-status', { url: om.url, headers: om.headers }) : null, getJson('/queue', { url: COMFY, ms: 2500 })]);
    if (g) {
      if (g.remote_image || require('./gpu-share').remoteActive(g)) return `${g.remote_name || '다른'} PC 작업`;
      if (Number(g.busy) > 0 || g.busy === true) return 'OmniVoice 음성';
    }
    if (q && ((q.queue_running || []).length || (q.queue_pending || []).length)) return '그림(ComfyUI)';
    return '';
  }
  /** 놀고 있는 모델들에게 자리를 비워 달라고 부탁한다(쓰는 중이면 그쪽이 거절하거나 끝낸 뒤 내린다) */
  async function askRoom() {
    if (o.askRoom) return o.askRoom();
    if (smoke) return;
    const om = _omni();
    const jobs = [];
    if (om) jobs.push(call('/release', { method: 'POST', url: om.url, headers: om.headers, ms: 15000 }).catch(() => null));
    jobs.push(getJson('/health', { url: ASR, ms: 2500 }).then((h) => (h && h.loaded ? call('/unload', { method: 'POST', url: ASR, ms: 60000 }) : null)).catch(() => null));
    jobs.push(getJson('/queue', { url: COMFY, ms: 2500 }).then((q) => (q && !(q.queue_running || []).length && !(q.queue_pending || []).length ? call('/free', { method: 'POST', url: COMFY, body: { unload_models: true, free_memory: true }, ms: 15000 }) : null)).catch(() => null));
    await Promise.all(jobs);
  }

  /** 자리가 날 때까지 — 남이 쓰는 중이면 상한 없이(maxWaitMs 를 주면 그만큼), 아무도 안 쓰는데 안 비면 10분 */
  async function waitRoom({ log, aborted, maxWaitMs }) {
    const t0 = now(); let quietT0 = 0, said = '';
    for (;;) {
      if (aborted()) throw err('중단됨 — VoxCPM2 가 그래픽카드 차례를 기다리던 중이었습니다', { aborted: true });
      const who = await othersBusy();
      let why = who ? `${who}이(가) 그래픽카드를 쓰는 중` : '';
      if (!who) {
        let mb = await freeMb();
        if (mb == null || mb >= NEED_FREE_MB) return;     // 못 재면 그냥 진행(서버가 모자라면 사람 말로 알린다)
        await askRoom(); await sleep(1500);
        mb = await freeMb();
        if (mb == null || mb >= NEED_FREE_MB) return;
        why = `그래픽 메모리가 모자람(남은 ${(mb / 1024).toFixed(1)}GB · 필요 ${(NEED_FREE_MB / 1024).toFixed(1)}GB)`;
        if (!quietT0) quietT0 = now();
        if (now() - quietT0 > VRAM_LIMIT_MS) throw err(`VoxCPM2 를 켤 그래픽 메모리가 비지 않습니다 — ${why}. 그래픽카드를 쓰는 다른 프로그램을 닫고 다시 눌러 주세요`, { serverStuck: true });
      } else quietT0 = 0;
      if (maxWaitMs && now() - t0 > maxWaitMs) throw err(`${why}이라 지금은 VoxCPM2 를 켤 수 없습니다 — 끝난 뒤 다시 눌러 주세요`, { serverStuck: true });
      if (said !== why.replace(/\(.*/, '')) { said = why.replace(/\(.*/, ''); log(`  🚦 VoxCPM2 — ${why} · 비면 이어 갑니다`); }
      await sleep(3000);
    }
  }

  // ── 켜기 ────────────────────────────────────────────
  function _spawn(warm) {
    if (o.spawnImpl) return o.spawnImpl(warm);
    fs.mkdirSync(path.join(dataDir, 'compile'), { recursive: true });
    const args = ['-s', serverPy, '--port', String(port), '--log', path.join(dataDir, 'server.log'), '--parent', String(process.pid)];
    if (warm) args.push('--warm', warm);
    // 🔴 pythonw 로 띄우지 않는다 — 콘솔이 없어서 가속 준비 중 부르는 ptxas 수천 번이 저마다 새 콘솔 창을 연다(화면 깜빡임 · 준비 6분 → 20분 넘게 · 실측 2026-12-23).
    //    python.exe + windowsHide = 보이지 않는 콘솔 하나를 자식들이 같이 쓴다.
    const c = spawn(path.join(home, 'env', 'Scripts', 'python.exe'), args, {
      windowsHide: true, stdio: 'ignore', cwd: dataDir,
      env: { ...env, PYTHONNOUSERSITE: '1', PYTHONDONTWRITEBYTECODE: '1', HF_HUB_OFFLINE: '1', TORCHINDUCTOR_USE_STATIC_CUDA_LAUNCHER: '0', TORCHINDUCTOR_CACHE_DIR: path.join(dataDir, 'compile') },
    });
    c.on('error', () => {});
    c.unref();
    return c;
  }
  function _watch() {
    if (S.watch || smoke) return;
    S.watch = setInterval(async () => {
      if (!S.up) { clearInterval(S.watch); S.watch = null; return; }
      if (S.inUse || S.starting || S.releasing) return;   // 문장을 만드는 동안은 ensure 가 문장마다 본다
      const who = await othersBusy();
      if (who && !S.inUse) release(who).catch(() => {});
    }, WATCH_MS);
    if (S.watch.unref) S.watch.unref();
  }

  async function _start({ log, aborted, maxWaitMs, warm }) {
    const it = info();
    if (!it.installed) throw err(it.why, { serverStuck: true, notInstalled: true });
    if (S.releasing) await S.releasing;
    let h = await health();
    while (h && h.state === 'closing') { await sleep(500); h = await health(); }
    if (!h) {
      await waitRoom({ log, aborted, maxWaitMs });
      log('  ⏳ VoxCPM2 준비 중 — 모델을 올리고 가속을 준비합니다(보통 1~2분 · 이 PC 에서 처음이면 6분쯤)');
      S.child = env.PM_VOXCPM_PORT ? null : _spawn(warm);
    }
    const t0 = now(); let phase = '', dead = 0;
    for (;;) {
      if (aborted()) { release('중단').catch(() => {}); throw err('중단됨 — VoxCPM2 준비 중이었습니다', { aborted: true }); }
      h = await health();
      if (h && h.state === 'ready') break;
      if (h && h.state === 'error') throw err(`VoxCPM2 를 켜지 못했습니다 — ${h.error || '까닭 모름'}`, { serverStuck: true });
      if (h && h.phase !== phase) { phase = h.phase; S.phase = phase; log(`  ⏳ VoxCPM2 준비 중 — ${phase} (${Math.round((now() - t0) / 1000)}초)`); }
      if (!h && S.child && S.child.exitCode != null && ++dead > 2) throw err(`VoxCPM2 서버가 켜지다 꺼졌습니다 — 기록: ${path.join(dataDir, 'server.log')}`, { serverStuck: true });
      if (!h && !S.child && now() - t0 > 20000) throw err('VoxCPM2 서버가 답하지 않습니다', { serverStuck: true });
      if (now() - t0 > START_LIMIT_MS) { await release('준비 시간 초과'); throw err(`VoxCPM2 준비가 ${Math.round(START_LIMIT_MS / 60000)}분을 넘겨 멈췄습니다 — 기록: ${path.join(dataDir, 'server.log')}`, { serverStuck: true }); }
      await sleep(1000);
    }
    S.up = true; S.phase = '준비됨'; S.checkedAt = now();
    if (phase) log(`  ▶ VoxCPM2 준비됨 (${Math.round((now() - t0) / 1000)}초)`);
    _watch();
  }

  /** 쓸 수 있는 상태로 — 켜져 있으면 남이 GPU 를 찾는지만 보고(있으면 내렸다가 끝난 뒤 다시), 꺼져 있으면 켠다 */
  async function ensure(opt = {}) {
    const a = { log: opt.log || (() => {}), aborted: opt.aborted || (() => false), maxWaitMs: opt.maxWaitMs || 0, warm: opt.warm || '' };
    if (S.up && !S.releasing) {
      if (now() - S.checkedAt < WATCH_MS) return;
      const who = await othersBusy();
      S.checkedAt = now();
      if (!who) { const h = await health(); if (h && h.state === 'ready') { S.up = true; return; } }
      else { a.log(`  🚦 ${who}이(가) 그래픽카드를 찾습니다 — VoxCPM2 를 내리고 비켜 줍니다`); await release(who); }
    }
    if (!S.starting) S.starting = _start(a).finally(() => { S.starting = null; });
    return S.starting;
  }

  /**
   * 한 문장 → { buf(48kHz WAV) }. 오류 표식: tooLong(나눠 읽을 것) · runaway(시드를 바꿀 것) · serverStuck(이 대본 멈춤)
   */
  async function tts({ text, refWav, refText, seed }, opt = {}) {
    for (let round = 1; ; round++) {
      S.inUse++;
      try {
        await ensure({ ...opt, warm: refWav });
        let r;
        try { r = await call('/tts', { method: 'POST', body: { text, refWav, refText, seed }, ms: opt.timeoutMs || TTS_LIMIT_MS }); }
        catch (e) {
          S.up = false;
          if (/abort|timeout/i.test(e.name + e.message)) { await release('응답 없음', true); if (round >= 2) throw err('VoxCPM2 가 한 문장에 3분 넘게 답하지 않습니다', { serverStuck: true }); continue; }
          if (round >= 3) throw err('VoxCPM2 서버와 연결이 끊겼습니다 — ' + e.message);
          continue;   // 그 사이 서버가 내려갔다 → 다시 켠다
        }
        if (r.ok) return { buf: Buffer.from(await r.arrayBuffer()), steps: Number(r.headers.get('x-steps')) || 0 };
        const j = await r.json().catch(() => ({}));
        if (r.status === 413) throw err('한 번에 읽기엔 긴 문장입니다', { tooLong: true });
        if (r.status === 422) throw err('VoxCPM2 가 소리를 끝맺지 못했습니다', { runaway: true, emptyAudio: true });
        if (r.status === 503 || j.oom) { S.up = false; if (round >= 4) throw err('VoxCPM2 가 자꾸 내려갑니다 — ' + (j.error || ''), { serverStuck: true }); await sleep(1500); continue; }
        throw err(`VoxCPM2 실패 (${r.status}): ${String(j.error || '').slice(0, 200)}`);
      } finally { S.inUse--; }
    }
  }

  /** 내리기 — 하던 문장까지만 하고 서버가 끝난다. 켜져 있지 않으면 바로 돌아온다. */
  function release(why = '', force = false) {
    if (S.releasing) return S.releasing;
    if (!S.up && !S.starting && !S.child) return Promise.resolve({ released: false });
    S.releasing = (async () => {
      const c = S.child;
      S.up = false; S.phase = '';
      try { await call('/release', { method: 'POST', ms: 5000 }); } catch (_) {}
      const t0 = now();
      while (now() - t0 < (force ? 8000 : 60000)) { if (!(await health())) break; await sleep(300); }
      if (await health()) {   // 우리가 띄운 것만 강제로 끝낸다(uv 의 python 은 자식을 하나 더 띄운다 → 묶음째)
        if (c && c.pid && process.platform === 'win32') await new Promise((r) => execFile('taskkill', ['/PID', String(c.pid), '/T', '/F'], { windowsHide: true, timeout: 10000 }, () => r()));
      }
      S.child = null;
      return { released: true, why };
    })().finally(() => { S.releasing = null; });
    return S.releasing;
  }

  /** 받아쓰기 모델 내리기 — 음성 검사가 끝나면 그림 단계에 메모리를 비워 준다(이 PC 의 받아쓰기 서버만 · 쓰는 중이면 끝난 뒤) */
  async function freeAsr() {
    if (smoke || o.askRoom) return;
    const h = await getJson('/health', { url: ASR, ms: 2500 });
    if (h && h.loaded) await call('/unload', { method: 'POST', url: ASR, ms: 60000 }).catch(() => null);
  }

  function state() { return { ...info(), up: S.up, starting: !!S.starting, phase: S.phase, inUse: S.inUse > 0 }; }
  return { info, state, health, ensure, tts, release, freeAsr, othersBusy, port, _S: S };
}

let _one = null;
function service() { if (!_one) _one = createService(); return _one; }
/** 다른 GPU 작업이 시작되기 전에 부른다 — 이 프로그램이 켠 적 없으면 아무 일도 하지 않는다 */
async function releaseIfUp(why) { if (!_one) return { released: false }; return _one.release(why); }

module.exports = { createService, service, releaseIfUp, PORT, NEED_FREE_MB, NOT_HERE };
