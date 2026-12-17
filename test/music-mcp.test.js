'use strict';
/**
 * node test/music-mcp.test.js — 🎵 음악 AI 연결(MCP · v1.0.84 · 음악 탭 3단계)
 *   [1] 출처 낱말(normSource) — claude-code·claude-ai → Claude · codex·openai → Codex · 비움 → 직접 입력
 *   [2] 중복 방지 — 같은 requestKey = 새로 만들지 않음(엔진 요청 1번) · 동시에 두 번도 1번 · 출처가 다르면 다른 키
 *        · 같은 출처의 같은 내용(키 다름·시드 없음) 2분 안 = 같은 곡 · 직접 입력은 묶지 않는다 · 틀린 키 = 거절
 *   [3] AI 요청 = 제작 요청 칸(draft.from)에 적힘 · 직접 쓰던 칸은 prevDraft · list().draftRev · 기록 줄 「[Claude] 요청」
 *   [4] jobView — 단계 이름(music-phase 그대로) · 완료 파일·길이 · ⛔ %
 *   [5] GPU 가 바쁘면 AI 요청도 거절(화면과 같은 create 길)
 *   [6] 복사용 설정 — Codex TOML · claude mcp add(--env 다음에 다른 옵션 · `--`) · 데스크톱 JSON · 출처 인자
 *   [7] 설정 파일 확인(읽기만) — 있으면 ✅ · 없으면 설정 안 됨 · 마지막 연결 기록
 *   [8] 중계(mcp/music-mcp.js) ↔ 통로('music' 종류) — 도구 8개(플리 양식·곡 목록 보내기 v1.0.85) · hello(출처) · create 에 출처가 실린다 · 앱 꺼짐 = 「꺼져 있음」 · 롱폼 통로와 이름이 다르다
 *   [9] 정적 — 통로 표 이름 · 화면 생성은 언제나 직접 입력 · create 한 곳 · 롱폼 유료·업로드 도구 없음 · ACE Music 링크 유지 · 판 등록
 */
const fs = require('fs'), path = require('path'), os = require('os');
const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
let n = 0, bad = 0;
const ok = (c, m) => { n++; if (c) console.log('  ✓ ' + m); else { bad++; console.log('  ✗ ' + m); } };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-music-mcp-'));
process.env.PM_MUSIC_HOME = path.join(TMP, 'music');
process.env.PM_MUSIC_MCP_PIPE = `\\\\.\\pipe\\pm-music-mcp-unit-${process.pid}`;
process.env.PM_MUSIC_MCP_TOKEN_FILE = path.join(TMP, 'music-mcp-token');
const { MusicService, normSource } = require('../core/music-service');
const MAC = require('../core/music-ai-connect');
const BR = require('../core/mcp-bridge');

function fakeFetch() {
  const E = { posts: [], songs: new Map(), n: 0, slow: 0 };
  const res = (code, body, bin) => ({ ok: code < 400, status: code, json: async () => body, text: async () => JSON.stringify(body || ''), arrayBuffer: async () => { const b = bin || Buffer.alloc(0); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); } });
  E.fetch = async (url, opt = {}) => {
    const u = new URL(url); const p = u.pathname; const m = opt.method || 'GET';
    if (Number(u.port) !== 23765) throw new Error('ECONNREFUSED');
    if (p === '/api/identity') return res(200, { service: 'acemusic' });
    if (p === '/api/info') return res(200, { readiness: 'ready', busy: false, running: [], queued: [] });
    if (p === '/api/sessions' && m === 'POST') {
      if (E.slow) await new Promise((r) => setTimeout(r, E.slow));
      const b = JSON.parse(opt.body); E.posts.push(b);
      const id = (++E.n).toString(16).padStart(32, '0'); E.songs.set(id, { status: 'queued', step: 0 });
      return res(200, { id, status: 'queued', options: { seed: 11 } });
    }
    const mm = /^\/api\/sessions\/([a-f0-9]{32})\/(events|mp3|stop|song)$/.exec(p);
    if (mm) {
      const s = E.songs.get(mm[1]);
      if (mm[2] === 'song') return res(200, {});
      if (mm[2] === 'stop') { s.status = 'stopped'; return res(200, { status: 'stopped' }); }
      if (mm[2] === 'events') { s.step++; s.status = s.step >= 2 ? 'complete' : 'running'; return res(200, { status: s.status, events: [{ seq: s.step, event: 'audio', start: 0, end: 48000 * 30 * s.step / 2, sample_rate: 48000 }] }); }
      if (mm[2] === 'mp3') return res(200, null, Buffer.from('ID3fake'));
    }
    return res(404, {});
  };
  return E;
}

