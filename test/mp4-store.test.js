'use strict';
// node test/mp4-store.test.js — 🎬 다 구운 MP4 를 잃지 않는다 · 최종 이름엔 온전한 파일만 (v1.0.99 · 요청서 2026-12-23)
//   ⛔ 진짜 드라이브·유튜브를 건드리지 않는다 — 임시 폴더를 드라이브처럼 보고(DW._setMount) 이름을 바꿔 「끊김」을 흉내 낸다.
const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mp4store-'));
process.env.PM_UI_SMOKE = '1'; process.env.PM_MP4_PARK = path.join(TMP, 'pc');
const DW = require('../core/drive-watch'), MS = require('../core/mp4-store');
const FF = require('../core/media-utils').getFfmpegPath();
let n = 0, bad = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.log('  ✗ ' + m); } else console.log('  ✓ ' + m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const G = path.join(TMP, 'G'), OFF = path.join(TMP, 'G_끊김'), UP = path.join(G, '01_업로드'), DEST = path.join(UP, '[고전_1223] 시험.mp4');
// 윈도우는 방금 닫힌 파일·백신 검사 때문에 폴더 이름 바꾸기가 잠깐 막힌다 → 시험 도우미만 짧게 다시 한다(받는 쪽이 이미 있으면 진짜 잘못이니 바로 던진다)
const mv = (a, b) => { for (let i = 0; ; i++) { try { return fs.renameSync(a, b); } catch (e) { if (i > 40 || fs.existsSync(b)) throw Object.assign(e, { message: e.message + (fs.existsSync(b) ? ' (받는 자리가 이미 있음: ' + fs.readdirSync(b).join(',') + ')' : '') }); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50); } } };
const cut = () => mv(G, OFF), back = () => mv(OFF, G);
const mp4s = (d) => (fs.existsSync(d) ? fs.readdirSync(d).filter((f) => /\.mp4$/i.test(f)) : []);
const src = path.join(TMP, 'src.mp4');
const fresh = () => { const p = path.join(TMP, 'bake', 'final.mp4'); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.copyFileSync(src, p); return p; };
const kept = () => MS.list().length;
const info = (x = {}) => ({ baseName: 'b', outRoot: G, scriptPath: 's.md', fp: 'F', ...x });

