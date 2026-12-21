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
 * - [엔진 켜기](v1.0.91 · 2026-12-21): 공식 ACE Music 데스크톱 앱(%LOCALAPPDATA%\ACE Music\acemusic-desktop.exe)이 있으면 그것을,
 *   없으면 엔진 폴더의 start.ps1 을 켠다 — 고르기는 settings().launcher 한 곳(경로 = aceDesktopExe · 사용자 이름을 박지 않는다).
 *   [엔진 끄기](/api/shutdown)는 누가 켰든 그 서비스를 끈다(데스크톱 앱이 켠 엔진도 — 영상 제작 전에 그래픽 메모리를 비우려는 단추).
 * - 진행은 엔진이 준 사실만(상태 · 단계 이름 · 지금까지 만든 소리 길이) — ⛔ % 를 지어내지 않는다.
 * - 음악함 = 이 앱이 요청한 곡만(엔진 라이브러리 전체를 보이지 않는다 — 다른 도구가 만든 곡이 섞인다).
 * - 🎵 플리(v1.0.83 · P1 · 설계 docs/설계_플리영상_2026-12-13.md): playlists/<id>/playlist.json — 곡 순서·곡 칸만 가진다.
 *   곡 파일은 음악함 하나(song id 로 가리킴) · 여러 곡 줄(run)은 poll 이 한 곡씩 보낸다(엔진은 한 번에 한 곡)
 *   · 끊기면(엔진 꺼짐·실패) 다시 켠 뒤 남은 곡부터 · 한 곡은 한 줄에서 두 번까지 다시 보낸다.
 *   · 스킬 플리 가져오기 = 그 폴더를 읽기만 하고 곡 파일은 audio/ 로 **복사**(원본 불변).
 * - 🤖 AI 연결(v1.0.84 · 3단계): 공식 Claude·Codex 앱이 MCP(mcp/music-mcp.js)로 보낸 요청도 **같은 create** 로 들어온다(두 벌 금지).
 *   곡 기록에 출처(source = claude·codex·manual · sourceName = 보낸 프로그램 이름)를 남긴다 · 대화 전문은 받지도 남기지도 않는다.
 *   중복 방지: requestKey(출처별) 가 같으면 새로 만들지 않고 그 곡을 돌려준다 · 같은 출처의 같은 내용이 2분 안에 다시 오면 그것도 같은 곡.
 *   AI 요청은 제작 요청 칸(draft.json)에도 적어 화면에 보인다(직접 쓰던 칸은 prevDraft 로 남긴다).
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const PP = require('./playlist-plan');
const PC = require('./playlist-categories');

const PORT_FIRST = 23765, PORT_LAST = 23784;          // API.md: 23765 이 막히면 23784 까지 다음 빈 포트
const ACTIVE = new Set(['created', 'queued', 'running', 'pausing', 'paused']);
const ENGINE_ID = /^[a-f0-9]{32}$/;                     // API.md: 노래 ID = 16진 32자
const LOG_MAX = 200;
const KIND = { bgm: '배경음악', vocal: '보컬곡' };
const PL_TRIES = 2;                                     // 한 줄에서 한 곡을 보내는 최대 횟수(엔진이 꺼져 실패한 곡을 한 번 더)
const AUDIO_EXT = ['mp3', 'wav', 'flac'];
const SOURCE_LABEL = { claude: 'Claude', codex: 'Codex', manual: '직접 입력', other: '다른 AI' };
const KEY_RE = /^[A-Za-z0-9._:-]{6,80}$/;
const SAME_CONTENT_MS = 120000;                         // 같은 출처·같은 내용이 이 안에 다시 오면 같은 곡(대화 앱의 재시도)

/** 공식 ACE Music 데스크톱 앱(사용자별 NSIS 설치) 경로 — LOCALAPPDATA 가 없으면 ''(순수 · test:music) */
function aceDesktopExe(env = process.env) {
  const base = env && env.LOCALAPPDATA;
  return base ? path.join(base, 'ACE Music', 'acemusic-desktop.exe') : '';
}

