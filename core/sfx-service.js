'use strict';
/**
 * core/sfx-service.js — 🔊 효과음 한 곳(v1.0.88 · 로이 2026-12-17 · 음악 탭 [효과음])
 *
 * - 엔진 = 이 PC 의 공용 효과음 서버 Stable Audio Open 1.0(롱폼·쇼츠 공용 · 127.0.0.1:23766 · README 가 정본)
 *     쓰는 것: GET /health · POST /v1/sfx · GET /v1/jobs/<id> · GET /files/<날짜>/<파일>.wav
 *     ⛔ 서버 코드는 이 저장소에서 고치지 않는다(효과음 엔진 세션 몫) · 꺼져 있으면 그 폴더의 start.ps1 로 켠다.
 *   배경음악 = ACE Music(core/music-service) · 효과음 = 이 모듈 — 저장도 따로(곡 기록과 섞지 않는다).
 * - 저장: 음악 저장소 아래 `sfx/`(library.json {v, items, log} · audio/<id>_<n>.wav + 같은 이름 .json 출처)
 *   결과 파일은 서버 outputs 에서 **받아 복사**한다(서버 outputs 는 지워질 수 있다 · 원본 불변).
 * - 요청은 화면·AI(MCP) 공용 `create` 한 곳 — 출처(source·sourceName)·requestKey(출처별) 중복 방지는 곡과 같은 방식.
 *   create 는 곧바로 돌아오고(엔진이 꺼져 있으면 켜기만 부탁), 보내기·진행·받기는 poll 이 한다(main 이 3초마다).
 * - 실패(「그래픽 메모리가 모자랍니다」 등)는 서버가 준 문장 그대로 보이고 retry 로 다시 보낸다(ACE 와 메모리를 나눠 쓴다).
 * - 🔴 라이선스(Stability AI Community License): 화면에 「Powered by Stability AI」 — ATTRIBUTION 을 화면이 그대로 쓴다.
 *   ⛔ 생성물로 다른 생성 AI 기초 모델을 학습시키지 않는다.
 * - 지시문은 영어만(서버 규칙) — 한국어는 부르는 쪽(Claude)이 번역한다. 같은 검사를 여기서 먼저 해 사람 말로 알린다.
 * 테스트: test/sfx.test.js
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = 23766;
const MODEL = 'stable-audio-open-1.0';
const MODEL_NAME = 'Stable Audio Open 1.0';
const LICENSE = 'Stability AI Community License';
const ATTRIBUTION = 'Powered by Stability AI';
const SEC_MIN = 0.5, SEC_MAX = 47, VAR_MAX = 4;
const KEY_RE = /^[A-Za-z0-9._:-]{6,80}$/;
const SAME_CONTENT_MS = 120000;
const LOG_MAX = 200;
const SOURCE_LABEL = { claude: 'Claude', codex: 'Codex', manual: '직접 입력', script: '대본', other: '다른 AI' };
const PHASE_LABEL = { pending: '보내기 전', starting: '엔진 켜는 중', queued: '대기', running: '만드는 중', canceling: '멈추는 중', download: '받는 중', done: '완료', stopped: '멈춤', failed: '실패' };
// 끝난 항목(phase 'done')의 status → 화면 단계: done = 완료 · canceled = 멈춤(실패 아님 · 엔진 v1.2.0 취소) · 그 밖 = 실패
const endView = (st) => (st === 'done' ? 'done' : st === 'canceled' ? 'stopped' : 'failed');
const canRedo = (s) => s.phase === 'done' && (s.status === 'failed' || s.status === 'canceled');   // 다시 시도할 수 있는 끝 = 실패·멈춤
const START_WAIT_MS = 3 * 60 * 1000;   // 켜기를 부탁한 뒤 이만큼 안 켜지면 실패로 알린다

function normSource(src) {
  const t = String(src || '').trim().toLowerCase();
  if (!t || t === 'manual') return 'manual';
  if (t === 'script') return 'script';   // 🔊 6단계 — 대본 `> 🔊 효과음:` 줄을 만들기가 자동으로 만든 것(core/sfx-directives)
  if (/codex|openai|chatgpt/.test(t)) return 'codex';
  if (/claude|anthropic/.test(t)) return 'claude';
  return 'other';
}
function atomicJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.' + crypto.randomBytes(6).toString('hex') + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return fallback; throw new Error('효과음 기록을 읽지 못했습니다: ' + path.basename(file)); }
}
const clip = (s, n) => String(s == null ? '' : s).trim().slice(0, n);

/** 요청 칸 → 서버 요청(순수 · test:music) — 틀리면 사람 말 오류 */
function normSfx(a = {}) {
  const prompt = clip(a.prompt, 600);
  if (!prompt) throw new Error('효과음 설명(영어)을 적어 주세요.');
  if (/[가-힣ㄱ-ㅎㅏ-ㅣ]/.test(prompt)) throw new Error('효과음 설명은 영어로 적어야 합니다(이 엔진은 영어만 알아듣습니다). 예: a single wooden door creak, realistic foley recording');
  if (prompt.length > 500) throw new Error('효과음 설명은 500자까지입니다.');
  const seconds = Math.round(Number(a.seconds) * 10) / 10;
  if (!Number.isFinite(seconds) || seconds < SEC_MIN || seconds > SEC_MAX) throw new Error(`길이는 ${SEC_MIN}~${SEC_MAX}초로 적어 주세요.`);
  const variants = a.variants == null || a.variants === '' ? 1 : Math.round(Number(a.variants));
  if (!Number.isInteger(variants) || variants < 1 || variants > VAR_MAX) throw new Error(`변형 개수는 1~${VAR_MAX}개입니다.`);
  let seed = null;
  if (a.seed != null && a.seed !== '') {
    seed = Number(a.seed);
    if (!Number.isSafeInteger(seed) || seed < 0 || seed > 2147483647) throw new Error('시드는 0~2147483647 정수입니다(비우면 무작위).');
  }
  const name = clip(a.name, 40).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
  return { prompt, seconds, variants, seed, name };
}

