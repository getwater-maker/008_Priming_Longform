'use strict';
/**
 * node test/music.test.js — 🎵 음악 탭 1~2단계(v1.0.81 · core/music-service · core/music-phase)
 *   [1] 제작 요청 정규화 — 배경음악은 가사 비움 + 연주곡 못박기 · 보컬곡은 가사 필수 · 길이 10~600 · 시드
 *   [2] 가짜 ACE 엔진(API.md 꼴)으로 요청 → 대기 → 생성 중 → 완료 → MP3 받기 · 버전(v2) · 기록 줄
 *   [3] 엔진이 꺼져 있으면 요청 거절 · 포트가 옮겨 가도(23766) 찾는다 · GPU 가 바쁘면 거절
 *   [4] 저장 분리 — 음악 기록은 PM_MUSIC_HOME 안에만(영상·출판 파일을 만들지 않는다) · 다시 열면 그대로
 *   [5] 진행 단계 이름(엔진 시작 중 → 대기 → 생성 중 → 받는 중 → 완료) · ⛔ % 없음
 *   [6] 정적 — 커버(score·SheetSage2) 미사용 · 바깥 링크는 openLink · 정규화 한 곳 · 판 등록 · ACE Music 링크(화면·앱 정보)
 *   [7] 판별력 — 고치기 전 꼴(정규화가 음악을 롱폼으로)이면 [6] 이 실제로 실패한다
 */
const fs = require('fs'), path = require('path'), os = require('os');
const ROOT = path.join(__dirname, '..');
let n = 0, bad = 0;
const ok = (c, m) => { n++; if (c) console.log('  ✓ ' + m); else { bad++; console.log('  ✗ ' + m); } };
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-music-'));
process.env.PM_MUSIC_HOME = HOME;
const { MusicService, normRequest } = require('../core/music-service');
const MP = require('../core/music-phase');

// ── 가짜 ACE 엔진(repo/docs/API.md 의 응답 꼴) ──
function fakeEngine({ port = 23765, on = true } = {}) {
  const E = { port, on, songs: new Map(), posts: [], n: 0 };
  const res = (code, body, bin) => ({ ok: code < 400, status: code, json: async () => body, text: async () => JSON.stringify(body || ''), arrayBuffer: async () => (bin || Buffer.alloc(0)).buffer.slice((bin || Buffer.alloc(0)).byteOffset, (bin || Buffer.alloc(0)).byteOffset + (bin || Buffer.alloc(0)).length) });
  E.fetch = async (url, opt = {}) => {
    const u = new URL(url);
    if (!E.on || Number(u.port) !== E.port) throw new Error('connect ECONNREFUSED');
    const p = u.pathname, m = (opt.method || 'GET');
    if (p === '/api/identity') return res(200, { service: 'acemusic', version: '0.1.1' });
    if (p === '/api/info') return res(200, { readiness: 'ready', busy: false, running: [], queued: [] });
    if (p === '/api/sessions' && m === 'POST') {
      const body = JSON.parse(opt.body); E.posts.push(body);
      const id = (++E.n).toString(16).padStart(32, '0');
      E.songs.set(id, { status: 'queued', step: 0, body });
      return res(200, { id, status: 'queued', options: { ...body, seed: body.seed == null ? 777 : body.seed }, song: { title: 'x' }, batch: [id] });
    }
    let mm = /^\/api\/sessions\/([a-f0-9]{32})\/(events|mp3|wav|stop|song)$/.exec(p);
    if (mm) {
      const s = E.songs.get(mm[1]); if (!s) return res(404, { error: 'unknown session or range' });
      if (mm[2] === 'song') return res(200, {});
      if (mm[2] === 'stop') { s.status = 'stopped'; return res(200, { id: mm[1], status: 'stopped' }); }
      if (mm[2] === 'events') {
        s.step++;
        const ev = [];
        if (s.status === 'stopped') { /* 중지된 곡은 그대로 */ } else if (s.step === 1) { s.status = 'running'; ev.push({ seq: 1, event: 'status', status: 'running' }, { seq: 2, event: 'lm_progress', stage: 'plan', tokens: 3 }); }
        else if (s.step === 2) ev.push({ seq: 3, event: 'lm_progress', stage: 'music', tokens: 80 }, { seq: 4, event: 'audio', start: 0, end: 48000 * 12, sample_rate: 48000 });
        else if (s.step === 3) { s.status = 'complete'; ev.push({ seq: 5, event: 'audio', start: 0, end: 48000 * 30, sample_rate: 48000 }, { seq: 6, event: 'status', status: 'complete' }); }
        return res(200, { events: ev, status: s.status });
      }
      if (mm[2] === 'mp3' || mm[2] === 'wav') return s.status === 'complete' ? res(200, null, Buffer.from('ID3fake-' + mm[2])) : res(400, { error: 'no audio' });
    }
    return res(404, { error: 'not found' });
  };
  return E;
}

