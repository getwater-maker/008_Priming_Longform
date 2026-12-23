'use strict';
/**
 * 🎙 VoxCPM2 음성 엔진(v1.0.97) — 엔진 표·캐시 키·앞 침묵·긴 문장 나누기·받아쓰기 비교·서버 켜고 내리기·몰아서 확인
 *   진짜 모델·서버·GPU 는 쓰지 않는다(가짜 서버 · 가짜 받아쓰기) · 홈 폴더는 임시(로이 캐시·설정을 건드리지 않는다).
 *   node test/voxcpm.test.js   (npm run test:voxcpm)
 */
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-voxcpm-test-'));
process.env.USERPROFILE = HOME; process.env.HOME = HOME; process.env.PM_UI_SMOKE = '1';
process.env.PRIMING_REF_DIR = path.join(HOME, 'ref');
const ROOT = path.join(__dirname, '..');
const R = (p) => require(path.join(ROOT, p));
let n = 0, bad = 0;
const ok = (c, m, x) => { n++; if (!c) { bad++; console.log('  ❌ ' + m + (x !== undefined ? ' → ' + JSON.stringify(x) : '')); } else console.log('  ✅ ' + m); };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), m, a);

const RATE = 48000;
/** 조각 [초, 세기(0=침묵)] → 16bit 모노 WAV */
function tone(parts, rate = RATE) {
  const AN = R('core/audio-normalize'); const out = [];
  for (const [sec, amp] of parts) { const b = Buffer.alloc(Math.round(sec * rate) * 2); for (let i = 0; i < b.length / 2; i++) b.writeInt16LE(Math.round(Math.sin(i / rate * 2 * Math.PI * 180) * amp), i * 2); out.push(b); }
  return AN.pcmToWav(Buffer.concat(out), rate);
}