class SfxService {
  constructor({ home, fetchImpl, log, gpuBusy, spawnEngine, enginePath, port } = {}) {
    if (!home) throw new Error('효과음 저장 위치가 없습니다');
    this.home = home;                       // = 음악 저장소/sfx
    this.fetch = fetchImpl || ((...a) => fetch(...a));
    this.log = log || (() => {});
    this.gpuBusy = gpuBusy || (() => null);
    this.spawnEngine = spawnEngine || null;
    this.enginePath = enginePath || '';
    this.base = 'http://127.0.0.1:' + (Number(port) > 0 ? Number(port) : PORT);
    this.starting = 0;                      // start.ps1 을 부른 시각(ms)
    this.live = new Map();                  // id → { position, offline } (메모리 · 진행 표시)
    const lib = readJson(this.file('library.json'), { items: [], log: [] });
    this.items = Array.isArray(lib.items) ? lib.items : [];
    this.history = Array.isArray(lib.log) ? lib.log : [];
    this.keyed = new Map();
  }
  file(name) { return path.join(this.home, name); }
  persist() { atomicJson(this.file('library.json'), { v: 1, items: this.items, log: this.history.slice(-LOG_MAX) }); }
  note(text) { this.history.push({ at: new Date().toISOString(), text }); if (this.history.length > LOG_MAX) this.history.splice(0, this.history.length - LOG_MAX); }

