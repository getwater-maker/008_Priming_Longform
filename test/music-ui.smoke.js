'use strict';
/**
 * node test/music-ui.smoke.js [--real] — 🎵 음악 탭 실제 앱 E2E(v1.0.81)
 *   [1] 롱폼 대본을 연 채로 🎵 음악 → 📖 출판 → 🎵 음악 → 롱폼: 세 세계가 서로 덮이지 않는다
 *       (롱폼 대본·큐 그대로 · 음악 제작 요청 칸 그대로 · 음악 화면에선 채널 고르개 숨김)
 *   [2] 음악 화면 3칸 · 생성 위치(이 PC · 메인 PC 비활성) · 엔진 상태 · ACE Music 링크(화면·계정 화면)
 *   [3] --real : 이 PC 의 진짜 ACE Music 엔진으로 30초 배경음악 하나 → 완료 → ▶ 재생(소리가 실제로 흐른다) → 💾 MP3 저장
 *       ⚠ 엔진이 켜져 있어야 한다(꺼져 있으면 [3] 은 실패로 알린다) · GPU 를 씀 — 음성·그림 작업이 없을 때만
 *   PM_UI_SMOKE=1 · 음악 기록은 PM_MUSIC_HOME(임시) · 채널은 임시(__테스트채널_삭제해도됨_음악)
 */
const { _electron: electron } = require('playwright');
const fs = require('fs'), path = require('path'), os = require('os');
const ROOT = path.join(__dirname, '..');
const REAL = process.argv.includes('--real');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-music-ui-'));
const MHOME = path.join(TMP, 'music');
const CH = '__테스트채널_삭제해도됨_음악';
const SCRIPT_PATH = path.join(TMP, '[테스트_0000] 음악 탭 세계 점검.md');
fs.writeFileSync(SCRIPT_PATH, ['# 음악 탭 세계 점검', '', '## 1. 도입', '', '> 🖼️ 이미지: a quiet library, warm light.', '', '오늘은 음악 탭을 시험합니다. 대본은 그대로 남아야 합니다.', '', '> 🖼️ 이미지: a desk with a notebook.', '', '탭을 오가도 이 문장은 사라지지 않습니다.', ''].join('\n'), 'utf8');

