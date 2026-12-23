'use strict';
// 💽 작업 데이터를 둘 드라이브(v1.0.95 · core/data-home) — 진짜 연결 폴더(정션)로 시험한다. ⚠ 자리는 저장소의 output/(git 무시) — AppData 안은 쓰지 않는다.
const fs = require('fs'), os = require('os'), path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const DH = require('../core/data-home');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const w = (p, t) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); return p; };
const rd = (p) => fs.readFileSync(p, 'utf8');
const isLink = (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch (_) { return false; } };
const GB = 1024 ** 3;
const C = { letter: 'C', type: 3, fs: 'NTFS', free: 100 * GB, size: 500 * GB, bus: 17 }, D = { ...C, letter: 'D', bus: 11 }, G = { ...C, letter: 'G', fs: 'FAT32', bus: null };
const J = (...a) => DH.judge(a, 'C');
const noSec = (r) => DH.prepareRoot(r, { secure: () => {} });

(async () => {
  fs.mkdirSync(path.join(ROOT, 'output'), { recursive: true });
  const T = fs.mkdtempSync(path.join(ROOT, 'output', '_dh-'));
  let k = 0;
  const env = (data = true) => {
    const B = path.join(T, 'e' + (++k)), home = path.join(B, 'home'), d = path.join(B, 'D'); fs.mkdirSync(home, { recursive: true }); fs.mkdirSync(d);
    if (data) {
      w(path.join(home, '.priming-maker', 'projects', '가.smproj.json'), '{"a":1}'); w(path.join(home, '.priming-maker', 'electron', 'Local State'), 'key');
      w(path.join(home, '.shots-maker', 'tts-cache', 'x.mp3'), 'mp3'); w(path.join(home, '.flow-app', 'tts-presets.json'), '[]');
      fs.mkdirSync(path.join(home, '.priming-maker', '빈폴더')); fs.utimesSync(path.join(home, '.shots-maker', 'tts-cache', 'x.mp3'), 1e9, 1e9);
    }
    return { home, d, to: path.join(d, 'PrimingData') };
  };
  const intact = (home) => rd(path.join(home, '.priming-maker', 'projects', '가.smproj.json')) === '{"a":1}' && rd(path.join(home, '.flow-app', 'tts-presets.json')) === '[]' && rd(path.join(home, '.shots-maker', 'tts-cache', 'x.mp3')) === 'mp3';
  const plain = (home) => DH.NAMES.every((n) => !isLink(path.join(home, n)) && fs.existsSync(path.join(home, n)));
  try {
    console.log('[1] 고를 수 있는 드라이브');
    const j = J(C, D, G, { ...D, letter: 'E', bus: 7 }, { ...D, letter: 'F', type: 2 }, { ...D, letter: 'H', bus: null });
    const by = Object.fromEntries(j.map((x) => [x.letter, x]));
    ok(by.C.ok && by.C.system && by.D.ok && by.D.sure, 'C·D 내장 디스크 = 됨');
    ok(!by.G.ok && /구글/.test(by.G.why), '구글 드라이브(FAT32 로 보임) = 안 됨');
    ok(!by.E.ok && !by.F.ok, 'USB 외장·이동식 = 안 됨');
    ok(by.H.ok && !by.H.sure, '종류를 확인 못 한 디스크 = 저절로 고르지 않는다');
    const real = await DH.drives();
    ok(real.some((x) => x.system && x.ok), '이 PC 의 진짜 드라이브도 읽는다: ' + real.map((x) => x.letter + (x.ok ? '○' : '✕')).join(' '));

    console.log('[2] 처음 설치 — 저절로 정하기');
    let e = env(false);
    ok(DH.autoPlace({ home: e.home, list: J(C), base: e.d, prepare: noSec }) === null && !fs.readdirSync(e.home).length, 'C 하나뿐 = 아무것도 안 한다(지금 그대로)');
    ok(DH.autoPlace({ home: e.home, list: J(C, { ...D, free: 5 * GB }), base: e.d, prepare: noSec }) === null, 'D 여유 20GB 미만 = C');
    ok(DH.autoPlace({ home: e.home, list: J(C, { ...D, bus: 7 }), base: e.d, prepare: noSec }) === null, 'D 가 USB 외장 = C');
    ok(DH.autoPlace({ home: e.home, list: J(C, D), base: e.d, prepare: () => { throw new Error('권한'); } }) === null && !DH.NAMES.some((n) => isLink(path.join(e.home, n))), 'D 에 못 쓰면 C(반쪽 연결을 남기지 않는다)');
    ok(DH.autoPlace({ home: e.home, list: J(C, D), base: e.d, prepare: noSec }) === e.to, 'D 가 있으면 D:\\PrimingData');
    w(path.join(e.home, '.priming-maker', 'a', 'b.json'), 'hi');
    ok(rd(path.join(e.to, '.priming-maker', 'a', 'b.json')) === 'hi' && DH.currentRoot(e.home) === e.to, '예전 경로로 써도 실제 파일은 D 에');
    ok(DH.autoPlace({ home: e.home, list: J(C, D), base: e.d, prepare: noSec }) === null, '두 번째 실행부터는 하지 않는다');
    e = env();
    ok(DH.autoPlace({ home: e.home, list: J(C, D), base: e.d, prepare: noSec }) === null && plain(e.home), '🔴 이미 쓰던 PC 는 저절로 옮기지 않는다');
    fs.mkdirSync(e.to); w(path.join(e.to, '남의것.txt'), 'x');
    ok(DH.rootOn(e.d, '철수') === path.join(e.d, 'PrimingData-철수'), '이름이 같은 남의 폴더는 쓰지 않는다');

    console.log('[3] 옮기기 C → D → C');
    e = env(); let r = await DH.move({ home: e.home, toRoot: e.to, prepare: noSec });
    ok(r.files === 4 && intact(e.home) && DH.currentRoot(e.home) === e.to && rd(path.join(e.to, '.flow-app', 'tts-presets.json')) === '[]', '다 옮겨지고 예전 경로로도 읽힌다');
    ok(fs.statSync(path.join(e.to, '.shots-maker', 'tts-cache', 'x.mp3')).mtimeMs === 1e12, '파일 시각 유지(캐시 7일 정리가 틀어지지 않게)');
    ok(fs.existsSync(path.join(e.to, '.priming-maker', '빈폴더')) && DH.oldFolders(e.home).length === 3 && !DH.readState(e.home).swap, '빈 폴더도 · 옛 폴더 3개는 남는다');
    await DH.move({ home: e.home, toRoot: e.to, prepare: noSec }).then(() => ok(false, '같은 자리'), (x) => ok(/이미/.test(x.message), '같은 자리로는 옮기지 않는다'));
    w(path.join(e.home, '.priming-maker', 'new.json'), 'n');
    await DH.move({ home: e.home, toRoot: null });
    ok(plain(e.home) && intact(e.home) && rd(path.join(e.home, '.priming-maker', 'new.json')) === 'n' && DH.currentRoot(e.home) === null, 'C 로 되돌리기 — 그 사이 만든 파일까지');
    const keep = w(path.join(e.home, '.priming-maker', 'keep.txt'), 'k');
    ok(await DH.dropOld(e.home) === 6 && fs.existsSync(keep) && intact(e.home) && !fs.existsSync(e.to), '옛 폴더 지우기 = 옛 것만 · 지금 데이터는 그대로');

    console.log('[4] 실패하면 옛 자리로');
    const bad = async (name, o, re) => { const x = env(); let m = ''; try { await DH.move({ home: x.home, toRoot: x.to, prepare: noSec, waitMs: 600, ...(typeof o === 'function' ? o(x) : o) }); } catch (er) { m = er.message; } ok(re.test(m) && plain(x.home) && intact(x.home) && !DH.readState(x.home).swap, `${name} → 그대로 (${m.slice(0, 40)})`); return x; };
    await bad('빈 공간 부족', { free: async () => 1 }, /모자랍/);
    await bad('옮기는 사이 파일이 바뀜', (x) => ({ hook: (s) => { if (s === 'copied') w(path.join(x.home, '.flow-app', '새파일'), '1'); } }), /바뀌었/);
    const half = await bad('둘째 폴더까지 바꾼 뒤 오류', { hook: (() => { let i = 0; return (s) => { if (s === 'swapped' && ++i === 2) throw new Error('펑'); }; })() }, /펑/);
    r = await DH.move({ home: half.home, toRoot: half.to, prepare: noSec });
    ok(r.files === 4 && intact(half.home), '실패한 뒤 다시 옮기면 된다');
    let x = env(); w(path.join(x.to, '.flow-app', 'old.json'), 'o'); let msg = '';
    try { await DH.move({ home: x.home, toRoot: x.to, prepare: noSec }); } catch (er) { msg = er.message; }
    ok(/이미 있습니다/.test(msg) && rd(path.join(x.to, '.flow-app', 'old.json')) === 'o' && plain(x.home), '새 자리에 예전 데이터가 있으면 덮지 않는다');

    console.log('[5] 도중에 꺼짐 — 다음에 켤 때 되돌린다');
    for (const back of [false, true]) for (const stop of [1, 2, 3]) {
      x = env(); if (back) await DH.move({ home: x.home, toRoot: x.to, prepare: noSec });
      const code = `const D=require(${JSON.stringify(path.join(ROOT, 'core', 'data-home.js'))});let i=0;D.move({home:${JSON.stringify(x.home)},toRoot:${back ? 'null' : JSON.stringify(x.to)},prepare:(r)=>D.prepareRoot(r,{secure(){}}),hook:(s)=>{if(s==='swapped'&&++i===${stop})process.exit(9)}})`;
      const st = spawnSync(process.execPath, ['-e', code]).status;
      const had = !!DH.readState(x.home).swap; DH.recover(x.home);
      ok(st === 9 && had && intact(x.home) && (back ? DH.currentRoot(x.home) === x.to : plain(x.home)), `${back ? 'D→C' : 'C→D'} ${stop}번째 폴더 뒤 꺼짐 → 데이터 온전`);
    }

    console.log('[6] 드라이브가 빠짐 · 임시 폴더');
    x = env(); await DH.move({ home: x.home, toRoot: x.to, prepare: noSec });
    const ev = { TEMP: 'C:\\원래', TMP: 'C:\\원래' };
    ok(DH.applyTemp(x.home, ev) === path.join(x.to, 'tmp') && ev.TEMP === path.join(x.to, 'tmp') && ev.PM_TEMP_ORIG === 'C:\\원래', '임시 폴더도 D 로');
    DH.applyTemp(x.home, ev); ok(ev.PM_TEMP_ORIG === 'C:\\원래', '다시 켜도 원래 값을 잃지 않는다');
    const oldT = w(path.join(x.to, 'tmp', '옛', 'a'), '1'); w(path.join(x.to, 'tmp', '지금', 'b'), '1');
    fs.utimesSync(oldT, 1e9, 1e9); fs.utimesSync(path.dirname(oldT), 1e9, 1e9);
    ok(await DH.pruneTmp(x.home) === 1 && fs.readdirSync(path.join(x.to, 'tmp')).join() === '지금', '7일 지난 임시 파일만 치운다');
    fs.renameSync(x.d, x.d + '_빠짐');
    ok(DH.brokenLinks(x.home).length === 3, '드라이브가 없으면 알아챈다(빈 화면으로 켜지 않게)');
    await DH.dropOld(x.home).then(() => ok(false, 'x'), () => ok(DH.oldFolders(x.home).length === 3, '🔴 드라이브가 없을 때는 옛 폴더를 지우지 않는다'));
    fs.renameSync(x.d + '_빠짐', x.d); ok(intact(x.home), '다시 연결하면 그대로');

    console.log('[7] 진짜 Electron — 옮기기 창 · 연결된 채로 켜기');
    const NM = [path.join(ROOT, 'node_modules'), path.join(ROOT, '..', '..', '..', 'node_modules')].find((p) => fs.existsSync(path.join(p, 'electron')));
    const exe = require(path.join(NM, 'electron'));
    x = env(); DH.writeState(x.home, { move: { to: x.to } });
    const E = { ...process.env, USERPROFILE: x.home, PM_DATA_TEST: '1' }; delete E.PM_UI_SMOKE; delete E.ELECTRON_RUN_AS_NODE;
    const t0 = Date.now(), run = spawnSync(exe, [ROOT], { env: E, timeout: 60000, encoding: 'utf8' });
    ok(run.status === 0 && DH.currentRoot(x.home) === x.to && intact(x.home) && !DH.readState(x.home).move, `켤 때 옮기기 요청을 처리한다 (${Date.now() - t0}ms · ${DH.readState(x.home).last || '오류 없음'})`);
    const acl = spawnSync('icacls', [x.to], { encoding: 'latin1' }).stdout || '';
    ok(!/Authenticated Users|\bUsers\b/.test(acl) && (acl.match(/\(F\)/g) || []).length === 3, '새 폴더는 이 사용자·관리자만 읽는다');
    fs.renameSync(x.d, x.d + '_'); const hl = spawnSync(exe, [ROOT, '--list-names'], { env: E, timeout: 60000, encoding: 'utf8' });
    ok(hl.status === 3 && /찾지 못했습니다/.test(hl.stderr) && !fs.existsSync(x.d), '드라이브가 없으면 무인 실행은 거절(새로 만들지 않는다)'); fs.renameSync(x.d + '_', x.d);

    console.log('[8] 배선');
    const B = rd(path.join(ROOT, 'bootstrap.js')), M = rd(path.join(ROOT, 'main.js')), A = rd(path.join(ROOT, 'renderer', 'src', 'App.jsx'));
    ok(B.indexOf("require('./core/data-home').boot(") > 0 && B.indexOf("require('./core/data-home').boot(") < B.indexOf("app.setPath('userData', electronDir)"), 'bootstrap — 데이터 폴더를 만들기 전에');
    ok(/data-home-move'[\s\S]{0,300}!app\.isPackaged \|\| process\.env\.PM_UI_SMOKE/.test(M) && /_awake\.n > 0 \?/.test(M), '옮기기 = 설치본에서 · 작업 중이면 거절');
    ok(/data-testid="data-home"/.test(A) && /되돌릴 수 없습니다/.test(A), '⚙ 설정 → 📁 폴더 에 칸 · 옛 폴더는 확인받고 지운다');
    ok(!/require\('\.\//.test(rd(path.join(ROOT, 'core', 'data-home.js'))), '업데이트 전에 부르므로 다른 앱 모듈을 읽지 않는다');
  } catch (er) { ok(false, '예외: ' + (er && er.stack)); } finally {
    fs.rmSync(T, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  console.log(`\n${fail ? '❌' : '✅'} data-home ${pass}/${pass + fail} ${fail ? '' : '통과'}`);
  process.exit(fail ? 1 : 0);
})();
