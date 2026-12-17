'use strict';
/**
 * node test/sfx-place.test.js — 🔊 효과음 영상 배치·덕킹(음악 탭 6단계 · v1.0.89 · core/sfx-place)
 *   [1] 대본 줄 `> 🔊 효과음:` 읽기(길이·음량·영어만·다음 낭독 문장·코드 울타리) · 낭독으로 읽지 않는다
 *   [2] 문장 찾기(sentenceOf) · 열쇠(keyOf)
 *   [3] 덕킹 구간·곡선(duckWins·duckGainAt·duckExpr)
 *   [4] mixArgs — 효과음이 없으면 예전 인자 그대로 · 있으면 배경음악에만 곡선 · 효과음은 짧은 페이드 · fxAudio(옆 파일 표시)
 *   [5] 실제 ffmpeg 로 섞어 잰다 — 효과음 동안 배경음악 ≈ −9 dB · 끝나면 돌아온다 · 효과음 첫 타격이 페이드로 지워지지 않는다
 *   [6] 소스 — 빌더·렌더러·main 이 한 곳(core/sfx-place)을 쓴다
 */
const fs = require('fs'), path = require('path'), os = require('os');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const SP = require('../core/sfx-place');
const VR = require('../core/vrew-render');
const SS = require('../core/sentence-splitter');
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };

console.log('\n[1] 대본 줄 읽기');
const MD = [
  '# 점검', '', '## 1. 도입', '', '> 🖼️ 이미지: a quiet market at dawn.', '',
  '조선의 장터는 새벽부터 붐볐습니다.',
  '> 🔊 효과음: wooden door creaking open slowly | 2.5초 | 음량 70',
  '상인들은 짐을 풀고 손님을 기다렸습니다.', '',
  '> 🔊 효과음: single taiko drum hit',
  '', '그날 밤 큰북이 울렸습니다.', '',
  '> 🔊효과음：문이 삐걱',
  '> 🔊 효과음: crowd murmur | 이상한값', '마지막 문장입니다.', '',
  '```', '> 🔊 효과음: inside fence', '```', '',
].join('\n');
const L = SP.parse(MD);
ok(L.length === 4, '줄 4개(코드 울타리 안은 뺀다): ' + L.length);
ok(L[0].prompt === 'wooden door creaking open slowly' && L[0].sec === 2.5 && L[0].vol === 70, '첫 줄 — 지시문·2.5초·음량 70: ' + JSON.stringify([L[0].prompt, L[0].sec, L[0].vol]));
ok(L[0].first && L[0].first.text.startsWith('상인들은') && L[0].first.ord === 1, '같은 문단 안 줄 → 바로 다음 문장(상인들은 · 순번 1): ' + JSON.stringify(L[0].first));
ok(L[1].sec === SP.SEC_DEF && L[1].vol === SP.SFX_VOL && L[1].first.text.startsWith('그날 밤'), '꼬리 없음 = 기본 3초·음량 50 · 다음 문단 첫 문장');
ok(L[2].error && /영어/.test(L[2].error), '한글 지시문 = 오류(엔진은 영어만): ' + L[2].error);
ok(!L[3].error && /이상한값/.test(L[3].warn || ''), '모르는 꼬리 값 = 경고만: ' + L[3].warn);
ok(SP.parse('# 제목\n\n본문 한 줄.\n').length === 0, '줄이 없으면 빈 목록(아무것도 안 바꾼다)');
{
  const items = (SS.splitHybrid(MD).items || []).map((x) => x.text).join('|');
  ok(!/door|taiko|효과음/.test(items), '🔊 줄은 낭독 문장이 아니다(인용 > 줄 · 「이미지:」·「영상:」으로 잡히지 않음)');
  const g = SS.splitHybrid(MD.replace(/^> 🔊.*$/gm, '')).items.length;
  ok(SS.splitHybrid(MD).items.length === g, '🔊 줄이 있어도 없을 때와 문장 수가 같다(' + g + ')');
}
ok(SP.parseTail(['3s', 'vol=80']).sec === 3 && SP.parseTail(['길이=1.5']).sec === 1.5 && SP.parseTail(['음량 60%']).vol === 60, '꼬리 — 3s·vol=80·길이=1.5·음량 60%');
ok(SP.parse('> 🔊 효과음: thunder | 99초\n천둥이 쳤습니다.')[0].sec === SP.SEC_MAX && SP.parse('> 🔊 효과음: tick | 0.1초\n똑딱.')[0].sec === SP.SEC_MIN, '길이는 0.5~47초로 자른다');
ok(/다음|없/.test(SP.parse('본문.\n> 🔊 효과음: wind')[0].error || ''), '뒤에 낭독 문장이 없으면 오류');