(async () => {
  console.log('\n[1] 제작 요청 정규화');
  const bgm = normRequest({ kind: 'bgm', mood: 'calm morning', instruments: 'gayageum', duration: 30, lyrics: '버려질 가사' });
  ok(bgm.body.lyrics === '' && /instrumental, no vocals$/.test(bgm.body.caption), '배경음악 = 가사 비움 + 「instrumental, no vocals」');
  ok(bgm.body.caption === 'calm morning, gayageum, instrumental, no vocals', '설명 = 분위기, 악기, 연주곡');
  ok(!('seed' in bgm.body), '시드를 비우면 보내지 않는다(엔진이 뽑는다)');
  ok(normRequest({ mood: 'x', duration: 30, seed: '42' }).body.seed === 42, '시드 42 → 그대로');
  const thr = (a) => { try { normRequest(a); return ''; } catch (e) { return e.message; } };
  ok(/가사/.test(thr({ kind: 'vocal', mood: 'pop', duration: 60 })), '보컬곡인데 가사 없음 → 거절');
  ok(/분위기나 악기/.test(thr({ duration: 60 })), '분위기·악기 모두 빔 → 거절');
  ok(/10~600/.test(thr({ mood: 'x', duration: 5 })) && /10~600/.test(thr({ mood: 'x', duration: 900 })), '길이 5초·900초 → 거절');
  const voc = normRequest({ kind: 'vocal', mood: 'ballad', duration: 60, lyrics: '[Verse]\n안녕' });
  ok(voc.body.lyrics === '[Verse]\n안녕' && !/instrumental/.test(voc.body.caption), '보컬곡 = 가사 그대로 · 연주곡 표시 없음');

  console.log('\n[2] 가짜 엔진 — 요청부터 받기까지');
  const E = fakeEngine();
  let gpu = null;
  const svc = new MusicService({ home: HOME, fetchImpl: E.fetch, gpuBusy: () => gpu });
  const st0 = await svc.status();
  ok(st0.state === 'ready' && st0.base === 'http://127.0.0.1:23765', '엔진 찾기 · 준비됨');
  const a = await svc.create({ title: '장터 아침', purpose: '도입부', kind: 'bgm', mood: 'calm', instruments: 'gayageum', duration: 30 });
  ok(/^[a-f0-9]{32}$/.test(a.id) && a.version === 1 && a.seed === 777, '곡 번호(32자) · v1 · 엔진이 뽑은 시드 기록');
  ok(E.posts[0].duration === 30 && E.posts[0].lyrics === '', 'POST /api/sessions 본문 = 길이·빈 가사');
  ok(MP.phaseOf(svc.list().songs[0], 'ready') === 'waiting', '보낸 직후 = 대기');
  await svc.poll();
  let s = svc.list().songs[0];
  ok(MP.phaseOf(s, 'ready') === 'running' && s.stage === 'plan', '생성 중 · 단계 = plan(엔진이 준 이름)');
  await svc.poll(); s = svc.list().songs[0];
  ok(Math.round(s.audioSec) === 12 && s.stage === 'music', '만든 소리 12초 = audio 이벤트 end/48000(지어낸 % 아님)');
  await svc.poll(); s = svc.list().songs[0];
  ok(s.phase === 'done' && MP.phaseOf(s, 'ready') === 'done', '완료(받기까지 끝)');
  ok(s.file && fs.readFileSync(s.file, 'utf8') === 'ID3fake-mp3' && s.file.startsWith(path.join(HOME, 'audio')), 'MP3 를 음악함 폴더에 받음');
  ok(s.seconds === 30, '실제 길이 30초 기록');
  const wav = await svc.audioFile(a.id, 'wav');
  ok(fs.readFileSync(wav, 'utf8') === 'ID3fake-wav', 'WAV 는 저장할 때 받는다');
  const b = await svc.create({ title: '장터 아침', kind: 'bgm', mood: 'calm, brighter', duration: 30, parentId: a.id });
  ok(b.version === 2 && b.root === a.id && b.parentId === a.id, '새 버전 = v2 · 원곡에 이어짐');
  ok(fs.existsSync(s.file), '새 버전을 만들어도 원곡 파일은 그대로');
  const logTxt = svc.list().log.map((x) => x.text).join(' | ');
  ok(/요청: 장터 아침 \(배경음악 · 30초\)/.test(logTxt) && /완료: 장터 아침 · 30초/.test(logTxt) && /v2/.test(logTxt), '기록 줄 = 요청·완료');
  await svc.stop(b.id);
  await svc.poll();
  ok(svc.get(b.id).phase === 'done' && svc.get(b.id).status === 'stopped', '중지 → 중지됨(소리가 없으면 파일 없이 끝)');
  ok(svc.activeCount() === 0, '만드는 곡 0');

  console.log('\n[3] 엔진 꺼짐 · 포트 이동 · GPU 바쁨');
  E.on = false;
  ok((await svc.status()).state === 'off', '엔진 꺼짐 = off');
  let err = ''; try { await svc.create({ mood: 'x', duration: 30 }); } catch (e) { err = e.message; }
  ok(/꺼져/.test(err), '꺼져 있으면 요청 거절(사람 말)');
  E.on = true; E.port = 23766;
  ok((await svc.status()).base === 'http://127.0.0.1:23766', '엔진이 23766 으로 옮겨 가도 찾는다');
  gpu = '음성·그림 만들기';
  err = ''; try { await svc.create({ mood: 'x', duration: 30 }); } catch (e) { err = e.message; }
  ok(/음성·그림 만들기 중/.test(err), 'GPU 를 다른 작업이 쓰면 거절');
  gpu = null;
  svc.starting = Date.now(); E.on = false;
  ok((await svc.status()).state === 'starting', '[엔진 켜기] 직후 응답 전 = 켜는 중');
  E.on = true;

  console.log('\n[4] 저장 분리 · 다시 열기');
  const files = fs.readdirSync(HOME).sort();
  ok(JSON.stringify(files) === JSON.stringify(['audio', 'library.json']), '음악 폴더 안 = library.json · audio/ 뿐: ' + files.join(','));
  svc.draftSave({ title: '쓰던 요청', mood: 'm' });
  const svc2 = new MusicService({ home: HOME, fetchImpl: E.fetch });
  ok(svc2.list().songs.length === 2 && svc2.draftGet().title === '쓰던 요청', '다시 열면 곡·요청 칸 그대로');
  ok(svc.settings().target === 'local', '생성 위치 = 이 PC(메인 PC 는 다음 단계)');

  console.log('\n[4b] [엔진 켜기] = ACE Music 데스크톱 앱 > start.ps1 (v1.0.91)');
  const { aceDesktopExe } = require('../core/music-service');
  ok(aceDesktopExe({ LOCALAPPDATA: 'C:\\U\\AppData\\Local' }) === path.join('C:\\U\\AppData\\Local', 'ACE Music', 'acemusic-desktop.exe'), '앱 경로 = LOCALAPPDATA\\ACE Music\\acemusic-desktop.exe');
  ok(aceDesktopExe({}) === '', 'LOCALAPPDATA 가 없으면 앱 없음');
  const EH = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-ace-'));
  const ps1Dir = path.join(EH, 'flash'); fs.mkdirSync(ps1Dir); fs.writeFileSync(path.join(ps1Dir, 'start.ps1'), '#');
  const exe = path.join(EH, 'ACE Music', 'acemusic-desktop.exe');
  const E3 = fakeEngine({ on: false });
  const calls = [];
  const mk = (o) => new MusicService({ home: path.join(EH, 'lib' + calls.length + Math.random()), fetchImpl: E3.fetch, defaultEnginePath: ps1Dir,
    spawnEngine: (p) => calls.push(['ps1', p]), spawnDesktop: (p) => calls.push(['desktop', p]), ...o });
  // 앱이 없으면(판매판·시험) 지금처럼 start.ps1
  let sv = mk({ desktopExe: exe });
  ok(sv.settings().launcher === 'ps1' && sv.settings().canStart && !sv.settings().hasDesktop, '앱 파일이 없으면 launcher = ps1');
  await sv.engineStart();
  ok(calls.length === 1 && calls[0][0] === 'ps1' && calls[0][1] === path.join(ps1Dir, 'start.ps1'), '앱이 없으면 start.ps1 을 켠다');
  // 앱이 있으면 앱
  fs.mkdirSync(path.dirname(exe)); fs.writeFileSync(exe, 'MZ');
  sv = mk({ desktopExe: exe });
  ok(sv.settings().launcher === 'desktop' && sv.settings().desktopExe === exe, '앱 파일이 있으면 launcher = desktop');
  const r = await sv.engineStart();
  ok(calls.length === 2 && calls[1][0] === 'desktop' && calls[1][1] === exe && r.state === 'starting', '앱이 있으면 데스크톱 앱을 켠다(start.ps1 은 안 켠다)');
  // 이미 켜져 있으면(앱이 띄운 23765) 새로 띄우지 않는다
  E3.on = true;
  const r2 = await sv.engineStart();
  ok(calls.length === 2 && r2.state === 'ready', '엔진이 이미 켜져 있으면 아무것도 띄우지 않는다');
  // 앱을 띄울 길이 없는 실행(시험 main = desktopExe '') → start.ps1 그대로
  E3.on = false;
  sv = mk({ desktopExe: '' });
  ok(sv.settings().launcher === 'ps1', 'desktopExe 를 주지 않으면(시험) start.ps1 길 그대로');
  sv = mk({ desktopExe: exe, spawnDesktop: undefined });
  ok(sv.settings().launcher === 'ps1', '앱을 띄울 함수가 없으면 start.ps1 길');
  // 둘 다 없으면 켤 수 없다(사람 말)
  sv = mk({ desktopExe: '', defaultEnginePath: path.join(EH, 'none') });
  let e4 = ''; try { await sv.engineStart(); } catch (e) { e4 = e.message; }
  ok(!sv.settings().canStart && /start\.ps1 을 찾지 못했습니다/.test(e4), '앱도 start.ps1 도 없으면 켜지 않고 알린다');
  // 정적: main 은 시험(PM_MUSIC_HOME·PM_UI_SMOKE)이면 앱 경로를 넘기지 않는다 · 사용자 이름을 박지 않는다
  const mainSrc = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
  ok(/desktopExe: process\.env\.PM_MUSIC_HOME \|\| process\.env\.PM_UI_SMOKE \? '' : require\('\.\/core\/music-service'\)\.aceDesktopExe\(\)/.test(mainSrc), 'main: 시험이면 앱 경로 없음 · 경로는 aceDesktopExe 한 곳');
  ok(!/Pink-Desktop|AppData\\\\Local\\\\ACE Music/i.test(mainSrc + fs.readFileSync(path.join(ROOT, 'core/music-service.js'), 'utf8')), '사용자 경로를 코드에 박지 않는다');
  fs.rmSync(EH, { recursive: true, force: true });

  console.log('\n[5] 진행 단계 이름');
  ok(MP.phaseOf({ phase: 'engine', status: 'queued' }, 'warming') === 'engine', '엔진이 모델을 올리는 중 = 엔진 시작 중');
  ok(MP.phaseOf({ phase: 'download', status: 'complete' }, 'ready') === 'download', '받는 중');
  ok(Object.values(MP.PHASE_LABEL).join() === '엔진 시작 중,대기,생성 중,받는 중,완료,중지됨,실패', '단계 이름 순서');
  const view = fs.readFileSync(path.join(ROOT, 'renderer/src/MusicView.jsx'), 'utf8');
  ok(!/%\s*['"`<]|progress\s*\*\s*100|Math\.round\([^)]*\*\s*100\)/.test(view), '화면에 % 계산 없음');

  console.log('\n[6] 정적 검사');
  const svcSrc = fs.readFileSync(path.join(ROOT, 'core/music-service.js'), 'utf8').replace(/^\s*(\/\/|\*).*$/gm, '');
  ok(!/\/score|sheetsage|\/api\/cover/i.test(svcSrc), '커버(score·SheetSage2) 호출 없음');
  const main = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
  const musicBlock = main.slice(main.indexOf('// ── 🎵 음악(v1.0.81'), main.indexOf("ipcMain.handle('music-link'") + 400);
  ok(!/shell\.openExternal/.test(musicBlock) && /openLink\(/.test(musicBlock) && /https:\/\/acemusic\.ai/.test(musicBlock), '바깥 링크 = openLink · acemusic.ai');
  ok(/args\.mode === 'music'/.test(main.slice(main.indexOf("ipcMain.handle('set-mode'"), main.indexOf("ipcMain.handle('set-mode'") + 600)), "main set-mode 가 music 을 롱폼으로 보내지 않는다");
  const app = fs.readFileSync(path.join(ROOT, 'renderer/src/App.jsx'), 'utf8');
  const checkApp = (src) => {
    const p = [];
    if (/setMode\(\s*r\.mode === 'book' \? 'book' : 'longform'\s*\)/.test(src)) p.push('옛 정규화(음악 → 롱폼)가 남았다');
    if (!/const UI_MODES = \[[^\]]*'music'/.test(src)) p.push('UI_MODES 에 music 없음');
    if (!/feat\('music'\) && <button data-testid="music-tab"/.test(src)) p.push('🎵 음악 버튼이 판 판정 없이 있다');
    if (!/isMusic \? <MusicView/.test(src)) p.push('음악 화면 연결 없음');
    return p;
  };
  const probs = checkApp(app);
  ok(probs.length === 0, '렌더러 모드 정규화 한 곳 · 버튼 · 화면' + (probs.length ? ' — ' + probs.join(' / ') : ''));
  const ED = require('../core/edition');
  ok(ED.has('music', 'studio') && !ED.has('music', 'member') && ED.channelFeature('music-create') === 'music', '판 등록 = music(로이판 · 회원판은 7단계)');
  ok(/data-testid="ace-music-link"/.test(view) && /acct-ace-music/.test(fs.readFileSync(path.join(ROOT, 'renderer/src/AccountPage.jsx'), 'utf8')), 'ACE Music 링크 = 음악 화면 · 앱 정보(계정 화면)');
  ok(!fs.existsSync(path.join(ROOT, 'core/music-mcp.js')) && !fs.existsSync(path.join(ROOT, 'core/music-bridge.js')), '3단계(MCP)·5단계(가족 원격) 파일은 이번 범위 밖');

  console.log('\n[7] 판별력');
  const old = app.replace(/setMode\(uiModeOf\(r\.mode\)\)/, "setMode(r.mode === 'book' ? 'book' : 'longform')");
  ok(old !== app && checkApp(old).length > 0, '옛 정규화로 되돌리면 [6] 이 잡는다');
  ok(checkApp(app.replace("{feat('music') && <button data-testid=\"music-tab\"", '{<button data-testid="music-tab"')).length > 0, '판 판정을 빼면 [6] 이 잡는다');

  fs.rmSync(HOME, { recursive: true, force: true });
  console.log(`\n${n - bad}/${n} 통과`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
