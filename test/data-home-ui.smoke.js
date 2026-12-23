'use strict';
// 💽 ⚙ 설정 → 📁 폴더 맨 위 「작업 데이터」 칸(v1.0.95) — 보이고 · 눌리는 자리에 있고 · 시험·개발 실행에서는 옮기지 못한다
const { _electron: electron } = require('playwright');
const path = require('path'), os = require('os');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
(async () => {
  const app = await electron.launch({ args: [ROOT], env: { ...process.env, PM_UI_SMOKE: '1' } });
  try {
    const win = await app.firstWindow(); const errs = []; win.on('pageerror', (e) => errs.push(e.message));
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1366, 768));
    await win.waitForSelector('h1', { timeout: 20000 });
    await win.click('button[title^="통합 설정"]');
    await win.click('.st-tabs button[data-tab=folders]');
    const row = win.locator('[data-testid=data-home]'); await row.waitFor({ timeout: 25000 });
    const st = await win.evaluate(() => window.api.dataHomeStatus());
    ok((await win.locator('[data-testid=data-home-now]').innerText()).includes(st.root || 'C드라이브'), '지금 자리: ' + (st.root || st.home));
    const want = st.drives.filter((d) => d.ok && !d.here).map((d) => d.letter);
    const got = await row.locator('button[data-testid^=data-home-to-]').evaluateAll((b) => b.map((x) => x.dataset.testid.slice(-1)));
    ok(got.join() === want.join(), '옮길 수 있는 드라이브만 단추로: ' + (got.join() || '(없음)'));
    ok(st.can === false && (await row.locator('button[data-testid^=data-home-to-]:not([disabled])').count()) === 0, '개발 실행에서는 눌리지 않는다');
    const r = await win.evaluate(() => window.api.dataHomeMove({ letter: 'D' })), o = await win.evaluate(() => window.api.dataHomeDropOld());
    ok(!r.ok && !o.ok, '시험에서는 main 도 옮기기·지우기를 거절');
    const over = await row.evaluate((e) => ({ x: e.scrollWidth - e.clientWidth, h: e.offsetHeight, p: e.closest('.modal-card').scrollWidth - e.closest('.modal-card').clientWidth }));
    ok(over.x <= 1 && over.p <= 1 && over.h < 60, `한 줄 · 넘침 없음 (${JSON.stringify(over)})`);
    ok(!errs.length, '화면 오류 0' + (errs[0] ? ' — ' + errs[0] : ''));
    await win.locator('.modal-card').first().screenshot({ path: process.env.PM_SHOT || path.join(os.tmpdir(), 'data-home.png') });
  } catch (e) { ok(false, '예외: ' + e.message); } finally { await app.close(); }
  console.log(`\n${fail ? '❌' : '✅'} data-home 화면 ${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})();