(async () => {
  execFileSync(FF, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=12', '-f', 'lavfi', '-i', 'sine=440:d=12', '-c:v', 'libx264', '-preset', 'ultrafast', '-b:v', '12M', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', src]);
  const size = fs.statSync(src).size, body = fs.readFileSync(src);
  fs.mkdirSync(G); DW._setMount(G); DW._setPoll(100); MS._setRetry([50, 50, 50]); MS._forceCopy = false;
  // 드라이브가 다른 상황(EXDEV)을 만든다 — 보관 자리 → 저장 폴더 이름 바꾸기만 막는다
  const realRename = fs.promises.rename; let xdev = true;
  fs.promises.rename = async (a, b) => { if (xdev && path.basename(a) === 'final.mp4' && path.resolve(b).startsWith(G)) throw Object.assign(new Error('EXDEV'), { code: 'EXDEV' }); return realRename(a, b); };

  console.log('[1] 평소 — 임시 이름으로 복사하고 크기를 확인한 뒤 이름을 바꾼다');
  { const seen = new Set(); let peek = true;
    const w = (async () => { while (peek) { for (const f of (fs.existsSync(UP) ? fs.readdirSync(UP) : [])) seen.add(f + '|' + (fs.existsSync(path.join(UP, f)) ? fs.statSync(path.join(UP, f)).size : 0)); await new Promise(setImmediate); } })();
    const r = await MS.save(fresh(), DEST, { info: info() }); peek = false; await w;
    ok(r.ok && fs.readFileSync(DEST).equals(body), '저장된 내용이 구운 것과 같다');
    ok([...seen].some((x) => x.includes('.priming-part')) && [...seen].filter((x) => /\.mp4\|/.test(x)).every((x) => +x.split('|')[1] === size), '복사 중에는 .priming-part 만 보이고, .mp4 는 처음부터 온전한 크기로 나타난다');
    ok(!MS.PART.endsWith('.mp4') && mp4s(UP).length === 1 && fs.readdirSync(UP).length === 1, '임시 파일이 남지 않는다');
    ok(kept() === 0 && !fs.existsSync(path.join(TMP, 'bake', 'final.mp4')), '크기를 확인한 뒤 보관본을 지운다');
    ok((await MS.checkWhole(DEST)).noted === true, '온전한 파일로 적어 둔다(올릴 때 다시 읽지 않는다)');
    fs.rmSync(DEST); }

  console.log('[2] 기준 ① 옮기기 직전 끊김 → 기다렸다가 저장(다시 굽지 않음)');
  { const f = fresh(), logs = []; cut();
    setTimeout(back, 700);
    const t0 = Date.now(), r = await MS.save(f, DEST, { info: info(), log: (m) => logs.push(m) });
    ok(r.ok && Date.now() - t0 >= 600 && fs.statSync(DEST).size === size && kept() === 0, '돌아온 뒤 저절로 저장된다');
    ok(logs.some((l) => /드라이브가 안 보여 기다리는 중/.test(l)) && logs.some((l) => /돌아왔습니다/.test(l)), '「안 보여 기다리는 중」·「돌아왔습니다」를 알린다');
    fs.rmSync(DEST); }

  console.log('[3] 기준 ② 오래 안 돌아옴 + 앱이 꺼짐 → 보관본이 남고, 다음 실행이 옮긴다');
  { cut(); let quit = false;
    const child = require('child_process').spawn(process.execPath, ['-e', `const DW=require(${JSON.stringify(path.join(__dirname, '..', 'core', 'drive-watch.js'))}),MS=require(${JSON.stringify(path.join(__dirname, '..', 'core', 'mp4-store.js'))});DW._setMount(process.argv[1]);DW._setPoll(100);MS.save(process.argv[2],process.argv[3],{info:{baseName:'b',outRoot:process.argv[1],scriptPath:'s.md',fp:'F',upload:{channelId:'가짜',meta:{title:'t'}}},log:console.log});`, G, fresh(), DEST], { env: process.env });
    child.on('exit', () => { quit = true; });
    await new Promise((r) => child.stdout.on('data', (b) => { if (/기다리는 중/.test(String(b))) r(); }));
    child.kill(); while (!quit) await sleep(20);
    const j = MS.list()[0];
    ok(kept() === 1 && fs.statSync(MS.mp4Of(j.id)).size === size && !fs.existsSync(G), '기다리다 꺼져도 구운 MP4 와 기록이 이 PC 에 남는다');
    ok(j.upload && j.upload.meta.title === 't' && j.dest === DEST, '저장할 자리와 업로드 정보도 함께 남는다');
    ok((await MS.deliver(j.id, { wait: false })).gone && kept() === 1, '아직 끊겨 있으면 기다리지 않고 물러난다(보관본 그대로)');
    back();
    const [a, b] = await Promise.all([MS.deliver(j.id, { keep: true, wait: false }), MS.deliver(j.id, { keep: true, wait: false })]);
    ok(a.ok && b.ok && fs.readFileSync(DEST).equals(body), '돌아오면 옮긴다(둘이 한꺼번에 불러도 한 번)');
    ok(MS.readJob(j.id).delivered === true && !fs.existsSync(MS.mp4Of(j.id)), '업로드가 남은 것은 기록만 남긴다(파일은 크기 확인 뒤 지움)');
    MS.drop(j.id); fs.rmSync(DEST); }

  console.log('[4] 기준 ③ 복사하는 도중 끊김 → 반쪽 .mp4 가 없다');
  { let hit = 0, off = false, t0 = 0; const f = fresh(), logs = [];
    const realStat = fs.promises.stat;   // 열린 파일이 있어 폴더 이름은 못 바꾼다 — 드라이브 뿌리만 「안 보임」으로 답하게 한다
    fs.promises.stat = async (p, ...a) => { if (off && path.resolve(String(p)) === path.resolve(G)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); return realStat(p, ...a); };
    const r = await MS.save(f, DEST, { info: info(), log: (m) => logs.push(m), onBytes: async (p) => {
      if (hit++) return;
      ok(p < size && mp4s(UP).length === 0 && fs.readdirSync(UP).some((x) => x.endsWith(MS.PART)), `복사 도중(${Math.round(p / size * 100)}%) 최종 이름에는 아무것도 없다`);
      off = true; t0 = Date.now(); setTimeout(() => { off = false; }, 600);
      throw Object.assign(new Error('drive gone'), { code: 'EIO' });
    } });
    fs.promises.stat = realStat;
    ok(Date.now() - t0 >= 600 && logs.some((l) => /안 보여 기다리는 중/.test(l)), '끊긴 동안은 다시 쓰지 않고 기다린다');
    ok(r.ok && hit > 1 && fs.readFileSync(DEST).equals(body) && fs.readdirSync(UP).length === 1, '돌아온 뒤 처음부터 다시 복사해 온전히 저장된다(찌꺼기 없음)');
    fs.rmSync(DEST); }
  { // 복사 도중 앱이 꺼짐
    let quit = false;
    const child = require('child_process').spawn(process.execPath, ['-e', `const fs=require('fs');const rn=fs.promises.rename;fs.promises.rename=async(a,b)=>{if(a.endsWith('final.mp4')&&!b.includes('pc'))throw Object.assign(new Error('x'),{code:'EXDEV'});return rn(a,b)};const MS=require(${JSON.stringify(path.join(__dirname, '..', 'core', 'mp4-store.js'))});MS.save(process.argv[1],process.argv[2],{info:{baseName:'b',outRoot:'',scriptPath:'s.md'},onBytes:()=>{console.log('half');return new Promise(()=>{setInterval(()=>{},1000)})}});`, fresh(), DEST], { env: process.env });
    child.on('exit', () => { quit = true; });
    await new Promise((r) => child.stdout.on('data', r)); child.kill(); while (!quit) await sleep(20);
    ok(mp4s(UP).length === 0 && kept() === 1, '복사 도중 앱이 꺼져도 .mp4 는 없고 보관본은 온전하다');
    const r = await MS.deliver(MS.list()[0].id, { wait: false });
    ok(r.ok && fs.readFileSync(DEST).equals(body) && fs.readdirSync(UP).length === 1, '다음 실행이 찌꺼기를 덮고 온전히 옮긴다'); }

  console.log('[5] 저장이 안 되는 다른 까닭 · 중단 · 새 파일 보호');
  { const old = fs.promises.rename; fs.promises.rename = async (a, b) => { if (path.resolve(b) === path.resolve(DEST)) throw Object.assign(new Error('잠김'), { code: 'EPERM' }); return old(a, b); };
    const r = await MS.save(fresh(), DEST, { info: info() }); fs.promises.rename = old;
    ok(!r.ok && r.parked && !r.cancelled && kept() === 1, '파일이 잠겨 있으면 보관하고 물러난다(버리지 않음)');
    ok(MS.findFor(DEST).fp === 'F', '다음 만들기가 이 보관본을 찾는다');
    fs.utimesSync(DEST, new Date(Date.now() + 60000), new Date(Date.now() + 60000)); fs.appendFileSync(DEST, 'x'); fs.utimesSync(DEST, new Date(Date.now() + 60000), new Date(Date.now() + 60000));
    const nw = await MS.deliver(MS.list()[0].id, { wait: false });
    ok(nw.newer && fs.statSync(DEST).size === size + 1 && fs.existsSync(MS.mp4Of(MS.list()[0].id)), '저장 폴더에 더 새 파일이 있으면 덮지 않고, 보관본도 지우지 않는다');
    MS.drop(MS.list()[0].id); fs.rmSync(DEST);
    cut(); let stop = false; setTimeout(() => { stop = true; }, 300);
    const s = await MS.save(fresh(), DEST, { info: info(), isAborted: () => stop }); back();
    ok(s.cancelled && s.parked && MS.list()[0].hold === true, '■ 중단하면 보관만 한다(저절로 옮기거나 올리지 않게 표시)');
    const p2 = await MS.park(fresh(), DEST, info({ fp: 'F2' }));
    ok(MS.list().find((j) => j.id !== p2.id).superseded === true && MS.findFor(DEST).id === p2.id, '같은 자리로 갈 새 판을 구우면 옛 판은 저절로 옮기지 않는다(파일은 남김)');
    for (const j of MS.list()) MS.drop(j.id); }

  console.log('[6] 올리기 전 온전함 확인 — 길이가 아니라 끝까지');
  { const half = path.join(TMP, 'half.mp4'), hole = path.join(TMP, 'hole.mp4'), good = path.join(TMP, 'good.mp4');
    fs.writeFileSync(half, body.subarray(0, Math.floor(size * 0.45)));
    fs.writeFileSync(hole, Buffer.concat([body.subarray(0, Math.floor(size * 0.45)), Buffer.alloc(size - Math.floor(size * 0.45))]));   // 윈도우 복사 = 자리를 먼저 잡아 크기는 맞다
    fs.copyFileSync(src, good);
    const dur = Number(await require('../core/media-utils').getMediaDuration(half)) || 0;
    ok(Math.abs(dur - 12) < 0.3, `(전제) 반쪽 파일도 길이는 멀쩡해 보인다 — ${dur.toFixed(2)}초`);
    const a = await MS.checkWhole(half), b = await MS.checkWhole(hole), c = await MS.checkWhole(good);
    ok(!a.ok && /잘려/.test(a.error), '잘린 파일을 잡는다 — ' + a.error);
    ok(!b.ok && await MS.checkBoxes(hole) === '', '크기는 맞고 속이 빈 파일도 잡는다 — ' + b.error);
    ok(c.ok && !c.noted && (await MS.checkWhole(good)).noted, '온전한 파일은 통과하고 다음부터는 바로');
    fs.appendFileSync(good, 'zz'); ok(!(await MS.checkWhole(good)).ok, '적어 둔 뒤 파일이 바뀌면 다시 본다'); }

  console.log('[7] 끊김 판정 — 폴더만 없는 것은 끊김이 아니다');
  { DW._setMount('');
    ok(DW.mountOf('G:\\공유 드라이브\\priming-app\\로이\\x') === 'G:\\공유 드라이브\\priming-app' && DW.mountOf('G:\\내 드라이브\\a\\b') === 'G:\\내 드라이브' && DW.mountOf('D:\\a\\b') === 'D:\\', '드라이브 = 뿌리(구글 드라이브는 공유 드라이브 이름까지)');
    ok(!(await DW.missing(path.join(TMP, '없는폴더', 'x'))), '드라이브는 있고 폴더만 없으면 새로 만들 폴더다');
    const P = require('../core/pipeline'); let k = 0;
    ok(await P.retryFs(async () => { if (!k++) throw Object.assign(new Error('x'), { code: 'EBUSY' }); return 7; }, '시험') === 7, 'retryFs 는 비동기 쓰기의 실패도 다시 한다'); }

  console.log('[8] 소스 — 저장은 한 길');
  { const R = fs.readFileSync(path.join(__dirname, '..', 'core', 'vrew-render.js'), 'utf8'), M = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8'), S = fs.readFileSync(path.join(__dirname, '..', 'core', 'mp4-store.js'), 'utf8');
    ok(!/(copyFileSync|renameSync)\([^\n]*opts\.outPath/.test(R) && /mp4-store'\)\.save\(tmpOut, opts\.outPath/.test(R), '렌더러는 최종 이름에 직접 쓰지 않는다');
    ok(!/copyFileSync|execFileSync|spawnSync/.test(S), '큰 파일 복사·검사는 모두 비동기');
    ok((M.match(/YT\.uploadVideo\(/g) || []).length === 1 && M.indexOf('const rd = await _uploadReady(file, title);') > 0 && M.indexOf('const rd = await _uploadReady(file, title);') < M.indexOf('YT.uploadVideo('), '업로드 입구는 하나이고 온전함 확인이 앞에 있다'); }
  fs.promises.rename = realRename;
})().catch((e) => { bad++; console.log('  ✗ 예외 ' + e.stack); }).finally(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {} console.log(`\nmp4-store: ${n - bad}/${n} 통과`); process.exit(bad ? 1 : 0); });
