'use strict';
/**
 * node test/playlist-ui.smoke.js [--real] [--shot=파일] — 🎵 플리 P1 실제 앱 E2E(v1.0.83)
 *   [1] 음악 탭 → [플리] → ① 카테고리(6. 감성 카페) → ② 제작안(콘셉트) → [📋 AI에게 부탁하기](요청 문장 복사)
 *       → 음악 MCP 중계(--client claude)로 양식 읽기 · 곡 목록 보내기 → ③ 곡 3칸 · 출처 Claude · 같은 요청 한 번
 *       → Codex 가 다시 보내면 덮고 [↩ 이전 목록으로]로 되돌림 · 연결 안 됐으면 [🤖 AI 연결 설정] 창 · ⛔ 유료 Claude API 호출 0번(v1.0.85)
 *   [2] 🎵 대표 곡 만들기(앞 2곡) → 완료 → ▶ 재생(소리가 흐른다) → 🎵 나머지 만들기(3번만)
 *   [3] 끊기면 이어서 — 엔진이 꺼졌다 다시 켜지며 만들던 곡을 잃어도 그 곡부터 다시 만들어 끝낸다
 *   [4] 📥 스킬 플리 가져오기(가짜 스킬 폴더 — 원본 불변)
 *   기본 = 가짜 ACE 엔진(127.0.0.1 임의 포트 · PM_MUSIC_PORT — 로이 PC 의 진짜 엔진을 건드리지 않는다)
 *   --real = 이 PC 의 진짜 ACE Music 으로 30초 곡 3개 · 2번 곡을 만드는 중에 엔진을 끄고(/api/shutdown) start.ps1 로 다시 켠다
 *            ⚠ 엔진이 켜져 있고 다른 곡을 만들고 있지 않아야 한다(바쁘면 시작하지 않는다) · GPU 를 씀
 *   PM_UI_SMOKE=1 · 음악 기록 = PM_MUSIC_HOME(임시) · 음악 MCP 통로 = PM_MUSIC_MCP_PIPE·TOKEN(임시) · Claude API = 가짜(불리면 기록 → 0번이어야 한다)
 */