console.log('\n[2] 문장 찾기 · 열쇠');
{
  const pr = { groups: [{ sentenceIds: ['a', 'b'] }, { sentenceIds: ['c', 'd', 'e'] }], sentences: [
    { id: 'a', text: '조선의 장터는 새벽부터 붐볐습니다.' }, { id: 'b', text: '상인들은 짐을 풀고 손님을 기다렸습니다.' },
    { id: 'c', text: '그날 밤 큰북이 울렸습니다.' }, { id: 'd', text: '마지막 문장입니다.' }, { id: 'e', text: '상인들은 짐을 풀고 손님을 기다렸습니다.' }] };
  ok(SP.sentenceOf(pr, L[0]) === 'b', '같은 글이 둘이면 순번이 가까운 쪽(b · e 아님)');
  ok(SP.sentenceOf(pr, L[1]) === 'c', '다음 문단 첫 문장 = c');
  ok(SP.sentenceOf(pr, { first: { text: '없는 문장', ord: 0 } }) === null, '못 찾으면 null');
  ok(SP.keyOf('Door  creak', 2) === SP.keyOf('door creak', 2.0) && SP.keyOf('door creak', 2) !== SP.keyOf('door creak', 3) && /^sx[0-9a-z]{7,}$/.test(SP.keyOf('x', 1)), '열쇠 — 공백·대소문자 무시 · 길이가 다르면 다른 열쇠');
}

console.log('\n[3] 덕킹 구간·곡선');
{
  const W = SP.duckWins([{ sfx: true, t0: 3, t1: 8, dur: 1 }, { sfx: true, t0: 4.2, t1: 6, dur: 0.5 }, { sfx: true, t0: 10, t1: 10.4, dur: 3 }, { t0: 0, t1: 20 }, { video: true, t0: 1, t1: 2 }]);
  ok(W.length === 2 && W[0].a === 3 && Math.abs(W[0].b - 4.7) < 1e-9, '0.3초 안에 붙은 효과음은 한 구간(3~4.7): ' + JSON.stringify(W));
  ok(Math.abs(W[1].b - 10.4) < 1e-9, '들리는 끝 = 클립 구간 끝에서 잘림(소리 3초라도 10.4): ' + W[1].b);
  const g = (t) => SP.duckGainAt(W, t);
  ok(g(2) === 1 && Math.abs(g(3.5) - SP.DUCK.gain) < 1e-9 && g(4.7 + SP.DUCK.release + 0.01) === 1, '곡선 — 앞 1 · 효과음 동안 0.35 · 놓고 나면 1');
  ok(g(3 - SP.DUCK.attack / 2) < 1 && g(3 - SP.DUCK.attack / 2) > SP.DUCK.gain, '효과음 0.15초 전부터 내려가기 시작(중간값)');
  ok(SP.duckExpr([]) === '' && SP.duckExpr(W).startsWith('1-0.650*max(') && !/[;\[\]]/.test(SP.duckExpr(W)), 'duckExpr — 없으면 빈 문자열 · 있으면 max 로 묶음(필터 구분자 없음)');
}