async function main() {
  const TE = R('tts/tts-engines'), TC = R('core/tts-cache'), AN = R('core/audio-normalize'), ED = R('core/edition'), VC = R('core/vox-check');
  console.log('[1] 엔진 표·목소리 값');
  const front = fs.readFileSync(path.join(ROOT, 'renderer/src/lib/ref-engines.js'), 'utf8');
  eq(JSON.parse(/REF_ENGINES = (\[[^\]]*\])/.exec(front)[1].replace(/'/g, '"')), TE.REF_ENGINES, '화면과 main 의 「참조음성 엔진」 표가 같다');
  eq(TE.resolveEngine({ engine: 'omnivoice' }), 'omnivoice', '고르지 않은 채널은 OmniVoice 그대로');
  eq(TE.resolveEngine({ engine: 'omnivoice', voiceEngine: { id: 'voxcpm' } }), 'voxcpm', '고른 채널만 VoxCPM2');
  eq([TE.estimateUsd('voxcpm', '', 9999), TE.synthExtra('voxcpm', { voiceEngine: { id: 'voxcpm' } })], [0, null], '무료 · 유료 인자 없음');
  const v = TE.applyVoice({ engine: 'omnivoice', voiceCloneRefAudio: 'srv:가', voiceCloneRefText: 'x' }, { voiceEngine: { id: 'voxcpm' }, ref: 'srv:나', label: '나' });
  eq([v.voiceEngine.id, v.voiceCloneRefAudio, v.voiceCloneRefText], ['voxcpm', 'srv:나', ''], '대본·화자 목소리로 고르면 참조음성까지 바뀐다');
  eq(TE.normVoice({ voiceEngine: { id: 'voxcpm' }, ref: '' }), null, '목소리 없는 값은 받지 않는다');

  console.log('[2] 캐시 키 — OmniVoice 는 한 글자도 안 바뀌고, 엔진끼리 섞이지 않는다');
  const oOpts = { provider: 'omnivoice', refName: '02_저음 2단계', seed: 7, cfgValue: 2, inferenceTimesteps: 32, language: 'ko', normDb: -15, padSec: 0.3 };
  eq(TC.keyFor('안녕하세요', 1.15, oOpts), GOLD, 'OmniVoice 키 = v1.0.96 과 같음');
  ok(TC.keyFor('안녕하세요', 1.15, { ...oOpts, provider: 'voxcpm', engineSig: TE.VOX_SIG }) !== GOLD, 'VoxCPM2 키는 다르다');
  ok(TC.keyFor('가', 1, { provider: 'voxcpm', refName: 'a', engineSig: TE.VOX_SIG }) !== TC.keyFor('가', 1, { provider: 'voxcpm', refName: 'b', engineSig: TE.VOX_SIG }), '목소리가 다르면 키도 다르다');

  console.log('[3] 앞 침묵 자르기 · 긴 문장 나누기');
  const w = tone([[0.8, 0], [0.06, 500], [1, 12000], [0.7, 0], [0.5, 12000], [0.3, 0]]);   // 0.06초 약한 소리 = 첫 자음
  const t = AN.trimLeadSilence(w); const dur = (b) => (b.length - 44) / 2 / RATE;
  ok(Math.abs(t.cutSec - 0.6) < 0.03, '0.8초 침묵 → 0.2초만 남긴다', t.cutSec);
  ok(Math.abs(t.gapSec - 0.7) < 0.05, '안쪽 가장 긴 쉼 0.7초를 잰다', t.gapSec);
  ok(Math.abs(dur(t.buf) - (dur(w) - t.cutSec)) < 0.001, '뒤는 자르지 않는다');
  const at = Math.round((0.8 - t.cutSec + 0.03) * RATE); let e = 0; for (let i = at - 400; i < at + 400; i++) e += Math.abs(t.buf.readInt16LE(44 + i * 2));
  ok(e / 800 > 200, '첫 자음(약한 소리)이 남아 있다', e / 800);
  ok(AN.trimLeadSilence(tone([[0.1, 0], [1, 9000]])).cutSec === 0, '침묵이 짧으면 그대로 둔다');
  eq(AN.trimLeadSilence(tone([[1, 0]])), null, '무음은 건드리지 않는다(뒤의 무음 검사 몫)');
  const { VoxcpmProvider, splitText } = R('tts/providers/voxcpm-provider');
  eq(splitText('첫 번째 문장은 여기에서 끝이 납니다. 두 번째 문장은 여기에서 시작합니다.').length, 2, '문장 끝에서 나눈다');
  eq(splitText('그는 남의 땅을 빼앗은 권세가들을 벌했고, 그 땅을 백성에게 돌려주었습니다')[0].endsWith(','), true, '문장 끝이 없으면 쉼표');
  eq(splitText('가나다라마바사아자차카타파하가나다라마바사아자차카타파하'), null, '나눌 자리가 없으면 null');

  console.log('[4] 받아쓰기 비교(실제 [역사_1124] 문장)');
  const C = (text, heard, gapSec, say) => VC.compare({ text, say, heard, gapSec });
  const BAD = [
    ['1388년 정월, 그는 권세가들을 앞장서 벌했습니다.', '1380년 정월 그는 권세가들을 앞장서 벌했습니다.'],
    ['1388년 6월 초, 개경의 성문 밖에 군대가 다시 나타납니다.', '1386년 6월 초 개경의 성문 밖에 군대가 다시 나타납니다.'],
    ['그의 집안은 철원을 본관으로 하는 동주 최씨였습니다.', '그의 집안은 철호른을 본관으로 하는 동주 최씨였습니다.'],
    ['이 일 뒤에 최영은 문하시중, 지금으로 치면 정부의 맨 윗자리에 올랐습니다.', '이 인류의 최영은 문화시중 지금으로 치면 정부의 맨 윗자리에 올랐습니다.'],
    ['군사는 3.5만 명이었습니다.', '군사는 3.6만 명이었습니다.'],
  ];
  for (const [a, b] of BAD) ok(!C(a, b).ok, '의심: ' + b.slice(0, 26), C(a, b));
  ok(!C('맞습니다, 그 자리는 더 단단해졌습니다.', '맞습니다. 그 자리는 더 단단해졌습니다.', 1.36).ok, '의심: 문장 안 쉼 1.36초');
  const GOOD = [
    ['1376년 홍산 싸움 때 그의 나이는 예순하나였습니다.', '1376년 홍산 싸움 때 그의 나이는 61이었습니다.'],
    ['고려는 사백칠십사 년 동안 이어졌습니다.', '고려는 474년 동안 이어졌습니다.'],
    ['1388년의 일입니다.', '천삼백팔십팔 년의 일입니다.'],
    ['최영은 그 한 줄을 일흔셋까지 들고 갔습니다.', '최영은 그 한 줄을 이른 새까지 들고 갔습니다.'],
    ['그해 섣달, 그는 다시 개경으로 불려 옵니다.', '그해 석 달, 그는 다시 개경으로 불려옵니다.'],
    ['귀양지는 남쪽 바닷가 합포였습니다.', '귀향지는 남쪽 바닷가 합포였습니다.'],
    ['귀양지는 남쪽 바닷가 합포였습니다.', '귀양지는 남쪽 바닷가 하포였습니다.'],
    ['이 2장은 그렇게 끝납니다.', '이 이 장은 그렇게 끝납니다.'],
    ['1388년 1월 1일, 1388년의 첫날입니다.', '1388년 1월 1일 1388년의 첫날입니다.'],
  ];
  for (const [a, b] of GOOD) ok(C(a, b).ok, '통과: ' + b.slice(0, 26), C(a, b));
  ok(!C('안녕하세요.', '').ok, '받아쓴 글이 없으면 의심');
  eq([VC.sino(1388), VC.sino(10000), VC.sino(20305), VC.native(61)[0], VC.native(20)[1]], ['천삼백팔십팔', '만', '이만삼백오', '예순하나', '스무'], '숫자 읽기');

  console.log('[5] 서버 켜고·쓰고·내리기(가짜 서버)');
  const VS = R('core/voxcpm-service');
  eq(VS.createService({ home: path.join(HOME, 'none'), env: {} }).info().installed, false, '실행 환경이 없는 PC = 쓸 수 없음');
  ok(/이 PC 에서는/.test(VS.createService({ home: '', env: {} }).info().why), '까닭을 사람 말로');
  const fake = { up: false, state: 'ready', hits: [], mode: 'ok' };
  const srv = http.createServer((q, s) => {
    const b = []; q.on('data', (x) => b.push(x)); q.on('end', () => {
      if (!fake.up) { q.socket.destroy(); return; }
      const js = (c, o) => { s.writeHead(c, { 'Content-Type': 'application/json', Connection: 'close' }); s.end(JSON.stringify(o)); };
      if (q.url === '/health') return js(200, { ok: true, app: 'priming-voxcpm', state: fake.state, phase: fake.state === 'ready' ? '준비됨' : '가속 준비 중' });
      if (q.url === '/release') { fake.up = false; fake.hits.push('release'); return js(200, { released: true }); }
      const p = JSON.parse(Buffer.concat(b)); fake.hits.push(p.text);
      if (p.text.length > 40) return js(413, { error: 'too-long' });
      if (fake.mode === 'closing') { fake.mode = 'ok'; fake.up = false; return js(503, { error: 'closing' }); }
      const wv = tone([[0.7, 0], [0.4 + p.text.length * 0.02, 9000]]); s.writeHead(200, { 'Content-Type': 'audio/wav', 'X-Steps': '9', Connection: 'close' }); s.end(wv);
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  let busy = '', free = 11000, spawned = 0, room = 0, clock = 0; const logs = [];
  // 실행 환경·모델 파일이 있는 것처럼 빈 파일을 둔다
  fs.mkdirSync(path.join(HOME, 'vx', 'env', 'Scripts'), { recursive: true }); fs.writeFileSync(path.join(HOME, 'vx', 'env', 'Scripts', 'python.exe'), '');
  fs.mkdirSync(path.join(HOME, 'model', 'snap'), { recursive: true }); fs.writeFileSync(path.join(HOME, 'model', 'snap', 'model.safetensors'), '');
  const mk = () => VS.createService({
    home: path.join(HOME, 'vx'), modelRoot: path.join(HOME, 'model'), port: srv.address().port, env: { PM_VOXCPM_REAL: '1' }, now: () => clock,
    sleep: async (ms) => { clock += ms; await new Promise((r) => setImmediate(r)); if (busy === '그림' && clock > 30000) busy = ''; },
    othersBusy: async () => busy, freeMb: async () => free, askRoom: async () => { room++; free = 11000; }, spawnImpl: () => { spawned++; fake.up = true; return { exitCode: null }; },
  });
  const s1 = mk();
  ok(s1.info().installed, '실행 환경·모델·서버 파일이 있으면 쓸 수 있음');
  eq(await s1.release('x'), { released: false }, '켠 적 없으면 내리기는 바로 돌아온다');
  busy = '그림'; free = 3000;
  const opt = { log: (m) => logs.push(m), aborted: () => false };
  let r = await s1.tts({ text: '안녕하세요', refWav: 'a', refText: 'b', seed: 1 }, opt);
  ok(r.buf.length > 1000 && spawned === 1, '소리를 받는다');
  ok(clock >= 30000 && logs.some((m) => /그림이\(가\) 그래픽카드를 쓰는 중/.test(m)), '남이 쓰는 동안 기다렸다가 켠다');
  ok(room === 1 && logs.some((m) => /준비 중/.test(m)), '메모리가 모자라면 비워 달라고 하고 · 「준비 중」을 알린다');
  await s1.tts({ text: '둘째', refWav: 'a', refText: 'b', seed: 1 }, opt); eq(spawned, 1, '켜져 있으면 다시 켜지 않는다');
  busy = 'OmniVoice 음성'; clock += 6000; const p2 = s1.tts({ text: '셋째', refWav: 'a', refText: 'b', seed: 1 }, { ...opt, log: (m) => { logs.push(m); if (/비켜/.test(m)) busy = ''; } }); await p2;
  ok(fake.hits.includes('release') && spawned === 2, '다른 작업이 오면 내렸다가 끝난 뒤 다시 켠다', fake.hits);
  fake.mode = 'closing'; await s1.tts({ text: '넷째', refWav: 'a', refText: 'b', seed: 1 }, opt); eq(spawned, 3, '닫히던 서버면 다시 켜서 이어 간다');
  let er = null; await s1.release('끝'); busy = '그림2'; try { await s1.tts({ text: '다섯', refWav: 'a', refText: 'b' }, { ...opt, maxWaitMs: 5000 }); } catch (x) { er = x; }
  ok(er && er.serverStuck && /지금은/.test(er.message), '미리듣기는 오래 기다리지 않고 알린다', er && er.message);
  er = null; let stop = false; try { const p = s1.tts({ text: '여섯', refWav: 'a', refText: 'b' }, { ...opt, aborted: () => stop }); stop = true; await p; } catch (x) { er = x; } ok(er && /중단됨/.test(er.message), '기다리는 중에도 중단된다'); busy = '';

  console.log('[6] 공급자 — 참조음성 · 앞 침묵 · 긴 문장');
  fs.mkdirSync(process.env.PRIMING_REF_DIR, { recursive: true });
  fs.writeFileSync(path.join(process.env.PRIMING_REF_DIR, '저음.wav'), tone([[1, 9000]])); fs.writeFileSync(path.join(process.env.PRIMING_REF_DIR, '저음.txt'), '참조 글입니다.');
  fs.writeFileSync(path.join(process.env.PRIMING_REF_DIR, '글없음.wav'), tone([[1, 9000]]));
  const pv = new VoxcpmProvider({ service: s1 }); await pv.init();
  const one = await pv.synthesize('안녕하세요', { refName: '저음', onGpuWait: () => {} });
  ok(one.leadCutSec > 0.4 && one.durationSec < 0.75 && one.format === 'wav', '앞 침묵을 자른 길이를 돌려준다', one.durationSec);
  const long = await pv.synthesize('이것은 한 번에 읽기에는 조금 긴 첫 번째 문장입니다. 그래서 이 두 번째 문장과 나누어 읽습니다.', { refName: '저음', onGpuWait: () => {} });
  eq(long.parts, 2, '긴 문장은 나눠 읽어 잇는다');
  for (const [nm, re] of [['없는목소리', /이 PC 에 없습니다/], ['글없음', /글\(\.txt\)이 없습니다/]]) { let x = null; try { await pv.synthesize('가', { refName: nm }); } catch (y) { x = y; } ok(x && x.serverStuck && re.test(x.message), `「${nm}」 = 사람 말로 멈춘다`, x && x.message); }

  console.log('[7] 대본 음성 만들기 — OmniVoice 인자 불변 · 몰아서 확인 · 다시 만들기');
  const P = R('core/pipeline');
  const calls = [], order = [];
  const mgr = { processText: (t) => t, prepareDict: async () => {}, isAvailable: () => true, synthesize: async (text, o) => { const { onGpuWait, gpuWaitAborted, ...rest } = o; calls.push({ text, ...rest }); order.push(o.provider); return { mp3Buffer: tone([[0.2, 0], [0.5 + (o.seed % 7) * 0.01, 9000]]), durationSec: 0.7, innerGapSec: 0, format: 'wav' }; } };
  const sent = (arr) => arr.map((t, i) => (typeof t === 'string' ? { num: i + 1, text: t } : { num: i + 1, ...t }));
  const omni = { name: 'o', engine: 'omnivoice', voiceCloneRefAudio: 'srv:저음', cfgValue: 2, inferenceTimesteps: 32, language: 'ko', seed: 5, ttsNormalize: false };
  const vox = { ...omni, voiceEngine: { id: 'voxcpm' } };
  const so = sent(['안녕하세요.']);
  await P.fillTtsList(so, omni, mgr, path.join(HOME, 'o'), () => {}, () => false, 1);
  eq(Object.keys(calls[0]).filter((k) => calls[0][k] !== undefined), ['text', 'provider', 'refName', 'cfgValue', 'inferenceTimesteps', 'speed', 'language', 'seed'], 'OmniVoice 합성 인자는 예전 그대로');
  ok(!so[0].backcheck, 'OmniVoice 문장엔 확인 표식이 없다');
  calls.length = 0;
  const heard = new Map(); let asr = 0;
  P._voxVerifyHooks.transcribe = async (f) => { asr++; const m = /(\d+)(?:_(\d))?\.\w+$/.exec(path.basename(f)); return heard.get(m[2] ? m[1] + '_' + m[2] : m[1]); };
  const say = ['1388년 정월입니다.', '사람들이 가게 문을 닫았습니다.', '1388년 6월 초입니다.', '귀양을 떠납니다.', '그날 밤 눈이 내렸습니다.'];
  say.forEach((t, i) => heard.set(String(i + 1), t)); heard.set('1', '1380년 정월입니다.'); heard.set('1_1', '1388년 정월입니다.'); heard.set('1_2', '1388년 정월'); heard.set('3', '1386년 6월 초입니다.'); heard.set('3_1', '1386년 6월 초입니다.'); heard.set('3_2', '1386년 6월 초입니다.');
  const L = []; const sv = sent(say);
  await P.fillTtsList(sv, vox, mgr, path.join(HOME, 'v'), (m) => L.push(m), () => false, 1);
  ok(calls.every((c) => c.provider === 'voxcpm' && c.engineSig === TE.VOX_SIG && c.cfgValue === undefined && c.inferenceTimesteps === undefined), 'VoxCPM2 엔 OmniVoice 값(cfg·걸음)을 보내지 않는다');
  eq(calls.length, 5 + 4, '의심 2문장만 다른 시드로 두 번씩');
  ok(sv[0].backcheck.ok && sv[0].ttsSeedSwapped === 1005, '연도를 틀린 문장은 고쳐진 것으로 바뀐다', sv[0].backcheck);
  ok(!sv[2].backcheck.ok && !sv[2].backcheck.pending && L.some((m) => /컷3 아직 의심/.test(m)), '끝내 의심인 문장은 알린다');
  ok(sv.every((s) => fs.existsSync(s.ttsAudioPath)), '음성 파일이 모두 있다');
  calls.length = 0; asr = 0; const sv2 = sent(say);
  await P.fillTtsList(sv2, vox, mgr, path.join(HOME, 'v2'), () => {}, () => false, 1);
  eq([calls.length, asr, sv2[0].ttsDurationSec.toFixed(2)], [0, 0, sv[0].ttsDurationSec.toFixed(2)], '다시 만들면 캐시에서 — 확인도 되풀이하지 않는다');
  const sm = sent(['작은 작업입니다.']); await P.fillTtsList(sm, vox, mgr, path.join(HOME, 's'), () => {}, () => false, 1);
  ok(sm[0].backcheck.pending && asr === 0, '클립 하나는 확인을 미룬다');
  heard.set('1', '작은 작업입니다.'); const big = [sm[0], ...sent(['', '둘째입니다.', '셋째입니다.', '넷째입니다.']).slice(1)]; heard.set('2', '둘째입니다.'); heard.set('3', '셋째입니다.'); heard.set('4', '넷째입니다.');
  await P.fillTtsList(big, vox, mgr, path.join(HOME, 's'), () => {}, () => false, 1);
  ok(big[0].backcheck.ok && !big[0].backcheck.pending && asr === 4, '다음 큰 작업에서 미룬 것도 함께 확인', [asr, big[0].backcheck]);
  P._voxVerifyHooks.transcribe = async () => { throw new Error('꺼짐'); };
  const down = sent(['가나다 하나.', '가나다 둘.', '가나다 셋.', '가나다 넷.']); L.length = 0;
  await P.fillTtsList(down, vox, mgr, path.join(HOME, 'd'), (m) => L.push(m), () => false, 1);
  ok(down.every((s) => s.ttsAudioPath && s.backcheck.pending) && L.some((m) => /건너뜁니다/.test(m)), '받아쓰기가 안 되면 음성은 쓰고 「확인 전」으로 남긴다');
  order.length = 0; const mix = sent([{ text: '해설 하나.' }, { text: '대사 하나.', speaker: '엄마' }, { text: '해설 둘.' }, { text: '대사 둘.', speaker: '엄마' }]);
  await P.fillTtsList(mix, { ...omni, _spkVoices: { 엄마: { voiceEngine: { id: 'voxcpm' }, ref: 'srv:저음', label: '저음' } } }, mgr, path.join(HOME, 'm'), () => {}, () => false, 1);
  eq(order, ['omnivoice', 'omnivoice', 'voxcpm', 'voxcpm'], '엔진이 섞이면 엔진별로 몰아서 만든다');

  console.log('[7a] 일본어 — 문장마다가 아니라 다 만든 뒤 몰아서 역대조 · OmniVoice 는 예전대로 문장마다');
  {
    const ja = ['夜がふけていきました。', '彼は静かに歩いた。', '雨がやみました。', '遠くで犬が鳴いた。', '朝になりました。'];
    const ev = []; const bad = new Set(['彼は静かに歩いた。', '雨がやみました。']); let nth = {};
    const m2 = { ...mgr, synthesize: async (t, o) => { ev.push('만듦'); return mgr.synthesize(t, o); } };
    P._voxVerifyHooks.checkForeign = async (buf, text, L) => {
      ev.push('들음'); nth[text] = (nth[text] || 0) + 1;
      if (buf.slice(0, 4).toString() !== 'RIFF' || L !== 'ja') throw new Error('WAV·ja 아님');
      if (text === '遠くで犬が鳴いた。') return { ok: true, unknown: true, score: null, heard: 'ご視聴ありがとうございました' };
      if (!bad.has(text)) return { ok: true, score: 1, heard: text };
      const good = text === '彼は静かに歩いた。' && nth[text] === 2;
      return { ok: good, score: good ? 0.97 : 0.6, heard: '違う', detail: good ? {} : { rubyMiss: ['雨'] } };
    };
    const voxJa = { ...vox, language: 'ja' }, sj = sent(ja), LJ = [];
    await P.fillTtsList(sj, voxJa, m2, path.join(HOME, 'ja', 'tts-1'), (m) => LJ.push(m), () => false, 1.15);
    eq(ev.join(' '), [...Array(5).fill('만듦'), ...Array(5).fill('들음'), ...Array(4).fill('만듦'), ...Array(4).fill('들음')].join(' '), '다 만들고 → 몰아서 듣고 → 틀린 두 문장만 다시(배속 mp3 도 WAV 로 풀어 듣는다)');
    eq(sj.map((s) => [s.backcheck.lang, !!s.backcheck.pending, s.backcheck.unknown, s.backcheck.ok]), [['ja', false, false, true], ['ja', false, false, true], ['ja', false, false, false], ['ja', false, true, true], ['ja', false, false, true]], '통과·고침·미달·확인 불가를 가른다');
    const rep = fs.readFileSync(path.join(HOME, 'ja', '역대조_보고.tsv'), 'utf8').split(/\r?\n/);
    ok(/통과 3 · 미달 1 · 확인 불가 1/.test(rep[1]) && /미달.*違う\t雨$/.test(rep[5]), '결과표에 받아쓰기·루비 틀림까지', rep.slice(0, 8));
    ok(LJ.some((m) => /컷3 아직 의심\(원문과 60% 일치 · 루비 틀림 雨\)/.test(m)), '남은 문장은 까닭과 함께 알린다', LJ.slice(-6));
    P._voxVerifyHooks.checkForeign = async () => ({ ok: true, unknown: true, score: null, heard: '' });
    const jd = sent(ja.map((t) => t.replace('。', 'よ。'))); await P.fillTtsList(jd, voxJa, m2, path.join(HOME, 'jd', 'tts-1'), () => {}, () => false, 1);
    ok(jd.every((s) => s.ttsAudioPath && s.backcheck.pending) && /미달 0/.test(fs.readFileSync(path.join(HOME, 'jd', '역대조_보고.tsv'), 'utf8')), '받아쓰기 서버가 답이 없으면 「확인 전」(미달로 적지 않는다)');
    delete P._voxVerifyHooks.checkForeign;
  }

  console.log('[7b] 리모션(TSV) — 채널 엔진을 따른다 · 규격 24kHz · 확인 뒤 고친 것만 다시 쓴다 · OmniVoice 는 예전 그대로');
  {
    const T = R('core/tsv-tts'), { parseWav } = R('core/wav-slice');
    eq(T.cacheKey('가', { voice: 'a', speed: 1, trim: true, seed: 1, ext: '.mp3' }), '7c80628b173405777a1192e77261522a1c018366', 'OmniVoice 열쇠 불변(v1.0.97 값)');
    const rows = say.map((t, i) => ({ name: `${i + 1}.wav`, text: t }));
    heard.clear(); say.forEach((t, i) => heard.set(String(i + 1), t)); heard.set('1', '1380년 정월입니다.'); heard.set('1.wav_1', '1388년 정월입니다.'); heard.set('1.wav_2', '1388년');
    let nAsr = 0, rel = 0;
    const verify = { transcribe: async (p) => { nAsr++; return heard.get(path.basename(p, '.wav')); }, release: async () => { rel++; }, freeAsr: async () => {} };
    const base = { rows, ttsMgr: mgr, voice: '저음', speed: 1, seed: 5, engine: 'voxcpm', engineSig: TE.VOX_SIG, verify };
    calls.length = 0; const lines = [];
    const out = path.join(HOME, 'tsv'); const r = await T.runTsvBatch({ ...base, outDir: out, onLine: (m) => lines.push(m) });
    ok(r.made === 5 && !r.failed.length && calls.every((c) => c.provider === 'voxcpm' && c.refName === '저음' && c.cfgValue === undefined), 'VoxCPM2 로 읽는다', [r.made, r.failed]);
    eq([calls.length, r.check && r.check.fixed, nAsr, rel], [7, 1, 7, 2], '연도를 틀린 문장만 두 번 다시 만들어 고친다');
    ok(rows.every((x) => parseWav(fs.readFileSync(path.join(out, x.name))).sampleRate === 24000), '48kHz 결과를 24kHz 로 맞춘다(배속 1 · WAV 도)');
    ok(!fs.readdirSync(out).some((x) => x.startsWith('_tmp_')), '임시 파일이 남지 않는다');
    calls.length = 0; nAsr = 0; const r2 = await T.runTsvBatch({ ...base, outDir: out }); eq([r2.skipped, calls.length, nAsr], [5, 0, 0], '다시 누르면 건너뛰고 확인도 되풀이하지 않는다');
    const r3 = await T.runTsvBatch({ ...base, outDir: path.join(HOME, 'tsv2') }); eq([r3.made, calls.length, nAsr], [5, 0, 0], '다른 폴더도 캐시에서 — 고친 음성이 나온다');
    ok(fs.readFileSync(path.join(HOME, 'tsv2', '1.wav')).equals(fs.readFileSync(path.join(out, '1.wav'))), '캐시에 든 것은 고친 음성');
    calls.length = 0; await T.runTsvBatch({ ...base, rows: rows.slice(0, 1), engine: undefined, engineSig: undefined, verify: undefined, outDir: path.join(HOME, 'tsv3') });
    eq(Object.keys(calls[0]).filter((k) => calls[0][k] !== undefined), ['text', 'provider', 'refName', 'seed', 'speed'], 'OmniVoice 인자는 예전 그대로'); eq(calls[0].provider, 'omnivoice', '엔진을 안 주면 OmniVoice');
    let tries = 0; const stuck = { ...mgr, synthesize: async () => { tries++; throw Object.assign(new Error('참조음성 없음'), { serverStuck: true }); } };
    const r4 = await T.runTsvBatch({ ...base, ttsMgr: stuck, voice: '없는목소리', outDir: path.join(HOME, 'tsv4') }); eq([tries, r4.failed.length], [1, 1], '목소리 파일이 없으면 첫 문장에서 멈춘다');
    const ms = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
    eq((ms.match(/\.\.\.\(await _remotionTts\(preset\)\)/g) || []).length, (ms.match(/TSV\.runTsvBatch\(/g) || []).length, '리모션 음성 입구가 모두 채널 엔진을 거친다');
  }

  console.log('[8] 판·소스 규칙');
  for (const f of ['voxcpm/voxcpm_server.py', 'core/voxcpm-service.js', 'tts/providers/voxcpm-provider.js', 'core/vox-check.js', 'core/vox-verify.js']) ok(!ED.inEditionFile(f, 'member') && fs.existsSync(path.join(ROOT, f)), '판매판엔 안 들어간다: ' + f);
  const py = fs.readFileSync(path.join(ROOT, 'voxcpm/voxcpm_server.py'), 'utf8');
  ok(/^STEPS = 10\b/m.test(py) && /^CFG = 2\.0/m.test(py) && /^KV_MAX = 1024\b/m.test(py), '음질 설정(걸음 10 · cfg 2.0)과 칸 1024 고정');
  ok(/"127\.0\.0\.1", a\.port/.test(py) && /TORCHINDUCTOR_USE_STATIC_CUDA_LAUNCHER", "0"/.test(py), '이 PC 에서만 열리고 필수 설정이 있다');
  ok(/'python\.exe'\), args, \{\s*windowsHide: true/.test(fs.readFileSync(path.join(ROOT, 'core/voxcpm-service.js'), 'utf8')), '서버는 숨은 콘솔의 python.exe 로 띄운다(pythonw 면 자식마다 창이 뜬다)');
  const mj = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
  ok((mj.match(/P\.releaseVox\(/g) || []).length >= 5, 'GPU 를 쓰는 다른 작업 앞에서 내린다', (mj.match(/P\.releaseVox\(/g) || []).length);
  srv.close();
}
const GOLD = 'c63b5a7d731bf7499d20a59de7c10ceec75f70cc';   // v1.0.96(2400dab1) 의 core/tts-cache 로 뽑은 값
main().catch((e) => { bad++; console.log('  ❌ 예외: ' + e.stack); }).finally(() => { try { fs.rmSync(HOME, { recursive: true, force: true }); } catch (_) {} console.log(`\n${bad ? '❌' : '✅'} voxcpm ${n - bad}/${n}`); process.exit(bad ? 1 : 0); });
