'use strict';
/**
 * node test/music-mcp.smoke.js — 🎵 음악 AI 연결(MCP) 실제 앱 E2E(v1.0.84 · 음악 탭 3단계)
 *   ① 앱을 켜면 음악 통로·토큰이 생긴다 → 중계(mcp/music-mcp.js --client claude)로 status·project(연 대본의 제목·길이)
 *   ② Claude 출처로 곡 요청 → 같은 requestKey 다시 = 새로 만들지 않음(가짜 엔진 요청 1번) → 음악 탭의 제작 요청 칸(「Claude 가 보낸 요청」)·
 *      진행 칸(그 곡)·음악함(Claude 표)·기록 줄([Claude] 요청) → music_job 완료 → ▶ 재생(소리가 흐른다)
 *   ③ Codex 출처(--client codex)로 둘째 곡 → 음악함에 Codex 표 · 두 곡이 한 음악함에
 *   ③-2 🔊 효과음(v1.0.88): Claude 가 music_sfx(영어 지시문 · 0.5초 · 변형 2) → 같은 requestKey 다시 = 새로 만들지 않음 · 한국어 거절 →
 *      music_job 완료(WAV 2개 복사) → 음악 탭 [효과음]에 Claude 표 · ▶ 재생 · 「Powered by Stability AI」 · music_list 에 sfx
 *   ④ [🤖 AI 연결 설정] 창 — 통로 열림 · 마지막 연결(Claude·Codex) · 복사용 설정 셋 · ACE Music 링크 그대로
 *   ⑤ 앱을 닫으면 토큰이 지워지고 「꺼져 있음」
 * 안전: PM_UI_SMOKE · PM_MUSIC_HOME(임시) · 가짜 ACE 엔진(PM_MUSIC_PORT · 로이 PC 의 진짜 엔진을 건드리지 않는다) · PM_MUSIC_MCP_PIPE·TOKEN(임시)
 */