const { _electron: electron } = require('playwright');
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http'), crypto = require('crypto');
const { execFileSync, spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const REAL = process.argv.includes('--real');
const SHOT = (process.argv.find((x) => x.startsWith('--shot=')) || '').slice(7);
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-pl-ui-'));
const MHOME = path.join(TMP, 'music');
const PIPE = `\\\\.\\pipe\\pm-pl-ui-e2e-${process.pid}`, TOKEN = path.join(TMP, 'music-mcp-token');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// AI 가 보낼 곡 목록 — 3곡(30초) · 2번은 보컬
const PLAN = { concept: '비 오는 밤 창가의 잔잔한 카페', tracks: [
  { title: '창가 빗소리', description: 'cozy cafe lofi jazz, soft piano, brushed drums, 80 BPM', lyrics: '', duration: 30 },
  { title: '라떼 한 잔', description: 'warm acoustic cafe pop, nylon guitar, gentle female vocal, 90 BPM', lyrics: '[Verse]\n창밖엔 비가 내리고\n따뜻한 잔을 감싸 쥐네\n\n[Chorus]\n오늘은 천천히 가도 돼', duration: 30 },
  { title: '마감 전 피아노', description: 'late night solo piano, soft rain ambience, 70 BPM', lyrics: '', duration: 30 } ] };
// 가짜 Claude API — 음악 탭은 부르지 않아야 한다(불리면 기록만 하고 오류)
const FAKE_CLAUDE = () => {
  global.__claudeCalls = [];
  global.__claudeApiTest = { cfg: { key: 'sk-test-fake' }, fetch: async (u, o) => { global.__claudeCalls.push(String(u)); return { status: 500, text: async () => '{}', headers: { get: () => null } }; } };
};
// 음악 MCP 중계(mcp/music-mcp.js) — 공식 앱 대신 시험이 stdio 로 부른다
function relay(env, client) {
  const cp = spawn(process.execPath, [path.join(ROOT, 'mcp', 'music-mcp.js'), '--client', client], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '', seq = 0; const w = new Map();
  cp.stdout.setEncoding('utf8');
  cp.stdout.on('data', (d) => { buf += d; let k; while ((k = buf.indexOf('\n')) >= 0) { const o = JSON.parse(buf.slice(0, k)); buf = buf.slice(k + 1); const fn = w.get(o.id); if (fn) { w.delete(o.id); fn(o); } } });
  const rpc = (method, params) => new Promise((res, rej) => { const id = ++seq; w.set(id, res); cp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); setTimeout(() => { if (w.has(id)) rej(new Error('답 없음 ' + method)); }, 30000); });
  const call = async (name, args = {}) => { const r = (await rpc('tools/call', { name, arguments: args })).result; return r.structuredContent || { error: r.content[0].text }; };
  return { rpc, call, end: () => new Promise((r) => { cp.on('close', r); cp.stdin.end(); }) };
}

// 가짜 ACE 엔진(HTTP) — 진짜 MP3(ffmpeg 사인파)를 준다 · lose() = 재시작으로 곡을 잃음
function fakeServer(mp3) {
  const S = { songs: new Map(), n: 0, posts: [], up: true };
  const send = (res, code, body, type = 'application/json') => { res.writeHead(code, { 'Content-Type': type }); res.end(type === 'application/json' ? JSON.stringify(body) : body); };
  S.server = http.createServer((req, res) => {
    if (!S.up) { req.socket.destroy(); return; }
    const u = new URL(req.url, 'http://x'); let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const p = u.pathname;
      if (p === '/api/identity') return send(res, 200, { service: 'acemusic', version: '0.1.1' });
      if (p === '/api/info') return send(res, 200, { readiness: 'ready', busy: false, running: [], queued: [] });
      if (p === '/api/sessions' && req.method === 'POST') {
        const b = JSON.parse(body || '{}'); S.posts.push(b);
        const id = (++S.n).toString(16).padStart(32, '0'); S.songs.set(id, { status: 'queued', step: 0, b });
        return send(res, 200, { id, status: 'queued', options: { ...b, seed: 4200 + S.n } });
      }
      const m = /^\/api\/sessions\/([a-f0-9]{32})\/(events|mp3|stop|song|resume)$/.exec(p);
      if (m) {
        const s = S.songs.get(m[1]); if (!s) return send(res, 404, { error: 'unknown session' });
        if (m[2] === 'song') return send(res, 200, {});
        if (m[2] === 'stop') { s.status = 'stopped'; return send(res, 200, { status: 'stopped' }); }
        if (m[2] === 'resume') { if (s.status === 'paused') s.status = 'running'; return send(res, 200, { id: m[1], status: 'queued' }); }
        if (m[2] === 'events') {
          if (s.status !== 'stopped' && s.status !== 'paused') { s.step++; s.status = s.step >= 3 ? 'complete' : 'running'; }
          return send(res, 200, { status: s.status, events: [{ seq: s.step, event: 'lm_progress', stage: 'music' }, { seq: 10 + s.step, event: 'audio', start: 0, end: 48000 * s.b.duration * Math.min(1, s.step / 3), sample_rate: 48000 }] });
        }
        if (m[2] === 'mp3') return s.status === 'complete' ? send(res, 200, mp3, 'audio/mpeg') : send(res, 400, { error: 'no audio' });
      }
      send(res, 404, {});
    });
  });
  return new Promise((r) => S.server.listen(0, '127.0.0.1', () => { S.port = S.server.address().port; r(S); }));
}

async function realEngine() {
  for (let p = 23765; p <= 23784; p++) {
    try { const id = await (await fetch(`http://127.0.0.1:${p}/api/identity`, { signal: AbortSignal.timeout(800) })).json(); if (id.service === 'acemusic') return `http://127.0.0.1:${p}`; } catch (_) {}
  }
  return '';
}
async function waitTracks(win, pred, ms, label) {
  const t0 = Date.now(); let st = [];
  while (Date.now() - t0 < ms) {
    st = await win.$$eval('[data-testid="pl-track"]', (els) => els.map((e) => e.getAttribute('data-state'))).catch(() => []);
    if (pred(st)) return st;
    await sleep(1000);
  }
  console.log(`  (${label} 시간 넘김 — 상태 ${st.join(',')})`);
  return st;
}

