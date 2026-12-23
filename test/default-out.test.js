'use strict';
// 📁 저장 폴더를 정하지 않은 채널의 결과물 자리(v1.0.94) — 설치 폴더 안에 저장하지 않는다 · 옛 자리의 결과물을 잃지 않고 옮긴다
const fs = require('fs'), os = require('os'), path = require('path');
const ROOT = path.join(__dirname, '..');
const DO = require('../core/default-out');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const w = (p, t) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); return p; };
const rd = (p) => fs.readFileSync(p, 'utf8');

(async () => {
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'defout-'));
  try {
    console.log('[1] 자리');
    const dl = path.join(T, 'Downloads');
    ok(DO.baseDir(dl) === path.join(dl, '프라이밍 롱폼'), '다운로드\\프라이밍 롱폼');
    ok(DO.mp4Path(dl, '편') === path.join(dl, '프라이밍 롱폼', '편.mp4'), '완성 MP4 = 그 폴더 바로 안');
    w(path.join(dl, '옛편.mp4'), 'x');
    ok(DO.mp4Path(dl, '옛편') === path.join(dl, '옛편.mp4'), '예전 자리(다운로드 바로 아래)에 있는 MP4 는 그대로 찾는다(두 번 만들지 않게)');

    console.log('[2] main 의 실제 함수');
    const M = rd(path.join(ROOT, 'main.js'));
    const fn = (name) => { const i = M.indexOf('function ' + name + '('); let d = 0, j = M.indexOf('{', M.indexOf(')', i)); for (let k = j; ; k++) { if (M[k] === '{') d++; if (M[k] === '}' && !--d) return M.slice(i, k + 1); } };
    const mk = (env) => new Function('path', 'require', 'defaultDownloadDir', 'os', 'process', '__dirname', '_safeFolder',
      ['_downloadsForOut', 'defaultOutBase', 'computeOutRoot', 'uploadMp4Path'].map(fn).join('\n') + '\nreturn { computeOutRoot, uploadMp4Path };')(
      path, (m) => (m === './core/default-out' ? DO : require(m)), () => dl, os, { env }, path.join(T, 'app'), (s) => s);
    const R = mk({});
    ok(R.computeOutRoot('D:\\x\\대본1.md', { name: 'c' }) === path.join(dl, '프라이밍 롱폼', '대본1'), '채널에 폴더가 없으면 다운로드\\프라이밍 롱폼\\대본1');
    ok(R.computeOutRoot('D:\\x\\대본1.md', null) === path.join(dl, '프라이밍 롱폼', '대본1'), '채널이 없어도 같다');
    ok(R.computeOutRoot('D:\\x\\대본1.md', { outLong: 'G:\\작업', outputFolder: 'Z:\\' }) === path.join('G:\\작업', '대본1'), '채널에 정한 폴더가 이긴다(예전 그대로)');
    ok(R.uploadMp4Path('편', { outUpload: 'G:\\올림' }) === path.join('G:\\올림', '편.mp4') && R.uploadMp4Path('편', {}) === path.join(dl, '프라이밍 롱폼', '편.mp4'), 'MP4 도 같은 규칙');
    ok(mk({ PM_UI_SMOKE: '1' }).computeOutRoot('a.md', null).startsWith(path.join(os.tmpdir(), 'priming-smoke-downloads')), '시험은 진짜 다운로드 폴더에 쓰지 않는다');
    ok(!/\|\| path\.join\(__dirname, 'output'\)/.test(M), '설치 폴더 안 output 을 기본값으로 쓰는 곳 0');
    ok(/app\.isPackaged && !process\.env\.PM_UI_SMOKE && !HEADLESS\) migrateInstallOutput\(\)/.test(M), '옮기기는 설치본의 화면 앱에서만');

    console.log('[3] 경로 고치기');
    const A = 'C:\\앱\\output\\대본', B = 'C:\\새\\대본';
    const j = JSON.stringify({ a: A + '\\tts-1\\1.wav', b: A, c: A.replace(/\\/g, '/') + '/x.png', d: 'C:\\앱\\output\\대본2\\y.png', e: A.toLowerCase().replace('c:', 'c:') + '\\z' });
    const o = JSON.parse(DO.rewritePaths(j, [[A, B]]));
    ok(o.a === B + '\\tts-1\\1.wav' && o.b === B && o.c === 'C:/새/대본/x.png' && o.e === B + '\\z', '역슬래시·슬래시·폴더 자체');
    ok(o.d === 'C:\\앱\\output\\대본2\\y.png', '이름이 비슷한 폴더(대본2)는 건드리지 않는다');

    for (const exdev of [false, true]) {
      console.log(`[4] 옮기기 — ${exdev ? '다른 드라이브(복사 → 대조 → 지우기)' : '같은 드라이브'}`);
      const D = path.join(T, exdev ? 'x' : 's'), from = path.join(D, 'app', 'output'), to = path.join(D, 'dl', '프라이밍 롱폼');
      w(path.join(from, '가', 'tts-1', '1.wav'), 'new'); w(path.join(from, '가', '가.vrew'), 'v'); w(path.join(from, '나', '나.vrew'), 'v2');
      w(path.join(to, '가', '있던것.txt'), 'keep');
      const s1 = w(path.join(D, 'p', '가.smproj.json'), JSON.stringify({ t: path.join(from, '가', 'tts-1', '1.wav') }));
      const s2 = w(path.join(D, 'p', '다.smproj.json'), '{"t": "D:\\\\딴곳"}');
      const wrote = [];
      const rename = exdev ? async () => { const e = new Error('x'); e.code = 'EXDEV'; throw e; } : undefined;
      const r = await DO.migrate({ from, to, rename, jsonFiles: () => [s1, s2], writeText: (f, t) => { wrote.push(f); fs.writeFileSync(f, t); } });
      const moved = path.join(to, '가 (2)', 'tts-1', '1.wav');
      ok(r.moved === 2 && r.failed === 0 && rd(moved) === 'new' && rd(path.join(to, '나', '나.vrew')) === 'v2', '모두 옮겨진다');
      ok(rd(path.join(to, '가', '있던것.txt')) === 'keep', '같은 이름 폴더가 이미 있으면 덮지 않는다');
      ok(JSON.parse(rd(s1)).t === moved && wrote.length === 1, '작업본이 새 자리를 가리킨다 · 상관없는 작업본은 다시 쓰지 않는다');
      ok(!fs.existsSync(from), '옛 폴더는 비워져 없어진다');
      const r2 = await DO.migrate({ from, to, jsonFiles: () => { throw new Error('부르면 안 됨'); }, writeText: () => {} });
      ok(r2.moved === 0, '다음에 켤 때는 아무것도 안 한다');
    }

    console.log('[5] 실패하면 원본이 남는다');
    const F = path.join(T, 'f'), ff = path.join(F, 'output'); w(path.join(ff, '가', 'a.txt'), '1'); w(path.join(ff, '나', 'b.txt'), '2');
    const js = w(path.join(F, 'a.json'), JSON.stringify({ a: path.join(ff, '가', 'a.txt'), b: path.join(ff, '나', 'b.txt') }));
    const logs = [];
    const r = await DO.migrate({ from: ff, to: path.join(F, 'to'), jsonFiles: () => [js], writeText: fs.writeFileSync, log: (m) => logs.push(m),
      rename: async (a, b) => { if (a.endsWith('가')) { const e = new Error('잠김'); e.code = 'EPERM'; throw e; } return fs.promises.rename(a, b); } });
    const jj = JSON.parse(rd(js));
    ok(r.moved === 1 && r.failed === 1 && rd(path.join(ff, '가', 'a.txt')) === '1' && logs.length === 1, '못 옮긴 것은 제자리에 · 로그로 알린다');
    ok(jj.a === path.join(ff, '가', 'a.txt') && jj.b === path.join(F, 'to', '나', 'b.txt'), '옮긴 것의 경로만 고친다');
  } finally { fs.rmSync(T, { recursive: true, force: true }); }
  console.log(`\n${fail ? '✗' : '✓'} default-out: ${pass} 통과 · ${fail} 실패`);
  process.exit(fail ? 1 : 0);
})();