  // ── 엔진 ──────────────────────────────────────────
  hasStart() { return !!(this.enginePath && fs.existsSync(path.join(this.enginePath, 'start.ps1'))); }
  async _req(route, opt = {}, ms = 5000) {
    const r = await this.fetch(this.base + route, { ...opt, signal: AbortSignal.timeout(ms), redirect: 'error' });
    if (!r.ok) {
      let msg = '';
      try { const t = await r.text(); try { msg = (JSON.parse(t) || {}).error || t; } catch { msg = t; } } catch (_) {}
      const e = new Error(String(msg || ('효과음 엔진 HTTP ' + r.status)).slice(0, 300)); e.status = r.status; throw e;
    }
    return r;
  }
  async health() { try { return await (await this._req('/health', {}, 1500)).json(); } catch (_) { return null; } }
  /** 엔진 상태 — off · starting · unloaded(켜짐·모델 안 올림) · loading · ready · busy */
  async status() {
    const h = await this.health();
    let state = 'off';
    if (h && h.ok) { state = String(h.state || 'unloaded'); this.starting = 0; }
    else if (this.starting && Date.now() - this.starting < START_WAIT_MS) state = 'starting';
    return {
      state, queue: h ? Number(h.queue) || 0 : 0, vramFreeGb: h && h.vram_free_gb != null ? h.vram_free_gb : null,
      mode: h ? h.mode || '' : '', version: h ? h.version || '' : '', attribution: (h && h.attribution) || ATTRIBUTION,
      hasStart: this.hasStart(), enginePath: this.enginePath, active: this.activeCount(),
    };
  }
  async engineStart() {
    const st = await this.status();
    if (st.state !== 'off') return st;
    if (!this.hasStart()) throw new Error('효과음 엔진 폴더에서 start.ps1 을 찾지 못했습니다' + (this.enginePath ? ': ' + this.enginePath : ''));
    if (!this.spawnEngine) throw new Error('이 실행에서는 효과음 엔진을 켤 수 없습니다.');
    this.spawnEngine(path.join(this.enginePath, 'start.ps1'));
    this.starting = Date.now();
    this.note('효과음 엔진 켜기'); this.persist();
    this.log('🔊 효과음 엔진 켜는 중(Stable Audio Open)');
    return { ...st, state: 'starting' };
  }

  // ── 효과음 ────────────────────────────────────────
  activeCount() { return this.items.filter((x) => x.phase !== 'done').length; }
  get(id) { const s = this.items.find((x) => x.id === id); if (!s) throw new Error('효과음 목록에 없는 항목입니다.'); return s; }
  view(s) {
    const lv = this.live.get(s.id) || {};
    const src = s.source || 'manual';
    const ph = s.phase === 'done' ? endView(s.status) : (s.stopWanted && s.phase !== 'download') ? 'canceling' : s.phase;
    const pg = Number(lv.progress);
    return { ...s, source: src, sourceLabel: SOURCE_LABEL[src] || src, phaseView: ph, phaseLabel: PHASE_LABEL[ph] || ph,
      position: lv.position || null, offline: !!lv.offline, wait: lv.wait || '',
      progress: s.phase !== 'done' && Number.isFinite(pg) ? Math.max(0, Math.min(1, pg)) : null };   // 0~1 · 엔진 v1.2.0 의 progress(변형 전체 합산) — 옛 엔진이면 null
  }
  list() { return { items: this.items.map((s) => this.view(s)), log: this.history.slice(-60), attribution: ATTRIBUTION, model: MODEL_NAME, license: LICENSE }; }