const { _electron: electron } = require('playwright');
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http');
const { spawn, execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-music-mcp-e2e-'));
const MHOME = path.join(TMP, 'music');
const PIPE = `\\\\.\\pipe\\pm-music-mcp-e2e-${process.pid}`, TOKEN = path.join(TMP, 'music-mcp-token');
const CH = '__테스트채널_삭제해도됨_음악mcp';
const SCRIPT = path.join(TMP, '[테스트_0000] 음악 연결 점검.md');
fs.writeFileSync(SCRIPT, ['# 음악 연결 점검', '', '## 1. 도입', '', '> 🖼️ 이미지: a quiet library, warm light.', '', '조선의 장터는 새벽부터 붐볐습니다. 상인들은 짐을 풀고 손님을 기다렸습니다.', ''].join('\n'), 'utf8');

function fakeServer(mp3) {
  const S = { songs: new Map(), n: 0, posts: [] };
  const send = (res, code, body, type = 'application/json') => { res.writeHead(code, { 'Content-Type': type }); res.end(type === 'application/json' ? JSON.stringify(body) : body); };
  S.server = http.createServer((req, res) => {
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
      const m = /^\/api\/sessions\/([a-f0-9]{32})\/(events|mp3|stop|song)$/.exec(p);
      if (m) {
        const s = S.songs.get(m[1]); if (!s) return send(res, 404, { error: 'unknown session' });
        if (m[2] === 'song') return send(res, 200, {});
        if (m[2] === 'stop') { s.status = 'stopped'; return send(res, 200, { status: 'stopped' }); }
        if (m[2] === 'events') {
          if (s.status !== 'stopped') { s.step++; s.status = s.step >= 3 ? 'complete' : 'running'; }
          return send(res, 200, { status: s.status, events: [{ seq: s.step, event: 'lm_progress', stage: 'music' }, { seq: 10 + s.step, event: 'audio', start: 0, end: 48000 * s.b.duration * Math.min(1, s.step / 3), sample_rate: 48000 }] });
        }
        if (m[2] === 'mp3') return s.status === 'complete' ? send(res, 200, mp3, 'audio/mpeg') : send(res, 400, { error: 'no audio' });
      }
      send(res, 404, {});
    });
  });
  return new Promise((r) => S.server.listen(0, '127.0.0.1', () => { S.port = S.server.address().port; r(S); }));
}
// 🔊 가짜 효과음 엔진(공용 Stable Audio Open README 꼴 · 포트는 PM_SFX_PORT)
function fakeSao(wav) {
  const S = { jobs: new Map(), n: 0, posts: [], hold: false, cancels: [] };
  const send = (res, code, body, type = 'application/json') => { res.writeHead(code, { 'Content-Type': type }); res.end(type === 'application/json' ? JSON.stringify(body) : body); };
  S.server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'); let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const p = u.pathname;
      if (p === '/health') return send(res, 200, { ok: true, state: 'ready', queue: 0, attribution: 'Powered by Stability AI' });
      if (p === '/v1/sfx' && req.method === 'POST') {
        const b = JSON.parse(body || '{}'); S.posts.push(b);
        const id = (++S.n).toString(16).padStart(12, '0'); S.jobs.set(id, { b, step: 0, hold: S.hold, status: 'queued' });
        return send(res, 202, { id, status: 'queued', position: 1, params: { seed: 70 } });
      }
      const fileOf = (id, j, k) => ({ url: `/files/20261217/e2e_${id}_${k}.wav`, seconds: j.b.seconds, seed: 70 + k });
      const c = /^\/v1\/jobs\/([0-9a-f]{12})\/cancel$/.exec(p);   // 엔진 v1.2.0 취소
      if (c && req.method === 'POST') {
        const j = S.jobs.get(c[1]); if (!j) return send(res, 404, { error: '없음' });
        S.cancels.push(c[1]);
        if (j.status === 'queued') j.status = 'canceled'; else if (j.status === 'running') j.status = 'canceling';
        return send(res, 200, { id: c[1], status: j.status, progress: 0.3, files: [] });
      }
      const m = /^\/v1\/jobs\/([0-9a-f]{12})$/.exec(p);
      if (m) {
        const j = S.jobs.get(m[1]); if (!j) return send(res, 404, { error: '없음' });
        if (j.status === 'canceling' || j.status === 'canceled') { j.status = 'canceled'; return send(res, 200, { id: m[1], status: 'canceled', progress: 0.3, files: Array.from({ length: Math.floor((j.b.variants || 1) / 2) }, (_, k) => fileOf(m[1], j, k)) }); }
        if (j.hold) { j.status = 'running'; return send(res, 200, { id: m[1], status: 'running', progress: 0.3, files: [] }); }
        j.step++;
        const done = j.step >= 2;
        return send(res, 200, { id: m[1], status: done ? 'done' : 'running', files: done ? Array.from({ length: j.b.variants || 1 }, (_, k) => ({ url: `/files/20261217/e2e_${m[1]}_${k}.wav`, seconds: j.b.seconds, seed: 70 + k })) : [] });
      }
      if (/^\/files\/\d{8}\/.+\.wav$/.test(p)) return send(res, 200, wav, 'audio/wav');
      send(res, 404, {});
    });
  });
  return new Promise((r) => S.server.listen(0, '127.0.0.1', () => { S.port = S.server.address().port; r(S); }));
}
function relay(env, client) {
  const cp = spawn(process.execPath, [path.join(ROOT, 'mcp', 'music-mcp.js'), '--client', client], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '', seq = 0; const w = new Map();
  cp.stdout.setEncoding('utf8');
  cp.stdout.on('data', (d) => { buf += d; let k; while ((k = buf.indexOf('\n')) >= 0) { const o = JSON.parse(buf.slice(0, k)); buf = buf.slice(k + 1); const f = w.get(o.id); if (f) { w.delete(o.id); f(o); } } });
  const rpc = (method, params) => new Promise((res, rej) => { const id = ++seq; w.set(id, res); cp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); setTimeout(() => { if (w.has(id)) rej(new Error('답 없음 ' + method)); }, 50000); });
  const call = async (name, args = {}) => { const r = (await rpc('tools/call', { name, arguments: args })).result; return r.structuredContent || { error: r.content[0].text }; };
  return { rpc, call, end: () => new Promise((r) => { cp.on('close', r); cp.stdin.end(); }) };
}
async function waitDone(R, jobId, ms = 30000) {
  const t0 = Date.now(); let j = null;
  while (Date.now() - t0 < ms) { j = await R.call('music_job', { jobId }); if (['done', 'failed', 'stopped'].includes(j.phase)) return j; await sleep(1000); }
  return j;
}

