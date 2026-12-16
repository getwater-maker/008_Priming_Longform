// yt-dlp 실행 문(_spawnYtRaw) — v1.0.87
//   [1] 시간 제한은 「출력 없이」 센다: 진행 줄이 계속 나오면 제한보다 오래 걸려도 성공
//   [2] 출력이 멈추면 시간 초과(판정력)
//   [3] 끄기는 프로세스 묶음째 — 겉 프로세스가 속 프로세스를 띄워 일을 시키는 꼴(PyInstaller yt-dlp.exe)에서도 곧바로 끝난다
//   2026-12-16 사고: 6시간 강의를 58분에 다 받아 합쳤는데 「시간 초과 (30분)」로 실패 처리 · 30분에 kill 했지만 속 프로세스가 계속 받았다.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const MD = require('../core/media-download');

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-ytspawn-'));
const w = (name, src) => { const f = path.join(dir, name); fs.writeFileSync(f, src, 'utf8'); return f; };
// 0.2초마다 한 줄씩 n번 찍고 끝
const ticker = w('ticker.js', `let n = +process.argv[2]; const t = setInterval(() => { console.log('[download] ' + n + '%'); if (--n <= 0) { clearInterval(t); } }, 200);`);
// 한 줄 찍고 오래 잠잠
const silent = w('silent.js', `console.log('start'); setTimeout(() => {}, 20000);`);
// 겉 프로세스가 속 프로세스를 띄우고(출력 물려줌) 끝날 때까지 기다린다 — 속 프로세스는 계속 줄을 찍는다
const inner = w('inner.js', `setInterval(() => console.log('[download] tick'), 200); setTimeout(() => process.exit(0), 15000);`);
const outer = w('outer.js', `const { spawn } = require('child_process'); const c = spawn(process.execPath, [${JSON.stringify(inner)}], { stdio: 'inherit' }); c.on('exit', (code) => process.exit(code || 0));`);
const tool = { cmd: process.execPath, args: [] };

(async () => {
  console.log('\n[1] 진행 줄이 나오는 동안은 끊지 않는다');
  {
    const t0 = Date.now();
    let err = null, r = null;
    try { r = await MD._spawnYtRaw(tool, [ticker, '12'], { timeoutMs: 700 }); } catch (e) { err = e; }
    ok(!err && r && r.code === 0, `제한 0.7초 · 실제 ${(Date.now() - t0) / 1000}초 걸렸어도 성공 (${err ? err.message : 'ok'})`);
  }

  console.log('\n[2] 출력이 멈추면 시간 초과');
  {
    const t0 = Date.now();
    let err = null;
    try { await MD._spawnYtRaw(tool, [silent], { timeoutMs: 800 }); } catch (e) { err = e; }
    const sec = (Date.now() - t0) / 1000;
    ok(err && /시간 초과/.test(err.message) && /진행이 없었습니다/.test(err.message), `시간 초과로 실패 (${err && err.message})`);
    ok(sec < 5, `곧바로 끝남 (${sec}초)`);
  }

  console.log('\n[3] 중단하면 속 프로세스까지 끝난다');
  {
    const t0 = Date.now();
    let stop = false;
    setTimeout(() => { stop = true; }, 600);
    let err = null, lines = 0;
    // 🔑 겉 프로세스 = cmd.exe — 속 프로세스에 출력 핸들을 그대로 물려준다(PyInstaller 꾸러미와 같은 꼴).
    //    node 로 겉을 만들면 옛 코드도 통과한다(판정력 없음 · 2026-12-16 A/B 실측) → 윈도우에선 cmd 로.
    const outerTool = process.platform === 'win32' ? { cmd: 'cmd.exe', args: ['/d', '/c', 'node', inner] } : { cmd: process.execPath, args: [outer] };
    try { await MD._spawnYtRaw(outerTool, [], { timeoutMs: 60000, abortSignal: () => stop, onLine: () => { lines++; } }); } catch (e) { err = e; }
    const sec = (Date.now() - t0) / 1000;
    ok(err && /중단됨/.test(err.message), `중단됨으로 끝남 (${err && err.message})`);
    ok(sec < 6, `속 프로세스(15초짜리)를 기다리지 않고 끝남 — ${sec}초`);
    ok(lines > 0, `끄기 전에는 속 프로세스 줄을 받았다 (${lines}줄)`);
  }

  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
  console.log(`\n${pass} 통과 / ${fail} 실패`);
  process.exit(fail ? 1 : 0);
})();
