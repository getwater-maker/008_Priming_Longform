'use strict';
/**
 * node test/playlist.test.js — 🎵 플리 P1(v1.0.83 · 설계 docs/설계_플리영상_2026-12-13.md)
 *   [1] 카테고리 16개 — 번호 고정 · 이름·낱말로 고르기(「시니어 한국 트롯트 댄스풍」= 15)
 *   [2] 제작안 — Claude 질문(카테고리 규칙 포함) · 답 검증(연주곡 가사 비움 · 보컬곡 가사 필수 · 실존 가수 흉내 거절)
 *   [3] 여러 곡 줄 — 대표 곡 2개 → 나머지 · 한 번에 한 곡 · 곡 화면 요청은 줄이 도는 동안 거절 · 엔진 끄기 거절
 *   [4] 끊기면 이어서 — 엔진이 꺼지면 기다리고(까닭 표시) · 다시 켜져 곡을 잃었으면 그 곡부터 다시 · 두 번 실패하면 넘어간다
 *   [5] 멈춤 · GPU 바쁨 · 새 버전(↻ 다시) · 다시 열면 그대로
 *   [6] 스킬 플리 가져오기 — 본편 순서 · 곡 파일 복사(원본 불변) · 같은 폴더 두 번 거절 · 가져온 곡은 원본 형식으로만
 *   [7] 정적 — 음악 탭 경로에 유료 Claude API 없음(v1.0.85) · 판 등록 · 화면 연결
 *   [8] AI 곡 목록(MCP · v1.0.85) — 양식 · 보내기(검증·흉내 거절) · 출처 · 같은 요청 한 번 · 되돌리기 · 줄이 돌면 거절
 */
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const ROOT = path.join(__dirname, '..');
let n = 0, bad = 0;
const ok = (c, m) => { n++; if (c) console.log('  ✓ ' + m); else { bad++; console.log('  ✗ ' + m); } };
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-pl-'));
process.env.PM_MUSIC_HOME = HOME;
const { MusicService, PL_TRIES } = require('../core/music-service');
const PC = require('../core/playlist-categories');
const PP = require('../core/playlist-plan');
const thr = (f) => { try { f(); return ''; } catch (e) { return e.message; } };
const athr = async (f) => { try { await f(); return ''; } catch (e) { return e.message; } };

// 가짜 ACE 엔진 — 곡마다 events 3번이면 끝(failNext = 다음 곡 실패 · lose() = 엔진 재시작으로 곡을 잃음)
function fakeEngine() {
  const E = { on: true, songs: new Map(), posts: [], n: 0, failNext: 0 };
  const res = (code, body, bin) => { const b = bin || Buffer.alloc(0); return { ok: code < 400, status: code, json: async () => body, text: async () => JSON.stringify(body || ''), arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.length) }; };
  E.fetch = async (url, opt = {}) => {
    const u = new URL(url);
    if (!E.on || Number(u.port) !== 23765) throw new Error('connect ECONNREFUSED');
    const p = u.pathname, m = opt.method || 'GET';
    if (p === '/api/identity') return res(200, { service: 'acemusic', version: '0.1.1' });
    if (p === '/api/info') return res(200, { readiness: 'ready', busy: false, running: [], queued: [] });
    if (p === '/api/sessions' && m === 'POST') {
      const body = JSON.parse(opt.body); E.posts.push(body);
      const id = (++E.n).toString(16).padStart(32, '0');
      E.songs.set(id, { status: 'queued', step: 0, body, fail: E.failNext > 0 && E.failNext-- > 0 });
      return res(200, { id, status: 'queued', options: { ...body, seed: body.seed == null ? 100 + E.n : body.seed } });
    }
    const mm = /^\/api\/sessions\/([a-f0-9]{32})\/(events|mp3|wav|stop|song|resume)$/.exec(p);
    if (mm) {
      const s = E.songs.get(mm[1]); if (!s) return res(404, { error: 'unknown session' });
      if (mm[2] === 'song') return res(200, {});
      if (mm[2] === 'stop') { s.status = 'stopped'; return res(200, { status: 'stopped' }); }
      if (mm[2] === 'resume') { E.resumes = (E.resumes || 0) + 1; if (s.status === 'paused') s.status = 'running'; return res(200, { id: mm[1], status: 'queued' }); }
      if (mm[2] === 'events') {
        if (s.status === 'stopped' || s.status === 'paused') return res(200, { events: [], status: s.status });
        s.step++;
        if (s.fail && s.step >= 2) { s.status = 'failed'; return res(200, { events: [{ seq: 9, event: 'error', message: '가짜 실패' }], status: 'failed' }); }
        if (s.step === 1) s.status = 'running';
        if (s.step >= 3) s.status = 'complete';
        return res(200, { events: [{ seq: s.step, event: 'audio', start: 0, end: 48000 * s.body.duration * s.step / 3, sample_rate: 48000 }], status: s.status });
      }
      if (mm[2] === 'mp3') return s.status === 'complete' ? res(200, null, Buffer.from('ID3-' + mm[1].slice(-2))) : res(400, { error: 'no audio' });
    }
    return res(404, {});
  };
  return E;
}
async function drain(svc, max = 40) { for (let i = 0; i < max; i++) { const r = await svc.poll(); if (!r.active) return i; } return -1; }

