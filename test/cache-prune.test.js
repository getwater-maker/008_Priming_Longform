'use strict';
// node test/cache-prune.test.js — 재활용 캐시 자동 정리(core/cache-prune · v1.0.92 · 로이 「보관 1주일」).
//   지키려는 것: ① 7일 넘게 안 쓴 것만 지운다 ② 꺼내 쓰면 기한이 새로 시작된다 ③ 캐시 이름이 아닌 파일은 손대지 않는다
//               ④ 색인도 함께 줄고, 도는 사이 새로 넣은 것은 남는다 ⑤ 화면이 얼지 않게 끊어 돈다
// 🔴 진짜 캐시(~/.shots-maker)를 지우지 않게 홈을 임시로 돌린 **뒤에** 모듈을 부른다.
const fs = require('fs');
const os = require('os');
const path = require('path');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cacheprune-'));
const tmp = path.join(home, 'tmp'); fs.mkdirSync(tmp);
process.env.USERPROFILE = home; process.env.HOME = home; process.env.TEMP = tmp; process.env.TMP = tmp; process.env.TMPDIR = tmp;   // 임시 폴더도 — 진짜 %TEMP% 를 치우지 않게
if (path.resolve(os.homedir()) !== path.resolve(home) || path.resolve(os.tmpdir()) !== path.resolve(tmp)) { console.error('홈을 임시로 돌리지 못했습니다 — 중단'); process.exit(1); }

const MC = require('../core/media-cache');
const TC = require('../core/tts-cache');
const CP = require('../core/cache-prune');

let n = 0, bad = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.log('  ✗ ' + m); } };
const DAY = 86400000;
const age = (f, d) => { const t = new Date(Date.now() - d * DAY); fs.utimesSync(f, t, t); };
const ageDays = (f) => (Date.now() - fs.statSync(f).mtimeMs) / DAY;
const idxOf = (M) => JSON.parse(fs.readFileSync(path.join(M.DIR, 'index.json'), 'utf8'));
const backdateIdx = (M, k, d) => { const i = idxOf(M); i[k].ts = Date.now() - d * DAY; fs.writeFileSync(path.join(M.DIR, 'index.json'), JSON.stringify(i)); };

