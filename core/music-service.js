'use strict';
/**
 * core/music-service.js — 🎵 음악 탭 한 곳(v1.0.81 · 로이 2026-12-13 · 1~2단계: 화면·저장 + 이 PC 생성).
 *
 * - 저장은 영상·출판과 섞지 않는다: `~/.priming-maker/music/`(E2E·시험은 PM_MUSIC_HOME)
 *     settings.json(엔진 폴더) · draft.json(제작 요청 칸) · library.json({songs, log}) · audio/<id>.mp3|wav
 *   ⛔ S.parsed·큐·작업본(.smproj)·WORLD 를 읽거나 쓰지 않는다.
 * - 엔진 = 이 PC 의 ACE Music V1 Flash HTTP API(repo/docs/API.md · 127.0.0.1:23765~23784 · 키 없음).
 *   쓰는 것: GET /api/identity · /api/info · POST /api/sessions · GET /api/sessions/{id}/events?since=N
 *            · GET /api/sessions/{id}/mp3|wav · POST /api/sessions/{id}/stop · POST /api/sessions/{id}/song(제목) · POST /api/shutdown
 *   ⛔ 커버(score·SheetSage2 = CC BY-NC 비상업)는 부르지 않는다.
 * - 진행은 엔진이 준 사실만(상태 · 단계 이름 · 지금까지 만든 소리 길이) — ⛔ % 를 지어내지 않는다.
 * - 음악함 = 이 앱이 요청한 곡만(엔진 라이브러리 전체를 보이지 않는다 — 다른 도구가 만든 곡이 섞인다).
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const PORT_FIRST = 23765, PORT_LAST = 23784;          // API.md: 23765 이 막히면 23784 까지 다음 빈 포트
const ACTIVE = new Set(['created', 'queued', 'running', 'pausing', 'paused']);
const ENGINE_ID = /^[a-f0-9]{32}$/;                     // API.md: 노래 ID = 16진 32자
const LOG_MAX = 200;
const KIND = { bgm: '배경음악', vocal: '보컬곡' };

function atomicJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.' + crypto.randomBytes(6).toString('hex') + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return fallback; throw new Error('음악 기록을 읽지 못했습니다: ' + path.basename(file)); }
}
function clip(s, n) { return String(s == null ? '' : s).trim().slice(0, n); }

/** 제작 요청 칸 → 엔진 요청 · 기록. 틀리면 사람 말 오류. (순수 — test:music) */
function normRequest(a = {}) {
  const kind = a.kind === 'vocal' ? 'vocal' : 'bgm';
  const title = clip(a.title, 120);
  const purpose = clip(a.purpose, 200);
  const mood = clip(a.mood, 1000);
  const instruments = clip(a.instruments, 1000);
  const lyrics = kind === 'vocal' ? String(a.lyrics || '').trim() : '';
  const duration = Math.round(Number(a.duration));
  if (!mood && !instruments) throw new Error('분위기나 악기를 적어 주세요.');
  if (!Number.isFinite(duration) || duration < 10 || duration > 600) throw new Error('길이는 10~600초로 적어 주세요.');
  if (kind === 'vocal' && !lyrics) throw new Error('보컬곡은 가사가 필요합니다.');
  if (lyrics.length > 12000) throw new Error('가사는 12000자 안으로 적어 주세요.');
  let seed = null;
  if (a.seed != null && a.seed !== '' && Number(a.seed) >= 0) {
    seed = Number(a.seed);
    if (!Number.isSafeInteger(seed) || seed > 2147483647) throw new Error('시드는 0~2147483647 정수입니다(비우면 무작위).');
  }
  // 배경음악은 노래가 들어가지 않게 설명 끝에 못박는다(가사도 비운다 — API.md: lyrics 비움 = 연주곡)
  const caption = [mood, instruments, kind === 'bgm' ? 'instrumental, no vocals' : ''].filter(Boolean).join(', ');
  const body = { caption, lyrics, duration };
  if (seed != null) body.seed = seed;
  return { kind, title, purpose, mood, instruments, lyrics, duration, seed, caption, body };
}

/** 엔진 상태 → 화면 낱말(사실만). */
function engineState(info) {
  if (!info) return 'off';
  const r = info.readiness;
  if (r === 'ready') return 'ready';
  if (r === 'warming') return 'warming';
  if (r === 'cold') return 'cold';
  if (r === 'failed') return 'failed';
  return 'unknown';
}