  /** 효과음 하나 요청(화면·MCP 공용) — 곧바로 돌아온다. 같은 requestKey 가 실패한 항목이면 다시 시도한다. */
  async create(a = {}) {
    const source = normSource(a.source);
    const sourceName = (source === 'manual' || source === 'script') ? '' : clip(a.source, 40);
    let key = '';
    if (a.requestKey != null && a.requestKey !== '') {
      key = String(a.requestKey).trim();
      if (!KEY_RE.test(key)) throw new Error('requestKey 는 영문·숫자·. _ : - 6~80자입니다.');
      key = source + ':' + key;
    }
    const req = normSfx(a);
    const dup = this._dupOf(source, key, req);
    if (dup) {
      if (canRedo(dup) && key && dup.reqKey === key) return this.retry(dup.id, source);   // 같은 키로 다시 = 실패·멈춘 것 다시 시도
      return { ...this.view(dup), duplicate: true };
    }
    if (key && this.keyed.has(key)) return { ...this.view(this.keyed.get(key)), duplicate: true };
    const why = a.gpuOk ? null : this.gpuBusy();   // gpuOk = 만들기 안에서 부른다(앞 단계가 끝난 뒤 · 그 제작이 쥔 레인을 자기가 기다리지 않게)
    if (why) throw new Error(`지금 이 PC 의 그래픽카드로 ${why} 중입니다 — 끝난 뒤 효과음을 만드세요.`);
    const id = 'sfx' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
    const item = {
      id, title: req.name || req.prompt.slice(0, 40), prompt: req.prompt, seconds: req.seconds, variants: req.variants, seed: req.seed,
      model: MODEL, license: LICENSE, phase: 'pending', status: 'pending', jobId: '', attempt: 1, files: [], error: '',
      createdAt: new Date().toISOString(), doneAt: '', source, ...(sourceName ? { sourceName } : {}), ...(key ? { reqKey: key } : {}), ...(a.gpuOk ? { gpuOk: true } : {}),
    };
    if (key) this.keyed.set(key, item);
    this.items.unshift(item);
    const via = source !== 'manual' ? `[${SOURCE_LABEL[source]}] ` : '';
    this.note(`${via}효과음 요청: ${item.title} (${req.seconds}초 × ${req.variants})`);
    this.persist();
    this.log(`🔊 효과음 요청${via ? ' ' + via.trim() : ''} — ${req.seconds}초 × ${req.variants}`);
    try { await this._send(item); } finally { if (key) this.keyed.delete(key); }
    return this.view(item);
  }
  _dupOf(source, key, req) {
    if (key) { const s = this.items.find((x) => x.reqKey === key); if (s) return s; }
    if (source === 'manual' || req.seed != null) return null;
    const now = Date.now();
    return this.items.find((x) => x.source === source && now - Date.parse(x.createdAt || 0) < SAME_CONTENT_MS && x.phase !== 'done'
      && x.prompt === req.prompt && Number(x.seconds) === req.seconds && Number(x.variants) === req.variants) || null;
  }
  /** 실패·멈춘 항목을 다시 보낸다(같은 항목 · 서버 열쇠는 새 시도 번호로) */
  async retry(id, source) {
    const s = this.get(id);
    if (!canRedo(s)) return this.view(s);
    const why = s.gpuOk ? null : this.gpuBusy();
    if (why) throw new Error(`지금 이 PC 의 그래픽카드로 ${why} 중입니다 — 끝난 뒤 다시 시도하세요.`);
    s.attempt = (s.attempt || 1) + 1; s.phase = 'pending'; s.status = 'pending'; s.jobId = ''; s.error = ''; s.doneAt = ''; s.files = []; delete s.stopWanted;
    this.live.delete(s.id);
    const src = normSource(source);
    this.note(`${src !== 'manual' ? `[${SOURCE_LABEL[src]}] ` : ''}효과음 다시 시도: ${s.title} (${s.attempt}번째)`);
    this.persist();
    await this._send(s);
    return { ...this.view(s), retried: true };
  }
  /** 보내기 — 엔진이 꺼져 있으면 켜기만 부탁하고 poll 이 이어서 보낸다 */
  async _send(s) {
    const lv = this.live.get(s.id) || {}; this.live.set(s.id, lv);
    const h = await this.health();
    if (!h || !h.ok) {
      lv.offline = true;
      if (!this.starting) {
        try { await this.engineStart(); s.phase = 'starting'; }
        catch (e) { this._fail(s, e.message); }
      } else if (Date.now() - this.starting > START_WAIT_MS) this._fail(s, '효과음 엔진이 켜지지 않습니다 — ' + (this.enginePath ? this.enginePath + '\\logs\\stderr.log 를 보세요' : '엔진 폴더를 확인하세요'));
      else s.phase = 'starting';
      this.persist();
      return false;
    }
    lv.offline = false; this.starting = 0;
    const why = s.gpuOk ? null : this.gpuBusy();
    if (why) { lv.wait = `그래픽카드로 ${why} 중 — 끝나면 보냅니다`; return false; }
    lv.wait = '';
    const body = { prompt: s.prompt, seconds: s.seconds, variants: s.variants, client: 'priming-longform', request_key: `priming-longform:${s.id}:${s.attempt || 1}` };
    if (s.seed != null) body.seed = s.seed;
    if (s.title && s.title !== s.prompt.slice(0, 40)) body.name = s.title;
    try {
      const r = await (await this._req('/v1/sfx', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, 15000)).json();
      if (!r || !/^[0-9a-f]{12}$/.test(String(r.id || ''))) throw new Error('효과음 엔진이 작업 번호를 주지 않았습니다.');
      s.jobId = r.id; s.status = String(r.status || 'queued'); s.phase = s.status === 'running' ? 'running' : 'queued';
      if (r.params && Number.isInteger(r.params.seed)) s.seed = r.params.seed;
      lv.position = r.position || null;
      this.persist();
      return true;
    } catch (e) {
      if (e.status === 400) { this._fail(s, e.message); this.persist(); return false; }   // 서버가 요청을 거절 — 그대로 보인다
      lv.offline = true; return false;   // 연결 문제 — 다음 훑기에서 다시
    }
  }
  _fail(s, msg) {
    s.phase = 'done'; s.status = 'failed'; s.error = String(msg || '효과음 엔진이 실패를 알렸습니다').slice(0, 300); s.doneAt = new Date().toISOString();
    this.note(`효과음 실패: ${s.title} — ${s.error}`);
    this.log('🔊 효과음 실패 — ' + s.error);
  }