console.log('\n[4] mixArgs');
{
  const bgm = { file: 'B.mp3', volume: 0.15, loop: true, t0: 0, t1: 30, tid: 'tb' };
  const mus = { file: 'M.mp3', volume: 0.3, loop: true, t0: 5, t1: 12, tid: 'tm' };
  const sfx = { file: 'S.wav', volume: 0.5, loop: true, t0: 8, t1: 11, dur: 1.2, tid: 'ts' };
  const vid = { file: 'V.mp4', volume: 1, loop: true, t0: 2, t1: 4, video: true, tid: 'tv' };
  const before = VR.mixArgs({ bgm, inserts: [mus, { ...sfx }, vid], totalSec: 30 }).join(' ');
  ok(!/eval=frame/.test(before), '옆 파일 표시가 없으면(=옛 .vrew) 곡선 없음 — 예전 인자 그대로');
  const tl = VR.fxAudio({ bgm, inserts: [mus, { ...sfx }, vid], totalSec: 30 }, { sfx: ['ts'] });
  ok(tl.inserts[1].sfx === true && tl.inserts[1].loop === false && !tl.inserts[0].sfx, 'fxAudio — 옆 파일 sfx 의 트랙만 효과음(1회)');
  const fc = (a) => a[a.indexOf('-filter_complex') + 1];
  const A = VR.mixArgs(tl); const F = fc(A).split(';');
  ok(/volume='1-0\.650\*/.test(F[0]) && /volume='1-0\.650\*/.test(F[1]), '배경음악(채널 배경음 · 음악 삽입)에 덕킹 곡선');
  ok(!/eval=frame/.test(F[2]) && !/eval=frame/.test(F[3]), '효과음·영상 소리에는 곡선 없음');
  ok(/afade=t=in:d=0\.01,/.test(F[2]) && /adelay=8000\|8000/.test(F[2]), '효과음 = 앞 페이드 0.01초 · 8초에 시작');
  const iS = A.indexOf('S.wav'); ok(iS > 0 && A[iS - 2] !== '-stream_loop', '효과음은 되풀이하지 않는다(-stream_loop 없음)');
  ok(/afade=t=in:d=0\.50/.test(F[1]), '음악 삽입 페이드는 예전 그대로(0.5초)');
  const noBgm = VR.mixArgs(VR.fxAudio({ bgm: null, inserts: [{ ...sfx }], totalSec: 30 }, { sfx: ['ts'] }));
  ok(!/eval=frame/.test(fc(noBgm)), '배경음악이 없으면 곡선을 걸 데가 없다');
}