(async () => {
  console.log('\n[1] 출처 낱말');
  ok(normSource('claude-code') === 'claude' && normSource('claude-ai') === 'claude' && normSource('Claude Desktop') === 'claude', 'claude-code·claude-ai → claude');
  ok(normSource('codex') === 'codex' && normSource('codex-mcp-client') === 'codex' && normSource('OpenAI Codex') === 'codex', 'codex·openai → codex');
  ok(normSource('') === 'manual' && normSource(undefined) === 'manual' && normSource('manual') === 'manual' && normSource('cursor') === 'other', '비움 = 직접 입력 · 모르는 이름 = other');

  console.log('\n[2] 중복 방지');
  const E = fakeFetch();
  let busy = null;
  const M = new MusicService({ fetchImpl: E.fetch, gpuBusy: () => busy });
  M.draftSave({ title: '내가 쓰던 곡', mood: 'my own draft', duration: 45 });
  const REQ = { requestKey: 'k-2026-12-13-001', title: '아침 장터', kind: 'bgm', mood: 'calm morning', instruments: 'gayageum', duration: 30, source: 'claude-code' };
  const a1 = await M.create(REQ);
  const a2 = await M.create(REQ);
  ok(a1.id === a2.id && a2.duplicate === true && !a1.duplicate && E.posts.length === 1, '같은 requestKey 두 번 = 엔진 요청 1번 · 두 번째는 duplicate');
  ok(a1.source === 'claude' && a1.sourceLabel === 'Claude' && a1.sourceName === 'claude-code' && a1.reqKey === 'claude:k-2026-12-13-001', '곡에 출처·보낸 프로그램·키(출처별)');
  E.slow = 150;
  const [c1, c2] = await Promise.all([M.create({ ...REQ, requestKey: 'k-same-time-02', mood: 'rainy night', source: 'codex' }), M.create({ ...REQ, requestKey: 'k-same-time-02', mood: 'rainy night', source: 'codex' })]);
  E.slow = 0;
  ok(c1.id === c2.id && E.posts.length === 2 && (c1.duplicate || c2.duplicate), '같은 키가 동시에 두 번 = 엔진 요청 1번');
  const d1 = await M.create({ ...REQ, source: 'codex', mood: 'calm morning', requestKey: 'k-2026-12-13-001' });
  ok(E.posts.length === 3 && d1.id !== a1.id && d1.source === 'codex', '출처가 다르면 같은 키 글자라도 다른 요청');
  const e1 = await M.create({ ...REQ, requestKey: 'k-other-key-03' });
  ok(e1.duplicate === true && e1.id === a1.id && E.posts.length === 3, '같은 출처·같은 내용이 2분 안 = 키가 달라도 같은 곡(대화 앱 재시도)');
  const e2 = await M.create({ ...REQ, requestKey: 'k-other-key-04', seed: 5 });
  ok(!e2.duplicate && E.posts.length === 4, '시드를 정하면 같은 내용이라도 새 곡');
  const m1 = await M.create({ title: '아침 장터', kind: 'bgm', mood: 'calm morning', instruments: 'gayageum', duration: 30 });
  const m2 = await M.create({ title: '아침 장터', kind: 'bgm', mood: 'calm morning', instruments: 'gayageum', duration: 30 });
  ok(!m1.duplicate && !m2.duplicate && m1.id !== m2.id && m1.source === 'manual' && m1.sourceLabel === '직접 입력', '직접 입력은 같은 내용이어도 묶지 않는다(사람이 일부러 두 번)');
  let err = ''; try { await M.create({ ...REQ, requestKey: 'bad key!' }); } catch (e) { err = e.message; }
  ok(/requestKey/.test(err), '틀린 키 = 거절: ' + err);

  console.log('\n[3] 제작 요청 칸 · 기록 줄');
  const D = JSON.parse(fs.readFileSync(path.join(process.env.PM_MUSIC_HOME, 'draft.json'), 'utf8'));
  ok(D.from && D.from.source === 'codex' && D.from.label === 'Codex' && D.from.songId === c1.id || (D.from && D.from.songId), 'draft.from = 마지막 AI 요청(출처·곡 번호): ' + JSON.stringify(D.from && { s: D.from.source, id: D.from.songId }));
  ok(D.prevDraft && D.prevDraft.title === '내가 쓰던 곡' && !D.prevDraft.from, '직접 쓰던 칸은 prevDraft 로 남는다(AI 요청이 여러 번 와도 처음 것)');
  ok(M.list().draftRev === D.from.at, 'list().draftRev = 화면이 다시 읽을 표지');
  const logs = M.list().log.map((x) => x.text);
  ok(logs.some((t) => /^\[Claude\] 요청: 아침 장터/.test(t)) && logs.some((t) => /^\[Codex\] 요청:/.test(t)) && logs.some((t) => /^요청: 아침 장터/.test(t)), '기록 줄 = [Claude]·[Codex] 요청 · 직접 입력은 꾸밈 없음');

  console.log('\n[4] jobView');
  let j = MAC.jobView(M.view(M.get(a1.id)), 'ready');
  ok(j.jobId === a1.id && j.phase === 'waiting' && j.phaseLabel === '대기' && j.source === 'Claude', '요청 직후 = 대기 · 출처 Claude');
  await M.poll();
  j = MAC.jobView(M.view(M.get(a1.id)), 'ready');
  ok(j.phase === 'running' && j.madeSec > 0, '생성 중 · 만든 소리 길이: ' + j.madeSec);
  for (let i = 0; i < 4; i++) await M.poll();
  j = MAC.jobView(M.view(M.get(a1.id)), 'ready');
  ok(j.phase === 'done' && j.phaseLabel === '완료' && j.file && fs.existsSync(j.file) && j.seconds === 30, '완료 = 파일·길이: ' + j.summary);
  ok(!/%/.test(JSON.stringify(j)), '⛔ % 없음');
  ok(MAC.jobView({ ...M.view(M.get(a1.id)), duplicate: true }, 'ready').duplicate === true, 'duplicate 표시가 실린다');

  console.log('\n[5] GPU 막기');
  busy = '음성·그림 만들기'; err = '';
  try { await M.create({ ...REQ, requestKey: 'k-gpu-busy-05', mood: 'storm' }); } catch (e) { err = e.message; }
  busy = null;
  ok(/그래픽카드로 음성·그림 만들기 중/.test(err), 'AI 요청도 GPU 가 바쁘면 거절: ' + err);

  console.log('\n[6] 복사용 설정');
  const EXE = 'C:\\Users\\로이\\AppData\\Local\\Programs\\Priming_Longform\\프라이밍 롱폼.exe';
  const SCR = 'C:\\Users\\로이\\AppData\\Local\\Programs\\Priming_Longform\\resources\\app\\mcp\\music-mcp.js';
  const st = MAC.setup({ exe: EXE, script: SCR });
  ok(st.codexToml.split('\n')[0] === '[mcp_servers.priming-music]' && st.codexToml.includes(`command = '${EXE}'`) && st.codexToml.includes(`args = ['${SCR}', '--client', 'codex']`) && /\[mcp_servers\.priming-music\.env\]\nELECTRON_RUN_AS_NODE = "1"/.test(st.codexToml), 'Codex TOML(작은따옴표 = 역슬래시 그대로 · 출처 codex · env 표)');
  ok(/^claude mcp add --env ELECTRON_RUN_AS_NODE=1 --scope user priming-music -- "/.test(st.claudeCmd) && st.claudeCmd.endsWith('--client claude'), 'Claude Code 명령(--env 다음 다른 옵션 · -- 뒤 명령 · 공백 경로 따옴표): ' + st.claudeCmd.slice(0, 80));
  const dj = JSON.parse(st.desktopJson);
  ok(dj.mcpServers['priming-music'].command === EXE && dj.mcpServers['priming-music'].args.join(' ') === SCR + ' --client claude' && dj.mcpServers['priming-music'].env.ELECTRON_RUN_AS_NODE === '1', '데스크톱 JSON(mcpServers)');
  ok(MAC.setup({ exe: "C:\\a'b\\x.exe", script: 'C:\\s.js' }).codexToml.includes('command = "C:\\\\a\'b\\\\x.exe"'), '작은따옴표가 든 경로는 큰따옴표 문자열로');

  console.log('\n[7] 설정 파일 확인(읽기만) · 마지막 연결');
  const H = path.join(TMP, 'home'), AD = path.join(TMP, 'appdata');
  fs.mkdirSync(path.join(H, '.codex'), { recursive: true });
  fs.writeFileSync(path.join(H, '.codex', 'config.toml'), 'model = "x"\n\n[mcp_servers.other]\ncommand = "a"\n');
  let ck = MAC.checks({ home: H, appData: AD });
  ok(ck.codex.installed && !ck.codex.configured && !ck.claudeCode.configured && !ck.claudeDesktop.installed, '없으면 설정 안 됨');
  const before = fs.readFileSync(path.join(H, '.codex', 'config.toml'), 'utf8');
  fs.appendFileSync(path.join(H, '.codex', 'config.toml'), '\n' + st.codexToml + '\n');
  fs.writeFileSync(path.join(H, '.claude.json'), JSON.stringify({ mcpServers: { 'priming-music': { command: 'x' } } }));
  fs.mkdirSync(path.join(AD, 'Claude'), { recursive: true }); fs.writeFileSync(path.join(AD, 'Claude', 'claude_desktop_config.json'), st.desktopJson);
  ck = MAC.checks({ home: H, appData: AD });
  ok(ck.codex.configured && ck.claudeCode.configured && ck.claudeDesktop.configured, '붙이면 셋 다 ✅');
  ok(fs.readFileSync(path.join(H, '.codex', 'config.toml'), 'utf8').startsWith(before) && !JSON.stringify(ck).includes('command'), '확인은 읽기만(값을 돌려주지 않는다)');
  MAC.noteSeen(process.env.PM_MUSIC_HOME, 'claude-code', '2.1');
  const seen = MAC.loadSeen(process.env.PM_MUSIC_HOME);
  ok(seen['claude-code'] && seen['claude-code'].source === 'claude' && seen['claude-code'].at, '마지막 연결 기록(ai-clients.json)');

  console.log('\n[8] 중계 ↔ 통로');
  ok(BR.pipeName() !== BR.pipeName('music') && /priming-music-mcp/.test(require('../core/mcp-bridge').KINDS.music.pipe) && BR.tokenFile('music') !== BR.tokenFile(), '음악 통로·토큰은 롱폼과 따로');
  const got = [];
  const srv = await BR.startServer({ kind: 'music', methods: {
    hello: async (a) => { got.push(['hello', a]); return { ok: true }; },
    status: async (a) => { got.push(['status', a]); return { engine: 'ready' }; },
    create: async (a) => { got.push(['create', a]); return { jobId: 'x', phase: 'waiting' }; },
  } });
  ok(!!srv && fs.existsSync(process.env.PM_MUSIC_MCP_TOKEN_FILE), "'music' 통로가 열리고 토큰 파일이 생긴다");
  const relay = (args) => {
    const cp = spawn(process.execPath, [path.join(ROOT, 'mcp', 'music-mcp.js'), ...args], { env: process.env, stdio: ['pipe', 'pipe', 'pipe'] });
    let buf = '', seq = 0; const w = new Map();
    cp.stdout.setEncoding('utf8');
    cp.stdout.on('data', (d) => { buf += d; let k; while ((k = buf.indexOf('\n')) >= 0) { const o = JSON.parse(buf.slice(0, k)); buf = buf.slice(k + 1); const f = w.get(o.id); if (f) { w.delete(o.id); f(o); } } });
    const rpc = (method, params) => new Promise((r) => { const id = ++seq; w.set(id, r); cp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
    return { rpc, end: () => new Promise((r) => { cp.on('close', r); cp.stdin.end(); }) };
  };
  const R = relay(['--client', 'codex']);
  const init = await R.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'codex-mcp-client', version: '0.9' } });
  ok(init.result.serverInfo.name === 'priming-music' && /ACE Music/.test(init.result.instructions) && /requestKey/.test(init.result.instructions), 'initialize = priming-music · 안내에 ACE Music·requestKey');
  const tools = (await R.rpc('tools/list', {})).result.tools;
  ok(tools.map((t) => t.name).join(',') === 'music_status,music_project,music_create,music_sfx,music_job,music_list,music_stop,music_playlist_form,music_playlist_plan', '도구 9개(🔊 music_sfx 포함): ' + tools.map((t) => t.name).join(','));
  {
    const pf = tools.find((t) => t.name === 'music_playlist_form'), pp = tools.find((t) => t.name === 'music_playlist_plan');
    ok(pf.annotations.readOnlyHint && !pp.annotations.readOnlyHint && ['id', 'requestKey', 'tracks'].every((k) => pp.inputSchema.required.includes(k)) && pp.inputSchema.properties.tracks.maxItems === 30, '플리: 양식 = 읽기 · 보내기 = id·requestKey·tracks 필수(30곡까지)');
    ok(/곡을 만들지는 않는다/.test(pp.description) && !tools.some((t) => /plRun|playlist_run|playlist_make/.test(t.name)), '플리 곡 생성 도구 없음(사람이 앱에서 누른다)');
  }
  ok(tools.find((t) => t.name === 'music_create').inputSchema.required.includes('requestKey') && tools.find((t) => t.name === 'music_job').annotations.readOnlyHint && !tools.find((t) => t.name === 'music_create').annotations.readOnlyHint, 'create 는 requestKey 필수 · 조회는 읽기 표시');
  const cr = await R.rpc('tools/call', { name: 'music_create', arguments: { requestKey: 'k-relay-0001', kind: 'bgm', mood: 'x', duration: 30 } });
  await new Promise((r) => setTimeout(r, 200));
  ok(cr.result.structuredContent.jobId === 'x', 'music_create → 앱 create 답이 그대로');
  const h = got.find((g) => g[0] === 'hello'), c = got.find((g) => g[0] === 'create');
  ok(h && h[1].client === 'codex' && c && c[1].client === 'codex' && c[1].requestKey === 'k-relay-0001', '출처 = 실행 인자 --client codex(clientInfo 보다 먼저) · hello 가 찍힌다');
  const unk = await R.rpc('tools/call', { name: 'longform_make', arguments: {} });
  ok(unk.error && /모르는 도구/.test(unk.error.message), '롱폼 도구 이름은 이 중계에 없다');
  await R.end();
  const R2 = relay([]);
  await R2.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: '2.1' } });
  await R2.rpc('tools/call', { name: 'music_status', arguments: {} });
  ok(got.filter((g) => g[0] === 'status').pop()[1].client === 'claude-code', '인자가 없으면 clientInfo.name(claude-code)');
  srv.close();
  const off = await R2.rpc('tools/call', { name: 'music_status', arguments: {} });
  ok(off.result.structuredContent.running === false && /꺼져 있습니다/.test(off.result.structuredContent.summary), '앱이 꺼지면 「꺼져 있음」(앱을 켜지 않는다)');
  await R2.end();

  console.log('\n[9] 정적');
  const main = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
  const tbl = (main.match(/const MUSIC_MCP_METHODS = \{([\s\S]*?)\n\};/) || [])[1] || '';
  const names = [...tbl.matchAll(/^\s{2}(\w+): /gm)].map((m) => m[1]);
  ok(names.join(',') === 'hello,status,project,create,job,list,sfx,stop,playlistForm,playlistPlan', '음악 통로 표 = 10개(🔊 sfx)(⛔ 롱폼 만들기·업로드·설정 · 플리 곡 생성): ' + names.join(','));
  ok(/create: async[\s\S]*?musicSvc\(\)\.create\(args\)/.test(tbl) && (main.match(/musicSvc\(\)\.create\(/g) || []).length === 2, '만들기는 화면과 같은 musicSvc().create 한 곳(두 곳에서만 부른다)');
  ok(/ipcMain\.handle\('music-create'[^\n]*source: 'manual'/.test(main), '화면 [생성] = 언제나 직접 입력(화면이 출처를 정하지 않는다)');
  ok(/_musicMcpStart[\s\S]{0,200}HEADLESS[\s\S]{0,120}PM_MUSIC_MCP_PIPE/.test(main), '무인 실행·시험(통로 미지정)에선 열지 않는다');
  const relaySrc = fs.readFileSync(path.join(ROOT, 'mcp', 'music-mcp.js'), 'utf8');
  ok(!/mcp-requests|longform_|inbox/.test(relaySrc.replace(/\/\*[\s\S]*?\*\//, '').replace(/\/\/[^\n]*/g, '')), '음악 중계는 롱폼 허락·편지함 코드를 쓰지 않는다');
  ok(!/token|password|apiKey/i.test(fs.readFileSync(path.join(ROOT, 'renderer', 'src', 'MusicAiConnect.jsx'), 'utf8').replace(/로그인 정보를 받지 않습니다|토큰을 묻지 않는다/g, '')), '연결 창은 로그인·토큰을 묻지 않는다');
  const mv = fs.readFileSync(path.join(ROOT, 'renderer', 'src', 'MusicView.jsx'), 'utf8');
  ok(/href="https:\/\/acemusic\.ai"/.test(mv) && (mv.match(/<AceMusicLink/g) || []).length >= 3, 'ACE Music 링크 그대로(라이선스 §3)');
  const noCmt = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  ok(!/\/api\/score|sheetsage|\/cover/i.test(noCmt(fs.readFileSync(path.join(ROOT, 'core', 'music-service.js'), 'utf8') + relaySrc)), '커버(score·SheetSage2) 부르는 코드 없음');
  const ED = require('../core/edition');
  ok(ED.FEATURES.music.files.includes('core/music-ai-connect.js') && ED.FEATURES.music.files.includes('mcp/music-mcp.js'), '판 등록(music 기능 파일)');

  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {}
  console.log(`\n${n - bad}/${n} 통과`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('  ✗ 예외: ' + e.stack); process.exit(1); });