  poll() { if (!this._pollP) this._pollP = this._poll().finally(() => { this._pollP = null; }); return this._pollP; }
  async _poll() {
    let changed = false;
    for (const s of this.items.filter((x) => x.phase !== 'done')) {
      const before = s.phase + '|' + s.status;
      const lv = this.live.get(s.id) || {}; this.live.set(s.id, lv);
      if (s.phase === 'pending' || s.phase === 'starting') { await this._send(s); }
      else if (s.phase === 'download') { await this._finish(s, null); }
      else if (s.stopWanted) { try { await this._cancel(s); } catch (_) { lv.offline = true; } }   // 멈추기를 눌렀을 때 엔진에 닿지 않았다 — 닿으면 그때 보낸다
      else {
        try {
          const j = await (await this._req('/v1/jobs/' + s.jobId, {}, 5000)).json();
          lv.offline = false;
          await this._apply(s, j);
        } catch (e) {
          if (e.status === 404) this._fail(s, '효과음 엔진이 다시 켜져 이 작업이 사라졌습니다 — [다시 시도]를 누르세요.');
          else lv.offline = true;
        }
      }
      if (before !== s.phase + '|' + s.status) changed = true;
    }
    if (changed) this.persist();
    return { active: this.activeCount(), changed };
  }
  /** 엔진이 준 작업 상태를 항목에 반영(훑기·멈추기 응답 공용) */
  async _apply(s, j) {
    const lv = this.live.get(s.id) || {}; this.live.set(s.id, lv);
    lv.position = j.position || null;
    if (j.progress != null && Number.isFinite(Number(j.progress))) lv.progress = Number(j.progress);
    s.status = String(j.status || s.status);
    if (s.status === 'running') s.phase = 'running';
    else if (s.status === 'canceling') s.phase = 'canceling';
    else if (s.status === 'canceled') await this._canceled(s, j);
    else if (s.status === 'failed') this._fail(s, j.error);
    else if (s.status === 'done') { s.phase = 'download'; await this._finish(s, j); }
  }
  /**
   * ■ 멈추기(화면 · MCP music_stop) — 엔진 v1.2.0 `POST /v1/jobs/<id>/cancel`.
   *   보내기 전·엔진 켜는 중 = 엔진에 보낸 것이 없어 바로 멈춤 · 대기 = 엔진이 곧바로 canceled · 만드는 중 = canceling(다음 단계에서 멈춤) → 훑기가 canceled 를 받는다
   *   엔진에 닿지 않으면 stopWanted 를 남기고 닿을 때 보낸다 · 멈춤은 실패가 아니다(phaseView 'stopped') · 이미 만든 변형은 받아 둔다
   */
  async stop(id, source) {
    const s = this.get(id);
    if (s.phase === 'done' || s.phase === 'download') return this.view(s);
    const src = normSource(source);
    this.note(`${src !== 'manual' ? `[${SOURCE_LABEL[src]}] ` : ''}효과음 멈추기: ${s.title}`);
    if (!s.jobId) { await this._canceled(s, null); this.persist(); return { ...this.view(s), stopped: true }; }
    s.stopWanted = true;
    try { await this._cancel(s); }
    catch (e) { if (e.oldEngine) { delete s.stopWanted; this.persist(); throw e; } const lv = this.live.get(s.id) || {}; lv.offline = true; this.live.set(s.id, lv); }   // stopWanted 가 남아 훑기가 닿을 때 보낸다
    this.persist();
    return { ...this.view(s), stopped: true };
  }
  async _cancel(s) {
    let j;
    try { j = await (await this._req('/v1/jobs/' + s.jobId + '/cancel', { method: 'POST' }, 8000)).json(); }
    catch (e) {
      if (e.status !== 404) throw e;
      let alive = null;   // 404 = 그 작업이 없다(엔진이 다시 켜짐) | 옛 엔진이라 취소 주소가 없다 — 작업을 물어 가른다
      try { alive = await (await this._req('/v1/jobs/' + s.jobId, {}, 5000)).json(); } catch (e2) { if (e2.status !== 404) throw e2; }
      if (!alive) { await this._canceled(s, null); return; }
      const err = new Error('이 효과음 엔진은 멈추기를 지원하지 않습니다(엔진 v1.2.0 이상 필요) — 끝날 때까지 기다리세요.'); err.oldEngine = true; throw err;
    }
    delete s.stopWanted;
    await this._apply(s, j || {});   // canceled = 멈춤 · canceling = 다음 단계에서 멈춤(훑기가 받는다) · 이미 끝난 작업(done·failed)은 그 결과대로
  }
  /** 멈춤으로 끝낸다 — 엔진이 이미 만든 변형이 있으면 받아 둔다(받기 실패는 멈춤을 막지 않는다) */
  async _canceled(s, job) {
    let out = [];
    const files = job && Array.isArray(job.files) ? job.files : [];
    if (files.length) { try { out = await this._download(s, job); } catch (_) { out = []; } }
    s.files = out; s.phase = 'done'; s.status = 'canceled'; s.error = ''; s.doneAt = new Date().toISOString(); delete s.stopWanted;
    this.live.delete(s.id);
    this.note(`효과음 멈춤: ${s.title}${out.length ? ` · 만든 ${out.length}개는 남김` : ''}`);
    this.log(`🔊 효과음 멈춤${out.length ? ` — 만든 ${out.length}개는 남김` : ''}`);
  }
  /** 결과 받기 — 서버 파일을 음악 저장소 sfx/audio 로 복사 + 출처 .json */
  async _finish(s, job) {
    try {
      if (!job) job = await (await this._req('/v1/jobs/' + s.jobId, {}, 5000)).json();
      const out = await this._download(s, job);
      if (!out.length) throw new Error('효과음 엔진이 파일을 주지 않았습니다');
      s.files = out; s.phase = 'done'; s.status = 'done'; s.doneAt = new Date().toISOString(); s.error = '';
      this.live.delete(s.id);
      this.note(`효과음 완료: ${s.title} · ${out.length}개`);
      this.log(`🔊 효과음 완료 — ${out.length}개`);
      return true;
    } catch (e) {
      const lv = this.live.get(s.id) || {}; lv.wait = '받기 실패: ' + e.message; this.live.set(s.id, lv);
      if (e.status === 404) this._fail(s, '효과음 엔진에서 결과 파일이 사라졌습니다 — [다시 시도]를 누르세요.');
      return false;
    }
  }
  /** 엔진 결과 파일을 음악 저장소 sfx/audio 로 복사 + 출처 .json → [{file, seed, seconds}] (완료·멈춤 공용) */
  async _download(s, job) {
    const files = Array.isArray(job && job.files) ? job.files : [];
    const out = [];
    for (let k = 0; k < files.length; k++) {
      const f = files[k];
      const dest = path.join(this.home, 'audio', `${s.id}_${k + 1}.wav`);
      if (!(fs.existsSync(dest) && fs.statSync(dest).size > 44)) {
        if (!/^\/files\/\d{8}\/[^/]+\.wav$/.test(String(f.url || ''))) throw new Error('효과음 파일 주소가 이상합니다');
        const r = await this._req(f.url, {}, 60000);
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length <= 44) throw new Error('빈 효과음 파일');
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        const tmp = dest + '.' + crypto.randomBytes(4).toString('hex') + '.part';
        fs.writeFileSync(tmp, buf); fs.renameSync(tmp, dest);
      }
      const seed = Number.isInteger(f.seed) ? f.seed : (s.seed != null ? s.seed + k : null);
      atomicJson(dest.replace(/\.wav$/, '.json'), {
        prompt: s.prompt, seconds: Number(f.seconds) || s.seconds, seed, model: MODEL, modelName: MODEL_NAME, license: LICENSE, attribution: ATTRIBUTION,
        source: s.source, sourceName: s.sourceName || '', app: 'priming-longform', requestedAt: s.createdAt, madeAt: job.finished_at || '', engineJob: s.jobId,
      });
      out.push({ file: dest, seed, seconds: Number(f.seconds) || s.seconds });
    }
    return out;
  }
  /**
   * 🔊 6단계 — 끝날 때까지 기다린다(만들기 안의 자동 배치 · core/sfx-directives) → 끝난 항목 보기 | 실패·중단이면 던진다.
   *   abort() 가 참이면 「중단」 · timeoutMs 가 지나면 「시간 초과」(엔진 켜기 3분 + 만들기 몇십 초 — 기본 8분).
   */
  async waitDone(id, { abort = () => false, timeoutMs = 8 * 60 * 1000, pollMs = 2000, sleep } = {}) {
    const nap = sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    const t0 = Date.now();
    for (;;) {
      const s = this.get(id);
      if (s.phase === 'done') { if (s.status === 'canceled') throw new Error('효과음을 멈췄습니다'); if (s.status !== 'done') throw new Error(s.error || '효과음을 만들지 못했습니다'); return this.view(s); }
      if (abort()) throw new Error('중단됨');
      if (Date.now() - t0 > timeoutMs) throw new Error('효과음이 제때 끝나지 않았습니다(시간 초과)');
      await nap(pollMs);
      try { await this.poll(); } catch (_) {}
    }
  }
  /** 같은 지시문·길이로 이미 만든 효과음(성공 · 파일 있음) — 대본 자동 배치가 다시 만들지 않게 */
  findDone(prompt, seconds) {
    const p = String(prompt || '').trim(), sec = Number(seconds);
    return this.items.find((x) => x.phase === 'done' && x.status === 'done' && x.prompt === p && Number(x.seconds) === sec
      && (x.files || []).length && fs.existsSync(x.files[0].file)) || null;
  }
  fileOf(id, k) {
    const s = this.get(id);
    const f = (s.files || [])[Number(k) || 0];
    if (!f || !fs.existsSync(f.file)) throw new Error('효과음 파일이 없습니다.');
    return f;
  }
}