(async () => {
  ok(MC.DIR.startsWith(home) && TC.DIR.startsWith(home), '캐시 폴더가 임시 홈 안');
  ok(CP.KEEP_DAYS === 7, '보관 7일');

  const src = path.join(home, '원본.png'); fs.writeFileSync(src, Buffer.alloc(5000, 1));
  const wav = path.join(home, '1.wav'); fs.writeFileSync(wav, Buffer.alloc(4000, 2));
  age(src, 30); age(wav, 30);

  // [1] 넣기 — 원본이 오래됐어도 캐시는 「지금」부터 센다
  const K = ['old', 'edge', 'used', 'new'].map((p) => MC.imageKey(p, 's', '16:9', 'e'));
  const file = (k) => path.join(MC.DIR, `${k}.png`);
  K.forEach((k) => MC.put(k, src, 'png'));
  ok(K.every((k) => ageDays(file(k)) < 0.01), '넣은 시각 = 지금(원본의 옛 시각이 아니다)');
  const T = ['가', '나'].map((t) => TC.keyFor(t, 1, {}));
  T.forEach((k) => TC.put(k, wav, 1.5, 'wav'));
  ok(ageDays(path.join(TC.DIR, `${T[0]}.wav`)) < 0.01, '음성도 넣은 시각 = 지금');

  // [2] 나이 먹이기 → 하나는 꺼내 쓴다
  age(file(K[0]), 8); age(file(K[1]), 6.9); age(file(K[2]), 20); age(path.join(TC.DIR, `${T[0]}.wav`), 8);
  [K[0], K[1], K[2]].forEach((k) => backdateIdx(MC, k, 20)); backdateIdx(TC, T[0], 8);
  ok(!!MC.get(K[2]), '20일 된 캐시를 꺼내 쓴다');
  const alien = path.join(MC.DIR, '내그림.png'); fs.writeFileSync(alien, 'x'); age(alien, 99);
  const sub = path.join(MC.DIR, 'a'.repeat(40) + '.png'); fs.mkdirSync(sub); age(sub, 99);
  age(path.join(MC.DIR, 'index.json'), 99);

  const logs = [];
  const r = await CP.pruneAll({ log: (s) => logs.push(s) });
  ok(!fs.existsSync(file(K[0])), '8일 안 쓴 그림은 지운다');
  ok(fs.existsSync(file(K[1])), '6.9일은 남긴다');
  ok(fs.existsSync(file(K[2])), '방금 꺼내 쓴 그림은 남긴다');
  ok(fs.existsSync(file(K[3])), '새 그림은 남긴다');
  ok(!fs.existsSync(path.join(TC.DIR, `${T[0]}.wav`)) && !!TC.get(T[1]), '음성도 같은 규칙');
  ok(fs.existsSync(alien) && fs.existsSync(sub) && fs.existsSync(path.join(MC.DIR, 'index.json')), '캐시 이름이 아닌 파일·폴더·색인은 그대로');
  ok(r.media.files === 1 && r.media.bytes === 5000 && r.tts.files === 1, '지운 수·크기');
  ok(Object.keys(idxOf(MC)).sort().join() === [K[1], K[2], K[3]].sort().join() && !idxOf(TC)[T[0]], '색인에서도 지운 것만 빠진다');
  ok(MC.get(K[0]) === null && TC.get(T[0]) === null, '지운 것은 「없음」 → 새로 만든다');
  ok(fs.existsSync(src) && fs.existsSync(wav), '원본(출력 폴더 쪽)은 그대로');
  ok(logs.length === 1 && logs[0].includes('🧹') && !/[✗❌🐞]/u.test(logs[0]), '로그 한 줄(오류 표시 글자 없음)');
  await CP.pruneAll({ log: (s) => logs.push(s) });
  ok(logs.length === 1, '지울 것이 없으면 조용하다');

  // [3] 도는 사이 — 새로 넣은 것·방금 꺼낸 것은 남는다 · 화면이 얼지 않는다
  const many = [];
  const idx = idxOf(MC);
  for (let i = 0; i < 3000; i++) {
    const k = MC.imageKey('m' + i, 's', '16:9', 'e'); many.push(k);
    fs.writeFileSync(file(k), 'z'); age(file(k), 10); idx[k] = { ext: 'png', ts: Date.now() - 10 * DAY };
  }
  fs.writeFileSync(path.join(MC.DIR, 'index.json'), JSON.stringify(idx));
  let gap = 0, last = Date.now(); const tick = setInterval(() => { gap = Math.max(gap, Date.now() - last); last = Date.now(); }, 1);
  const p1 = CP.pruneAll({}), p2 = CP.pruneAll({});
  ok(p1 === p2, '겹쳐 부르면 한 번만 돈다');
  const lastK = many[many.length - 1], midK = many[many.length - 2];
  while (fs.existsSync(file(many[0]))) await new Promise((q) => setImmediate(q));   // 지우기가 시작된 뒤
  const reused = fs.existsSync(file(lastK)) && !!MC.get(lastK);
  MC.put(midK, src, 'png'); const mid = idxOf(MC)[midK];
  await p1; clearInterval(tick);
  ok(reused && fs.existsSync(file(lastK)) && !!idxOf(MC)[lastK], '정리 중 꺼내 쓴 것은 지우지 않는다');
  ok(fs.existsSync(file(midK)) && idxOf(MC)[midK] && idxOf(MC)[midK].ts === mid.ts, '정리 중 새로 넣은 것은 파일·색인 모두 남는다');
  ok(many.slice(0, -2).every((k) => !fs.existsSync(file(k))), '나머지는 모두 지운다');
  ok(gap < 250, `한 번에 멈춘 시간 ${gap}ms < 250ms`);

  // [3b] .vrew 만들기가 남긴 임시 파일 — 우리 이름·7일 넘은 것만
  {
    const T2 = (n, d, dir) => { const p = path.join(tmp, n); if (dir) { fs.mkdirSync(path.join(p, 'media'), { recursive: true }); fs.writeFileSync(path.join(p, 'media', 'a.mp3'), 'x'); } else fs.writeFileSync(p, 'abc'); age(p, d); return p; };
    const del = [T2('pf_tts_00000736a7.mp3', 8), T2('pf_tts_1f2e3d4c-5b6a.mp3', 30), T2('vrew_build_1785565208538', 9, true), T2('vrew_build_aB3xYz', 9, true)];
    const keep = [T2('pf_tts_00000736a8.mp3', 6), T2('vrew_build_Zz9yXw', 1, true), T2('내노래.mp3', 99), T2('vrew-asset_mp4_x', 99, true), T2('vrew_build_내작업', 99, true), T2('index.json', 99)];
    const lg = [];
    const q = await CP.pruneAll({ log: (s) => lg.push(s) });
    ok(del.every((p) => !fs.existsSync(p)), '남은 음성 사본·작업 폴더는 7일 뒤 지운다');
    ok(keep.every((p) => fs.existsSync(p)), '최근 것·남의 임시 파일은 그대로');
    ok(q.left.files === 2 && q.left.dirs === 2 && lg.length === 1 && lg[0].includes('임시 파일 정리'), '지운 수·로그 한 줄');
  }

  // [4] 배선 — 앱이 시작 때 부르고, 시험·무인 실행에서는 부르지 않는다
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8').replace(/\r\n/g, '\n');
  const at = main.indexOf("require('./core/cache-prune').pruneAll(");
  ok(at > 0 && main.indexOf("require('./core/cache-prune').pruneAll(", at + 1) < 0, 'main 에서 부르는 곳 하나');
  ok(main.slice(at - 200, at).includes('if (!process.env.PM_UI_SMOKE && !HEADLESS) {'), '시험·무인 실행은 건너뛴다');
  ok((await CP.pruneDir(path.join(home, '없는폴더'))).files === 0, '폴더가 없어도 오류 없음');

  fs.rmSync(home, { recursive: true, force: true });
  console.log(bad ? `✗ ${bad}/${n} 실패` : `✓ ${n}개 통과`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