/** 보낸 프로그램 이름 → 출처(순수 · test:music) — 모르는 이름은 other */
function normSource(src) {
  const t = String(src || '').trim().toLowerCase();
  if (!t || t === 'manual') return 'manual';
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
  constructor({ home, fetchImpl, log, gpuBusy, spawnEngine, spawnDesktop, desktopExe, defaultEnginePath, ports } = {}) {
    this.home = home || process.env.PM_MUSIC_HOME || path.join(os.homedir(), '.priming-maker', 'music');
    this.fetch = fetchImpl || ((...a) => fetch(...a));
    this.log = log || (() => {});
    this.gpuBusy = gpuBusy || (() => null);
    this.spawnEngine = spawnEngine || null;
    this.spawnDesktop = spawnDesktop || null;
    this.desktopExe = desktopExe || '';      // 🧪 시험·판매판(앱 없음)은 '' 또는 없는 경로 → start.ps1 길 그대로
    this.defaultEnginePath = defaultEnginePath || '';
    this.ports = Array.isArray(ports) && ports.length === 2 ? ports.map(Number) : [PORT_FIRST, PORT_LAST];   // 🧪 E2E 가짜 엔진만 바꾼다
    this.base = '';                 // 찾은 엔진 주소(포트가 옮겨 갈 수 있다)
    this.starting = 0;              // [엔진 켜기]를 누른 시각(ms) — 응답이 올 때까지 「엔진 시작 중」
    this.live = new Map();          // 곡 id → { seq, stage, audioSec, error } (메모리 — 진행 표시용)
    this.downloads = new Map();
    this.creating = false;
    const lib = readJson(this.file('library.json'), { songs: [], log: [] });
    this.songs = Array.isArray(lib.songs) ? lib.songs : [];
    this.history = Array.isArray(lib.log) ? lib.log : [];
    this.pls = new Map();           // 플리 id → 기록
    this.plWait = '';               // 줄이 기다리는 까닭(화면 표시 · 메모리)
    try {
      for (const d of fs.readdirSync(path.join(this.home, 'playlists'))) {
        const pl = readJson(path.join(this.home, 'playlists', d, 'playlist.json'), null);
        if (pl && pl.id === d) this.pls.set(d, pl);
      }
    } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  file(name) { return path.join(this.home, name); }
  persist() { atomicJson(this.file('library.json'), { v: 1, songs: this.songs, log: this.history.slice(-LOG_MAX) }); }
  note(text) { this.history.push({ at: new Date().toISOString(), text }); if (this.history.length > LOG_MAX) this.history.splice(0, this.history.length - LOG_MAX); }

  // ── 설정 · 제작 요청 칸 ──────────────────────────────
  settings() {
    const s = readJson(this.file('settings.json'), {});
    const enginePath = s.enginePath || this.defaultEnginePath || '';
    const hasStart = !!(enginePath && fs.existsSync(path.join(enginePath, 'start.ps1')));
    const hasDesktop = !!(this.desktopExe && this.spawnDesktop && fs.existsSync(this.desktopExe));
    // [엔진 켜기]가 켤 것 — 데스크톱 앱 > start.ps1 (판정 한 곳)
    const launcher = hasDesktop ? 'desktop' : hasStart ? 'ps1' : '';
    return { target: 'local', enginePath, hasStart, hasDesktop, desktopExe: hasDesktop ? this.desktopExe : '', launcher, canStart: !!launcher };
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
    for (let p = this.ports[0]; p <= this.ports[1]; p++) { const b = await tryPort(p); if (b) { this.base = b; return b; } }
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
    if (s.launcher === 'desktop') {
      this.spawnDesktop(s.desktopExe);
      this.starting = Date.now();
      this.note('엔진 켜기(ACE Music 앱)');
      this.persist();
      return { ...st, state: 'starting' };
    }
    if (!s.hasStart) throw new Error('ACE Music 폴더에서 start.ps1 을 찾지 못했습니다' + (s.enginePath ? ': ' + s.enginePath : ' — 음악 탭 「엔진 폴더」를 지정하세요.'));
    if (!this.spawnEngine) throw new Error('이 실행에서는 엔진을 켤 수 없습니다.');
    this.spawnEngine(path.join(s.enginePath, 'start.ps1'));
    this.starting = Date.now();
    this.note('엔진 켜기');
    this.persist();
    return { ...st, state: 'starting' };
  }
  async engineStop() {
    if (this.runningPl()) throw new Error('플리 곡을 만드는 줄이 돌고 있습니다 — 플리 화면에서 [멈춤]을 먼저 누르세요.');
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
    const src = s.source || 'manual';
    return { ...s, source: src, sourceLabel: SOURCE_LABEL[src] || src, stage: lv.stage || '', audioSec: lv.audioSec || 0, offline: !!lv.offline };
  }
  list() { return { songs: this.songs.map((s) => this.view(s)), log: this.history.slice(-60), draftRev: this.draftRev || '' }; }

  /**
   * 곡 하나 요청 — 화면(직접 입력)·AI 연결(MCP) 공용 입구.
   *   a.source = 'manual'(기본) | 보낸 프로그램 이름(claude-code·codex …) · a.requestKey = AI 요청의 중복 방지 키(출처별)
   *   같은 키(또는 같은 내용 2분 안)면 새로 만들지 않고 { ...곡, duplicate:true } 를 돌려준다.
   */
  async create(a = {}) {
    const source = normSource(a.source);
    const sourceName = source === 'manual' ? '' : clip(a.source, 40);
    let key = '';
    if (a.requestKey != null && a.requestKey !== '') {
      key = String(a.requestKey).trim();
      if (!KEY_RE.test(key)) throw new Error('requestKey 는 영문·숫자·. _ : - 6~80자입니다.');
      key = source + ':' + key;
    }
    const req = normRequest(a);
    const dup = this._dupOf(source, key, req);
    if (dup) return { ...this.view(dup), duplicate: true };
    if (key && this.keyed && this.keyed.has(key)) return { ...(await this.keyed.get(key)), duplicate: true };   // 같은 키가 동시에 두 번
    if (this.runningPl()) throw new Error('플리 곡을 만드는 줄이 돌고 있습니다 — 끝나거나 [멈춤] 뒤에 만드세요(엔진은 한 번에 한 곡).');
    const extra = { source, ...(sourceName ? { sourceName } : {}), ...(key ? { reqKey: key } : {}) };
    const task = this._submit(req, a.parentId || null, extra);
    if (key) { this.keyed = this.keyed || new Map(); this.keyed.set(key, task); }
    try {
      const song = await task;
      if (source !== 'manual') this._aiDraft(req, song, a.parentId || null);
      return song;
    } finally { if (key) this.keyed.delete(key); }
  }
  /** 이미 받은 같은 요청 — 키가 같거나, 같은 출처의 같은 내용(시드 미지정)이 2분 안에 */
  _dupOf(source, key, req) {
    if (key) { const s = this.songs.find((x) => x.reqKey === key); if (s) return s; }
    if (source === 'manual' || req.seed != null) return null;
    const now = Date.now();
    return this.songs.find((x) => x.source === source && now - Date.parse(x.createdAt || 0) < SAME_CONTENT_MS
      && x.caption === req.caption && (x.lyrics || '') === req.lyrics && Number(x.duration) === req.duration && (x.title || '') === (req.title || x.title)) || null;
  }
  /** AI 가 보낸 요청을 제작 요청 칸에 적는다(화면이 보고 「Claude 가 보낸 요청」으로 보인다) — 직접 쓰던 칸은 prevDraft 로 */
  _aiDraft(req, song, parentId) {
    try {
      const cur = this.draftGet() || {};
      const prev = cur.from ? (cur.prevDraft || null) : (Object.keys(cur).length ? { ...cur, prevDraft: undefined } : null);
      const d = { title: req.title, purpose: req.purpose, kind: req.kind, mood: req.mood, instruments: req.instruments, duration: req.duration, lyrics: req.lyrics,
        seed: req.seed == null ? '' : req.seed, parentId: null,
        from: { source: song.source, name: song.sourceName || '', label: SOURCE_LABEL[song.source] || song.source, at: new Date().toISOString(), songId: song.id, parentId: parentId || null },
        ...(prev ? { prevDraft: prev } : {}) };
      this.draftSave(d);
      this.draftRev = d.from.at;
    } catch (_) {}
  }
  /** 엔진에 한 곡 보내기(곡 화면 create · 플리 줄 공용) — req = normRequest 꼴({title,purpose,kind,mood,instruments,lyrics,duration,seed,caption,body}) */
  async _submit(req, parentId, extra) {
    if (this.creating) throw new Error('앞 요청을 보내는 중입니다.');
    const why = this.gpuBusy();
    if (why) throw new Error(`지금 이 PC 의 그래픽카드로 ${why} 중입니다 — 끝난 뒤 음악을 만드세요(같이 돌리면 메모리가 모자랍니다).`);
    this.creating = true;
    try {
      const st = await this.status();
      if (st.state !== 'ready') throw new Error(st.state === 'off' ? '음악 엔진이 꺼져 있습니다 — [엔진 켜기]를 누르세요.' : '음악 엔진이 아직 준비되지 않았습니다(모델을 올리는 중) — 잠시 뒤 다시 누르세요.');
      let parent = null;
      if (parentId) parent = this.get(parentId);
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
        createdAt: new Date().toISOString(), doneAt: '', file: '', error: '', ...(extra || {}),
      };
      this.songs.unshift(song);
      const via = song.source && song.source !== 'manual' ? `[${SOURCE_LABEL[song.source] || song.source}] ` : '';
      this.note(`${via}요청: ${title}${version > 1 ? ` v${version}` : ''} (${KIND[req.kind]} · ${req.duration}초)`);
      this.persist();
      this.log(`🎵 음악 요청${via ? ' ' + via.trim() : ''} — ${KIND[req.kind]} ${req.duration}초${version > 1 ? ` · v${version}` : ''}`);
      // 엔진 라이브러리에도 같은 제목(실패해도 그만 — 우리 기록이 정본)
      this._post('/api/sessions/' + r.id + '/song', { title }, 8000).catch(() => {});
      return this.view(song);
    } finally { this.creating = false; }
  }

  async stop(id, source) {
    const s = this.get(id);
    if (s.phase === 'done') return this.view(s);
    const r = await this._post('/api/sessions/' + s.id + '/stop', {}, 15000);
    if (r && r.status) s.status = String(r.status);
    const src = normSource(source);
    this.note(`${src !== 'manual' ? `[${SOURCE_LABEL[src]}] ` : ''}중지 요청: ${s.title}`);
    this.persist();
    return this.view(s);
  }

  /** 진행 중인 곡을 한 번 훑는다(main 이 몇 초마다 — 탭을 보지 않아도 받기까지 끝난다). */
  poll() {   // 겹친 호출(몇 초마다 + 화면 목록 요청)은 하나로 — 안 묶으면 같은 곡을 두 번 마무리한다(받기·「완료」 기록 두 번)
    if (!this._pollP) this._pollP = this._poll().finally(() => { this._pollP = null; });
    return this._pollP;
  }
  async _poll() {
    const act = this.songs.filter((s) => s.phase !== 'done');
    if (!act.length) { const t = await this._runTick(); return { active: this.runningPl() ? 1 : 0, changed: t }; }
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
        // 엔진을 껐다 켜면 만들던 곡은 사라지지 않고 「paused」로 남는다(실측 v1.0.83 · API.md 「resume continues it」).
        //   이 앱은 곡을 멈춰 두지 않으므로 paused = 끊긴 곡 → 이어 만들게 한다(30초에 한 번만 부탁).
        if (st === 'paused' && !(lv.resumeAt && Date.now() - lv.resumeAt < 30000)) {
          lv.resumeAt = Date.now();
          try { await this._post('/api/sessions/' + s.id + '/resume', {}, 15000); this.note(`이어 만들기: ${s.title} (엔진이 다시 켜진 뒤)`); this.log('🎵 음악 이어 만들기 — 엔진이 다시 켜진 뒤 멈춰 있던 곡'); changed = true; }
          catch (e) { lv.error = '이어 만들기 실패: ' + e.message; }
        }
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
    if (!this.activeCount()) changed = (await this._runTick()) || changed;   // 방금 끝났으면 줄의 다음 곡을 바로
    return { active: this.activeCount() + (this.runningPl() ? 1 : 0), changed };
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
    if (!AUDIO_EXT.includes(format)) throw new Error('지원하지 않는 파일 형식');
    if (s.imported) {   // 스킬에서 가져온 곡 — 엔진에 없다. 복사해 둔 원본 형식 그대로만
      if (path.extname(s.file).slice(1).toLowerCase() !== format) throw new Error(`가져온 곡은 원본 형식(${path.extname(s.file).slice(1).toUpperCase()})으로만 저장됩니다.`);
      if (!fs.existsSync(s.file)) throw new Error('가져온 곡 파일이 음악함 폴더에 없습니다.');
      return s.file;
    }
    if (format === 'flac') throw new Error('엔진에서 받는 곡은 MP3·WAV 입니다.');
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
  /** 재생할 파일 — 만든 곡 = MP3 · 가져온 곡 = 복사해 둔 원본 */
  async playFile(id) { const s = this.get(id); return s.imported ? this.audioFile(id, path.extname(s.file).slice(1).toLowerCase()) : this.audioFile(id, 'mp3'); }

  // ── 🎵 플리(P1) ─────────────────────────────────────
  plFile(id) { return path.join(this.home, 'playlists', id, 'playlist.json'); }
  plGetRaw(id) { const p = this.pls.get(String(id)); if (!p) throw new Error('없는 플리입니다.'); return p; }
  plPersist(pl) { pl.updatedAt = new Date().toISOString(); atomicJson(this.plFile(pl.id), pl); }
  runningPl() { for (const p of this.pls.values()) if (p.run && p.run.active) return p; return null; }
  _good(s) { return !!(s && s.phase === 'done' && s.status === 'complete' && s.file); }
  _song(id) { return id ? this.songs.find((x) => x.id === id) || null : null; }
  /** 곡 칸 하나의 상태 — none(아직) · queued(줄에서 기다림) · 곡 단계(waiting·running…) · done · failed · stopped */
  _trackView(pl, t) {
    const s = this._song(t.songId);
    const inRun = !!(pl.run && pl.run.active && pl.run.keys.includes(t.key));
    let state = 'none';
    if (s) state = s.phase !== 'done' ? 'active' : this._good(s) ? 'done' : s.status === 'stopped' ? 'stopped' : 'failed';
    if (inRun && state !== 'active' && (state !== 'done' || t.redo) && !(t.tries >= PL_TRIES && (state === 'failed' || state === 'stopped'))) state = 'queued';
    const versions = this.songs.filter((x) => x.playlist === pl.id && x.track === t.key).length;
    return { ...t, state, song: s ? this.view(s) : null, versions };
  }
  plView(id) {
    const pl = this.plGetRaw(id);
    const tracks = pl.tracks.map((t) => this._trackView(pl, t));
    const total = tracks.reduce((a, t) => a + (t.song && this._good(t.song) ? Number(t.song.seconds) || 0 : 0), 0);
    const target = tracks.reduce((a, t) => a + (Number(t.duration) || 0), 0);
    const cat = PC.byId(pl.category);
    const { prevPlan, ...rest } = pl;   // 되돌리기용 옛 목록은 화면에 통째로 보내지 않는다
    return { ...rest, canRestore: !!prevPlan, prevCount: prevPlan ? prevPlan.tracks.length : 0, tracks, total, target, done: tracks.filter((t) => t.state === 'done').length, catName: cat ? cat.name : '', wait: pl.run && pl.run.active ? this.plWait : '' };
  }
  plList() {
    return [...this.pls.values()].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .map((p) => { const v = this.plView(p.id); return { id: p.id, title: p.title, category: p.category, catName: v.catName, count: p.tracks.length, done: v.done, total: v.total, running: !!(p.run && p.run.active), imported: !!p.source, createdAt: p.createdAt }; });
  }
  plCreate(a = {}) {
    const cat = PC.byId(a.category);
    if (!cat) throw new Error('카테고리를 고르세요.');
    const id = 'pl' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
    const pl = { v: 1, id, title: String(a.title || cat.name).trim().slice(0, 80), category: cat.id, concept: '', count: 10, trackSec: 150, vocal: cat.vocal,
      tracks: [], run: null, source: null, createdAt: new Date().toISOString(), updatedAt: '' };
    this.pls.set(id, pl); this.plPersist(pl);
    this.note(`플리 만들기: ${pl.title} (${cat.id}. ${cat.name})`); this.persist();
    return this.plView(id);
  }
  /** 제작안·곡 칸 저장. 곡 목록은 key 로 맞춰 만든 곡(songId)을 이어받는다. 줄이 도는 동안엔 곡 목록을 고치지 않는다. */
  plSave(id, patch = {}) {
    const pl = this.plGetRaw(id);
    if (patch.title != null) pl.title = String(patch.title).trim().slice(0, 80) || pl.title;
    if (patch.concept != null) pl.concept = String(patch.concept).slice(0, PP.LIMITS.concept);
    if (patch.category != null && PC.byId(patch.category)) pl.category = Number(patch.category);
    if (patch.count != null) pl.count = Math.max(1, Math.min(PP.LIMITS.tracks, Math.round(Number(patch.count)) || 1));
    if (patch.trackSec != null) pl.trackSec = Math.max(PP.DUR_MIN, Math.min(PP.DUR_MAX, Math.round(Number(patch.trackSec)) || 150));
    if (patch.vocal != null && ['vocal', 'bgm', 'mixed'].includes(patch.vocal)) pl.vocal = patch.vocal;
    if (Array.isArray(patch.tracks)) {
      if (pl.run && pl.run.active) throw new Error('곡을 만드는 중에는 곡 목록을 고칠 수 없습니다 — [멈춤] 뒤에 고치세요.');
      if (patch.tracks.length > PP.LIMITS.tracks) throw new Error(`곡은 ${PP.LIMITS.tracks}곡까지입니다.`);
      const old = new Map(pl.tracks.map((t) => [t.key, t]));
      pl.tracks = patch.tracks.map((t) => {
        const o = (t && t.key && old.get(t.key)) || {};
        return {
          key: o.key || 't' + crypto.randomBytes(4).toString('hex'),
          title: String((t && t.title) || '').slice(0, PP.LIMITS.title), description: String((t && t.description) || '').slice(0, PP.LIMITS.desc),
          lyrics: String((t && t.lyrics) || '').slice(0, PP.LIMITS.lyrics), duration: Number(t && t.duration) || pl.trackSec,
          seed: t && t.seed !== '' && t.seed != null ? t.seed : '', songId: o.songId || null, tries: o.tries || 0, redo: false,
        };
      });
    }
    this.plPersist(pl);
    return this.plView(id);
  }
  /** AI 제작안 적용(곡 목록을 통째로 바꾼다 — 만든 곡은 음악함에 그대로 남는다).
   *  덮기 전 곡 목록·콘셉트는 prevPlan 에 남긴다(화면 [↩ 이전 목록으로] = plRestorePlan) · from = {source, name, key} → planFrom(출처 표시) */
  plApplyPlan(id, plan, from = null) {
    const pl = this.plGetRaw(id);
    if (pl.run && pl.run.active) throw new Error('곡을 만드는 중에는 곡 목록을 바꿀 수 없습니다 — 앱에서 [멈춤] 뒤에 보내 주세요.');
    const src = normSource(from && from.source);
    const key = from && from.key ? String(from.key) : '';
    if (key && !KEY_RE.test(key)) throw new Error('requestKey 는 영문·숫자·._:- 6~80자입니다.');
    const fullKey = key ? src + ':' + key : '';
    // 같은 요청이 두 번 오면(통신 재시도) 한 번만 — 다시 덮으면 되돌릴 옛 목록이 AI 목록으로 바뀌어 버린다
    const sig = (ts) => JSON.stringify(ts.map((t) => [t.title, t.description, t.lyrics || '', Number(t.duration)]));
    if (from && ((fullKey && pl.planFrom && pl.planFrom.key === fullKey) || (pl.planFrom && pl.planFrom.source === src && sig(pl.tracks) === sig(plan.tracks) && (!plan.concept || plan.concept === pl.concept)))) {
      return { ...this.plView(id), duplicate: true };
    }
    pl.prevPlan = { concept: pl.concept, tracks: JSON.parse(JSON.stringify(pl.tracks)), planFrom: pl.planFrom || null, at: new Date().toISOString() };
    if (plan.concept) pl.concept = plan.concept;
    pl.planFrom = from ? { source: src, name: String(from.name || '').slice(0, 40), label: SOURCE_LABEL[src] || src, key: fullKey, at: new Date().toISOString(), count: plan.tracks.length } : null;
    pl.tracks = [];
    this.plPersist(pl);
    const v = this.plSave(id, { tracks: plan.tracks });
    this.note(`${from ? '[' + (SOURCE_LABEL[src] || src) + '] ' : ''}AI 곡 목록: ${pl.title} · ${plan.tracks.length}곡`); this.persist();
    return v;
  }
  /** AI 가 덮기 전 곡 목록·콘셉트로 되돌린다(곡 칸 열쇠·만든 곡을 그대로 이어받는다 · 한 번) */
  plRestorePlan(id) {
    const pl = this.plGetRaw(id);
    if (pl.run && pl.run.active) throw new Error('곡을 만드는 중에는 되돌릴 수 없습니다 — [멈춤] 뒤에 하세요.');
    const p = pl.prevPlan;
    if (!p) throw new Error('되돌릴 이전 곡 목록이 없습니다.');
    pl.concept = p.concept || ''; pl.tracks = Array.isArray(p.tracks) ? p.tracks : []; pl.planFrom = p.planFrom || null; pl.prevPlan = null;
    this.plPersist(pl);
    this.note(`곡 목록 되돌림: ${pl.title} · ${pl.tracks.length}곡`); this.persist();
    return this.plView(id);
  }
  /** 🤖 MCP 「플리 양식 읽기」 — id 가 없으면 가장 최근에 고친 플리 · 곡 목록을 쓸 때 지킬 규칙을 함께 준다(읽기만) */
  plForm(id) {
    const all = [...this.pls.values()].sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)));
    if (!all.length) return { found: false, summary: '아직 플리가 없습니다 — 앱 🎵 음악 탭 → [플리]에서 카테고리를 골라 플리를 먼저 만들어 달라고 사용자에게 말해 주세요.' };
    const pl = id ? this.plGetRaw(id) : all[0];
    const q = PP.buildAsk({ category: pl.category, concept: pl.concept, count: pl.count, trackSec: pl.trackSec, vocal: pl.vocal, title: pl.title });
    const c = q.form.cat;
    return {
      found: true, id: pl.id, title: pl.title,
      category: { id: c.id, name: c.name, desc: c.desc, music: c.music, rules: c.rules || '' },
      concept: pl.concept || '', count: pl.count, trackSec: pl.trackSec, vocal: q.form.vocal, vocalLabel: PC.VOCAL_LABEL[q.form.vocal] || q.form.vocal,
      tracksNow: pl.tracks.length, running: !!(pl.run && pl.run.active),
      request: q.text, rules: PP.RULES,
      send: `music_playlist_plan 에 id="${pl.id}", requestKey(새 고유값), concept(한두 문장 한국어), tracks=[{title, description, lyrics, duration}] 로 ${pl.count}곡을 보낸다. ${q.form.vocal === 'bgm' ? '연주곡 플리 — lyrics 는 빈 문자열.' : q.form.vocal === 'vocal' ? '보컬곡 플리 — 곡마다 lyrics 필수.' : '보컬곡은 lyrics, 연주곡은 빈 문자열.'} 곡 생성은 하지 않는다(사용자가 앱에서 한다).`,
      others: all.filter((p) => p.id !== pl.id).slice(0, 10).map((p) => ({ id: p.id, title: p.title, category: p.category, tracks: p.tracks.length })),
      summary: `플리 「${pl.title}」 · ${c.id}. ${c.name} · ${pl.count}곡 × 약 ${pl.trackSec}초 · ${PC.VOCAL_LABEL[q.form.vocal] || q.form.vocal}${pl.tracks.length ? ` · 지금 곡 ${pl.tracks.length}곡(보내면 바뀌고, 사용자가 앱에서 되돌릴 수 있다)` : ''}${pl.run && pl.run.active ? ' · ⛔ 지금 곡을 만드는 중이라 곡 목록을 보낼 수 없다' : ''}`,
    };
  }
  /** 🤖 MCP 「곡 목록 보내기」 — 검증(parsePlan·normTrack·실존 가수 흉내 거절)을 거쳐 적용 · 곡은 만들지 않는다 */
  plPlanFromAi(id, a = {}, from = {}) {
    if (!id) throw new Error('id 가 필요합니다 — music_playlist_form 이 돌려준 id 를 넣어 주세요.');
    const pl = this.plGetRaw(id);
    const form = { category: pl.category, concept: pl.concept, count: pl.count, trackSec: pl.trackSec, vocal: pl.vocal, title: pl.title };
    const plan = PP.parsePlan({ concept: a.concept, tracks: a.tracks }, form);
    const v = this.plApplyPlan(id, plan, { source: from.source, name: from.name, key: a.requestKey });
    return {
      id: v.id, title: v.title, duplicate: !!v.duplicate, count: v.tracks.length, canRestore: v.canRestore,
      tracks: v.tracks.map((t, i) => ({ no: i + 1, title: t.title, duration: t.duration, kind: t.lyrics ? 'vocal' : 'bgm' })),
      summary: `${v.duplicate ? '같은 곡 목록이 이미 들어가 있습니다(다시 넣지 않음)' : `플리 「${v.title}」에 곡 ${v.tracks.length}곡을 넣었습니다`} — 앱 ③ 곡에 출처와 함께 보입니다. 곡 생성은 사용자가 앱에서 [🎵 대표 곡 만들기]를 눌러 합니다.`,
    };
  }
  /** 줄 시작 — which = 'sample'(대표 곡: 아직 없는 앞 2곡) · 'rest'(아직 없는 곡 전부) · {key, redo}(한 곡 · redo = 새 버전) */
  plRun(id, which) {
    const pl = this.plGetRaw(id);
    const other = this.runningPl();
    if (other && other.id !== pl.id) throw new Error(`다른 플리(「${other.title}」) 곡을 만드는 중입니다 — 엔진은 한 번에 한 곡입니다.`);
    if (!pl.tracks.length) throw new Error('곡 목록이 비었습니다 — 제작안에서 곡 목록을 먼저 만드세요.');
    pl.tracks.forEach((t, i) => PP.normTrack(t, i));   // 틀린 칸이 있으면 시작 전에 알린다(몇 번 곡인지)
    const missing = pl.tracks.filter((t) => !this._good(this._song(t.songId)));
    let keys;
    if (which && typeof which === 'object' && which.key) {
      const t = pl.tracks.find((x) => x.key === which.key); if (!t) throw new Error('없는 곡 칸입니다.');
      if (which.redo) t.redo = true;
      else if (this._good(this._song(t.songId))) throw new Error('이미 만든 곡입니다 — 새 버전은 [↻ 다시]를 누르세요.');
      keys = [t.key];
    } else if (which === 'sample') keys = missing.slice(0, 2).map((t) => t.key);
    else keys = missing.map((t) => t.key);
    if (!keys.length) throw new Error('새로 만들 곡이 없습니다 — 모두 만들었습니다.');
    const prev = pl.run && pl.run.active ? pl.run.keys : [];
    for (const t of pl.tracks) if (keys.includes(t.key)) t.tries = 0;
    pl.run = { active: true, keys: [...new Set([...prev, ...keys])], startedAt: (pl.run && pl.run.active && pl.run.startedAt) || new Date().toISOString() };
    this.plPersist(pl);
    this.note(`플리 곡 만들기 시작: ${pl.title} · ${keys.length}곡`); this.persist();
    this.log(`🎵 플리 곡 만들기 — ${keys.length}곡`);
    return this.plView(id);
  }
  /** 줄 멈춤 — 지금 만드는 곡도 중지한다(만든 데까지는 남는다). */
  async plStop(id) {
    const pl = this.plGetRaw(id);
    if (!pl.run || !pl.run.active) return this.plView(id);
    pl.run.active = false; this.plWait = '';
    for (const t of pl.tracks) t.redo = false;
    this.plPersist(pl);
    const cur = pl.tracks.map((t) => this._song(t.songId)).find((s) => s && s.phase !== 'done');
    if (cur) { try { await this.stop(cur.id); } catch (_) {} }
    this.note(`플리 곡 만들기 멈춤: ${pl.title}`); this.persist();
    return this.plView(id);
  }
  /** 줄의 다음 곡 보내기(poll 이 부른다) — 보낸 게 있거나 줄이 끝나면 true */
  async _runTick() {
    const pl = this.runningPl();
    if (!pl || this.activeCount() || this.creating) return false;
    const next = pl.tracks.find((t) => {
      if (!pl.run.keys.includes(t.key)) return false;
      const s = this._song(t.songId);
      if (this._good(s) && !t.redo) return false;
      return (t.tries || 0) < PL_TRIES || t.redo;
    });
    if (!next) {
      pl.run.active = false; this.plWait = '';
      const failed = pl.tracks.filter((t) => pl.run.keys.includes(t.key) && !this._good(this._song(t.songId)));
      this.plPersist(pl);
      this.note(`플리 곡 만들기 끝: ${pl.title}${failed.length ? ` · 못 만든 곡 ${failed.length}` : ''}`); this.persist();
      this.log(`🎵 플리 곡 만들기 끝${failed.length ? ` — 못 만든 곡 ${failed.length}곡` : ''}`);
      return true;
    }
    const why = this.gpuBusy();
    if (why) { this.plWait = `그래픽카드로 ${why} 중 — 끝나면 이어서 만듭니다`; return false; }
    const st = await this.status();
    if (st.state !== 'ready') { this.plWait = st.state === 'off' ? '음악 엔진이 꺼져 있습니다 — 켜면 남은 곡부터 이어서 만듭니다' : '음악 엔진 준비 중 — 준비되면 이어서 만듭니다'; return false; }
    const i = pl.tracks.indexOf(next);
    let n;
    try { n = PP.normTrack(next, i); } catch (e) { next.tries = PL_TRIES; this.plWait = e.message; this.plPersist(pl); return true; }
    const req = { title: n.title, purpose: pl.title, kind: n.kind, mood: n.description, instruments: '', lyrics: n.lyrics, duration: n.duration, seed: n.seed, caption: n.body.caption, body: n.body };
    const parent = next.redo && this._song(next.songId) ? next.songId : null;
    try {
      const song = await this._submit(req, parent, { playlist: pl.id, track: next.key });
      next.songId = song.id; next.tries = next.redo ? 1 : (next.tries || 0) + 1; next.redo = false; this.plWait = '';
      this.plPersist(pl);
      return true;
    } catch (e) { this.plWait = e.message; return false; }
  }
  /**
   * 🔁 스킬(루드 플리) 프로젝트 폴더 가져오기 — 읽기만 한다(project.json · 기획/음악요청.json · 음악/state.json · 완성/곡목록.txt).
   * 곡 파일은 audio/ 로 복사(원본 불변) · 순서 = 곡목록.txt(본편 순서) > 요청 순서.
   */
  plImportSkill(dir) {
    dir = String(dir || '');
    if (!fs.existsSync(path.join(dir, 'project.json'))) throw new Error('스킬 플리 폴더가 아닙니다(project.json 없음).');
    for (const p of this.pls.values()) if (p.source && p.source.dir && path.resolve(p.source.dir) === path.resolve(dir)) throw new Error(`이미 가져온 플리입니다: 「${p.title}」`);
    const proj = readJson(path.join(dir, 'project.json'), {});
    const req = readJson(path.join(dir, '기획', '음악요청.json'), { tracks: [] });
    const state = readJson(path.join(dir, '음악', 'state.json'), { tracks: {} });
    const reqTracks = Array.isArray(req.tracks) ? req.tracks : [];
    const rows = reqTracks.map((t, i) => ({ t, st: (state.tracks || {})[String(i + 1)] || null }));
    // 본편 순서(곡목록.txt 「00:00 01. 제목」) — 있으면 그 순서로
    let order = [];
    try { order = fs.readFileSync(path.join(dir, '완성', '곡목록.txt'), 'utf8').split(/\r?\n/).map((l) => (l.match(/^\S+\s+\d+\.\s*(.+)$/) || [])[1]).filter(Boolean).map((x) => x.trim()); } catch (_) {}
    const rank = (r) => { const k = order.indexOf(String(r.t.title || '').trim()); return k < 0 ? 1000 + rows.indexOf(r) : k; };
    rows.sort((a, b) => rank(a) - rank(b));
    const cat = PC.byId(proj.category_id) || PC.byId(6);
    const id = 'pl' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
    const tracks = []; let copied = 0;
    for (const { t, st } of rows) {
      const key = 't' + crypto.randomBytes(4).toString('hex');
      let songId = null;
      if (st && st.status === 'complete' && st.file && fs.existsSync(st.file)) {
        const ext = path.extname(st.file).slice(1).toLowerCase();
        if (AUDIO_EXT.includes(ext)) {
          songId = 'imp' + crypto.randomBytes(14).toString('hex');
          const dest = path.join(this.home, 'audio', songId + '.' + ext);
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          fs.copyFileSync(st.file, dest); copied++;
          const at = fs.statSync(st.file).mtime.toISOString();
          this.songs.push({ id: songId, root: songId, parentId: null, version: 1, title: String(t.title || st.title || '').slice(0, 80), purpose: String(proj.project_name || ''),
            kind: (t.lyrics || '').trim() ? 'vocal' : 'bgm', mood: String(t.description || ''), instruments: '', lyrics: String(t.lyrics || ''), duration: Number(t.duration) || 0,
            seed: st.seed != null ? st.seed : (t.seed != null ? t.seed : null), caption: String(t.description || ''), status: 'complete', phase: 'done',
            seconds: Math.round((Number(st.seconds) || 0) * 10) / 10, createdAt: at, doneAt: at, file: dest, error: '', imported: true, playlist: id, track: key });
        }
      }
      tracks.push({ key, title: String(t.title || '').slice(0, 80), description: String(t.description || '').slice(0, PP.LIMITS.desc), lyrics: String(t.lyrics || '').slice(0, PP.LIMITS.lyrics),
        duration: Number(t.duration) || 150, seed: t.seed != null ? t.seed : '', songId, tries: 0, redo: false });
    }
    if (!tracks.length) throw new Error('가져올 곡 목록이 없습니다(기획/음악요청.json).');
    const pl = { v: 1, id, title: String(proj.project_name || path.basename(dir)).slice(0, 80), category: cat.id, concept: String(proj.concept || '').slice(0, PP.LIMITS.concept),
      count: tracks.length, trackSec: Math.round(tracks.reduce((a, t) => a + t.duration, 0) / tracks.length), vocal: tracks.every((t) => t.lyrics.trim()) ? 'vocal' : tracks.some((t) => t.lyrics.trim()) ? 'mixed' : 'bgm',
      tracks, run: null, source: { kind: 'skill', dir, importedAt: new Date().toISOString() }, createdAt: new Date().toISOString(), updatedAt: '' };
    this.pls.set(id, pl); this.plPersist(pl);
    this.note(`스킬 플리 가져오기: ${pl.title} · ${tracks.length}곡(파일 ${copied}개 복사)`); this.persist();
    this.log(`🎵 스킬 플리 가져오기 — ${tracks.length}곡 · 파일 ${copied}개 복사(원본 그대로)`);
    return this.plView(id);
  }
}
async function _errText(r) { try { const t = await r.text(); return t ? ': ' + t.slice(0, 200) : ''; } catch { return ''; } }

module.exports = { MusicService, aceDesktopExe, normRequest, normSource, engineState, ACTIVE, KIND, SOURCE_LABEL, PORT_FIRST, PORT_LAST, PL_TRIES };