console.log('\n[5] 실제 ffmpeg 로 섞어 재기');
{
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-sfxduck-'));
  const ff = (args) => execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...args]);
  try {
    const nar = path.join(T, 'nar.wav'), bg = path.join(T, 'bg.wav'), sx = path.join(T, 'sx.wav');
    ff(['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '10', nar]);
    ff(['-f', 'lavfi', '-i', 'sine=frequency=300:duration=4', '-ac', '2', '-ar', '44100', bg]);   // 4초 곡 → 되풀이(-stream_loop)
    ff(['-f', 'lavfi', '-i', 'anoisesrc=d=1:c=white:a=0.5', '-ac', '2', '-ar', '44100', sx]);   // 1초 잡음(첫 순간부터 꽉 찬 소리)
    const meanDb = (f, a, d) => { const r = require('child_process').spawnSync('ffmpeg', ['-hide_banner', '-ss', String(a), '-t', String(d), '-i', f, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }); const m = /mean_volume:\s*(-?[\d.]+|-inf) dB/.exec(r.stderr || ''); return m ? (m[1] === '-inf' ? -200 : +m[1]) : NaN; };
    const mix = (tl, out) => ff(['-i', nar, ...VR.mixArgs(tl), '-c:a', 'pcm_s16le', out]);
    // ⓐ 배경음악만 들리게(효과음 음량 0) → 덕킹 곡선만 잰다
    const o1 = path.join(T, 'duck.wav');
    mix(VR.fxAudio({ bgm: { file: bg, volume: 1, loop: true, tid: 'b' }, inserts: [{ file: sx, volume: 0, loop: true, t0: 4, t1: 6, dur: 1, tid: 's' }], totalSec: 10 }, { sfx: ['s'] }), o1);
    const pre = meanDb(o1, 2, 1), dip = meanDb(o1, 4.2, 0.6), post = meanDb(o1, 6.5, 1);
    console.log(`    (배경음 평균 — 앞 ${pre} dB · 효과음 동안 ${dip} dB · 뒤 ${post} dB)`);
    ok(Math.abs((dip - pre) - 20 * Math.log10(SP.DUCK.gain)) < 1.0, `효과음 동안 배경음악 ≈ ${(20 * Math.log10(SP.DUCK.gain)).toFixed(1)} dB (잰 값 ${(dip - pre).toFixed(1)} dB)`);
    ok(Math.abs(post - pre) < 0.5, '효과음이 끝나고 0.6초 뒤엔 제자리(차 ' + (post - pre).toFixed(2) + ' dB)');
    // ⓑ 판정력 — 옆 파일 표시가 없으면(옛 동작) 덕킹이 없다
    const o0 = path.join(T, 'noduck.wav');
    mix({ bgm: { file: bg, volume: 1, loop: true, tid: 'b' }, inserts: [{ file: sx, volume: 0, loop: true, t0: 4, t1: 6, dur: 1, tid: 's' }], totalSec: 10 }, o0);
    ok(Math.abs(meanDb(o0, 4.2, 0.6) - meanDb(o0, 2, 1)) < 0.5, '판정력 — 표시가 없으면 그 구간도 그대로(옛 결과와 같다)');
    // ⓒ 효과음 첫 타격 — 배경 없이 효과음만: 시작 30ms 의 크기가 0.5초 뒤와 비슷해야(0.5초 페이드였다면 −20 dB 이상 작다)
    const o2 = path.join(T, 'hit.wav');
    mix(VR.fxAudio({ bgm: null, inserts: [{ file: sx, volume: 1, loop: true, t0: 4, t1: 6, dur: 1, tid: 's' }], totalSec: 10 }, { sfx: ['s'] }), o2);
    const head = meanDb(o2, 4.012, 0.03), body = meanDb(o2, 4.4, 0.2);
    ok(body - head < 3, `효과음 시작 30ms 가 본 소리와 비슷한 크기(차 ${(body - head).toFixed(1)} dB · 짧은 페이드)`);
    const o3 = path.join(T, 'hitold.wav');
    mix({ bgm: null, inserts: [{ file: sx, volume: 1, loop: true, t0: 4, t1: 6, dur: 1, tid: 's' }], totalSec: 10 }, o3);
    ok(meanDb(o3, 4.4, 0.2) - meanDb(o3, 4.012, 0.03) > 10, '판정력 — 음악 삽입(0.5초 페이드)이면 첫 타격이 10 dB 넘게 작다');
    ok(meanDb(o2, 5.2, 0.5) < -60, '효과음은 1회만 — 끝난 뒤(5.2초~)는 조용하다');
  } finally { try { fs.rmSync(T, { recursive: true, force: true }); } catch (_) {} }
}

console.log('\n[6] 소스 — 한 곳');
{
  const B = fs.readFileSync(path.join(ROOT, 'vrew', 'vrew-builder.js'), 'utf8');
  const R = fs.readFileSync(path.join(ROOT, 'core', 'vrew-render.js'), 'utf8');
  const M = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
  ok(/_fxo\.sfx = _sfxTids/.test(B) && /fade: \{ in: !_sx, out: !_sx \}/.test(B), '빌더 — 효과음 트랙은 페이드 없이 · 트랙 id 를 옆 파일 sfx 로');
  ok((R.match(/require\('\.\/sfx-place'\)/g) || []).length === 1 && /SP\.duckExpr\(SP\.duckWins\(items\)\)/.test(R), '렌더러 — 덕킹은 core/sfx-place 한 곳의 식');
  ok(/SP\.parse\(raw\)/.test(M) && /SP\.sentenceOf\(p, d\)/.test(M) && (M.match(/_ovOnceRange\(/g) || []).length >= 4, 'main — 자동 배치는 sfx-place 로 읽고 · 1회 범위는 _ovOnceRange 한 곳');
  ok(/await _sfxAutoPlace\(projects, runCtx\)/.test(M) && M.indexOf('await _sfxAutoPlace(projects, runCtx)') < M.indexOf('// ── 4단계: .vrew 일괄 생성'), '만들기 — .vrew(4단계) 앞에서 자동 배치');
  ok(!/duck|덕킹/i.test(fs.readFileSync(path.join(ROOT, 'core', 'pipeline.js'), 'utf8').replace(/\/\/.*$/gm, '')), '덕킹 규칙을 pipeline 에 두 벌로 두지 않는다');
}

console.log(fail ? `\n❌ ${fail}/${pass + fail} 실패` : `\n✅ 효과음 배치·덕킹 ${pass}/${pass} 통과`);
process.exit(fail ? 1 : 0);