class MusicService {
  constructor({ home, fetchImpl, log, gpuBusy, spawnEngine, defaultEnginePath } = {}) {
    this.home = home || process.env.PM_MUSIC_HOME || path.join(os.homedir(), '.priming-maker', 'music');
    this.fetch = fetchImpl || ((...a) => fetch(...a));
    this.log = log || (() => {});
    this.gpuBusy = gpuBusy || (() => null);
    this.spawnEngine = spawnEngine || null;
    this.defaultEnginePath = defaultEnginePath || '';
    this.base = '';                 // 찾은 엔진 주소(포트가 옮겨 갈 수 있다)
    this.starting = 0;              // [엔진 켜기]를 누른 시각(ms) — 응답이 올 때까지 「엔진 시작 중」
    this.live = new Map();          // 곡 id → { seq, stage, audioSec, error } (메모리 — 진행 표시용)
    this.downloads = new Map();
    this.creating = false;
    const lib = readJson(this.file('library.json'), { songs: [], log: [] });
    this.songs = Array.isArray(lib.songs) ? lib.songs : [];
    this.history = Array.isArray(lib.log) ? lib.log : [];
  }
  file(name) { return path.join(this.home, name); }
  persist() { atomicJson(this.file('library.json'), { v: 1, songs: this.songs, log: this.history.slice(-LOG_MAX) }); }
  note(text) { this.history.push({ at: new Date().toISOString(), text }); if (this.history.length > LOG_MAX) this.history.splice(0, this.history.length - LOG_MAX); }

  // ── 설정 · 제작 요청 칸 ──────────────────────────────
  settings() {
    const s = readJson(this.file('settings.json'), {});
    const enginePath = s.enginePath || this.defaultEnginePath || '';
    return { target: 'local', enginePath, hasStart: !!(enginePath && fs.existsSync(path.join(enginePath, 'start.ps1'))) };
  }
  saveSettings(a = {}) {
    const s = readJson(this.file('settings.json'), {});
    if (a.enginePath != null) s.enginePath = String(a.enginePath).trim();
    atomicJson(this.file('settings.json'), s);
    return this.settings();
  }
  draftGet() { return readJson(this.file('draft.json'), null); }
  draftSave(d) {
    const text = JSON.stringify(d || {});
    if (text.length > 40000) throw new Error('제작 요청이 너무 깁니다.');
    atomicJson(this.file('draft.json'), d || {});
    return true;
  }

