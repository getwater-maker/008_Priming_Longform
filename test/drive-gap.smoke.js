'use strict';
// node test/drive-gap.smoke.js — 💽 저장 드라이브(G:)가 끊겨도 다 구운 MP4 를 잃지 않는다 (v1.0.99 · 요청서 2026-12-23 「다 됐다고 볼 기준」) 실제 앱 E2E
//   ① 굽는 동안 끊겼다 돌아옴 → 다시 굽지 않고 저장 · 업로드 한 번
//   ② 끊긴 채 앱이 꺼짐 → 다시 켜면 보관본이 남아 있고, 돌아오면 저절로 옮겨 업로드는 한 번
//   ③ 기록 없는 반쪽 MP4 는 올리지 않고 묻지도 않고 다시 굽는다 · 저장 폴더에 .mp4 는 늘 온전한 것만
//   ④ 받은 편: 끊긴 동안 온 쪽지는 거절하지 않고 두었다가, 만드는 도중 끊겨도 이어서 처리됨으로
// 🛡 진짜 드라이브·유튜브를 건드리지 않는다 — 임시 폴더를 드라이브로 보게 하고(PM_DRIVE_MOUNT) 이름을 바꿔 끊김을 흉내 낸다 · 업로드 채널은 연결되지 않은 가짜 id.
const path = require('path'), fs = require('fs'), os = require('os');
const { execFileSync } = require('child_process');
const { _electron: electron } = require('playwright');
const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'drvgap-'));
const G = path.join(TMP, 'G'), OFF = path.join(TMP, 'G_off'), VREW = path.join(G, 'vrew'), UP = path.join(G, 'up'), PC = path.join(TMP, 'pc'), CHDIR = path.join(TMP, 'ch');
const HOME = path.join(TMP, 'home'), INBOX = path.join(HOME, 'inbox'), THUMBS = path.join(TMP, 'thumbs');
const TAG = 'dg' + process.pid, CH = '__테스트채널_삭제해도됨_' + TAG, FAKE_YT = 'UC__priming_test_not_connected__';
const ENV = { ...process.env, PM_UI_SMOKE: '1', PM_DRIVE_MOUNT: G, PM_MP4_PARK: PC, PM_MP4_SWEEP_MS: '1500', PM_INBOX_HOME: HOME, PM_INBOX_THUMBS: THUMBS, PM_INBOX_DRY: '1' };
const PRESETS = path.join(os.homedir(), '.flow-app', 'tts-presets.json');
let n = 0, bad = 0;
const ok = (c, m) => { n++; if (!c) bad++; console.log(`  ${c ? '✓' : '✗'} ${m}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms, step = 150) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch (_) {} await sleep(step); } return null; };
const mv = async (a, b) => { const e = await until(() => { fs.renameSync(a, b); return true; }, 15000, 60); if (!e) throw new Error('폴더 이름을 못 바꿨다 ' + a); };
const cut = () => mv(G, OFF), back = () => mv(OFF, G);
const w = (p, t) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); return p; };
const walk = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)])) : []);
const mp4s = () => walk(UP).filter((f) => /\.mp4$/i.test(f));
const jobs = () => (fs.existsSync(path.join(PC, 'mp4-대기')) ? fs.readdirSync(path.join(PC, 'mp4-대기')) : []);
const jsons = (d) => { try { return fs.readdirSync(d).filter((x) => /\.json$/.test(x)); } catch (_) { return []; } };
const names = [];
const FF = require('../core/media-utils').getFfmpegPath();
const whole = (f) => { try { execFileSync(FF, ['-v', 'error', '-xerror', '-i', f, '-f', 'null', '-']); return true; } catch (_) { return false; } };

(async () => {
  fs.mkdirSync(VREW, { recursive: true }); fs.mkdirSync(UP); fs.mkdirSync(INBOX, { recursive: true });
  const img = path.join(TMP, 'red.png');
  execFileSync(FF, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0xaa2020:s=1920x1080', '-frames:v', '1', img]);
  const script = (name) => { names.push(name); return w(path.join(CHDIR, '2026_12', name + '.md'), ['# 끊김 시험', '', '## 도입부', '### 〔첫 장면〕', '> 🖼️ 이미지: a red room', '첫째 문장입니다. 둘째 문장입니다.', '', '### 〔둘째〕', '> 🖼️ 이미지: a blue room', '셋째 문장입니다.', ''].join('\n')); };
  const N1 = `[끊${TAG}_1223] 끊김 시험`, MD = script(N1);
  const before = fs.readFileSync(PRESETS, 'utf8');
  let app = null, win = null;
  const launch = async () => {
    app = await electron.launch({ args: [ROOT], env: ENV }); win = await app.firstWindow();
    await win.waitForSelector('h1', { timeout: 30000 });
    await app.evaluate(({ dialog, shell }) => { shell.openPath = async () => ''; global.__asked = 0; dialog.showMessageBox = async () => { global.__asked++; return { response: 0, checkboxChecked: false }; }; });
  };
  const logText = () => win.evaluate(() => (document.querySelector('#log') || {}).textContent || '');
  const count = async (re) => ((await logText()).match(re) || []).length;
  const gate = () => count(/✗ 유튜브 업로드 — 이 채널이 이 PC 에서 연결되지 않았습니다/g);
  const baked = () => count(/🎬 [^\n]{0,80}MP4 (?:굽|렌더|만들)/g);
  const open = async () => {
    await app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, MD);
    return win.evaluate(async (name) => { const r = await window.api.openScript({ presetName: name }); return r && r.outRoot; }, CH);
  };
  const make = () => win.evaluate(async (name) => {
    window.__r = null;
    window.api.makeAll({ presetName: name, uploadAfter: 'on', dry: true, engine: 'comfy::dummy.json', videoEngine: 'none', styleId: null, captionMaxChars: 20, aiNotice: false, outTarget: 'mp4', outMode: 'full', openVrew: false }).then(() => { window.__r = 'ok'; }, (e) => { window.__r = 'ERR ' + e.message; });
  }, CH);
  const result = (ms) => until(() => win.evaluate(() => window.__r), ms);
  const watch = () => win.evaluate(() => { window.__ph = ''; if (!window.__w) { window.__w = 1; window.api.onMp4Progress((d) => { window.__ph = d.phase; }); } });
  const inPhase = (re, ms = 60000) => until(async () => re.test(await win.evaluate(() => window.__ph)), ms, 40);
  const band = () => win.evaluate(() => (document.querySelector('[data-testid="drive-wait"]') || {}).textContent || '');
  try {
    await launch();
    await win.evaluate(async ({ name, vrew, up, ch, yt }) => { try { await window.api.addPreset({ name }); } catch (_) {} await window.api.savePreset({ name, patch: { outputFolder: vrew, outLong: vrew, outUpload: up, scriptFolder: ch, ytAuto: true, ytChannelId: yt } }); }, { name: CH, vrew: VREW, up: UP, ch: CHDIR, yt: FAKE_YT });
    const root = await open();
    if (!String(root).startsWith(G)) throw new Error('출력 폴더가 임시 폴더가 아니라 멈춥니다: ' + root);
    await app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, img);
    for (const g of [1, 2]) await win.evaluate((gn) => window.api.attachAsset({ shortsNum: 1, groupNum: gn }), g);

    console.log('[①] 굽는 동안 끊겼다 돌아옴');
    await watch(); await make();
    ok(await inPhase(/video|audio|sub|concat|mux|prep|cut/), '굽기 시작 (' + await win.evaluate(() => window.__ph) + ')');
    await cut();
    ok(!!(await until(async () => /안 보여 기다리는 중/.test(await band()), 60000)), '화면에 「드라이브가 안 보여 기다리는 중」이 보인다 — ' + (await band()).slice(0, 90));
    ok(jobs().length === 1 && fs.statSync(path.join(PC, 'mp4-대기', jobs()[0], 'final.mp4')).size > 0, '기다리는 동안 다 구운 MP4 는 이 PC 에 있다');
    ok(!fs.existsSync(G), '끊긴 동안 엉뚱한 자리에 새 폴더를 만들지 않는다');
    await back();
    const r1 = await result(60000); await sleep(1500);
    ok(r1 === 'ok' && mp4s().length === 1 && whole(mp4s()[0]), `돌아오면 저절로 저장되고 제작이 성공으로 끝난다 (${r1})`);
    ok(jobs().length === 0 && !walk(UP).some((f) => f.endsWith('.priming-part')), '저장을 확인한 뒤에야 보관본을 지운다 · 임시 파일 없음');
    ok(await gate() === 1, '업로드 관문에 한 번 (' + await gate() + ')');
    ok(await until(async () => !(await band()), 5000), '띠가 사라진다');

    console.log('[③] 기록 없는 반쪽 MP4');
    const F = mp4s()[0], full = fs.readFileSync(F);
    fs.writeFileSync(F, full.subarray(0, Math.floor(full.length * 0.6)));   // 옛 판이 복사하다 끊긴 모양
    fs.rmSync(path.join(root, '.priming-build'), { recursive: true, force: true }); fs.rmSync(path.join(PC, 'mp4-ok.json'), { force: true });
    await watch(); await make(); const r3 = await result(90000); await sleep(1200);
    ok(r3 === 'ok' && whole(F) && /있는 MP4 가 온전하지 않습니다/.test(await logText()), `반쪽을 알아보고 다시 굽는다 (${r3})`);
    ok(await app.evaluate(() => global.__asked) === 0, '「이미 있습니다 — 건너뛸까요」를 묻지 않는다(기본값이 건너뛰기라 반쪽이 올라간다)');

    console.log('[②] 끊긴 채 앱이 꺼짐 → 다시 켜기');
    fs.rmSync(F); fs.rmSync(path.join(root, '.priming-build'), { recursive: true, force: true });
    await watch(); await make(); await inPhase(/video|audio|sub|concat|mux|prep|cut/); await cut(); const tOff = Date.now();
    ok(!!(await until(() => jobs().length === 1 && fs.existsSync(path.join(PC, 'mp4-대기', jobs()[0], 'final.mp4')), 60000)), '끊긴 동안 다 구워 이 PC 에 보관');
    const pid = app.process().pid; try { execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch (_) {} app = null; await sleep(800);
    ok(jobs().length === 1, '앱이 갑자기 꺼져도 보관본이 남는다');
    await launch();
    ok(!!(await until(async () => /다 구운 MP4 1개/.test(await band()), 15000)), '다시 켜면 보관 중임을 알린다 — ' + await band());
    await sleep(Math.max(3500, 31500 - (Date.now() - tOff))); ok(jobs().length === 1 && !fs.existsSync(G), `아직 끊겨 있으면 그대로 둔다(끊긴 지 ${Math.round((Date.now() - tOff) / 1000)}초)`);
    await back();
    ok(!!(await until(() => mp4s().length === 1, 20000)) && whole(mp4s()[0]), '돌아오면 누르지 않아도 옮긴다');
    ok(!!(await until(() => jobs().length === 0, 15000)), '업로드까지 넘긴 뒤 보관 기록을 지운다');
    await sleep(3500);
    ok(await gate() === 1, '업로드는 한 번만 (' + await gate() + ')');
    ok(/보관해 둔 MP4 를 저장 폴더로 옮겼습니다\(다시 굽지 않음\)/.test(await logText()), '다시 굽지 않았다');

    console.log('[④] 받은 편');
    await win.evaluate(async (name) => window.api.savePreset({ name, patch: { ytAuto: false, ytChannelId: '' } }), CH);
    w(path.join(HOME, 'auto-make.json'), JSON.stringify({ paused: false, allowChannels: [CH] }));
    const ep = (code) => {
      const name = `[끊${TAG}_${code}] 받은 편`, sp = script(name);
      const pk = w(path.join(CHDIR, '패키징', '2026_12', name + '.md'), '# p\n\n## 제목\n좋은 제목\n\n## 썸네일 문구 A\n| 줄 | 색 |\n|---|---|\n| 첫 줄 | 흰색 |\n\n## 설명글\n```\n설명입니다\n```\n\n## 태그\n```\n가, 나\n```\n\n## 고정댓글\n```\n댓글\n```\n');
      const th = w(path.join(THUMBS, `[끊${TAG}_${code}] 썸네일_A.png`), 'png'), f = path.join(INBOX, code + '.json');
      w(f + '.tmp', JSON.stringify({ ver: 1, kind: 'render', script: sp, packaging: pk, thumbnails: [th], key: `끊${TAG}_${code}`, publishAt: '2027-01-05 19:00', from: 'E2E', at: '2026-12-23 10:0' + (code % 10) })); fs.renameSync(f + '.tmp', f);
    };
    const rej = () => jsons(path.join(INBOX, '거절')), done = () => jsons(path.join(INBOX, '처리됨'));
    await cut(); await app.close(); app = null; ep(1224); await launch();
    await sleep(9000);
    ok(jsons(INBOX).length === 1 && !rej().length, '끊긴 동안 온 쪽지는 그대로 둔다(거절하지 않음)');
    ok(/기다립니다/.test(await logText()) && !!(JSON.parse(fs.readFileSync(path.join(HOME, 'progress.json'), 'utf8')).drive || {}).inboxWait, '기다리는 중을 로그·progress.json 에 알린다');
    await back();
    ok(!!(await until(() => done().length === 1, 60000)) && !rej().length, '돌아오면 만들어 처리됨으로');
    // 만드는 도중 — 음성이 처음 써지는 순간 끊는다
    ep(1225); const R2 = `[끊${TAG}_1225] 받은 편`;
    await until(() => walk(path.join(VREW, R2)).some((f) => /tts-1/.test(f)), 40000, 15); await cut(); await sleep(4000);
    ok(!rej().length && done().length === 1, '만드는 도중 끊겨도 거절로 가지 않는다');
    await back();
    ok(!!(await until(() => done().length === 2, 60000)) && !rej().length && walk(path.join(VREW, R2)).some((f) => /\.vrew$/.test(f)), '돌아오면 이어서 만들어 처리됨으로');
  } catch (e) { bad++; console.log('  ✗ 예외: ' + e.message); try { console.log((await logText()).slice(-1500)); } catch (_) {} }
  finally {
    try { if (fs.existsSync(OFF) && !fs.existsSync(G)) await back(); } catch (_) {}
    try { if (!app) await launch(); await win.evaluate((name) => window.api.removePreset({ name }), CH); } catch (_) {}
    try { if (app) await app.close(); } catch (_) {}
    for (const nm of names) { try { fs.rmSync(path.join(os.homedir(), '.priming-maker', 'projects', nm.replace(/[\\/:*?"<>|]/g, '_') + '.smproj.json'), { force: true }); } catch (_) {} }
    const strip = (t) => JSON.stringify(JSON.parse(t));
    ok(strip(fs.readFileSync(PRESETS, 'utf8')) === strip(before), '채널 목록 파일은 시험 전과 같다');
    try { fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch (_) {}
    console.log(`\n${bad ? '❌' : '✅'} 드라이브 끊김 E2E ${n - bad}/${n}`); process.exit(bad ? 1 : 0);
  }
})();