/** AI 에게 돌려줄 작업 상태(MCP music_sfx · music_job · music_list) */
function sfxJobView(v) {
  if (!v) return null;
  const o = { jobId: v.id, type: 'sfx', title: v.title, prompt: v.prompt, phase: v.phaseView, phaseLabel: v.phaseLabel,
    seconds: v.seconds, variants: v.variants, source: v.sourceLabel || '직접 입력', requestedAt: v.createdAt, model: MODEL_NAME };
  if (v.seed != null) o.seed = v.seed;
  if (v.position) o.queuePosition = v.position;
  if (v.progress != null) o.progress = Math.round(v.progress * 100);   // % · 엔진 v1.2.0
  if (v.wait) o.note = v.wait;
  else if (v.offline && v.phase !== 'done') o.note = '효과음 엔진에 닿지 않습니다 — 켜지면 이어서 보냅니다';
  if (v.phaseView === 'done' || (v.phaseView === 'stopped' && (v.files || []).length)) { o.doneAt = v.doneAt; o.files = (v.files || []).map((f) => ({ file: f.file, seed: f.seed, seconds: f.seconds })); }   // 멈춤 = 그때까지 만든 변형만
  if (v.error) o.error = v.error;
  if (v.duplicate) o.duplicate = true;
  if (v.retried) o.retried = true;
  if (v.stopped) o.stopped = true;
  o.summary = `🔊 ${o.title} — ${o.phaseLabel}${o.files ? ` · ${o.files.length}개` : ''}${o.error ? ` · ${o.error}` : ''}${o.duplicate ? ' (이미 받은 요청 — 새로 만들지 않음)' : ''}${o.retried ? ' (실패·멈춘 요청을 다시 보냄)' : ''}${o.progress != null && !o.files ? ` · ${o.progress}%` : ''}`;
  return o;
}

module.exports = { SfxService, normSfx, normSource, sfxJobView, PHASE_LABEL, ATTRIBUTION, MODEL, MODEL_NAME, LICENSE, PORT, SEC_MIN, SEC_MAX, VAR_MAX };