  // ── 엔진 ──────────────────────────────────────────
  async _get(base, route, ms = 2500) {
    const r = await this.fetch(base + route, { signal: AbortSignal.timeout(ms), redirect: 'error' });
    if (!r.ok) throw new Error('음악 엔진 HTTP ' + r.status + await _errText(r));
    return r.json();
  }
  async _post(route, data, ms = 20000) {
    const base = this.base || await this.findBase();
    if (!base) throw new Error('음악 엔진이 꺼져 있습니다.');
    const r = await this.fetch(base + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data || {}), signal: AbortSignal.timeout(ms), redirect: 'error' });
    if (!r.ok) throw new Error('음악 엔진 HTTP ' + r.status + await _errText(r));
    return r.json();
  }
  async findBase() {
    const tryPort = async (p) => {
      const b = 'http://127.0.0.1:' + p;
      try { const id = await this._get(b, '/api/identity', 800); return id && id.service === 'acemusic' ? b : ''; } catch { return ''; }
    };
    if (this.base && await tryPort(Number(this.base.split(':').pop()))) return this.base;
    this.base = '';
    for (let p = PORT_FIRST; p <= PORT_LAST; p++) { const b = await tryPort(p); if (b) { this.base = b; return b; } }
    return '';
  }
  async status() {
    const base = await this.findBase();
    let info = null, error = '';
    if (base) { try { info = await this._get(base, '/api/info', 3000); } catch (e) { error = e.message; } }
    let state = engineState(info);
    if (info) this.starting = 0;
    if (state === 'off' && this.starting && Date.now() - this.starting < 6 * 60 * 1000) state = 'starting';
    return { state, base, busy: !!(info && info.busy), running: (info && info.running) || [], queued: (info && info.queued) || [], error, active: this.activeCount() };
  }
  async engineStart() {
    const st = await this.status();
    if (st.state !== 'off') return st;
    const s = this.settings();
    if (!s.hasStart) throw new Error('ACE Music 폴더에서 start.ps1 을 찾지 못했습니다' + (s.enginePath ? ': ' + s.enginePath : ' — 음악 탭 「엔진 폴더」를 지정하세요.'));
    if (!this.spawnEngine) throw new Error('이 실행에서는 엔진을 켤 수 없습니다.');
    this.spawnEngine(path.join(s.enginePath, 'start.ps1'));
    this.starting = Date.now();
    this.note('엔진 켜기');
    this.persist();
    return { ...st, state: 'starting' };
  }
  async engineStop() {
    if (this.activeCount()) throw new Error('만드는 곡이 있어 엔진을 끌 수 없습니다. 먼저 [중지]하세요.');
    await this._post('/api/shutdown', {}, 8000);
    this.starting = 0;
    this.note('엔진 끄기');
    this.persist();
    return true;
  }

  // ── 곡 ────────────────────────────────────────────
  activeCount() { return this.songs.filter((s) => s.phase !== 'done').length; }
  get(id) { const s = this.songs.find((x) => x.id === id); if (!s) throw new Error('음악함에 없는 곡입니다.'); return s; }
  view(s) {
    const lv = this.live.get(s.id) || {};
    return { ...s, stage: lv.stage || '', audioSec: lv.audioSec || 0, offline: !!lv.offline };
  }
  list() { return { songs: this.songs.map((s) => this.view(s)), log: this.history.slice(-60) }; }

  async create(a = {}) {
    if (this.creating) throw new Error('앞 요청을 보내는 중입니다.');
    const req = normRequest(a);
    const why = this.gpuBusy();
    if (why) throw new Error(`지금 이 PC 의 그래픽카드로 ${why} 중입니다 — 끝난 뒤 음악을 만드세요(같이 돌리면 메모리가 모자랍니다).`);
    this.creating = true;
    try {
      const st = await this.status();
      if (st.state !== 'ready') throw new Error(st.state === 'off' ? '음악 엔진이 꺼져 있습니다 — [엔진 켜기]를 누르세요.' : '음악 엔진이 아직 준비되지 않았습니다(모델을 올리는 중) — 잠시 뒤 다시 누르세요.');
      let parent = null;
      if (a.parentId) parent = this.get(a.parentId);
      const r = await this._post('/api/sessions', req.body, 30000);
      if (!r || !ENGINE_ID.test(String(r.id || ''))) throw new Error('음악 엔진이 곡 번호를 주지 않았습니다.');
      const root = parent ? (parent.root || parent.id) : r.id;
      const version = parent ? 1 + Math.max(0, ...this.songs.filter((x) => (x.root || x.id) === root).map((x) => x.version || 1)) : 1;
      const title = req.title || (req.purpose ? req.purpose : req.mood || req.instruments).slice(0, 40);
      const song = {
        id: r.id, root, parentId: parent ? parent.id : null, version, title,
        purpose: req.purpose, kind: req.kind, mood: req.mood, instruments: req.instruments, lyrics: req.lyrics,
        duration: req.duration, seed: (r.options && Number.isInteger(r.options.seed)) ? r.options.seed : req.seed,
        caption: req.caption, status: String(r.status || 'queued'), phase: 'engine', seconds: 0,
        createdAt: new Date().toISOString(), doneAt: '', file: '', error: '',
      };
      this.songs.unshift(song);
      this.note(`요청: ${title}${version > 1 ? ` v${version}` : ''} (${KIND[req.kind]} · ${req.duration}초)`);
      this.persist();
      this.log(`🎵 음악 요청 — ${KIND[req.kind]} ${req.duration}초${version > 1 ? ` · v${version}` : ''}`);
      // 엔진 라이브러리에도 같은 제목(실패해도 그만 — 우리 기록이 정본)
      this._post('/api/sessions/' + r.id + '/song', { title }, 8000).catch(() => {});
      return this.view(song);
    } finally { this.creating = false; }
  }

  async stop(id) {
    const s = this.get(id);
    if (s.phase === 'done') return this.view(s);
    const r = await this._post('/api/sessions/' + s.id + '/stop', {}, 15000);
    if (r && r.status) s.status = String(r.status);
    this.note('중지 요청: ' + s.title);
    this.persist();
    return this.view(s);
  }

  /** 진행 중인 곡을 한 번 훑는다(main 이 몇 초마다 — 탭을 보지 않아도 받기까지 끝난다). */
  async poll() {
    const act = this.songs.filter((s) => s.phase !== 'done');
    if (!act.length) return { active: 0 };
    const base = await this.findBase();
    let changed = false;
    for (const s of act) {
      const lv = this.live.get(s.id) || { seq: 0, stage: '', audioSec: 0 };
      this.live.set(s.id, lv);
      if (!base) { lv.offline = true; continue; }
      lv.offline = false;
      if (s.phase === 'download') { changed = (await this._finish(s, lv)) || changed; continue; }
      try {
        const page = await this._get(base, `/api/sessions/${s.id}/events?since=${lv.seq}`, 8000);
        for (const ev of (page.events || [])) {
          if (Number.isFinite(ev.seq)) lv.seq = Math.max(lv.seq, ev.seq);
          if (ev.event === 'lm_progress' && ev.stage) lv.stage = String(ev.stage);
          else if (ev.event === 'audio' && Number.isFinite(ev.end)) lv.audioSec = ev.end / (ev.sample_rate || 48000);
          else if (ev.event === 'error' && ev.message) lv.error = String(ev.message).slice(0, 300);
        }
        const st = String(page.status || s.status);
        if (st !== s.status || s.phase === 'engine') { s.status = st; s.phase = ACTIVE.has(st) ? 'gen' : s.phase; changed = true; }
        if (st === 'complete' || st === 'stopped') { s.phase = 'download'; changed = true; changed = (await this._finish(s, lv)) || changed; }
        else if (st === 'failed') {
          s.phase = 'done'; s.error = lv.error || '음악 엔진이 실패를 알렸습니다'; s.doneAt = new Date().toISOString();
          this.note(`실패: ${s.title} — ${s.error}`); this.log('🎵 음악 실패 — ' + s.error); changed = true;
        }
      } catch (e) {
        if (/HTTP 404/.test(e.message)) {   // 엔진 라이브러리에서 지워진 곡
          s.phase = 'done'; s.status = 'failed'; s.error = '음악 엔진에 이 곡이 없습니다'; s.doneAt = new Date().toISOString(); changed = true;
          this.note(`실패: ${s.title} — ${s.error}`);
        } else lv.offline = true;
      }
    }
    if (changed) this.persist();
    return { active: this.activeCount(), changed };
  }
  async _finish(s, lv) {
    try {
      const file = await this.audioFile(s.id, 'mp3', true);
      s.file = file; s.phase = 'done'; s.doneAt = new Date().toISOString();
      s.seconds = Math.round((lv.audioSec || 0) * 10) / 10 || s.seconds || 0;
      this.note(`${s.status === 'complete' ? '완료' : '중지(만든 데까지)'}: ${s.title}${s.version > 1 ? ` v${s.version}` : ''}${s.seconds ? ` · ${s.seconds}초` : ''}`);
      this.log(`🎵 음악 ${s.status === 'complete' ? '완료' : '중지'} — ${s.seconds || '?'}초`);
      return true;
    } catch (e) {
      if (s.status === 'stopped' && /HTTP 400/.test(e.message)) {   // API.md: 소리가 아직 없는 곡 = 400
        s.phase = 'done'; s.doneAt = new Date().toISOString(); s.error = '소리를 만들기 전에 중지했습니다';
        this.note(`중지: ${s.title}`); return true;
      }
      lv.error = e.message; return false;   // 다음 훑기에서 다시 받는다
    }
  }

  /** 곡 파일(이 PC 음악함 폴더) — 없으면 엔진에서 받는다. */
  async audioFile(id, format = 'mp3', fromPoll = false) {
    const s = this.get(id);
    if (!['mp3', 'wav'].includes(format)) throw new Error('지원하지 않는 파일 형식');
    if (!fromPoll && s.phase !== 'done') throw new Error('아직 만드는 중입니다.');
    const dest = path.join(this.home, 'audio', s.id + '.' + format);
    if (fs.existsSync(dest) && fs.statSync(dest).size > 0) return dest;
    const key = dest;
    if (this.downloads.has(key)) return this.downloads.get(key);
    const task = (async () => {
      const base = await this.findBase();
      if (!base) throw new Error('음악 엔진이 꺼져 있어 파일을 받을 수 없습니다 — [엔진 켜기] 뒤 다시 누르세요.');
      const res = await this.fetch(`${base}/api/sessions/${s.id}/${format}`, { signal: AbortSignal.timeout(180000), redirect: 'error' });
      if (!res.ok) throw new Error('음악 파일 받기 실패: HTTP ' + res.status + await _errText(res));
      const buf = Buffer.from(await res.arrayBuffer());
      if (!buf.length) throw new Error('빈 음악 파일');
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      const tmp = dest + '.' + crypto.randomBytes(4).toString('hex') + '.part';
      fs.writeFileSync(tmp, buf);
      fs.renameSync(tmp, dest);
      return dest;
    })();
    this.downloads.set(key, task);
    try { return await task; } finally { this.downloads.delete(key); }
  }
}
async function _errText(r) { try { const t = await r.text(); return t ? ': ' + t.slice(0, 200) : ''; } catch { return ''; } }

module.exports = { MusicService, normRequest, engineState, ACTIVE, KIND, PORT_FIRST, PORT_LAST };