(async () => {
  console.log('\n[1] 카테고리');
  ok(PC.CATEGORIES.length === 16 && PC.CATEGORIES.every((c, i) => c.id === i + 1 && c.name && c.music && ['vocal', 'bgm', 'mixed'].includes(c.vocal)), '16개 · 번호 1~16 고정 · 음악 키워드 · 보컬 기본값');
  ok(PC.find('시니어 한국 트롯트 댄스풍').id === 15 && PC.find('찬양').id === 16 && PC.find('6번').id === 6 && PC.find('조선힙합').id === 14, '이름·낱말로 고르기(트롯트 → 15 · 찬양 → 16 · 6번 · 조선힙합)');
  ok(PC.find('') === null && PC.find('아무거나') === null, '못 찾으면 null');

  console.log('\n[2] 제작안 — 질문 · 답 검증');
  ok(/카테고리를 먼저/.test(thr(() => PP.buildAsk({ count: 3, trackSec: 60 }))), '카테고리 없으면 거절');
  const q14 = PP.buildAsk({ category: 14, concept: '보름달 한양', count: 3, trackSec: 150 });
  ok(/조선힙합/.test(q14.text) && /한국어 훅/.test(q14.text) && /보름달 한양/.test(q14.text) && /3곡/.test(q14.text), '질문 = 카테고리 · 규칙(한국어 훅) · 콘셉트 · 곡 수');
  ok(/실존 가수/.test(q14.system) && /베끼거나/.test(q14.system) && /JSON/.test(q14.system), '시스템 = 실존 가수 금지 · 베끼기 금지 · JSON 답');
  const ans = { concept: '비 오는 카페', tracks: [
    { title: '창가 빗소리', description: 'cafe lofi jazz, soft piano, 80 BPM', lyrics: '[Verse]\n지워질 가사', duration: 90 },
    { title: '라떼 한 잔', description: 'bossa nova, nylon guitar, 90 BPM', lyrics: '', duration: 9999 },
    { title: '세 번째', description: 'warm jazz trio, 75 BPM', duration: 60 },
    { title: '넘치는 곡', description: 'x', duration: 60 } ] };
  const plan = PP.parsePlan(ans, { category: 6, count: 3, trackSec: 120, vocal: 'bgm' });
  ok(plan.tracks.length === 3 && plan.concept === '비 오는 카페', '곡 수만큼 자른다(4 → 3)');
  ok(PP.parsePlan(ans, PP.buildAsk({ category: 6, count: 2, trackSec: 60 }).form).tracks.length === 2, 'buildAsk 가 돌려준 정규화된 꼴로도 검증한다(앱에서 「카테고리를 먼저」로 막힌 사고)');
  ok(plan.tracks.every((t) => t.lyrics === ''), '연주곡 플리 = 가사를 비운다');
  ok(plan.tracks[1].duration === 120, '말이 안 되는 길이(9999) → 정한 곡 길이');
  ok(/가사가 없습니다/.test(thr(() => PP.parsePlan({ tracks: [{ title: 'a', description: 'pop', lyrics: '', duration: 60 }] }, { category: 1, count: 1, trackSec: 60, vocal: 'vocal' }))), '보컬곡 플리인데 가사 빔 → 다시 누르라고');
  ok(/곡 목록이 없습니다/.test(thr(() => PP.parsePlan(null, { category: 1, count: 1, trackSec: 60 }))), '답이 깨지면 사람 말');
  ok(/흉내/.test(thr(() => PP.normTrack({ description: 'pop in the style of Taylor Swift', duration: 60 }))) && /흉내/.test(thr(() => PP.normTrack({ description: 'ballad', lyrics: '아이유 목소리 흉내로', duration: 60 }))), '실존 가수 흉내(영어·한국어) → 거절');
  ok(!thr(() => PP.normTrack({ description: 'K-pop style dance pop, trot style vocal', duration: 60 })), '장르 이름의 「style」은 막지 않는다');
  ok(/instrumental, no vocals$/.test(PP.normTrack({ description: 'lofi', duration: 60 }).body.caption) && PP.normTrack({ description: 'x', lyrics: '[Verse] 가', duration: 60 }).kind === 'vocal', '연주곡 = 설명 끝에 「instrumental」 · 가사 있으면 보컬곡');

  console.log('\n[3] 여러 곡 줄');
  const E = fakeEngine(); let gpu = null;
  const svc = new MusicService({ home: HOME, fetchImpl: E.fetch, gpuBusy: () => gpu });
  const pl0 = svc.plCreate({ category: 6 });
  ok(pl0.title === '감성 카페' && pl0.vocal === 'mixed' && pl0.tracks.length === 0, '카테고리로 플리 만들기(제목·보컬 기본값)');
  ok(/곡 목록이 비었습니다/.test(thr(() => svc.plRun(pl0.id, 'rest'))), '곡이 없으면 시작 거절');
  let v = svc.plApplyPlan(pl0.id, { concept: '비 오는 창가', tracks: [
    { title: 'A', description: 'lofi jazz, 80 BPM', lyrics: '', duration: 30 },
    { title: 'B', description: 'bossa, 90 BPM', lyrics: '[Verse]\n비가 와요', duration: 30 },
    { title: 'C', description: 'piano solo, 70 BPM', lyrics: '', duration: 30 } ] });
  ok(v.tracks.length === 3 && v.tracks.every((t) => t.state === 'none' && /^t[a-f0-9]{8}$/.test(t.key)), 'AI 곡 목록 적용 · 곡마다 열쇠');
  v = svc.plRun(pl0.id, 'sample');
  ok(v.run.active && v.run.keys.length === 2 && v.tracks[0].state === 'queued' && v.tracks[2].state === 'none', '대표 곡 = 앞 2곡만 줄에');
  ok(/줄이 돌고/.test(await athr(() => svc.create({ mood: 'x', duration: 30 }))), '줄이 도는 동안 곡 화면 요청 거절(엔진은 한 번에 한 곡)');
  ok(/멈춤/.test(await athr(() => svc.engineStop())), '줄이 도는 동안 엔진 끄기 거절');
  await svc.poll();
  ok(E.posts.length === 1 && svc.activeCount() === 1, '한 번에 한 곡만 보낸다');
  ok(E.posts[0].caption === 'lofi jazz, 80 BPM, instrumental, no vocals' && E.posts[0].lyrics === '' && E.posts[0].duration === 30, '1번 곡 = 연주곡 못박기 · 길이');
  const ticks = await drain(svc);
  v = svc.plView(pl0.id);
  ok(ticks > 0 && E.posts.length === 2 && E.posts[1].lyrics === '[Verse]\n비가 와요', '앞 곡이 끝나면 다음 곡(2번 = 보컬)');
  ok(!v.run.active && v.done === 2 && v.tracks[2].state === 'none', '대표 곡 2개 끝 → 줄 끝 · 3번은 아직');
  const song1 = svc.get(v.tracks[0].songId);
  ok(song1.playlist === pl0.id && song1.track === v.tracks[0].key && song1.title === 'A' && song1.purpose === '감성 카페', '곡 기록 = 플리·곡 칸 이름표 · 제목');
  ok(v.total === 60 && v.target === 90, '만든 길이 60초 / 목표 90초');
  svc.plRun(pl0.id, 'rest'); await drain(svc);
  v = svc.plView(pl0.id);
  ok(E.posts.length === 3 && v.done === 3 && !v.run.active, '나머지 = 3번만 만든다(만든 곡은 건너뜀)');
  ok(/새로 만들 곡이 없습니다/.test(thr(() => svc.plRun(pl0.id, 'rest'))), '모두 만들었으면 시작 거절');

  {   // 겹친 poll — 같은 곡을 두 번 마무리하지 않는다
    const plx = svc.plCreate({ category: 3 });
    svc.plApplyPlan(plx.id, { tracks: [{ title: '겹침', description: 'piano, 70 BPM', duration: 30 }] });
    svc.plRun(plx.id, 'rest'); await svc.poll(); await svc.poll(); await svc.poll();
    const n0 = svc.history.filter((h) => /완료: 겹침/.test(h.text)).length;
    await Promise.all([svc.poll(), svc.poll(), svc.poll()]);
    const n1 = svc.history.filter((h) => /완료: 겹침/.test(h.text)).length;
    ok(n0 === 0 && n1 === 1, `겹친 poll 세 번 → 「완료」 기록 한 번(${n1})`);
    await drain(svc);
  }
  console.log('\n[4] 끊기면 이어서');
  const pl1 = svc.plCreate({ category: 10 });
  svc.plApplyPlan(pl1.id, { tracks: [1, 2, 3].map((i) => ({ title: '집중 ' + i, description: 'focus lofi, 75 BPM', duration: 30 })) });
  svc.plRun(pl1.id, 'rest');
  await svc.poll(); await svc.poll();                       // 1번 곡 보내고 생성 중
  E.on = false;                                             // 엔진이 꺼진다
  await svc.poll();
  ok(svc.list().songs.find((s) => s.id === svc.plView(pl1.id).tracks[0].songId).offline, '엔진이 꺼지면 곡은 「닿지 않음」으로 기다린다');
  E.songs.clear(); E.on = true;                             // 다시 켜졌는데 만들던 곡은 잃었다(404)
  await drain(svc);
  v = svc.plView(pl1.id);
  ok(v.done === 3 && !v.run.active, '다시 켜지면 잃은 1번 곡부터 다시 → 3곡 모두 완료');
  ok(svc.songs.filter((s) => s.playlist === pl1.id && s.status === 'failed').length === 1 && v.tracks[0].versions === 2, '잃은 판은 실패로 남고(음악함) 새 판이 칸에 들어온다');
  // 진짜 엔진은 껐다 켜면 만들던 곡을 「paused」로 남긴다(실측) → 앱이 resume 으로 이어 만든다
  const plr = svc.plCreate({ category: 11 });
  svc.plApplyPlan(plr.id, { tracks: [{ title: '잠', description: 'sleep ambient, 55 BPM', duration: 30 }] });
  svc.plRun(plr.id, 'rest'); await svc.poll(); await svc.poll();
  const sid = svc.plView(plr.id).tracks[0].songId;
  E.on = false; await svc.poll();
  E.songs.get(sid).status = 'paused'; E.on = true;
  const posts0 = E.posts.length;
  await drain(svc);
  v = svc.plView(plr.id);
  ok(v.tracks[0].state === 'done' && v.tracks[0].songId === sid && E.resumes === 1 && E.posts.length === posts0, '엔진이 다시 켜져 곡이 「paused」면 resume 한 번으로 같은 곡을 이어 만든다(새로 보내지 않음)');
  ok(/이어 만들기: 잠/.test(svc.list().log.map((x) => x.text).join('|')), '기록 줄 = 이어 만들기');
  const pl2 = svc.plCreate({ category: 8 });
  svc.plApplyPlan(pl2.id, { tracks: [{ title: '숲', description: 'ambient, 60 BPM', duration: 30 }, { title: '호수', description: 'ambient guitar, 65 BPM', duration: 30 }] });
  E.failNext = PL_TRIES;                                    // 1번 곡이 두 번 다 실패
  svc.plRun(pl2.id, 'rest'); await drain(svc);
  v = svc.plView(pl2.id);
  ok(v.tracks[0].state === 'failed' && v.tracks[1].state === 'done' && !v.run.active, `한 곡이 ${PL_TRIES}번 실패하면 넘어가고 줄은 끝난다`);
  ok(/못 만든 곡 1/.test(svc.list().log.map((x) => x.text).join('|')), '기록 줄 = 못 만든 곡 수');
  E.on = false;
  svc.plRun(pl2.id, { key: v.tracks[0].key }); await svc.poll();
  ok(/꺼져 있습니다 — 켜면 남은 곡부터/.test(svc.plView(pl2.id).wait), '엔진이 꺼져 있으면 까닭을 보이고 기다린다');
  E.on = true; await drain(svc);
  ok(svc.plView(pl2.id).tracks[0].state === 'done', '켜지면 그 곡을 만든다');

  console.log('\n[5] 멈춤 · GPU · 새 버전 · 다시 열기');
  const pl3 = svc.plCreate({ category: 9 });
  svc.plApplyPlan(pl3.id, { tracks: [{ title: '노을', description: 'bossa, 95 BPM', duration: 30 }, { title: '파도', description: 'chill house, 100 BPM', duration: 30 }] });
  gpu = '음성·그림 만들기';
  svc.plRun(pl3.id, 'rest'); const before = E.posts.length; await svc.poll();
  ok(E.posts.length === before && /음성·그림 만들기 중/.test(svc.plView(pl3.id).wait), 'GPU 를 다른 작업이 쓰면 보내지 않고 까닭을 보인다');
  gpu = null; await svc.poll(); await svc.poll();
  v = await svc.plStop(pl3.id);
  await drain(svc);
  v = svc.plView(pl3.id);
  ok(!v.run.active && v.tracks[0].state === 'stopped' && v.tracks[1].state === 'none' && E.posts.length === before + 1, '멈춤 → 만들던 곡 중지 · 다음 곡을 보내지 않는다');
  v = svc.plView(pl0.id); const oldId = v.tracks[1].songId;
  svc.plRun(pl0.id, { key: v.tracks[1].key, redo: true }); await drain(svc);
  v = svc.plView(pl0.id);
  const nv = svc.get(v.tracks[1].songId);
  ok(nv.id !== oldId && nv.parentId === oldId && nv.version === 2 && fs.existsSync(svc.get(oldId).file) && v.tracks[1].versions === 2, '↻ 다시 = 새 판(v2)이 칸에 · 옛 판 파일은 음악함에 그대로');
  ok(/이미 만든 곡/.test(thr(() => svc.plRun(pl0.id, { key: v.tracks[0].key }))), '만든 곡에 「이 곡만」 → 「다시」를 쓰라고');
  const edited = svc.plSave(pl0.id, { tracks: [{ ...v.tracks[1], title: 'B 고침' }, v.tracks[0]] });
  ok(edited.tracks[0].title === 'B 고침' && edited.tracks[0].songId === nv.id && edited.tracks.length === 2, '곡 칸 고치기·순서 바꾸기·빼기 = 열쇠로 만든 곡을 이어받는다');
  svc.plRun(pl1.id, { key: svc.plView(pl1.id).tracks[0].key, redo: true });
  ok(/만드는 중에는/.test(thr(() => svc.plSave(pl1.id, { tracks: [] }))), '줄이 도는 동안 곡 목록 고치기 거절');
  await svc.plStop(pl1.id); await drain(svc);
  const svc2 = new MusicService({ home: HOME, fetchImpl: E.fetch });
  ok(svc2.plList().length === 6 && svc2.plView(pl0.id).tracks[0].title === 'B 고침', '다시 열면 플리·곡 칸 그대로');
  ok(fs.readdirSync(path.join(HOME, 'playlists')).length === 6 && fs.existsSync(path.join(HOME, 'playlists', pl0.id, 'playlist.json')), '저장 = playlists/<id>/playlist.json(음악 폴더 안)');

  console.log('\n[6] 스킬 플리 가져오기');
  const SK = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-skill-'));
  fs.mkdirSync(path.join(SK, '기획')); fs.mkdirSync(path.join(SK, '음악')); fs.mkdirSync(path.join(SK, '완성'));
  fs.writeFileSync(path.join(SK, 'project.json'), JSON.stringify({ project_name: '한양 시험', category_id: 14, concept: '보름달' }));
  fs.writeFileSync(path.join(SK, '기획', '음악요청.json'), JSON.stringify({ format: 'flac', tracks: [
    { title: '첫곡', description: 'gugak hip hop, 90 BPM', lyrics: '[Verse]\n한양', duration: 150, seed: 1401 },
    { title: '둘째', description: 'boom bap, haegeum', lyrics: '[Verse]\n저잣', duration: 150 },
    { title: '셋째', description: 'daegeum rap', lyrics: '[Verse]\n달', duration: 150 } ] }));
  const f1 = path.join(SK, '음악', '01_첫곡.flac'), f3 = path.join(SK, '음악', '03_셋째.flac');
  fs.writeFileSync(f1, 'fLaC-one'); fs.writeFileSync(f3, 'fLaC-three');
  const h1 = crypto.createHash('md5').update(fs.readFileSync(f1)).digest('hex');
  fs.writeFileSync(path.join(SK, '음악', 'state.json'), JSON.stringify({ tracks: { 1: { status: 'complete', title: '첫곡', file: f1, seconds: 149.04, seed: 1401 }, 2: { status: 'failed', title: '둘째' }, 3: { status: 'complete', title: '셋째', file: f3, seconds: 150 } } }));
  fs.writeFileSync(path.join(SK, '완성', '곡목록.txt'), '00:00 01. 셋째\n02:30 02. 첫곡\n05:00 03. 둘째\n');
  const imp = svc.plImportSkill(SK);
  ok(imp.title === '한양 시험' && imp.category === 14 && imp.concept === '보름달' && imp.vocal === 'vocal', '이름·카테고리·콘셉트·보컬');
  ok(imp.tracks.map((t) => t.title).join() === '셋째,첫곡,둘째', '순서 = 본편 곡 목록(곡목록.txt)');
  ok(imp.tracks[0].state === 'done' && imp.tracks[1].state === 'done' && imp.tracks[2].state === 'none' && imp.total === 299, '만든 곡 2 · 못 만든 곡 1(나중에 이 앱에서 만든다) · 길이 합');
  const is = svc.get(imp.tracks[1].songId);
  ok(is.imported && is.file.startsWith(path.join(HOME, 'audio')) && fs.readFileSync(is.file, 'utf8') === 'fLaC-one' && is.seed === 1401, '곡 파일을 음악함으로 복사 · 시드 기록');
  ok(crypto.createHash('md5').update(fs.readFileSync(f1)).digest('hex') === h1 && fs.readdirSync(path.join(SK, '음악')).length === 3, '원본 폴더 그대로(파일·내용)');
  ok((await svc.playFile(is.id)) === is.file && /원본 형식\(FLAC\)/.test(await athr(() => svc.audioFile(is.id, 'mp3'))), '가져온 곡 = 원본(FLAC)으로 재생·저장 · MP3 는 거절');
  ok(/이미 가져온/.test(thr(() => svc.plImportSkill(SK))), '같은 폴더 두 번 → 거절');
  ok(/project\.json 없음/.test(thr(() => svc.plImportSkill(path.join(SK, '음악')))), '스킬 폴더가 아니면 거절');
  const REAL = 'D:/AI_Models/ACE-Music-V1-Flash/playlist-auto/projects/261213_한양달밤사이퍼';
  if (process.argv.includes('--real-import') && fs.existsSync(REAL)) {
    const r = svc.plImportSkill(REAL);
    ok(r.tracks.length === 12 && r.done === 12 && Math.abs(r.total - 1796.3) < 3, `진짜 스킬 플리(한양 달밤 사이퍼) = 12곡 · 길이 ${r.total}초(본편 1796초)`);
    ok(r.tracks[0].title === '한양 달밤' && r.tracks[3].title === '북소리 진군', '본편 순서(4번째 = 북소리 진군)');
  }

  console.log('\n[8] AI 곡 목록(MCP)');
  {
    const E8 = fakeEngine();
    const s8 = new MusicService({ home: fs.mkdtempSync(path.join(os.tmpdir(), 'pm-pl8-')), fetchImpl: E8.fetch, gpuBusy: () => null });
    ok(s8.plForm().found === false && /플리를 먼저/.test(s8.plForm().summary), '플리가 없으면 양식 대신 안내');
    const a = s8.plCreate({ category: 6 }); s8.plSave(a.id, { concept: '비 오는 밤 창가', count: 2, trackSec: 40, vocal: 'bgm' });
    await new Promise((r) => setTimeout(r, 5));
    const b = s8.plCreate({ category: 15 });
    const fm = s8.plForm(a.id);
    ok(fm.found && fm.id === a.id && fm.category.id === 6 && fm.category.name === '감성 카페' && fm.concept === '비 오는 밤 창가' && fm.count === 2 && fm.trackSec === 40 && fm.vocal === 'bgm', '양식 = 카테고리·콘셉트·곡 수·길이·보컬');
    ok(fm.rules.length >= 5 && fm.rules.some((r) => /실존 가수/.test(r)) && /2곡 · 곡마다 약 40초/.test(fm.request) && /lyrics 는 빈 문자열/.test(fm.send), '양식에 규칙(실존 가수 금지 등)·요청·보내는 법');
    ok(s8.plForm().id === b.id && s8.plForm().others.some((o) => o.id === a.id), 'id 없으면 가장 최근 플리 + 다른 플리 목록');
    // 손으로 쓴 옛 목록(1곡) → 곡 하나 만들어 둔다
    s8.plSave(a.id, { tracks: [{ title: '내 곡', description: 'acoustic, 85 BPM', lyrics: '', duration: 30 }] });
    s8.plRun(a.id, 'rest'); await drain(s8);
    const mine = s8.plView(a.id).tracks[0];
    ok(mine.state === 'done' && !!mine.songId, '손으로 쓴 곡 하나 완료');
    const T = [{ title: '빗소리', description: 'lofi jazz, soft piano, 80 BPM', lyrics: '가사', duration: 40 }, { title: '창가', description: 'ambient guitar, 70 BPM', lyrics: '', duration: 40 }, { title: '셋째', description: 'x, 60 BPM', duration: 40 }];
    ok(/실존 가수·곡 흉내/.test(thr(() => s8.plPlanFromAi(a.id, { requestKey: 'k-copy-01', tracks: [{ title: 'x', description: 'in the style of Someone, piano', duration: 40 }] }, { source: 'claude' }))), '실존 가수 흉내 표현 → 거절');
    ok(/requestKey/.test(thr(() => s8.plPlanFromAi(a.id, { requestKey: 'a b', tracks: T }, { source: 'claude' }))), '잘못된 requestKey 거절');
    ok(/id 가 필요/.test(thr(() => s8.plPlanFromAi('', { requestKey: 'k-0000001', tracks: T }, { source: 'claude' }))) && /없는 플리/.test(thr(() => s8.plPlanFromAi('nope', { requestKey: 'k-0000001', tracks: T }, { source: 'claude' }))), 'id 없음·없는 플리 거절');
    ok(s8.plView(a.id).tracks.length === 1 && !s8.plView(a.id).planFrom, '거절된 보내기는 곡 목록을 바꾸지 않는다');
    const r1 = s8.plPlanFromAi(a.id, { requestKey: 'k-claude-0001', concept: '새 콘셉트', tracks: T }, { source: 'claude', name: 'claude-code' });
    let va = s8.plView(a.id);
    ok(!r1.duplicate && r1.count === 2 && r1.tracks.every((t) => t.kind === 'bgm') && va.tracks[0].lyrics === '', '곡 수만큼 자르고 · 연주곡 플리면 가사를 비운다');
    ok(va.planFrom && va.planFrom.source === 'claude' && va.planFrom.label === 'Claude' && va.planFrom.count === 2 && va.concept === '새 콘셉트' && va.canRestore && va.prevCount === 1, '출처 Claude · 콘셉트 · 되돌리기 가능(옛 1곡)');
    ok(!('prevPlan' in va) && va.tracks.every((t) => !t.songId), '화면 값에 옛 목록 통째 없음 · 새 칸은 곡 없음');
    ok(s8.history.some((h) => /\[Claude\] AI 곡 목록/.test(h.text)), '기록 줄에 출처');
    ok(E8.posts.length === 1, '곡 목록을 보내도 곡은 만들지 않는다(엔진 요청 그대로 1번)');
    const r2 = s8.plPlanFromAi(a.id, { requestKey: 'k-claude-0001', concept: '새 콘셉트', tracks: T }, { source: 'claude' });
    const r3 = s8.plPlanFromAi(a.id, { requestKey: 'k-claude-0002', concept: '새 콘셉트', tracks: T }, { source: 'claude' });
    ok(r2.duplicate && r3.duplicate && s8.plView(a.id).prevCount === 1, '같은 키·같은 내용 다시 → 한 번만(되돌릴 옛 목록이 지켜진다)');
    const r4 = s8.plPlanFromAi(a.id, { requestKey: 'k-codex-00001', tracks: [T[1], T[0]] }, { source: 'codex' });
    va = s8.plView(a.id);
    ok(!r4.duplicate && va.planFrom.label === 'Codex' && va.prevCount === 2 && va.concept === '새 콘셉트', 'Codex 가 다시 보내면 덮고(콘셉트 없으면 그대로) 옛 목록 = Claude 목록');
    va = s8.plRestorePlan(a.id);
    ok(va.planFrom && va.planFrom.label === 'Claude' && va.tracks.length === 2 && !va.canRestore, '되돌리기 → Claude 목록 · 한 번만');
    ok(/되돌릴 이전 곡 목록이 없습니다/.test(thr(() => s8.plRestorePlan(a.id))), '두 번째 되돌리기 거절');
    // 손으로 쓴 곡까지 되돌리기 — 곡 칸 열쇠·만든 곡 이어받기
    const c = s8.plCreate({ category: 1 }); s8.plSave(c.id, { count: 1, trackSec: 30, vocal: 'bgm', tracks: [{ title: '원래', description: 'piano, 60 BPM', duration: 30 }] });
    s8.plRun(c.id, 'rest'); await drain(s8);
    const before = s8.plView(c.id).tracks[0];
    s8.plPlanFromAi(c.id, { requestKey: 'k-claude-0003', tracks: [{ title: '새것', description: 'drums, 100 BPM', duration: 30 }] }, { source: 'claude' });
    const back = s8.plRestorePlan(c.id).tracks[0];
    ok(back.key === before.key && back.songId === before.songId && back.state === 'done' && back.title === '원래', '되돌리면 곡 칸 열쇠·만든 곡이 그대로');
    // 줄이 도는 동안 거절
    s8.plPlanFromAi(c.id, { requestKey: 'k-claude-0004', tracks: [{ title: '줄', description: 'bass, 90 BPM', duration: 30 }] }, { source: 'claude' });
    s8.plRun(c.id, 'rest');
    ok(/만드는 중/.test(thr(() => s8.plPlanFromAi(c.id, { requestKey: 'k-claude-0005', tracks: [{ title: 'y', description: 'z, 1 BPM', duration: 30 }] }, { source: 'claude' }))) && /만드는 중/.test(thr(() => s8.plRestorePlan(c.id))), '곡을 만드는 동안 보내기·되돌리기 거절');
    await drain(s8);
    // 다시 열어도(디스크) 출처·되돌리기 유지
    const s9 = new MusicService({ home: s8.home, fetchImpl: E8.fetch, gpuBusy: () => null });
    const v9 = s9.plView(c.id);
    ok(v9.planFrom && v9.planFrom.label === 'Claude' && v9.canRestore, '다시 열어도 출처·되돌리기 그대로');
    fs.rmSync(s8.home, { recursive: true, force: true });
  }
  {
    const t = PP.askText({ id: 'plabc123', title: '감성 카페', count: 10 });
    ok(/「감성 카페」\(id: plabc123\)/.test(t) && /music_playlist_form\(id: plabc123\)/.test(t) && /10곡을/.test(t) && /music_playlist_plan/.test(t) && /music_create\)은 하지 마/.test(t), '복사용 요청 문장 = 플리 이름·id·곡 수 · 양식 → 보내기 · 곡 생성 금지');
  }

  console.log('\n[7] 정적');
  const MAIN = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
  {   // 🔑 음악 탭 경로에 유료 Claude API(api.anthropic.com · core/claude-api) 호출이 없다(v1.0.85 · 로이 2026-12-13)
    const files = ['core/music-service.js', 'core/music-phase.js', 'core/playlist-categories.js', 'core/playlist-plan.js', 'core/music-ai-connect.js', 'mcp/music-mcp.js', 'renderer/src/MusicView.jsx', 'renderer/src/PlaylistView.jsx', 'renderer/src/MusicAiConnect.jsx'];
    const strip = (t) => t.replace(/^\s*(\/\/|\*|\/\*).*$/gm, '');
    const PAID = /anthropic\.com|claude-api|CA\.ask|musicPlPlan|music-pl-plan/;
    const hit = files.filter((p) => PAID.test(strip(fs.readFileSync(path.join(ROOT, p), 'utf8'))));
    ok(!hit.length, '음악 모듈·화면에 유료 Claude API 길 없음' + (hit.length ? ' — ' + hit.join(', ') : ''));
    // main 의 음악 IPC 처리기 · 음악 MCP 처리기 몸통
    // 처리기 하나 = 「ipcMain.handle('music-…」부터 다음 맨 앞 줄(ipcMain·function·const·//)까지
    const blocksOf = (txt) => txt.split(/\n(?=ipcMain\.|function |async function |const |let |\/\/)/).filter((c) => /^ipcMain\.handle\('music-/.test(c));
    const blocks = blocksOf(MAIN);
    const mcpBlock = (MAIN.match(/const MUSIC_MCP_METHODS = \{[\s\S]*?\n\};/) || [''])[0];
    ok(blocks.length >= 15 && /playlistPlan/.test(mcpBlock), 'main 음악 처리기 ' + blocks.length + '개 · MCP 표를 찾았다');
    const isPaid = (b) => /CA\.|claude-api|anthropic/.test(b);
    const bad8 = blocks.concat(mcpBlock).filter(isPaid);
    ok(!bad8.length, 'main 음악 처리기·음악 MCP 에 claude-api 호출 없음' + (bad8.length ? ' — ' + bad8.map((b) => b.slice(0, 40)).join(' | ') : ''));
    ok(!/'music-pl-plan'/.test(MAIN) && /'music-pl-restore'/.test(MAIN), '옛 「AI 로 곡 목록 쓰기」(유료 API) 처리기 없음 · 되돌리기 처리기 있음');
    const old = "ipcMain.handle('music-pl-plan', async (_e, a = {}) => {\n  const CA = require('./core/claude-api');\n  await CA.ask({ use: 'playlist' });\n});\n";
    ok(blocksOf(old).filter(isPaid).length === 1, '판정력 — 옛 처리기 꼴은 걸린다');
  }
  const ED = require('../core/edition');
  ok(ED.channelFeature('music-pl-run') === 'music' && ED.FEATURES.music.files.includes('core/playlist-plan.js') && ED.FEATURES.music.files.includes('core/playlist-categories.js'), '판 등록 — 플리 IPC·모듈 = music(로이판)');
  const MV = fs.readFileSync(path.join(ROOT, 'renderer/src/MusicView.jsx'), 'utf8');
  const PV = fs.readFileSync(path.join(ROOT, 'renderer/src/PlaylistView.jsx'), 'utf8');
  ok(/<PlaylistView /.test(MV) && /data-testid="music-sub-pl"/.test(MV), '음악 탭 [곡] [플리]');
  ok(!/%\s*['"`<]|\*\s*100\b/.test(PV), '플리 화면에 % 계산 없음');
  ok(!/require\(['"]fs['"]\)/.test(fs.readFileSync(path.join(ROOT, 'core/playlist-categories.js'), 'utf8')) && !/require\(['"]fs['"]\)/.test(fs.readFileSync(path.join(ROOT, 'core/playlist-plan.js'), 'utf8')), '카테고리·제작안 모듈은 순수(렌더러 번들 가능)');

  fs.rmSync(HOME, { recursive: true, force: true }); fs.rmSync(SK, { recursive: true, force: true });
  console.log(`\n${n - bad}/${n} 통과`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
