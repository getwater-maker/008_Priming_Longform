'use strict';
/* 📁 대본 주소 D → G(v1.1.0) — 패키징 찾기 두 꼴 · 옛 주소도 같은 채널 · 편 열쇠 · 끊긴 사이의 업로드 정보 다시 채우기 */
const fs = require('fs'); const os = require('os'); const path = require('path');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-addr-'));
process.env.USERPROFILE = TMP; process.env.HOME = TMP;   // 채널 저장·옛 주소 파일을 임시 홈으로
const PK = require('../core/yt-packaging'); const IB = require('../core/inbox'); const SF = require('../core/script-folders'); const PS = require('../tts/preset-store');
let n = 0, bad = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.log('  ✗ ' + m); } else console.log('  ✓ ' + m); };
const w = (f, t = '# x\n') => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); return f; };
const PACK = '# p\n\n## 제목\n패키징 제목\n\n## 설명글\n```\n설명입니다\n\n#태그\n```\n\n## 태그\n```\n가, 나\n```\n';
try {
  if (!PS.STORE_PATH.startsWith(TMP)) throw new Error('임시 홈이 아닙니다 — 멈춤: ' + PS.STORE_PATH);
  // ── [1] 패키징 찾기 ──
  const D = path.join(TMP, 'D', '01_고전', '가채널'), G = path.join(TMP, 'G', '01_유튜브_롱폼');
  const dS = w(path.join(D, '대본', '2026_12', '[가_1224] 편.md')), dP = w(path.join(D, '패키징', '2026_12', '[가_1224] 편.md'), PACK);
  const gS = w(path.join(G, '03_대본', '01_가채널', '2026_12', '[가_1224] 편.md')), gP = w(path.join(G, '04_패키징', '01_가채널', '2026_12', '[가_1224] 편.md'), PACK);
  ok(PK.findPackagingFile(dS) === dP, '[1] D 꼴(대본 ↔ 패키징) 그대로');
  ok(PK.findPackagingFile(gS) === gP, 'G 꼴(03_대본 ↔ 04_패키징)');
  const deep = w(path.join(G, '03_대본', '01_가채널', '도서', '1권', '[가_1230] 깊은.md')), deepP = w(path.join(G, '04_패키징', '01_가채널', '도서', '1권', '[가_1230] 깊은.md'), PACK);
  ok(PK.findPackagingFile(deep) === deepP, '하위가 두 겹이어도');
  const flat = w(path.join(G, '03_대본', '01_가채널', '[가_1231] 바로.md')), flatP = w(path.join(G, '04_패키징', '01_가채널', '[가_1231] 바로.md'), PACK);
  ok(PK.findPackagingFile(flat) === flatP, '하위 폴더 없이 채널 바로 아래여도');
  const ren = w(path.join(G, '03_대본', '01_가채널', '2026_12', '[가_1226] 새 이름.md')), renP = w(path.join(G, '04_패키징', '01_가채널', '2026_12', '[가_1226] 옛 이름.md'), PACK);
  ok(PK.findPackagingFile(ren) === renP, '이름이 조금 달라도 같은 [코드] — 같은 채널 폴더 안에서');
  const only = w(path.join(G, '03_대본', '02_나채널', '2026_12', '[가_1224] 편.md'));
  ok(PK.findPackagingFile(only) === null, '🔴 같은 이름이라도 남의 채널 패키징은 집지 않는다');
  fs.rmSync(gP);
  ok(PK.findPackagingFile(gS) === null, 'G 패키징이 없으면 없음(D 것으로 조용히 넘어가지 않는다)');
  w(gP, PACK);
  // ── [2] 끊긴 사이에 만든 업로드 정보 ──
  fs.renameSync(path.join(G, '04_패키징'), path.join(G, 'off'));
  const m0 = PK.buildUploadMeta({ scriptPath: gS, fallbackTitle: '[가_1224] 편' });
  ok(m0.source === 'script' && m0.title === '편', '[2] 안 보일 때 만든 것 = 대본 제목');
  ok(PK.refillMeta(m0, gS) === m0, '아직 안 보이면 받은 그대로');
  fs.renameSync(path.join(G, 'off'), path.join(G, '04_패키징'));
  const m1 = PK.refillMeta({ ...m0, chaptersText: '00:00 처음', chapters: 3, language: 'ko' }, gS);
  ok(m1.source === 'packaging' && m1.title === '패키징 제목' && m1.tags.join() === '가,나', '돌아오면 패키징 제목·태그로');
  ok(m1.description === '설명입니다\n\n00:00 처음\n\n#태그' && m1.descriptionNoChapters === '설명입니다\n\n#태그' && m1.language === 'ko', '챕터·해시태그 자리·언어는 그대로');
  ok(!m1.notes.some((x) => /^패키징 파일/.test(x)), '「패키징이 없어」 알림을 뺀다');
  const mp = PK.buildUploadMeta({ scriptPath: gS }); ok(PK.refillMeta(mp, dS) === mp, '이미 패키징으로 만든 것은 건드리지 않는다');
  // ── [3] 옛 주소를 저절로 적는다(채널 저장) ──
  fs.mkdirSync(path.dirname(PS.STORE_PATH), { recursive: true });
  const dF = path.join(D, '대본'), gF = path.join(G, '03_대본', '01_가채널');
  fs.writeFileSync(PS.STORE_PATH, JSON.stringify([{ id: 'a', name: '가', engine: 'omnivoice', isDefault: true, scriptFolder: dF }, { id: 'b', name: '나', engine: 'omnivoice', scriptFolder: path.join(TMP, 'D', '나', '대본') }]));
  const raw = PS.loadAll(); ok(SF.withOld(raw)[0] === raw[0], '[3] 옛 주소가 없으면 채널 그대로');
  PS.update('a', { speed: 1 }); ok(!fs.existsSync(SF.file()), '다른 칸만 바꾸면 적지 않는다');
  PS.update('a', { scriptFolder: gF });
  const ch = SF.withOld(PS.loadAll());
  ok(ch[0].altFolders && ch[0].altFolders[0] === dF && !ch[1].altFolders, '대본 폴더를 바꾸면 옛 주소를 적는다');
  ok(!('altFolders' in PS.loadAll()[0]), '채널 설정 파일에는 새 칸이 생기지 않는다');
  ok(IB.pickChannel(gS, ch).preset.name === '가' && IB.pickChannel(dS, ch).preset.name === '가', '🔑 G 주소·D 주소 모두 같은 채널');
  ok(!IB.pickChannel(dS, PS.loadAll()).ok, '(옛 주소를 안 붙이면 D 는 「채널 없음」 — 시험이 가른다)');
  PS.update('b', { scriptFolder: dF });
  ok(IB.pickChannel(dS, SF.withOld(PS.loadAll())).preset.name === '나', '다른 채널이 지금 쓰는 폴더면 그 채널이 이긴다(둘 이상으로 거절되지 않는다)');
  PS.update('b', { scriptFolder: path.join(TMP, 'D', '나', '대본') });
  ok(IB.pickChannel(dS, SF.withOld(PS.loadAll())).preset.name === '나', '차례로 쓴 폴더 = 마지막에 쓴 채널 하나(둘 이상으로 거절되지 않는다)');
  PS.update('a', { scriptFolder: dF }); PS.update('a', { scriptFolder: gF });
  PS.update('a', { name: '가2' });
  ok(IB.pickChannel(dS, SF.withOld(PS.loadAll())).preset.name === '가2', '채널 이름을 바꿔도 따라간다');
  PS.update('a', { scriptFolder: dF });
  ok(SF.withOld(PS.loadAll())[0].altFolders.join() === gF, '되돌리면 옛 주소 = G (지금 주소는 목록에서 빠진다)');
  PS.remove('a'); ok(!SF.load()['가2'], '채널을 지우면 옛 주소도 지운다');
  // ── [4] 편 열쇠 ──
  ok(SF.episodeKey(gS) === SF.episodeKey(dS), '[4] 같은 [약칭_MMDD] = 같은 편(D·G)');
  ok(SF.episodeKey(gS) !== SF.episodeKey(deep), '날짜가 다르면 다른 편');
  ok(SF.episodeKey(path.join(D, '대본', 'x.md')) !== SF.episodeKey(path.join(G, '대본', 'x.md')), '열쇠가 없는 대본은 예전처럼 경로로');
  ok(SF.episodeKey('D:\\a\\B.md') === SF.episodeKey('d:\\A\\b.md'), '경로는 대소문자를 가리지 않는다');
} finally { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {} }
console.log(`\n${n - bad}/${n} 통과`); process.exit(bad ? 1 : 0);