(async () => {
  let fake = null, base = '';
  if (REAL) {
    base = await realEngine();
    const info = base ? await (await fetch(base + '/api/info')).json().catch(() => null) : null;
    if (!info || info.readiness !== 'ready' || info.busy || (info.running || []).length || (info.queued || []).length) {
      console.log('  ✗ --real: 이 PC 의 ACE Music 이 준비돼 있지 않거나 다른 곡을 만드는 중입니다 — 시작하지 않습니다: ' + JSON.stringify(info && { readiness: info.readiness, busy: info.busy }));
      process.exit(1);
    }
  } else {
    const mp3 = path.join(TMP, 'tone.mp3');
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=30', '-b:a', '96k', mp3]);
    fake = await fakeServer(fs.readFileSync(mp3));
  }
  const env = { ...process.env, PM_UI_SMOKE: '1', PM_MUSIC_HOME: MHOME, PM_MUSIC_MCP_PIPE: PIPE, PM_MUSIC_MCP_TOKEN_FILE: TOKEN };
  if (fake) env.PM_MUSIC_PORT = String(fake.port); else delete env.PM_MUSIC_PORT;
  const app = await electron.launch({ args: [ROOT], env });
  const errs = [];
  try {
    const win = await app.firstWindow();
    win.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    await win.waitForSelector('h1', { timeout: 20000 });
    await win.setViewportSize({ width: 1366, height: 800 }).catch(() => {});
    await app.evaluate(FAKE_CLAUDE);
    win.on('dialog', (d) => d.accept().catch(() => {}));   // [↩ 이전 목록으로] 확인 창
    const clip0 = await app.evaluate(({ clipboard }) => clipboard.readText()).catch(() => '');

    console.log('\n[1] 카테고리 → 제작안 → AI 곡 목록');
    await win.click('[data-testid="music-tab"]');
    await win.waitForSelector('[data-testid="music-view"]', { timeout: 5000 });
    await win.click('[data-testid="music-sub-pl"]');
    await win.waitForSelector('[data-testid="pl-cats"]', { timeout: 5000 });
    ok(await win.locator('[data-testid="pl-cat"]').count() === 16, '카테고리 카드 16개');
    ok(await win.locator('[data-testid="pl-steps"] button[data-step="render"]').isDisabled() && await win.locator('[data-testid="pl-steps"] button[data-step="upload"]').isDisabled(), '④ 배경 ⑤ 굽기 ⑥ 올리기는 자리만(P2~P4)');
    await win.locator('[data-testid="pl-cat"]').nth(5).click();
    await win.waitForSelector('[data-testid="pl-plan"]', { timeout: 5000 });
    ok(await win.inputValue('[data-testid="pl-title"]') === '감성 카페', '6번 고르기 → 플리 만들어지고 ② 제작안으로');
    await win.fill('[data-testid="pl-concept"]', '비 오는 밤 창가, 혼자 일하며 듣는 잔잔한 곡');
    await win.fill('[data-testid="pl-count"]', '3');
    await win.fill('[data-testid="pl-tracksec"]', '30');
    await win.locator('[data-testid="pl-title"]').click();   // 칸을 떠나야(blur) 저장
    await sleep(800);
    ok(await win.locator('[data-testid="pl-ai-plan"]').count() === 0 && /AI에게 부탁하기/.test(await win.locator('[data-testid="pl-ai-ask"]').innerText()), '옛 [✍ AI 로 곡 목록 쓰기] 없음 · [📋 AI에게 부탁하기]');
    ok(await win.locator('[data-testid="pl-manual"]').isEnabled(), '손으로 쓰는 길 [＋ 직접 쓰기] 그대로');
    await win.click('[data-testid="pl-ai-ask"]');
    await win.waitForFunction(() => /요청 문장을 복사/.test((document.querySelector('.mu-msg') || {}).textContent || ''), null, { timeout: 5000 }).catch(() => {});
    const pls0 = fs.readdirSync(path.join(MHOME, 'playlists')); const plId = pls0[0];
    const clip = await app.evaluate(({ clipboard }) => clipboard.readText());
    ok(clip.includes('(id: ' + plId + ')') && /music_playlist_form/.test(clip) && /3곡을/.test(clip) && /music_create\)은 하지 마/.test(clip), '복사한 요청 문장 = 이 플리 id · 3곡 · 양식 → 보내기 · 곡 생성 금지');
    if (await win.locator('[data-testid="music-ai-modal"]').count()) await win.click('[data-testid="music-ai-close"]');   // 이 PC 에 연결이 없으면 설정 창이 열린다(아래에서 따로 본다)

    const C = relay(env, 'claude');
    await C.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: 'e2e' } });
    const fm = await C.call('music_playlist_form', { id: plId });
    ok(fm.found && fm.id === plId && fm.category.name === '감성 카페' && /비 오는 밤 창가, 혼자 일하며/.test(fm.concept) && fm.count === 3 && fm.trackSec === 30 && fm.rules.some((r) => /실존 가수/.test(r)), 'MCP 양식 = 카테고리·로이 콘셉트·3곡·30초·규칙');
    const bad = await C.call('music_playlist_plan', { id: plId, requestKey: 'e2e-pl-copy-01', tracks: [{ title: 'x', description: 'sounds like Someone, piano', duration: 30 }] });
    ok(/흉내/.test(bad.error || '') && (await win.locator('[data-testid="pl-track"]').count()) === 0, '실존 가수 흉내 → 거절 · 화면 그대로');
    const p1 = await C.call('music_playlist_plan', { id: plId, requestKey: 'e2e-pl-claude-01', concept: PLAN.concept, tracks: PLAN.tracks });
    ok(!p1.duplicate && p1.count === 3, 'MCP 곡 목록 보내기 → 3곡 적용');
    await win.waitForSelector('[data-testid="pl-songs"]', { timeout: 10000 });
    await win.waitForFunction(() => document.querySelectorAll('[data-testid="pl-track"]').length === 3, null, { timeout: 10000 }).catch(() => {});
    const titles = await win.$$eval('[data-testid="pl-track"] .pl-track-h input', (els) => els.map((e) => e.value));
    ok(titles.join() === '창가 빗소리,라떼 한 잔,마감 전 피아노', '② 제작안에서 기다리던 화면이 ③ 곡 3칸으로: ' + titles.join(' / '));
    ok((await win.locator('[data-testid="pl-from-src"]').innerText()) === 'Claude' && /곡 목록 3곡/.test(await win.locator('.mu-msg').innerText().catch(() => '')), '출처 Claude 표시 · 알림');
    const p1b = await C.call('music_playlist_plan', { id: plId, requestKey: 'e2e-pl-claude-01', concept: PLAN.concept, tracks: PLAN.tracks });
    ok(p1b.duplicate, '같은 요청 두 번 → 한 번만(duplicate)');
    const X = relay(env, 'codex');
    await X.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'codex-mcp-client', version: 'e2e' } });
    await X.call('music_playlist_plan', { id: plId, requestKey: 'e2e-pl-codex-01', tracks: [{ title: '덮는 곡', description: 'bossa nova, 95 BPM', lyrics: '', duration: 30 }] });
    await win.waitForFunction(() => document.querySelectorAll('[data-testid="pl-track"]').length === 1, null, { timeout: 10000 }).catch(() => {});
    ok((await win.locator('[data-testid="pl-from-src"]').innerText()) === 'Codex' && await win.locator('[data-testid="pl-restore"]').isVisible(), 'Codex 가 덮으면 출처 Codex · [↩ 이전 목록으로]');
    await win.click('[data-testid="pl-restore"]');
    await win.waitForFunction(() => document.querySelectorAll('[data-testid="pl-track"]').length === 3, null, { timeout: 10000 }).catch(() => {});
    ok((await win.locator('[data-testid="pl-from-src"]').innerText()) === 'Claude' && (await win.$$eval('[data-testid="pl-track"] .pl-track-h input', (els) => els.map((e) => e.value))).join() === titles.join(), '되돌리기 → Claude 3곡으로');
    await C.end(); await X.end();
    // 연결 안 된 PC — [📋 AI에게 부탁하기]가 [🤖 AI 연결 설정] 창을 연다(설정 파일 확인 결과만 가짜로)
    await app.evaluate(({ ipcMain }) => { ipcMain.removeHandler('music-ai-connect'); const no = { installed: false, configured: false, file: '' }; ipcMain.handle('music-ai-connect', () => ({ codexToml: '', claudeCmd: '', desktopJson: '', checks: { codex: no, claudeCode: no, claudeDesktop: no }, seen: {}, pipeOpen: true })); });
    await win.click('[data-testid="pl-steps"] button[data-step="plan"]');
    await win.click('[data-testid="pl-ai-ask"]');
    await win.waitForSelector('[data-testid="music-ai-modal"]', { timeout: 5000 }).catch(() => {});
    ok(await win.locator('[data-testid="music-ai-modal"]').count() === 1 && /AI 연결 설정/.test(await win.locator('.mu-msg').innerText().catch(() => '')), '연결 안 됐으면 복사 + [🤖 AI 연결 설정] 창');
    if (await win.locator('[data-testid="music-ai-modal"]').count()) await win.click('[data-testid="music-ai-close"]');
    await win.click('[data-testid="pl-steps"] button[data-step="songs"]');
    await app.evaluate(({ clipboard }, t) => clipboard.writeText(t), clip0).catch(() => {});   // 로이 클립보드 되돌림
    const pls = fs.readdirSync(path.join(MHOME, 'playlists'));
    const plFile = path.join(MHOME, 'playlists', pls[0], 'playlist.json');
    const pj = JSON.parse(fs.readFileSync(plFile, 'utf8'));
    ok(pls.length === 1 && pj.tracks.length === 3 && pj.concept === '비 오는 밤 창가의 잔잔한 카페' && pj.count === 3 && pj.trackSec === 30, 'playlist.json 저장(곡 3 · 콘셉트 · 곡 수·길이)');

    console.log('\n[2] 대표 곡 → 재생 → 나머지');
    await win.waitForFunction(() => /준비됨/.test(document.querySelector('[data-testid="music-engine-state"]').textContent), null, { timeout: 20000 }).catch(() => {});
    const t0 = Date.now();
    await win.click('[data-testid="pl-run-sample"]');
    let st = await waitTracks(win, (s) => s[0] === 'done' && s[1] === 'done', REAL ? 6 * 60000 : 60000, '대표 곡');
    ok(st[0] === 'done' && st[1] === 'done' && st[2] === 'none', `대표 곡 2개 완료 · 3번은 아직(${((Date.now() - t0) / 1000).toFixed(0)}초): ${st.join(',')}`);
    await win.locator('[data-testid="pl-play"]').first().click();
    await win.waitForSelector('[data-testid="pl-audio"]', { timeout: 10000 });
    await sleep(2500);
    const a = await win.evaluate(() => { const el = document.querySelector('[data-testid="pl-audio"]'); return { t: el.currentTime, d: el.duration, rs: el.readyState, err: el.error && el.error.code }; });
    ok(a.rs >= 2 && a.t > 0.5 && !a.err, `▶ 재생 — 소리가 흐른다(${a.t.toFixed(1)}초 / ${a.d && a.d.toFixed(1)}초)`);
    await win.evaluate(() => document.querySelector('[data-testid="pl-audio"]').pause());

    console.log('\n[3] 나머지 · 끊기면 이어서');
    // 3번 곡을 「나머지」로 돌리는 중에 엔진이 꺼졌다 켜지며 곡을 잃는다
    await win.click('[data-testid="pl-run-rest"]');
    await waitTracks(win, (s) => s[2] === 'active', 30000, '3번 시작');
    if (REAL) {
      await waitTracks(win, () => false, 6000, '조금 만들게');
      try { await fetch(base + '/api/shutdown', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); } catch (_) {}
      console.log('  (진짜 엔진을 껐다 — start.ps1 로 다시 켠다)');
      for (let i = 0; i < 60 && await realEngine(); i++) await sleep(2000);   // 옛 엔진이 다 내려간 뒤에 켠다(곧바로 켜면 새 엔진이 안 뜬다 — 첫 실측)
      await sleep(3000);
      execFileSync('powershell.exe', ['-NoProfile', '-Command', "Start-Process powershell.exe -WindowStyle Hidden -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','D:\\AI_Models\\ACE-Music-V1-Flash\\start.ps1'"]);   // 앱 [엔진 켜기]와 같은 start.ps1(시험 실행의 앱은 엔진을 켜지 않는다)
    } else {
      fake.up = false; await sleep(4000);
      for (const x of fake.songs.values()) if (x.status !== 'complete') x.status = 'paused';   // 진짜 엔진처럼 — 다시 켜지면 만들던 곡은 paused
      fake.up = true;
    }
    st = await waitTracks(win, (s) => s.every((x) => x === 'done'), REAL ? 10 * 60000 : 60000, '이어서');
    ok(st.every((x) => x === 'done'), '끊긴 뒤에도 3번 곡을 다시 만들어 모두 완료: ' + st.join(','));
    const lib = JSON.parse(fs.readFileSync(path.join(MHOME, 'library.json'), 'utf8'));
    const pj2 = JSON.parse(fs.readFileSync(plFile, 'utf8'));
    const mine = lib.songs.filter((s) => s.playlist === pj2.id);
    const good = pj2.tracks.map((t) => mine.find((s) => s.id === t.songId));
    ok(good.every((s) => s && s.status === 'complete' && s.file && fs.existsSync(s.file) && fs.statSync(s.file).size > 50000), '세 칸 모두 MP3 파일: ' + good.map((s) => s && (s && s.file && fs.existsSync(s.file) ? Math.round(fs.statSync(s.file).size / 1024) + 'KB' : '없음')).join(' · '));
    ok(good.every((s) => s && Math.abs((s.seconds || 0) - 30) <= 8), '곡마다 30초 안팎(보컬곡은 엔진이 조금 짧게 끝낸다): ' + good.map((s) => s && s.seconds).join(' · '));
    const logTxt = await win.locator('[data-testid="music-log"]').innerText().catch(() => '');
    ok(mine.length === 3 && /이어 만들기: 마감 전 피아노/.test(logTxt), `끊긴 3번 곡은 새로 보내지 않고 이어 만들었다(곡 기록 ${mine.length}개 · 기록 줄 「이어 만들기」)`);
    ok(mine.filter((s) => s.track === pj2.tracks[1].key)[0].lyrics.includes('[Chorus]') && /instrumental, no vocals$/.test(mine.find((s) => s.track === pj2.tracks[0].key).caption), '2번 = 가사 그대로 · 1번 = 연주곡 못박기');
    if (SHOT) await win.screenshot({ path: SHOT });

    console.log('\n[4] 스킬 플리 가져오기');
    const SK = path.join(TMP, 'skill');
    fs.mkdirSync(path.join(SK, '기획'), { recursive: true }); fs.mkdirSync(path.join(SK, '음악'));
    fs.writeFileSync(path.join(SK, 'project.json'), JSON.stringify({ project_name: '시험 사이퍼', category_id: 14 }));
    fs.writeFileSync(path.join(SK, '기획', '음악요청.json'), JSON.stringify({ tracks: [{ title: '하나', description: 'gugak hip hop', lyrics: '[Verse]\n가', duration: 60 }] }));
    const src = path.join(SK, '음악', '01_하나.mp3'); fs.copyFileSync(good[0].file, src);
    const h0 = crypto.createHash('md5').update(fs.readFileSync(src)).digest('hex');
    fs.writeFileSync(path.join(SK, '음악', 'state.json'), JSON.stringify({ tracks: { 1: { status: 'complete', file: src, seconds: 30 } } }));
    await app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, SK);
    await win.click('[data-testid="pl-import"]');
    await win.waitForFunction(() => document.querySelectorAll('[data-testid="pl-item"]').length === 2, null, { timeout: 8000 }).catch(() => {});
    ok(await win.locator('[data-testid="pl-item"]').count() === 2 && /시험 사이퍼/.test(await win.locator('[data-testid="pl-list"]').innerText()), '가져온 플리가 목록에');
    ok(crypto.createHash('md5').update(fs.readFileSync(src)).digest('hex') === h0, '스킬 폴더 원본 그대로');
    const paid = await app.evaluate(() => global.__claudeCalls || []);
    ok(paid.length === 0, '음악 탭 전 과정에서 유료 Claude API(api.anthropic.com) 호출 0번' + (paid.length ? ': ' + paid.join(', ') : ''));
    ok(errs.length === 0, '화면 오류 없음' + (errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''));
  } catch (e) {
    fail++; console.log('  ✗ 예외: ' + e.message);
    try { const w = await app.firstWindow(); console.log('  (화면 알림: ' + (await w.locator('.mu-msg').allInnerTexts()).join(' | ') + ')'); if (SHOT) await w.screenshot({ path: SHOT }); } catch (_) {}
  } finally {
    await app.close().catch(() => {});
    if (fake) fake.server.close();
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {}
  }
  console.log(`\n${pass}/${pass + fail} 통과`);
  process.exit(fail ? 1 : 0);
})();