(async () => {
  const app = await electron.launch({ args: [ROOT], env: { ...process.env, PM_UI_SMOKE: '1', PM_MUSIC_HOME: MHOME } });
  const errs = [];
  let chMade = false;
  try {
    const win = await app.firstWindow();
    win.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    await win.waitForSelector('h1', { timeout: 20000 });
    await win.setViewportSize({ width: 1366, height: 800 }).catch(() => {});

    console.log('\n[1] 세 세계가 서로 덮이지 않는다');
    await win.evaluate(async (pre) => { for (const p of ((await window.api.listPresets()) || [])) if (p.name.indexOf(pre) === 0) await window.api.removePreset({ name: p.name }); }, CH);
    chMade = (await win.evaluate(async ({ name, dir }) => { await window.api.addPreset({ name }); await window.api.savePreset({ name, patch: { outputFolder: dir, outLong: dir, scriptFolder: dir } }); return true; }, { name: CH, dir: TMP }).catch(() => false));
    ok(chMade, '임시 채널');
    await app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, SCRIPT_PATH);
    const opened = await win.evaluate(async (name) => { const r = await window.api.openScript({ presetName: name }); return r && r.dto ? r.dto.fileTitle : null; }, CH);
    ok(!!opened, '롱폼 대본 열기: ' + opened);
    const q0 = await win.evaluate(async () => { const r = await window.api.listQueue(); const q = r.queue.longform; return { mode: r.mode, active: q.activeId, n: q.items.length }; });

    await win.click('[data-testid="music-tab"]');
    await win.waitForSelector('[data-testid="music-view"]', { timeout: 5000 });
    // 🖼📜💬 상자는 음악에서 뺐다(로이 2026-12-25) — 세 화면 모두
    const SHOT = (process.argv.find((x) => x.startsWith('--shots=')) || '').slice(8);
    for (const [id, nm] of [['pl', '플리'], ['sfx', '효과음'], ['song', '곡']]) {
      await win.click(`[data-testid="music-sub-${id}"]`); await win.waitForTimeout(300);
      ok(await win.locator('#logwrap').count() === 0, `음악 [${nm}] 화면엔 🖼 썸네일·📜 로그·💬 질문 상자가 없다`);
      if (SHOT) await win.screenshot({ path: path.join(SHOT, `music-${id}.png`) });
    }
    await win.click('[data-testid="music-sub-song"]');   // [곡][플리] 고른 쪽은 기억된다(시험 저장 공간을 플리 E2E 와 같이 쓴다)
    await win.waitForSelector('[data-testid="music-request"]', { timeout: 5000 });
    ok(await win.locator('[data-testid="music-request"]').isVisible() && await win.locator('[data-testid="music-progress"]').isVisible() && await win.locator('[data-testid="music-library"]').isVisible(), '음악 화면 3칸(제작 요청 · 진행·미리듣기 · 내 음악함)');
    ok(await win.locator('select[title^="채널(프리셋)"]').count() === 0, '음악 화면에선 채널 고르개 없음');
    ok(await win.locator('[data-testid="menus"]').count() === 0, '음악 화면에선 영상 메뉴 줄 없음');
    await win.fill('[data-testid="music-request"] input >> nth=0', '세계 점검 곡');
    await win.fill('[data-testid="music-mood"]', 'calm, warm morning, gentle documentary');
    await win.fill('[data-testid="music-request"] input >> nth=2', 'piano, soft strings');
    await win.fill('[data-testid="music-duration"]', '30');
    await win.waitForTimeout(700);   // 제작 요청 칸 저장(400ms 늦춤)

    await win.click('button:has-text("📖 출판")');
    await win.waitForSelector('[data-testid="music-view"]', { state: 'detached', timeout: 5000 });
    if (SHOT) { await win.waitForTimeout(500); await win.screenshot({ path: path.join(SHOT, 'book.png') }); }
    const qb = await win.evaluate(async () => (await window.api.listQueue()).mode);
    ok(qb === 'book', '출판으로 가면 main 의 보는 세계 = 출판: ' + qb);
    await win.click('[data-testid="music-tab"]');
    await win.waitForSelector('[data-testid="music-view"]', { timeout: 5000 });
    await win.waitForTimeout(500);
    ok(await win.inputValue('[data-testid="music-request"] input >> nth=0') === '세계 점검 곡' && /warm morning/.test(await win.inputValue('[data-testid="music-mood"]')), '출판을 다녀와도 음악 제작 요청 칸 그대로');
    const qm = await win.evaluate(async () => (await window.api.listQueue()).mode);
    ok(qm === 'book', '음악 화면에 들어가도 main 세계는 바뀌지 않는다(출판 그대로): ' + qm);

    await win.click('.modes button:has-text("롱폼"), button:text-is("롱폼")');
    await win.waitForTimeout(1200);
    const q1 = await win.evaluate(async () => { const r = await window.api.listQueue(); const q = r.queue.longform; return { mode: r.mode, active: q.activeId, n: q.items.length }; });
    ok(q1.mode === 'longform' && q1.active === q0.active && q1.n === q0.n, `롱폼 큐 그대로(활성 대본 · ${q1.n}편)`);
    const txt = await win.locator('body').innerText();
    ok(/탭을 오가도 이 문장은 사라지지 않습니다/.test(txt), '롱폼 화면에 그 대본 문장이 다시 보인다');
    ok(await win.locator('#logwrap.docked').count() === 1 && await win.locator('[data-testid="logtab-log"]').isVisible() && await win.locator('[data-testid="logtab-ask"]').isVisible(), '롱폼에는 상자가 그대로 있다(① 칸 아래)');
    ok(/모드 전환: music/.test((await win.locator('#log').textContent()) || ''), '음악 화면에 있는 동안의 로그도 롱폼 상자에 그대로 남아 있다');
    if (SHOT) await win.screenshot({ path: path.join(SHOT, 'longform.png') });
    const mfiles = fs.readdirSync(MHOME).sort();
    ok(mfiles.includes('draft.json') && !mfiles.some((f) => /smproj|workspace/.test(f)), '음악 기록은 음악 폴더에만: ' + mfiles.join(','));
    const draft = JSON.parse(fs.readFileSync(path.join(MHOME, 'draft.json'), 'utf8'));
    ok(draft.title === '세계 점검 곡' && Number(draft.duration) === 30, '제작 요청 칸이 draft.json 에 저장');

    console.log('\n[2] 생성 위치 · 엔진 상태 · ACE Music 링크');
    await win.click('[data-testid="music-tab"]');
    await win.waitForSelector('[data-testid="music-view"]', { timeout: 5000 });
    ok(await win.evaluate(() => { const o = document.querySelector('[data-testid="music-target"] option[value="remote"]'); return !!o && o.disabled; }), '생성 위치 「메인 PC」는 자리만(비활성)');
    await win.waitForFunction(() => !/확인 중/.test((document.querySelector('[data-testid="music-engine-state"]') || {}).textContent || '확인 중'), null, { timeout: 15000 }).catch(() => {});
    const engTxt = await win.locator('[data-testid="music-engine-state"]').innerText();
    ok(/엔진: (꺼짐|준비됨|켜는 중|모델 올리는 중|대기)/.test(engTxt), '엔진 상태 표시: ' + engTxt);
    await app.evaluate(() => { global.__opened = []; });
    await app.evaluate(({ shell }) => { shell.openExternal = async (u) => { global.__opened.push(u); }; });
    ok(await win.locator('[data-testid="ace-music-link"]').count() >= 2, '음악 화면에 「ACE Music」 링크(위·곡·아래)');
    await win.click('[data-testid="acct-open"]');
    await win.waitForSelector('[data-testid="acct-ace-music"]', { timeout: 5000 });
    ok(/ACE Music/.test(await win.locator('[data-testid="acct-about"]').innerText()), '앱 정보(계정 화면)에 「ACE Music」 링크');
    await win.click('[data-testid="acct-close"]').catch(() => {});

    if (REAL) {
      console.log('\n[3] 진짜 엔진 — 30초 배경음악 생성 · 재생 · 저장');
      await win.click('[data-testid="music-tab"]').catch(() => {});
      await win.waitForSelector('[data-testid="music-view"]', { timeout: 5000 });
      await win.waitForFunction(() => /준비됨/.test(document.querySelector('[data-testid="music-engine-state"]').textContent), null, { timeout: 20000 }).catch(() => {});
      ok(/준비됨/.test(await win.locator('[data-testid="music-engine-state"]').innerText()), '엔진 준비됨');
      const t0 = Date.now();
      await win.click('[data-testid="music-generate"]');
      await win.waitForSelector('[data-testid="music-phase"]', { timeout: 15000 });
      const seen = new Set();
      let phase = '';
      while (Date.now() - t0 < 8 * 60 * 1000) {
        phase = await win.locator('[data-testid="music-phase"]').getAttribute('data-phase').catch(() => '');
        if (phase) seen.add(phase);
        if (['done', 'failed', 'stopped'].includes(phase)) break;
        await win.waitForTimeout(1000);
      }
      console.log(`  (생성 ${((Date.now() - t0) / 1000).toFixed(0)}초 · 거친 단계 ${[...seen].join('→')})`);
      ok(phase === 'done', '완료: ' + phase + ((await win.locator('.mu-err').count()) ? ' — ' + await win.locator('.mu-err').innerText() : ''));
      ok(seen.has('running') || seen.has('waiting'), '대기·생성 중을 거쳤다');
      const lib = JSON.parse(fs.readFileSync(path.join(MHOME, 'library.json'), 'utf8'));
      const song = lib.songs[0] || {};
      ok(song.file && fs.statSync(song.file).size > 50000, `MP3 받음 ${song.file ? Math.round(fs.statSync(song.file).size / 1024) + 'KB' : ''} · 길이 ${song.seconds}초`);
      ok(Math.abs((song.seconds || 0) - 30) <= 6, '길이가 30초 안팎: ' + song.seconds);
      await win.click('[data-testid="music-play"]');
      await win.waitForSelector('[data-testid="music-audio"]', { timeout: 10000 });
      await win.waitForTimeout(2500);
      const a = await win.evaluate(() => { const el = document.querySelector('[data-testid="music-audio"]'); return { t: el.currentTime, d: el.duration, paused: el.paused, rs: el.readyState, err: el.error && el.error.code }; });
      ok(a.rs >= 2 && a.t > 0.5 && !a.err && Math.abs(a.d - song.seconds) < 3, `▶ 재생 — 소리가 흐른다(${a.t.toFixed(1)}초 / ${a.d && a.d.toFixed(1)}초)`);
      await win.evaluate(() => { const el = document.querySelector('[data-testid="music-audio"]'); el.pause(); });
      const OUT = path.join(TMP, '저장된 곡.mp3');
      await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }); }, OUT);
      await win.click('[data-testid="music-save-mp3"]');
      await win.waitForTimeout(1500);
      const head = fs.existsSync(OUT) ? fs.readFileSync(OUT).subarray(0, 3) : Buffer.alloc(0);
      ok(fs.existsSync(OUT) && fs.statSync(OUT).size === fs.statSync(song.file).size && (head.toString('latin1') === 'ID3' || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0)), '💾 MP3 저장 — 파일이 생기고 MP3 머리');
      const logTxt = await win.locator('[data-testid="music-log"]').innerText();
      const shot = (process.argv.find((x) => x.startsWith('--shot=')) || '').slice(7); if (shot) await win.screenshot({ path: shot });
      ok(/요청: 세계 점검 곡/.test(logTxt) && /완료: 세계 점검 곡/.test(logTxt), '아래 기록 줄 = 요청·완료');
      if (process.argv.includes('--keep')) { const keep = path.join(ROOT, '_클립실측', 'music-e2e.mp3'); try { fs.mkdirSync(path.dirname(keep), { recursive: true }); fs.copyFileSync(OUT, keep); console.log('  (곡 보관: ' + keep + ')'); } catch (_) {} }
    }
    ok(errs.length === 0, '화면 오류 없음' + (errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''));
  } catch (e) {
    fail++; console.log('  ✗ 예외: ' + e.message);
  } finally {
    try { const w = await app.firstWindow(); if (chMade) await w.evaluate(async (n) => { await window.api.removePreset({ name: n }); }, CH); } catch (_) {}
    await app.close().catch(() => {});
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {}
  }
  console.log(`\n${pass}/${pass + fail} 통과`);
  process.exit(fail ? 1 : 0);
})();
