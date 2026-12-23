'use strict';
/**
 * 🎙 VoxCPM2 — 실제 앱 E2E (v1.0.97)
 *   node test/voxcpm-ui.smoke.js          ① 모델이 없는 PC(아내 PC) = 탭은 보이고 「이 PC 에서는 쓸 수 없습니다」 · 카드 없음
 *                                         ② 가짜 서버로 고르기 → 미리듣기 → 열린 대본에 적용 → 음성 만들기 → 확인까지(GPU·서버 불필요)
 *   node test/voxcpm-ui.smoke.js --real   ③ 진짜 모델 · 목소리 「02_저음 2단계」 · 10문장 · 받아쓰기 확인(GPU 약 7GB · 3~8분) — 앱이 제작 중이 아닐 때만
 * ⚠ 로이 채널은 바꾸지 않는다(임시 채널 · 대본 목소리로만 고른다 — 채널 파일 전후 비교) · renderer/dist 를 읽는다(화면을 고쳤으면 먼저 빌드).
 */
const path = require('path'), fs = require('fs'), os = require('os'), http = require('http');
const { _electron: electron } = require('playwright');
const menu = require('./_menu');
const ROOT = path.join(__dirname, '..');
const REAL = process.argv.includes('--real');
const TAG = `__복스테스트_${process.pid}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'voxui-'));
const MD = path.join(TMP, `${TAG}.md`);
const SNAP = path.join(os.homedir(), '.priming-maker', 'projects', `${TAG}.smproj.json`);
const CH = '__테스트채널_삭제해도됨_복스_' + process.pid;
const PRESETS = path.join(os.homedir(), '.flow-app', 'tts-presets.json');
const SAMPLES = path.join(os.homedir(), '.priming-maker', 'tts-samples', 'voxcpm');
const VOICE = REAL ? '02_저음 2단계' : `시험목소리_${process.pid}`;
const LINES = ['1388년 정월, 그는 권세가들을 앞장서 벌했습니다.', '사람들은 가게 문을 닫고 거리로 나왔습니다.', '1388년 6월 초, 개경의 성문 밖에 군대가 다시 나타납니다.', '그의 집안은 철원을 본관으로 하는 동주 최씨였습니다.',
  '아버지는 황금 보기를 돌같이 하라고 일렀습니다.', '최영은 그 한 줄을 평생 들고 갔습니다.', '차가운 바람이 성벽을 넘어왔습니다.', '하지만 누구도 먼저 입을 열지 않았습니다.', '그날 밤, 큰 눈이 내렸습니다.', '1376년 홍산 싸움 때 그의 나이는 예순하나였습니다.'];
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log(`  ✓ ${m}`); } else { fail++; console.log(`  ✗ ${m}`); } };

function wav(sec) { const r = 48000, a = Math.round(r * 0.7), n = Math.round(r * sec) + a, b = Buffer.alloc(n * 2); for (let i = a; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / r * 1200) * 9000), i * 2); return require('../core/audio-normalize').pcmToWav(b, r); }
function fakeServer() {
  const st = { tts: 0 };
  const s = http.createServer((q, r) => { if (Date.now() < (st.down || 0)) { q.socket.destroy(); return; } if (q.url === '/release') st.down = Date.now() + 1200;   // 진짜 서버처럼 내린 뒤엔 잠깐 끊긴다
    const c = []; q.on('data', (x) => c.push(x)); q.on('end', () => {
    if (q.url === '/tts') { st.tts++; const p = JSON.parse(Buffer.concat(c)); st.last = p; r.writeHead(200, { 'Content-Type': 'audio/wav', 'X-Steps': '20', Connection: 'close' }); return r.end(wav(0.5 + p.text.length * 0.05)); }
    r.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' }); r.end(JSON.stringify(q.url === '/release' ? { released: true } : { ok: true, app: 'priming-voxcpm', state: 'ready', phase: '준비됨' }));
  }); });
  return new Promise((res) => s.listen(0, '127.0.0.1', () => res({ st, port: s.address().port, close: () => s.close() })));
}
async function open(env) {
  const app = await electron.launch({ args: [ROOT], env: { ...process.env, PM_UI_SMOKE: '1', ...env } });
  const win = await app.firstWindow(); const errs = [];
  win.on('pageerror', (e) => errs.push(String(e)));
  await win.waitForSelector('h1', { timeout: 20000 });
  return { app, win, errs };
}
const dlg = async (win) => { await menu(win, 'voice'); await win.locator('[data-testid="tts-engine-btn"]').click(); await win.locator('[data-testid="tts-eng-card"]').waitFor({ timeout: 8000 }); };

(async () => {
  const presetsBefore = fs.existsSync(PRESETS) ? fs.readFileSync(PRESETS, 'utf8') : null;
  const idxFile = path.join(SAMPLES, 'index.json'); const idxBefore = fs.existsSync(idxFile) ? fs.readFileSync(idxFile) : null; const filesBefore = new Set(fs.existsSync(SAMPLES) ? fs.readdirSync(SAMPLES) : []);
  let cur = null, srv = null, made = false; const logs = [];
  try {
    if (!REAL) {
      console.log('① 모델이 없는 PC');
      cur = await open({});
      await dlg(cur.win);
      const tab = cur.win.locator('[data-testid="tts-tab-voxcpm"]');
      ok(await tab.count() === 1 && /이 PC 에서는/.test(await tab.getAttribute('title')), '탭이 보이고 까닭이 적혀 있다');
      await tab.click(); await cur.win.waitForTimeout(400);
      ok(/이 PC 에서는 .*쓸 수 없/.test(await cur.win.locator('[data-testid="tts-unavailable"]').innerText()), '「이 PC 에서는 쓸 수 없습니다」');
      ok(await cur.win.locator('[data-testid="tts-voice-grid"] .vc').count() === 0, '고를 카드가 없다');
      ok(cur.errs.length === 0, `화면 오류 0건 ${cur.errs.join('|')}`);
      await cur.app.close(); cur = null;
      srv = await fakeServer();
      fs.mkdirSync(path.join(TMP, 'ref')); fs.writeFileSync(path.join(TMP, 'ref', VOICE + '.wav'), wav(2)); fs.writeFileSync(path.join(TMP, 'ref', VOICE + '.txt'), '참조 글입니다.');
    }
    console.log(REAL ? '③ 진짜 모델' : '② 가짜 서버');
    fs.writeFileSync(MD, ['# 복스 시험', '', '## 도입부', '### 〔첫 장면〕', '> 🖼️ 이미지: a red room', LINES.join(' '), ''].join('\n'), 'utf8');
    cur = await open(REAL ? { PM_VOXCPM_REAL: '1' } : { PM_VOXCPM_PORT: String(srv.port), PRIMING_REF_DIR: path.join(TMP, 'ref') });
    const { app, win } = cur;
    await win.exposeFunction('__log', (m) => { const t = typeof m === 'string' ? m : JSON.stringify(m); logs.push(t); if (REAL && /VoxCPM|받아쓰기|의심|✓|✗|⚠|샘플/.test(t)) console.log('     · ' + t.slice(0, 200)); });
    await win.evaluate(() => { if (window.api.onLog) window.api.onLog((m) => window.__log(m)); });
    await win.evaluate(async ({ name, dir }) => { await window.api.addPreset({ name }); await window.api.savePreset({ name, patch: { outputFolder: dir, outLong: dir, scriptFolder: dir, voiceCloneRefAudio: 'srv:딴목소리', seed: 11, language: 'ko' } }); }, { name: CH, dir: TMP });
    made = true;
    await win.reload(); await win.waitForSelector('h1', { timeout: 20000 });
    await win.evaluate(() => { if (window.api.onLog) window.api.onLog((m) => window.__log(m)); });
    await win.waitForFunction((n) => [...document.querySelectorAll('select option')].some((o) => o.value === n), CH, { timeout: 8000 });
    await win.selectOption('select[title^="채널(프리셋) — 고르면"]', CH); await win.waitForTimeout(500);
    if (!REAL) {
      await app.evaluate(({ ipcMain }, v) => { ipcMain.removeHandler('tts-omni-voices'); ipcMain.handle('tts-omni-voices', () => ({ ok: true, used: {}, voices: [{ id: 'srv:' + v, name: v, desc: '', lang: 'ko', channels: [] }] })); }, VOICE);
      await app.evaluate((_e, a) => { const P = process.getBuiltinModule('module').createRequire(a.p)(a.p); P._voxVerifyHooks.transcribe = async (f) => a.l[Number(/(\d+)\.\w+$/.exec(f)[1]) - 1] || ''; }, { p: path.join(ROOT, 'core', 'pipeline.js'), l: LINES });
    }
    await app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, MD);
    await menu(win, 'home');
    await win.click('.hgroup:has(.glabel:has-text("대본")) button:has-text("열기")');
    await win.waitForSelector('.sent.clip', { timeout: 20000 });

    await dlg(win);
    await win.locator('[data-testid="tts-tab-voxcpm"]').click(); await win.waitForTimeout(REAL ? 2500 : 500);
    ok(/무료/.test(await win.locator('[data-testid="tts-price"]').innerText()), '요금 = 무료');
    await win.locator('[data-testid="tts-voice-q"]').fill(VOICE); await win.waitForTimeout(300);
    const card = win.locator('[data-testid="tts-voice-grid"] > *', { hasText: VOICE }).first();
    ok(await card.count() === 1, `「${VOICE}」 카드가 있다`);
    // 🔈 미리듣기 — 참조음성 원본이 아니라 VoxCPM2 로 읽은 소리
    let t0 = Date.now(); await card.locator('button', { hasText: '🔈' }).first().click();
    await win.waitForFunction((s) => { const el = document.querySelector('[data-testid="tts-eng-card"]'); return el && /샘플을 만들어 저장|❌/.test(el.innerText); }, null, { timeout: REAL ? 900000 : 15000 }).catch(() => {});
    { const t = await win.locator('[data-testid="tts-eng-card"]').innerText(); const m = /(🔈 샘플을 만들어 저장[^\n]*|❌[^\n]*)/.exec(t); ok(!!m && !/❌/.test(m[1]), `미리듣기 — ${m ? m[1] : '답이 없음'} (${((Date.now() - t0) / 1000).toFixed(1)}초)`); }
    await card.click(); await win.waitForTimeout(200);
    await win.locator('[data-testid="tts-eng-save"]').click();
    await win.waitForFunction(() => !document.querySelector('[data-testid="tts-eng-card"]'), null, { timeout: 15000 });
    const q = await win.evaluate(() => window.api.listQueue()); const tv = q.queue.longform.items[0].ttsVoice;
    ok(tv && tv.voiceEngine.id === 'voxcpm' && tv.ref === 'srv:' + VOICE, '이 대본 목소리 = VoxCPM2 · 고른 목소리');
    t0 = Date.now();
    const r = await win.evaluate(async (c) => { try { return { dto: await window.api.ttsBuild({ presetName: c, speed: 1.15 }) }; } catch (e) { return { err: String(e.message || e) }; } }, CH);
    const ss = r.dto && r.dto.projects ? r.dto.projects[0].cuts.flatMap((c) => c.sentences) : [];
    ok(ss.length === LINES.length && ss.every((s) => s.audio), `${LINES.length}문장 음성이 모두 있다 — ${((Date.now() - t0) / 1000).toFixed(1)}초 ${r.err || (r.dto && r.dto.error) || ''}`);
    let sn = [];   // 작업본은 조금 뒤에 모아서 쓴다
    for (let i = 0; i < 20; i++) { try { sn = Object.values(JSON.parse(fs.readFileSync(SNAP, 'utf8')).projects[0]).filter(Array.isArray).flat().flatMap((g) => (g && g.sentences) || (g && g.bc ? [g] : [])); } catch (_) {} if (sn.length === LINES.length && sn.every((x) => x.bc && !x.bc.pending)) break; await win.waitForTimeout(500); }
    ok(sn.length === LINES.length && sn.every((x) => x.bc && x.bc.engine === 'voxcpm' && !x.bc.pending), `모든 문장이 받아쓰기 확인을 거쳤다 (${sn.filter((x) => x.bc && x.bc.ok).length}/${sn.length} 통과)`);
    if (!REAL) { ok(srv.st.last.refText === '참조 글입니다.' && srv.st.tts === LINES.length + 1, `서버 요청 = 미리듣기 1 + 문장 ${LINES.length} (${srv.st.tts})`); }
    else { fs.mkdirSync(path.join(ROOT, 'output', 'voxcpm-real'), { recursive: true }); for (const f of fs.readdirSync(TMP, { recursive: true })) if (/tts-1[\\/][^\\/]+\.(wav|mp3)$/.test(String(f))) fs.copyFileSync(path.join(TMP, String(f)), path.join(ROOT, 'output', 'voxcpm-real', path.basename(String(f)))); console.log('     소리 사본: output/voxcpm-real/'); }
    ok(cur.errs.length === 0, `화면 오류 0건 ${cur.errs.join('|')}`);
  } catch (e) { fail++; console.log('  ✗ 예외: ' + String((e && e.stack) || e).split('\n').slice(0, 4).join(' / ')); if (!REAL) console.log(logs.slice(-15).join('\n')); } finally {
    if (cur) { if (made) { try { await cur.win.evaluate(async (n) => { try { await window.api.removePreset({ name: n }); } catch (_) {} }, CH); } catch (_) {} } try { await cur.app.close(); } catch (_) {} }
    if (srv) srv.close();
    if (!REAL && fs.existsSync(SAMPLES)) { for (const f of fs.readdirSync(SAMPLES)) if (!filesBefore.has(f)) fs.rmSync(path.join(SAMPLES, f), { force: true }); if (idxBefore) fs.writeFileSync(idxFile, idxBefore); else if (!fs.readdirSync(SAMPLES).length) fs.rmdirSync(SAMPLES); }
    fs.rmSync(SNAP, { force: true }); try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {}
    ok((fs.existsSync(PRESETS) ? fs.readFileSync(PRESETS, 'utf8') : null) === presetsBefore, '로이 채널 설정(tts-presets.json) 전후 동일');
    console.log(`\n${fail ? '❌' : '✅'} VoxCPM2 E2E ${pass}/${pass + fail}`); process.exit(fail ? 1 : 0);
  }
})();
