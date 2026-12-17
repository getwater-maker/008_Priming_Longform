'use strict';
/**
 * node test/sfx.test.js — 🔊 효과음(v1.0.88 · core/sfx-service · 공용 Stable Audio Open)
 *   [1] 요청 정규화 — 영어만 · 길이 0.5~47 · 변형 1~4 · 시드
 *   [2] 가짜 SAO 서버(README 꼴)로 요청 → 대기 → 만드는 중 → 완료 → WAV **복사** + 출처 .json(지시문·시드·모델·라이선스)
 *   [3] 엔진이 꺼져 있으면 start.ps1 을 부르고, 켜지면 poll 이 이어서 보낸다
 *   [4] 「그래픽 메모리가 모자랍니다」 실패 = 문장 그대로 · 다시 시도(같은 항목 · 서버 열쇠 새로) · 같은 requestKey 로 다시 = 다시 시도
 *   [5] requestKey 중복 방지(출처별) · 서버가 다시 켜져 작업이 사라지면(404) 실패로 알림 · GPU 가 바쁘면 거절
 *   [5b] 멈추기(엔진 v1.2.0 취소) — 대기 = 바로 멈춤 · 만드는 중 = 멈추는 중 → 멈춤(만든 변형은 남김) · 진행률 · 엔진에 닿지 않으면 닿을 때 · 옛 엔진 · 멈춤은 실패가 아니다
 *   [6] 정적 — 라이선스 표시(화면·앱 정보) · 판 등록 · MCP 도구 · 같은 create 한 곳
 */
const fs = require('fs'), path = require('path'), os = require('os');
const ROOT = path.join(__dirname, '..');
let n = 0, bad = 0;
const ok = (c, m) => { n++; if (c) console.log('  ✓ ' + m); else { bad++; console.log('  ✗ ' + m); } };
const { SfxService, normSfx, sfxJobView, ATTRIBUTION } = require('../core/sfx-service');

function fakeSao({ on = true } = {}) {
  const E = { on, jobs: new Map(), posts: [], n: 0, failNext: '', byKey: new Map(), hold: false, noCancel: false, cancels: [] };
  const res = (code, body, bin) => ({ ok: code < 400, status: code, json: async () => body, text: async () => JSON.stringify(body || ''), arrayBuffer: async () => { const b = bin || Buffer.alloc(0); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); } });
  E.fetch = async (url, opt = {}) => {
    const u = new URL(url);
    if (!E.on || Number(u.port) !== 23766) throw new Error('connect ECONNREFUSED');
    const p = u.pathname, m = opt.method || 'GET';
    if (p === '/health') return res(200, { ok: true, state: 'unloaded', queue: 0, vram_free_gb: 9, attribution: 'Powered by Stability AI' });
    if (p === '/v1/sfx' && m === 'POST') {
      const b = JSON.parse(opt.body); E.posts.push(b);
      if (/[가-힣]/.test(b.prompt)) return res(400, { error: 'prompt 는 영어로' });
      if (b.request_key && E.byKey.has(b.request_key)) { const j = E.jobs.get(E.byKey.get(b.request_key)); if (j.status !== 'failed' && j.status !== 'canceled') return res(200, { ...j, duplicate: true }); }
      const id = (++E.n).toString(16).padStart(12, '0');
      const seed = b.seed == null ? 4242 : b.seed;
      E.jobs.set(id, { id, status: 'queued', step: 0, params: { ...b, seed }, files: [], position: 1, fail: E.failNext, hold: E.hold, progress: 0 });
      E.failNext = '';
      if (b.request_key) E.byKey.set(b.request_key, id);
      return res(202, { id, status: 'queued', position: 1, params: { seed } });
    }
    const view = (j) => ({ id: j.id, status: j.status, files: j.files, error: j.error || null, position: j.status === 'queued' ? 1 : null, progress: j.progress, finished_at: '2026-12-17 18:00:00' });
    const fileOf = (j, k) => ({ path: 'X', url: `/files/20261217/${j.id}_s${j.params.seed + k}.wav`, seconds: j.params.seconds, seed: j.params.seed + k });
    let mm = /^\/v1\/jobs\/([0-9a-f]{12})\/cancel$/.exec(p);   // v1.2.0 취소(README) — 옛 엔진(noCancel)은 이 주소가 없다
    if (mm && m === 'POST') {
      if (E.noCancel) return res(404, { error: '없는 주소입니다.' });
      const j = E.jobs.get(mm[1]); if (!j) return res(404, { error: '그런 작업이 없습니다.' });
      E.cancels.push(j.id);
      if (j.status === 'queued') j.status = 'canceled';
      else if (j.status === 'running') j.status = 'canceling';
      return res(200, view(j));
    }
    mm = /^\/v1\/jobs\/([0-9a-f]{12})$/.exec(p);
    if (mm) {
      const j = E.jobs.get(mm[1]); if (!j) return res(404, { error: '그런 작업이 없습니다.' });
      if (j.status === 'canceling') { j.status = 'canceled'; const v = j.params.variants || 1; j.files = Array.from({ length: Math.floor(v / 2) }, (_, k) => fileOf(j, k)); return res(200, view(j)); }   // 변형 절반은 이미 만들었다
      if (j.status === 'canceled') return res(200, view(j));
      if (j.hold) { j.status = 'running'; j.progress = 0.3; return res(200, view(j)); }
      j.step++;
      if (j.step === 1) { j.status = 'running'; j.progress = 0.5; }
      else if (j.step >= 2) {
        j.progress = 1;
        if (j.fail) { j.status = 'failed'; j.error = j.fail; }
        else { j.status = 'done'; j.files = Array.from({ length: j.params.variants || 1 }, (_, k) => fileOf(j, k)); }
      }
      return res(200, view(j));
    }
    mm = /^\/files\/(\d{8})\/(.+\.wav)$/.exec(p);
    if (mm) return res(200, null, Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(200, 7), Buffer.from(mm[2])]));
    return res(404, { error: '없는 주소입니다.' });
  };
  return E;
}
const until = async (svc, cond, max = 10) => { for (let i = 0; i < max && !cond(); i++) await svc.poll(); return cond(); };

