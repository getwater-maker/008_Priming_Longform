'use strict';
/**
 * node test/sfx-place.smoke.js — 🔊 효과음 영상 배치(음악 탭 6단계 · v1.0.89) 앱 E2E
 *   ① 대본 `> 🔊 효과음:` 줄 → ⚡ 만들기(무음 · 음성만)가 효과음 엔진으로 만들고 다음 문장 시작에 ➕ 오디오 삽입(sfx)으로 넣는다
 *   ② .vrew — 효과음 트랙은 페이드 없이 1회 · 옆 파일 `.vrew.fx.json` 의 sfx 로 알린다 → 렌더러 타임라인에서 그 문장 시작 시각
 *   ③ 다시 만들기 — 같은 줄이면 다시 만들지도 다시 넣지도 않는다 · 줄을 지우면 자동 삽입을 뺀다
 *   ④ 🔊 효과음 패널 — 🎵 음악 탭에서 만든 효과음도 보이고 · 넣으면 효과음(1회 · 음량 50)
 * 안전: PM_UI_SMOKE · PM_MUSIC_HOME(임시) · 가짜 효과음 엔진(PM_SFX_PORT — 로이 PC 의 진짜 엔진을 건드리지 않는다) · 임시 채널·출력 폴더
 */
const { _electron: electron } = require('playwright');
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const VR = require('../core/vrew-render');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-sfx-place-e2e-'));
const MHOME = path.join(TMP, 'music');
const CH = '__테스트채널_삭제해도됨_효과음배치';
const SCRIPT = path.join(TMP, '[테스트_0000] 효과음 배치 점검.md');
const LINE = '> 🔊 효과음: wooden door creaking open | 1.5초 | 음량 70';
const body = (withLine) => ['# 효과음 배치 점검', '', '## 1. 도입', '', '> 🖼️ 이미지: a quiet old house at night.', '',
  '조선의 밤은 길고 조용했습니다.', ...(withLine ? [LINE] : []), '그때 대문이 천천히 열렸습니다.', '', '마당에는 아무도 없었습니다.', ''].join('\n');
fs.writeFileSync(SCRIPT, body(true), 'utf8');
// 작업본(대본 파일 이름이 열쇠 · ~/.priming-maker/projects)은 시험 대본 이름 것만 앞뒤로 치운다 — 앞 실행의 삽입이 되살아나면 판정이 흔들린다
const SNAP = path.join(os.homedir(), '.priming-maker', 'projects', path.basename(SCRIPT).replace(/\.md$/, '') + '.smproj.json');
const dropSnap = () => { try { fs.rmSync(SNAP, { force: true }); } catch (_) {} };
dropSnap();

function fakeSao(wav) {
  const S = { jobs: new Map(), n: 0, posts: [] };
  const send = (res, code, b, type = 'application/json') => { res.writeHead(code, { 'Content-Type': type }); res.end(type === 'application/json' ? JSON.stringify(b) : b); };
  S.server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'); let b = '';
    req.on('data', (d) => { b += d; });
    req.on('end', () => {
      const p = u.pathname;
      if (p === '/health') return send(res, 200, { ok: true, state: 'ready', queue: 0, attribution: 'Powered by Stability AI' });
      if (p === '/v1/sfx' && req.method === 'POST') { const j = JSON.parse(b || '{}'); S.posts.push(j); const id = (++S.n).toString(16).padStart(12, '0'); S.jobs.set(id, { b: j, step: 0 }); return send(res, 202, { id, status: 'queued', position: 1, params: { seed: 11 } }); }
      const m = /^\/v1\/jobs\/([0-9a-f]{12})$/.exec(p);
      if (m) { const j = S.jobs.get(m[1]); if (!j) return send(res, 404, { error: '없음' }); j.step++; const done = j.step >= 2;
        return send(res, 200, { id: m[1], status: done ? 'done' : 'running', files: done ? [{ url: `/files/20261217/e2e_${m[1]}_0.wav`, seconds: j.b.seconds, seed: 11 }] : [] }); }
      if (/^\/files\/\d{8}\/.+\.wav$/.test(p)) return send(res, 200, wav, 'audio/wav');
      send(res, 404, {});
    });
  });
  return new Promise((r) => S.server.listen(0, '127.0.0.1', () => { S.port = S.server.address().port; r(S); }));
}