(async () => {
  const mp3 = path.join(TMP, 'tone.mp3');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=30', '-b:a', '96k', mp3]);
  const fake = await fakeServer(fs.readFileSync(mp3));
  const wav = path.join(TMP, 'tick.wav');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=3', '-ac', '2', '-ar', '44100', wav]);
  const sao = await fakeSao(fs.readFileSync(wav));
  const env = { ...process.env, PM_UI_SMOKE: '1', PM_MUSIC_HOME: MHOME, PM_MUSIC_PORT: String(fake.port), PM_SFX_PORT: String(sao.port), PM_MUSIC_MCP_PIPE: PIPE, PM_MUSIC_MCP_TOKEN_FILE: TOKEN };
  const app = await electron.launch({ args: [ROOT], env });
  const errs = []; let chMade = false;
  try {
    const win = await app.firstWindow();
    win.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    await win.waitForSelector('h1', { timeout: 30000 });
    await win.setViewportSize({ width: 1366, height: 800 }).catch(() => {});
    console.log('\n① 통로 · status · project');
    let t0 = Date.now(); while (!fs.existsSync(TOKEN) && Date.now() - t0 < 15000) await sleep(300);
    ok(fs.existsSync(TOKEN) && fs.readFileSync(TOKEN, 'utf8').trim().length === 64, '앱이 켜지면 음악 통로 토큰 파일(시험 경로)');
    await win.evaluate(async (pre) => { for (const p of ((await window.api.listPresets()) || [])) if (p.name.indexOf(pre) === 0) await window.api.removePreset({ name: p.name }); }, CH);
    chMade = await win.evaluate(async ({ name, dir }) => { await window.api.addPreset({ name }); await window.api.savePreset({ name, patch: { outputFolder: dir, outLong: dir, scriptFolder: dir } }); return true; }, { name: CH, dir: TMP }).catch(() => false);
    await app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, SCRIPT);
    await win.evaluate(async (name) => window.api.openScript({ presetName: name }), CH);
    await win.click('[data-testid="music-tab"]');
    await win.waitForSelector('[data-testid="music-view"]', { timeout: 5000 });
    await win.click('[data-testid="music-sub-song"]');
    await win.waitForSelector('[data-testid="music-request"]', { timeout: 5000 });
    await win.fill('[data-testid="music-request"] input >> nth=0', '내가 쓰던 곡');
    await win.fill('[data-testid="music-mood"]', 'my own idea');
    await sleep(700);

    const C = relay(env, 'claude');
    const init = await C.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: '2.1' } });
    ok(init.result && init.result.serverInfo.name === 'priming-music', 'initialize = priming-music');
    const st = await C.call('music_status');
    ok(st.running === true && st.engine === 'ready' && st.target === '이 PC' && st.canCreate === true, 'music_status: ' + st.summary);
    const pj = await C.call('music_project');
    ok(pj.selected && /음악 연결 점검/.test(pj.title) && pj.lengthSec > 0 && /장터/.test(pj.opening), `music_project: ${pj.summary} · ${pj.lengthBasis}`);
    const qBefore = await win.evaluate(async () => { const r = await window.api.listQueue(); return r.queue.longform.items.length; });

    console.log('\n② Claude 요청 · 중복 방지 · 화면');
    const REQ = { requestKey: 'e2e-claude-0001', title: '새벽 장터', purpose: '역사 영상 도입부', kind: 'bgm', mood: 'calm dawn market, gentle', instruments: 'gayageum, soft janggu', duration: 30 };
    const j1 = await C.call('music_create', REQ);
    ok(j1.jobId && !j1.duplicate && j1.source === 'Claude', 'music_create → jobId 곧바로: ' + j1.summary);
    const j1b = await C.call('music_create', REQ);
    ok(j1b.jobId === j1.jobId && j1b.duplicate === true && fake.posts.length === 1, '같은 requestKey 다시 = 같은 곡 · 엔진 요청 1번');
    await win.waitForFunction(() => /Claude/.test((document.querySelector('[data-testid="music-draft-from"]') || {}).textContent || ''), null, { timeout: 8000 }).catch(() => {});
    ok(/Claude/.test(await win.locator('[data-testid="music-draft-from"]').innerText().catch(() => '')), '제작 요청 칸에 「Claude 가 보낸 요청」');
    ok(await win.inputValue('[data-testid="music-request"] input >> nth=0') === '새벽 장터' && /calm dawn market/.test(await win.inputValue('[data-testid="music-mood"]')), '제작 요청 칸 = 그 요청(제목·분위기)');
    ok(await win.locator('[data-testid="music-draft-restore"]').count() === 1, '↩ 내가 쓰던 칸 단추');
    ok(/새벽 장터/.test(await win.locator('[data-testid="music-progress"] .mu-title').innerText().catch(() => '')), '진행 칸 = 그 곡');
    ok(/Claude/.test(await win.locator('[data-testid="music-source"]').innerText().catch(() => '')), '진행 칸 출처 = Claude');
    const done1 = await waitDone(C, j1.jobId);
    ok(done1.phase === 'done' && done1.file && fs.existsSync(done1.file) && done1.seconds >= 29, 'music_job 완료: ' + (done1 && done1.summary));
    await win.waitForSelector('[data-testid="music-play"]', { timeout: 10000 });
    await win.click('[data-testid="music-play"]');
    await win.waitForSelector('[data-testid="music-audio"]', { timeout: 10000 });
    await sleep(2000);
    const a = await win.evaluate(() => { const el = document.querySelector('[data-testid="music-audio"]'); return { t: el.currentTime, d: el.duration, rs: el.readyState, err: el.error && el.error.code }; });
    ok(a.rs >= 2 && a.t > 0.5 && !a.err, `▶ 재생 — 소리가 흐른다(${a.t.toFixed(1)} / ${a.d && a.d.toFixed(1)}초)`);
    await win.evaluate(() => { const el = document.querySelector('[data-testid="music-audio"]'); if (el) el.pause(); });

    console.log('\n③ Codex 요청');
    const X = relay(env, 'codex');
    await X.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'codex-mcp-client', version: '0.9' } });
    const j2 = await X.call('music_create', { requestKey: 'e2e-codex-0001', title: '밤비 피아노', kind: 'bgm', mood: 'rainy night, solo piano', duration: 30 });
    ok(j2.jobId && j2.source === 'Codex', 'Codex music_create: ' + j2.summary);
    const done2 = await waitDone(X, j2.jobId);
    ok(done2.phase === 'done', 'Codex 곡 완료');
    await sleep(3500);
    const badges = await win.$$eval('[data-testid="music-song"]', (els) => els.map((e) => e.textContent));
    ok(badges.some((t) => /새벽 장터/.test(t) && /Claude/.test(t)) && badges.some((t) => /밤비 피아노/.test(t) && /Codex/.test(t)), '한 음악함에 두 곡 · 출처 표(Claude·Codex)');
    const lst = await C.call('music_list', { limit: 5 });
    ok(lst.total === 2 && lst.songs.map((s) => s.source).sort().join() === 'Claude,Codex', 'music_list: ' + lst.summary);
    const logTxt = await win.locator('[data-testid="music-log"]').innerText();
    ok(/\[Codex\] 요청: 밤비 피아노/.test(logTxt) || /완료: 밤비 피아노/.test(logTxt), '기록 줄: ' + logTxt.replace(/\s+/g, ' ').slice(0, 160));
    const libRaw = JSON.parse(fs.readFileSync(path.join(MHOME, 'library.json'), 'utf8'));
    ok(libRaw.log.some((l) => /^\[Claude\] 요청: 새벽 장터/.test(l.text)) && libRaw.log.some((l) => /^\[Codex\] 요청: 밤비 피아노/.test(l.text)), '기록 파일에 출처별 요청 줄');
    ok(!JSON.stringify(libRaw).includes('conversation') && Object.keys(libRaw.songs[0]).every((k) => !/message|transcript/i.test(k)), '대화 전문은 남기지 않는다');
    const qAfter = await win.evaluate(async () => { const r = await window.api.listQueue(); return r.queue.longform.items.length; });
    ok(qAfter === qBefore, '롱폼 큐는 그대로(음악 요청이 영상 큐를 건드리지 않는다)');

    console.log('\n③-2 🔊 효과음(music_sfx)');
    const SFX = { requestKey: 'e2e-claude-sfx-0001', prompt: 'a single wooden door creak, realistic foley recording', seconds: 0.5, variants: 2, name: '문_삐걱' };
    const k1 = await C.call('music_sfx', SFX);
    ok(/^sfx/.test(k1.jobId || '') && k1.type === 'sfx' && k1.source === 'Claude' && !k1.duplicate, 'music_sfx → jobId 곧바로: ' + (k1.summary || k1.error));
    const k1b = await C.call('music_sfx', SFX);
    ok(k1b.jobId === k1.jobId && k1b.duplicate === true && sao.posts.length === 1, '같은 requestKey 다시 = 같은 효과음 · 엔진 요청 1번');
    ok(sao.posts[0].seconds === 0.5 && sao.posts[0].variants === 2 && sao.posts[0].client === 'priming-longform', '엔진 요청: 0.5초 · 변형 2 · client');
    const kh = await C.call('music_sfx', { requestKey: 'e2e-claude-sfx-0002', prompt: '문 삐걱 소리', seconds: 1 });
    ok(/영어/.test(kh.error || ''), '한국어 지시문 = 거절(Claude 가 번역해 보내야 한다)');
    const kd = await waitDone(C, k1.jobId);
    ok(kd.phase === 'done' && kd.files && kd.files.length === 2 && kd.files.every((f) => fs.existsSync(f.file) && f.file.startsWith(path.join(MHOME, 'sfx', 'audio'))), 'music_job 완료 — WAV 2개가 음악 저장소/sfx 로 복사: ' + (kd && kd.summary));
    await win.click('[data-testid="music-sub-sfx"]');
    await win.waitForSelector('[data-testid="sfx-request"]', { timeout: 5000 });
    ok(await win.locator('[data-testid="music-engine-state"]').count() === 0 && /준비됨/.test(await win.locator('[data-testid="sfx-engine-state"]').innerText()), '효과음 화면 = 효과음 엔진 상태(음악 엔진 칸은 숨김)');
    ok(await win.locator('[data-testid="sfx-powered"] [data-testid="sfx-attribution"]').count() === 1 && /Powered by Stability AI/.test(await win.locator('[data-testid="sfx-powered"]').innerText()), '「Powered by Stability AI」 표시');
    await win.waitForFunction(() => [...document.querySelectorAll('[data-testid="sfx-item"]')].some((e) => /문_삐걱/.test(e.textContent) && /Claude/.test(e.textContent)), null, { timeout: 8000 }).catch(() => {});
    ok(await win.locator('[data-testid="sfx-item"]', { hasText: '문_삐걱' }).locator('[data-testid="sfx-item-src"]').innerText().catch(() => '') === 'Claude', '효과음 목록에 Claude 표');
    await win.locator('[data-testid="sfx-item"]', { hasText: '문_삐걱' }).click();
    await win.waitForSelector('[data-testid="sfx-play"]', { timeout: 8000 });
    ok(await win.locator('[data-testid="sfx-variant"]').count() === 2, '변형 2개 줄');
    await win.locator('[data-testid="sfx-play"]').first().click();
    await win.waitForSelector('[data-testid="sfx-audio"]', { timeout: 8000 });
    await sleep(1500);
    const sa = await win.evaluate(() => { const el = document.querySelector('[data-testid="sfx-audio"]'); return { t: el.currentTime, rs: el.readyState, err: el.error && el.error.code }; });
    ok(sa.rs >= 2 && sa.t > 0.3 && !sa.err, `▶ 효과음 재생 — 소리가 흐른다(${sa.t.toFixed(1)}초)`);
    await win.evaluate(() => { const el = document.querySelector('[data-testid="sfx-audio"]'); if (el) el.pause(); });
    ok(/Claude/.test(await win.locator('[data-testid="sfx-source"]').innerText()), '진행 칸 출처 = Claude');
    const ls2 = await C.call('music_list', { limit: 5 });
    ok(ls2.sfxTotal === 1 && ls2.sfx[0].jobId === k1.jobId, 'music_list 에 효과음: ' + ls2.summary);
    const st2 = await C.call('music_status');
    ok(st2.sfx && st2.sfx.engine === 'ready' && /Stability/.test(st2.sfx.attribution), 'music_status 에 효과음 엔진');

    console.log('\n③-3 🔊 효과음 멈추기·진행률(엔진 v1.2.0)');
    sao.hold = true;
    const h1 = await C.call('music_sfx', { requestKey: 'e2e-claude-sfx-0003', prompt: 'distant thunder rumble', seconds: 2, variants: 2, name: '천둥' });
    let hj = h1; for (let i = 0; i < 15 && hj.phase !== 'running'; i++) { await sleep(1000); hj = await C.call('music_job', { jobId: h1.jobId }); }
    ok(hj.phase === 'running' && hj.progress === 30 && /30%/.test(hj.summary), 'music_job 진행률 30%: ' + hj.summary);
    await win.locator('[data-testid="sfx-item"]', { hasText: '천둥' }).click();
    await win.waitForSelector('[data-testid="sfx-progress-bar"]', { timeout: 8000 }).catch(() => {});
    ok(await win.locator('[data-testid="sfx-progress-bar"]').getAttribute('data-pct').catch(() => '') === '30' && /30%/.test(await win.locator('[data-testid="sfx-progress-bar"]').innerText().catch(() => '')), '진행 칸 진행률 막대 30%');
    await win.click('[data-testid="sfx-stop"]');
    await win.waitForSelector('[data-testid="sfx-stopped"]', { timeout: 12000 }).catch(() => {});
    const stTxt = await win.locator('[data-testid="sfx-phase"]').innerText().catch(() => '');
    ok(/멈춤/.test(stTxt) && await win.locator('[data-testid="sfx-error"]').count() === 0 && /1개는 남겼습니다/.test(await win.locator('[data-testid="sfx-stopped"]').innerText().catch(() => '')) && await win.locator('[data-testid="sfx-variant"]').count() === 1, '■ 멈추기 → 「멈춤」(실패 글 없음) · 만든 1개 남김 · ▶ 줄 1개: ' + stTxt);
    ok(await win.locator('[data-testid="sfx-retry"]').innerText() === '↻ 다시 만들기' && await win.locator('[data-testid="sfx-item"]', { hasText: '천둥' }).locator('.ph-sfx-stopped').count() === 1, '[↻ 다시 만들기] · 목록 = 멈춤(실패 색 아님)');
    const h2 = await C.call('music_sfx', { requestKey: 'e2e-claude-sfx-0004', prompt: 'heavy rain on a window', seconds: 2 });
    for (let i = 0; i < 10 && (await C.call('music_job', { jobId: h2.jobId })).phase !== 'running'; i++) await sleep(800);
    const hs = await C.call('music_stop', { jobId: h2.jobId });
    ok(hs.type === 'sfx' && ['canceling', 'stopped'].includes(hs.phase) && hs.stopped, 'Claude music_stop(효과음 jobId) → ' + hs.summary);
    const hd = await waitDone(C, h2.jobId, 15000);
    ok(hd && hd.phase === 'stopped' && !hd.error && sao.cancels.length === 2, 'music_job → 「멈춤」(실패 아님) · 엔진 취소 2번: ' + (hd && hd.summary));
    sao.hold = false;
    await win.click('[data-testid="music-sub-song"]');

    console.log('\n④ AI 연결 설정 창');
    await win.click('[data-testid="music-ai-open"]');
    await win.waitForSelector('[data-testid="music-ai-modal"]', { timeout: 5000 });
    await win.waitForFunction(() => /열림/.test((document.querySelector('[data-testid="music-ai-state"]') || {}).textContent || ''), null, { timeout: 5000 }).catch(() => {});
    ok(/앱 연결 통로: ✅ 열림/.test(await win.locator('[data-testid="music-ai-state"]').innerText()), '통로 열림');
    const seenTxt = await win.locator('[data-testid="music-ai-seen"]').innerText();
    ok(/Claude \(claude\)/.test(seenTxt) && /Codex \(codex\)/.test(seenTxt), '마지막 연결 = Claude·Codex: ' + seenTxt.replace(/\s+/g, ' ').slice(0, 120));
    ok(await win.locator('[data-testid="music-ai-copy-codex"]').count() === 1 && await win.locator('[data-testid="music-ai-copy-claude"]').count() === 1 && await win.locator('[data-testid="music-ai-copy-desktop"]').count() === 1, '복사용 설정 셋(Codex·Claude Code·Claude 데스크톱)');
    const pre = await win.locator('.mai pre').allInnerTexts();
    ok(pre[0].startsWith('[mcp_servers.priming-music]') && /music-mcp\.js', '--client', 'codex'/.test(pre[0]) && /^claude mcp add --env ELECTRON_RUN_AS_NODE=1 --scope user priming-music -- /.test(pre[1]), '설정 내용(실행 파일 · music-mcp.js · 출처 인자)');
    await win.click('[data-testid="music-ai-copy-codex"]');
    await sleep(300);
    const clip = await app.evaluate(({ clipboard }) => clipboard.readText());
    ok(clip === pre[0], '📋 복사 = 클립보드에 Codex 설정');
    const shot = (process.argv.find((x) => x.startsWith('--shot=')) || '').slice(7); if (shot) await win.screenshot({ path: shot });
    await win.click('[data-testid="music-ai-close"]');
    ok(await win.locator('[data-testid="ace-music-link"]').count() >= 3, 'ACE Music 링크 그대로(위·곡·아래)');
    await C.end(); await X.end();
    ok(errs.length === 0, '화면 오류 없음' + (errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''));
  } catch (e) {
    fail++; console.log('  ✗ 예외: ' + e.message);
  } finally {
    try { const w = await app.firstWindow(); if (chMade) await w.evaluate(async (n) => { await window.api.removePreset({ name: n }); }, CH); } catch (_) {}
    await app.close().catch(() => {});
  }
  console.log('\n⑤ 앱을 닫으면');
  ok(!fs.existsSync(TOKEN), '토큰 파일이 지워진다');
  const Z = relay(env, 'claude');
  await Z.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code' } });
  const zs = await Z.call('music_status');
  ok(zs.running === false && /꺼져 있습니다/.test(zs.summary), '「꺼져 있음」(앱을 켜지 않는다)');
  await Z.end();
  fake.server.close(); sao.server.close();
  try { fs.rmSync(path.join(os.homedir(), '.priming-maker', 'projects', path.basename(SCRIPT).replace(/\.md$/, '') + '.smproj.json'), { force: true }); } catch (_) {}
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {}
  console.log(`\n${pass}/${pass + fail} 통과`);
  process.exit(fail ? 1 : 0);
})();