(async () => {
  console.log('\n[1] 요청 정규화');
  const r = normSfx({ prompt: '  a door creak  ', seconds: '0.5', variants: '2', seed: '7', name: '문/삐걱' });
  ok(r.prompt === 'a door creak' && r.seconds === 0.5 && r.variants === 2 && r.seed === 7 && r.name === '문_삐걱', '정리: 공백·숫자·이름 안 쓰는 글자');
  const bad1 = (a) => { try { normSfx(a); return ''; } catch (e) { return e.message; } };
  ok(/영어/.test(bad1({ prompt: '문 삐걱 소리', seconds: 3 })), '한국어 지시문 거절(사람 말)');
  ok(/0.5~47/.test(bad1({ prompt: 'x', seconds: 0.4 })) && /0.5~47/.test(bad1({ prompt: 'x', seconds: 48 })), '길이 0.5~47 밖 거절');
  ok(/1~4/.test(bad1({ prompt: 'x', seconds: 3, variants: 5 })) && /시드/.test(bad1({ prompt: 'x', seconds: 3, seed: -1 })), '변형 1~4 · 시드 범위');
  ok(normSfx({ prompt: 'x', seconds: 3 }).variants === 1 && normSfx({ prompt: 'x', seconds: 3 }).seed === null, '기본: 변형 1 · 시드 무작위');

  console.log('\n[2] 요청 → 완료 → 복사 + 출처');
  const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-sfx-'));
  const E = fakeSao();
  const logs = [];
  let svc = new SfxService({ home: HOME, fetchImpl: E.fetch, log: (t) => logs.push(t) });
  const v = await svc.create({ prompt: 'a single hit on a large drum, one strike, room reverb', seconds: 3, variants: 2, name: '북_한번' });
  ok(/^sfx/.test(v.id) && v.phaseView === 'queued' && E.posts.length === 1, '곧바로 보냄 → 대기: ' + v.phaseLabel);
  ok(E.posts[0].client === 'priming-longform' && /^priming-longform:sfx.+:1$/.test(E.posts[0].request_key) && E.posts[0].name === '북_한번' && E.posts[0].variants === 2, '서버 요청: client · request_key(항목:시도) · name · variants');
  ok(await until(svc, () => svc.get(v.id).phase === 'done'), '훑기로 완료까지');
  const done = svc.view(svc.get(v.id));
  ok(done.status === 'done' && done.files.length === 2 && done.files.every((f) => f.file.startsWith(path.join(HOME, 'audio')) && fs.statSync(f.file).size > 44), '변형 2개를 효과음 폴더로 복사');
  ok(done.files[0].seed === 4242 && done.files[1].seed === 4243 && done.seed === 4242, '시드(서버가 정한 값) 기록');
  const prov = JSON.parse(fs.readFileSync(done.files[0].file.replace(/\.wav$/, '.json'), 'utf8'));
  ok(prov.prompt === done.prompt && prov.seed === 4242 && prov.model === 'stable-audio-open-1.0' && /Stability AI Community License/.test(prov.license) && prov.attribution === ATTRIBUTION && prov.source === 'manual', '출처 .json: 지시문·시드·모델·라이선스·표시·출처');
  const lib = JSON.parse(fs.readFileSync(path.join(HOME, 'library.json'), 'utf8'));
  ok(lib.items.length === 1 && lib.items[0].files.length === 2 && lib.log.some((l) => /효과음 완료/.test(l.text)), '기록 library.json(다시 열어도 그대로)');
  svc = new SfxService({ home: HOME, fetchImpl: E.fetch });
  ok(svc.items.length === 1 && svc.activeCount() === 0, '다시 열기 — 기록 그대로');

  console.log('\n[3] 엔진이 꺼져 있으면 켠다');
  const E2 = fakeSao({ on: false });
  const H2 = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-sfx-'));
  fs.writeFileSync(path.join(H2, 'start.ps1'), '#');
  const spawned = [];
  const s2 = new SfxService({ home: path.join(H2, 'lib'), fetchImpl: E2.fetch, enginePath: H2, spawnEngine: (p) => spawned.push(p) });
  const v2 = await s2.create({ prompt: 'footsteps on gravel', seconds: 2 });
  ok(spawned.length === 1 && /start\.ps1$/.test(spawned[0]) && v2.phaseView === 'starting' && E2.posts.length === 0, '꺼짐 → start.ps1 · 「엔진 켜는 중」');
  await s2.poll();
  ok(spawned.length === 1, '켜는 중에는 다시 부르지 않는다');
  E2.on = true;
  ok(await until(s2, () => s2.get(v2.id).phase === 'done'), '켜지면 이어서 보내 완료');
  const s3 = new SfxService({ home: path.join(H2, 'lib3'), fetchImpl: E2.fetch });
  E2.on = false;
  const v3 = await s3.create({ prompt: 'x', seconds: 1 });
  ok(v3.phaseView === 'failed' && /start\.ps1/.test(v3.error), '엔진 폴더가 없으면 실패로 알림: ' + v3.error);

  console.log('\n[4] 그래픽 메모리 실패 · 다시 시도');
  const OOM = '그래픽 메모리가 모자랍니다(남은 2.1GB · 3.8GB 필요). 다른 엔진이 끝난 뒤 다시 요청하세요.';
  E.failNext = OOM;
  const f = await svc.create({ prompt: 'glass shatter', seconds: 2, source: 'claude-code', requestKey: 'k-sfx-glass-01' });
  await until(svc, () => svc.get(f.id).phase === 'done');
  const fv = svc.view(svc.get(f.id));
  ok(fv.phaseView === 'failed' && fv.error === OOM, '실패 문장 그대로: ' + fv.error.slice(0, 30));
  const nPosts = E.posts.length;
  const rr = await svc.create({ prompt: 'glass shatter', seconds: 2, source: 'claude-code', requestKey: 'k-sfx-glass-01' });
  ok(rr.id === f.id && rr.retried && E.posts.length === nPosts + 1 && /:2$/.test(E.posts[E.posts.length - 1].request_key), '같은 requestKey 로 다시 = 같은 항목 다시 시도(서버 열쇠 :2)');
  ok(await until(svc, () => svc.get(f.id).phase === 'done') && svc.get(f.id).status === 'done' && svc.get(f.id).attempt === 2, '두 번째 시도 완료');
  E.failNext = '그래픽 메모리가 모자랍니다';
  const g = await svc.create({ prompt: 'thunder', seconds: 4 });
  await until(svc, () => svc.get(g.id).phase === 'done');
  const gr = await svc.retry(g.id, 'manual');
  ok(gr.retried && gr.phaseView === 'queued', '화면 [다시 시도] → 다시 보냄');

  console.log('\n[5] 중복 · 사라진 작업 · GPU');
  const a1 = await svc.create({ prompt: 'bell ring', seconds: 2, source: 'codex', requestKey: 'k-sfx-bell-01' });
  const a2 = await svc.create({ prompt: 'bell ring', seconds: 2, source: 'codex', requestKey: 'k-sfx-bell-01' });
  ok(a2.duplicate && a2.id === a1.id, '같은 출처·같은 키 = 같은 항목(duplicate)');
  const a3 = await svc.create({ prompt: 'bell ring', seconds: 2, source: 'claude-code', requestKey: 'k-sfx-bell-01' });
  ok(!a3.duplicate && a3.id !== a1.id, '다른 출처의 같은 키는 따로');
  const a4 = await svc.create({ prompt: 'bell ring', seconds: 2, source: 'codex', requestKey: 'k-sfx-bell-02' });
  ok(a4.duplicate && a4.id === a1.id, '키가 달라도 같은 출처·같은 내용이 진행 중이면 같은 항목(대화 앱 재시도 — 곡과 같은 규칙)');
  const a5 = await svc.create({ prompt: 'bell ring', seconds: 2, source: 'codex' });
  ok(a5.duplicate, '키 없이 같은 출처·같은 내용이 진행 중이면 같은 항목');
  const lost = await svc.create({ prompt: 'wind', seconds: 3 });
  E.jobs.delete(svc.get(lost.id).jobId);
  await svc.poll();
  ok(svc.view(svc.get(lost.id)).phaseView === 'failed' && /사라졌습니다/.test(svc.get(lost.id).error), '서버가 다시 켜져 작업이 없으면(404) 실패 + 다시 시도 안내');
  const busyS = new SfxService({ home: path.join(H2, 'lib4'), fetchImpl: E.fetch, gpuBusy: () => '음성·그림 만들기' });
  let ge = ''; try { await busyS.create({ prompt: 'x', seconds: 1 }); } catch (e) { ge = e.message; }
  ok(/음성·그림 만들기/.test(ge) && busyS.items.length === 0, 'GPU 가 바쁘면 거절(기록 안 남김)');
  const jv = sfxJobView(svc.view(svc.get(v.id)));
  ok(jv.type === 'sfx' && jv.phase === 'done' && jv.files.length === 2 && /완료/.test(jv.summary) && jv.model === 'Stable Audio Open 1.0', 'AI 에게 줄 상태(파일·시드·모델)');

  console.log('\n[5b] 멈추기(엔진 v1.2.0 취소) · 진행률');
  const c1 = await svc.create({ prompt: 'clock ticking', seconds: 2 });
  const s1 = await svc.stop(c1.id, 'manual');
  ok(s1.phaseView === 'stopped' && s1.phaseLabel === '멈춤' && !s1.error && E.cancels.includes(svc.get(c1.id).jobId) && svc.get(c1.id).status === 'canceled', '대기 중 멈추기 = 엔진이 바로 canceled → 「멈춤」(실패 아님 · 오류 글 없음)');
  ok(!svc.history.some((l) => /효과음 실패: clock/.test(l.text)) && svc.history.some((l) => /효과음 멈춤: clock/.test(l.text)), '기록도 「멈춤」(실패로 적지 않는다)');
  let we = ''; try { await svc.waitDone(c1.id, { pollMs: 1 }); } catch (e) { we = e.message; } ok(/멈췄습니다/.test(we), '자동 배치 기다리기 = 「멈췄습니다」로 끝(실패 문장 아님)');
  E.hold = true;
  const c2 = await svc.create({ prompt: 'rain on a tin roof', seconds: 3, variants: 2, source: 'claude-code', requestKey: 'k-sfx-rain-01' });
  E.hold = false;
  await svc.poll();
  const r2 = svc.view(svc.get(c2.id));
  ok(r2.phaseView === 'running' && r2.progress === 0.3 && sfxJobView(r2).progress === 30 && / 30%/.test(sfxJobView(r2).summary), '진행률 — 엔진 progress 0.3 → 화면 0.3 · AI 에게 30%');
  const s2v = await svc.stop(c2.id, 'claude-code');
  ok(s2v.phaseView === 'canceling' && s2v.phaseLabel === '멈추는 중' && s2v.stopped, '만드는 중 멈추기 = 「멈추는 중」(다음 단계에서 멈춤)');
  await svc.poll();
  const d2 = svc.view(svc.get(c2.id));
  ok(d2.phaseView === 'stopped' && d2.files.length === 1 && fs.statSync(d2.files[0].file).size > 44 && d2.progress === null, '훑기가 canceled 를 받음 → 멈춤 · 이미 만든 변형 1개는 받아 남김');
  const jv2 = sfxJobView(d2);
  ok(jv2.phase === 'stopped' && jv2.files.length === 1 && /멈춤/.test(jv2.summary) && !jv2.error, 'AI 에게: phase stopped · 남은 파일 · 실패 아님');
  const nP = E.posts.length;
  const again = await svc.create({ prompt: 'rain on a tin roof', seconds: 3, variants: 2, source: 'claude-code', requestKey: 'k-sfx-rain-01' });
  ok(again.id === c2.id && again.retried && E.posts.length === nP + 1 && /:2$/.test(E.posts[E.posts.length - 1].request_key) && again.progress === null, '멈춘 요청을 같은 requestKey 로 다시 = 같은 항목 새로 만들기(서버 열쇠 :2)');
  ok(await until(svc, () => svc.get(c2.id).phase === 'done') && svc.get(c2.id).status === 'done' && svc.get(c2.id).files.length === 2, '다시 만들어 완료(변형 2개)');
  const sx3 = new SfxService({ home: path.join(H2, 'lib5'), fetchImpl: E2.fetch, enginePath: H2, spawnEngine: () => {} });
  E2.on = false;
  const c3 = await sx3.create({ prompt: 'owl hoot', seconds: 2 });
  const st3 = await sx3.stop(c3.id, 'manual');
  ok(c3.phaseView === 'starting' && st3.phaseView === 'stopped' && !sx3.get(c3.id).jobId, '엔진 켜는 중(아직 안 보냄) 멈추기 = 바로 멈춤');
  E2.on = true; await sx3.poll();
  ok(sx3.get(c3.id).phase === 'done' && sx3.get(c3.id).status === 'canceled' && !E2.posts.some((b) => b.prompt === 'owl hoot'), '엔진이 켜져도 멈춘 것은 보내지 않는다');
  E.hold = true;
  const c4 = await svc.create({ prompt: 'campfire crackle', seconds: 2 });
  E.hold = false; await svc.poll();
  E.on = false;
  const st4 = await svc.stop(c4.id, 'manual');
  ok(st4.phaseView === 'canceling' && svc.get(c4.id).stopWanted, '엔진에 닿지 않을 때 멈추기 = 「멈추는 중」으로 남긴다');
  E.on = true; const nc = E.cancels.length; await svc.poll();
  ok(E.cancels.length === nc + 1 && !svc.get(c4.id).stopWanted, '닿으면 그때 취소를 보낸다');
  await svc.poll();
  ok(svc.view(svc.get(c4.id)).phaseView === 'stopped', '→ 멈춤');
  E.hold = true;
  const c5 = await svc.create({ prompt: 'door knock', seconds: 2 });
  E.hold = false; await svc.poll();
  E.noCancel = true;
  let oe = ''; try { await svc.stop(c5.id, 'manual'); } catch (e) { oe = e.message; }
  E.noCancel = false;
  ok(/v1\.2\.0/.test(oe) && svc.get(c5.id).phase === 'running' && !svc.get(c5.id).stopWanted, '옛 엔진(취소 주소 없음) = 알리고 그대로 둔다');
  E.jobs.get(svc.get(c5.id).jobId).hold = false;
  await until(svc, () => svc.get(c5.id).phase === 'done');
  const st5 = await svc.stop(c5.id, 'manual');
  ok(st5.phaseView === 'done' && svc.get(c5.id).status === 'done', '끝난 효과음 멈추기 = 그대로(완료)');
  E.hold = true;
  const c6 = await svc.create({ prompt: 'wolf howl', seconds: 2 });
  E.hold = false; await svc.poll();
  E.jobs.delete(svc.get(c6.id).jobId);
  const st6 = await svc.stop(c6.id, 'manual');
  ok(st6.phaseView === 'stopped', '엔진이 다시 켜져 작업이 없을 때 멈추기 = 멈춤(실패 아님)');

  console.log('\n[6] 정적');
  const rd = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
  const sv = rd('renderer/src/SfxView.jsx'), mv = rd('renderer/src/MusicView.jsx'), acct = rd('renderer/src/AccountPage.jsx');
  ok(/Powered by Stability AI/.test(sv) && (sv.match(/<SfxAttribution/g) || []).length >= 2 && /<SfxAttribution/.test(mv) && /Powered by Stability AI/.test(acct), '「Powered by Stability AI」 — 효과음 화면·음악 탭 아래·앱 정보');
  const main = rd('main.js');
  ok((main.match(/sfxSvc\(\)\.create\(/g) || []).length === 3 && /ipcMain\.handle\('sfx-create'[^\n]*source: 'manual'/.test(main) && /sfxSvc\(\)\.create\(\{ source: 'script'/.test(main), '만들기 = 화면·MCP·대본 자동 배치(v1.0.89) 같은 sfxSvc().create 세 곳 · 화면 = 직접 입력 · 자동 = 대본');
  ok(/if \(_sfx && _sfx\.activeCount\(\)\) return '효과음 생성'/.test(main), '효과음이 도는 동안 음성·제작을 막는다(gpuBusyReason)');
  const relay = require('../mcp/music-mcp');
  const t = relay.TOOLS.find((x) => x.name === 'music_sfx');
  ok(t && relay.METHOD.music_sfx === 'sfx' && t.inputSchema.properties.seconds.minimum === 0.5 && ['requestKey', 'prompt', 'seconds'].every((k) => t.inputSchema.required.includes(k)) && /영어/.test(t.description) && /한국어/.test(t.description), 'MCP music_sfx: 0.5초부터 · requestKey·prompt·seconds 필수 · 영어 번역 안내');
  ok(relay.TOOLS.find((x) => x.name === 'music_create').inputSchema.properties.duration.minimum === 10, '곡 music_create 최소 10초는 그대로');
  ok(/if \(\/\^sfx\/\.test\(id\)\) \{ const v = await sfxSvc\(\)\.stop\(/.test(main) && /ipcMain\.handle\('sfx-stop'[^\n]*sfxSvc\(\)\.stop\(/.test(main) && /sfxStop:/.test(rd('preload.js')), 'MCP music_stop 의 효과음 jobId · 화면 ■ 멈추기 = 같은 sfxSvc().stop');
  ok(/엔진 v1\.2\.0|효과음/.test(relay.TOOLS.find((x) => x.name === 'music_stop').description) && /sfx/.test(relay.TOOLS.find((x) => x.name === 'music_stop').inputSchema.properties.jobId.description), 'MCP music_stop 설명 — 효과음도 멈춘다');
  ok(/data-testid="sfx-stop"/.test(sv) && /data-testid="sfx-progress-bar"/.test(sv) && /'stopped'/.test(sv) && /ph-sfx-stopped/.test(rd('renderer/src/music.css')), '화면 — ■ 멈추기 · 진행률 막대 · 멈춤은 실패 색 아님');
  const ED = require('../core/edition');
  ok(ED.FEATURES.music.files.includes('core/sfx-service.js') && ED.FEATURES.music.channels.some((re) => re.test('sfx-create')), '판 등록(파일 · sfx- 채널)');
  const src = rd('core/sfx-service.js').replace(/\/\*[\s\S]*?\*\//, '');
  ok(!/claude-api|kie-api|child_process/.test(src), '효과음 모듈은 유료 API·프로세스를 직접 부르지 않는다(켜기는 main 이)');

  try { fs.rmSync(HOME, { recursive: true, force: true }); fs.rmSync(H2, { recursive: true, force: true }); } catch (_) {}
  console.log(`\n${n - bad}/${n} 통과`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('  ✗ 예외: ' + e.stack); process.exit(1); });