(async () => {
  const wav = path.join(TMP, 'creak.wav');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'anoisesrc=d=1.5:c=pink:a=0.4', '-ac', '2', '-ar', '44100', wav]);
  const sao = await fakeSao(fs.readFileSync(wav));
  const env = { ...process.env, PM_UI_SMOKE: '1', PM_MUSIC_HOME: MHOME, PM_SFX_PORT: String(sao.port) };
  const app = await electron.launch({ args: [ROOT], env });
  const errs = []; let chMade = false;
  try {
    const win = await app.firstWindow();
    win.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    await win.waitForSelector('h1', { timeout: 30000 });
    await win.evaluate(async (pre) => { for (const p of ((await window.api.listPresets()) || [])) if (p.name.indexOf(pre) === 0) await window.api.removePreset({ name: p.name }); }, CH);
    chMade = await win.evaluate(async ({ name, dir }) => { await window.api.addPreset({ name }); await window.api.savePreset({ name, patch: { outputFolder: dir, outLong: dir, scriptFolder: dir } }); return true; }, { name: CH, dir: TMP }).catch(() => false);
    ok(chMade, '임시 채널');
    await app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, SCRIPT);
    const op = await win.evaluate(async (name) => { const r = await window.api.openScript({ presetName: name }); return r && r.dto ? r.dto.projects[0].cuts.flatMap((c) => c.sentences).map((s) => s.text) : null; }, CH);
    ok(Array.isArray(op) && op.length === 3 && !op.some((t) => /door|효과음/.test(t)), '대본 열기 — 낭독 문장 3개(🔊 줄은 낭독 아님): ' + JSON.stringify(op));
    const make = () => win.evaluate(async (name) => { try { await window.api.makeAll({ presetName: name, dry: true, engine: 'comfy::dummy.json', videoEngine: 'none', styleId: null, captionMaxChars: 7, aiNotice: false, outMode: 'audio', openVrew: false }); return 'ok'; } catch (e) { return 'ERR: ' + e.message; } }, CH);
    const ovs = () => win.evaluate(async () => { const q = await window.api.listQueue(); return (q.dto.projects[0].overlays || []); });
    const logText = () => win.evaluate(() => (document.querySelector('#log') || {}).textContent || '');

    console.log('\n① 만들기 → 자동 생성·배치');
    let t0 = Date.now(); const r1 = await make();
    console.log(`    (만들기 ${((Date.now() - t0) / 1000).toFixed(1)}초)`);
    ok(r1 === 'ok', '만들기(무음 · 음성만) 끝까지: ' + r1);
    ok(sao.posts.length === 1 && sao.posts[0].prompt === 'wooden door creaking open' && sao.posts[0].seconds === 1.5 && sao.posts[0].variants === 1, '효과음 엔진에 한 번 요청(지시문·1.5초·1개): ' + JSON.stringify(sao.posts[0]));
    let L = await ovs(); const a = L.filter((o) => o.sfx);
    ok(a.length === 1 && a[0].sfxKey && a[0].kind === 'audio' && a[0].once && a[0].volume === 70, '자동 삽입 1개 — sfx · 1회 · 음량 70: ' + JSON.stringify(a.map((o) => ({ k: o.sfxKey, v: o.volume, once: o.once }))));
    ok(a[0] && a[0].from === 2 && !(a[0].sc > 0), '자리 = 둘째 문장(「그때 대문이…」) 시작: from=' + (a[0] && a[0].from));
    ok(a[0] && fs.existsSync(a[0].file) && a[0].file.startsWith(TMP) && /[\\/]overlays[\\/]/.test(a[0].file), '파일은 작업 폴더 media-1/overlays 로 복사');
    const lg = await logText();
    ok(/효과음 자동 배치 — 새로 1개/.test(lg) && /Powered by Stability AI/.test(lg), '로그 — 자동 배치 1개 · Powered by Stability AI');

    console.log('\n② .vrew · 옆 파일 · 렌더러 타임라인');
    const outDir = path.join(TMP, path.basename(SCRIPT).replace(/\.md$/, ''));
    const vrew = fs.readdirSync(outDir).filter((f) => /\.vrew$/i.test(f)).map((f) => path.join(outDir, f))[0];
    ok(!!vrew, '.vrew 만들어짐');
    const fx = vrew && fs.existsSync(vrew + '.fx.json') ? JSON.parse(fs.readFileSync(vrew + '.fx.json', 'utf8')) : null;
    ok(fx && Array.isArray(fx.sfx) && fx.sfx.length === 1, '옆 파일 .vrew.fx.json 에 효과음 트랙 1개: ' + JSON.stringify(fx));
    if (vrew && fx) {
      const W = fs.mkdtempSync(path.join(TMP, 'rd-'));
      const { project, mediaDir } = VR.loadVrew(vrew, W);
      const tr = project.props.tracks[fx.sfx[0]];
      ok(tr && tr.type === 'bgm' && tr.loop === false && tr.fade && tr.fade.in === false && tr.fade.out === false && Math.abs(tr.volume - 0.7) < 1e-9, '.vrew 효과음 트랙 — 페이드 없이 · 1회 · 음량 0.7');
      const tl = VR.fxAudio(VR.buildTimeline(project, mediaDir), fx);
      const it = (tl.inserts || []).find((x) => x.tid === fx.sfx[0]);
      const s1 = (await win.evaluate(async () => (await window.api.listQueue()).dto.projects[0].cuts[0].sentences[0].dur)) || 0;
      ok(it && it.sfx && Math.abs(it.t0 - s1) < 0.15 && it.dur > 1.4, `렌더러 타임라인 — 효과음 시작 ${it && it.t0.toFixed(2)}초 = 첫 문장 길이 ${(+s1).toFixed(2)}초 · 소리 ${it && it.dur && it.dur.toFixed(2)}초`);
      ok(it && /afade=t=in:d=0\.01/.test(VR.mixArgs(tl).join(' ')), 'MP4 섞기 — 효과음은 짧은 페이드');
    }

    console.log('\n③ 다시 만들기 — 같은 줄 · 줄 지우기');
    const r2 = await make();
    L = await ovs();
    ok(r2 === 'ok' && sao.posts.length === 1 && L.filter((o) => o.sfx).length === 1, '같은 줄로 다시 만들기 = 다시 만들지도(요청 1번 그대로) 다시 넣지도 않는다');
    fs.writeFileSync(SCRIPT, body(false), 'utf8');
    await sleep(3500);   // 밖에서 고친 .md 를 앱이 다시 읽을 시간(1.5초 감시)
    const r3 = await make();
    L = await ovs();
    ok(r3 === 'ok' && L.filter((o) => o.sfx).length === 0, '줄을 지우고 만들기 = 자동 효과음을 뺀다: ' + L.length);
    ok(/줄이 없어 자동 효과음 1개를 뺐습니다/.test(await logText()), '로그 — 뺀 개수');

    console.log('\n④ 🔊 효과음 패널 — 만든 효과음 · 넣기');
    const ls = await win.evaluate(() => window.api.libSearch({ lib: 'sfx', query: 'door', refresh: true }));
    ok(ls && ls.ok && ls.items.length === 1 && ls.items[0].made && /door creaking/.test(ls.items[0].rel), '효과음 폴더가 없어도 🎵 만든 효과음이 보인다(지시문으로 찾기): ' + JSON.stringify(ls && { ok: ls.ok, n: ls.items && ls.items.length, err: ls.error }));
    ok((await win.evaluate(() => window.api.libSearch({ lib: 'sfx', query: '없는말' }))).items.length === 0, '키워드가 안 맞으면 0개');
    if (ls && ls.items && ls.items[0]) {
      const ad = await win.evaluate(async (f) => window.api.overlayOp({ shortsNum: 1, op: 'add', file: f, sfx: true, from: 3, to: 3 }), ls.items[0].path);
      const o = ((ad && ad.dto && ad.dto.projects[0].overlays) || []).find((x) => x.id === ad.id);
      ok(o && o.sfx && !o.sfxKey && o.once && o.volume === 50 && o.from === 3, '패널에서 넣기 = 효과음(1회 · 기본 음량 50 · 사람이 넣은 것은 열쇠 없음): ' + JSON.stringify(o && { v: o.volume, once: o.once, from: o.from, to: o.to }));
      const r4 = await make();
      ok(r4 === 'ok' && (await ovs()).filter((x) => x.sfx).length === 1, '사람이 넣은 효과음은 대본 줄이 없어도 만들기가 빼지 않는다');
    }
    ok(errs.length === 0, '화면 오류 0건' + (errs.length ? ': ' + errs[0] : ''));
  } catch (e) { fail++; console.log('  ✗ 예외: ' + (e && e.stack || e)); }
  finally {
    try { if (chMade) { const w2 = await app.firstWindow(); await w2.evaluate(async (name) => { try { await window.api.removePreset({ name }); } catch (_) {} }, CH); } } catch (_) {}
    await app.close().catch(() => {});
    sao.server.close();
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {}
    dropSnap();
  }
  console.log(fail ? `\n❌ ${fail}/${pass + fail} 실패` : `\n✅ 효과음 배치 E2E ${pass}/${pass} 통과`);
  process.exit(fail ? 1 : 0);
})();
