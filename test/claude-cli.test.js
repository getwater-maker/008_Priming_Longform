'use strict';
/**
 * node test/claude-cli.test.js — 🪪 로이판은 Claude 구독(claude -p) 먼저, 안 되면 API (v1.1.1 · 로이 2026-12-24)
 *   ⛔ 진짜 구독·진짜 API 를 쓰지 않는다 — 가짜 claude(fixtures/fake-claude-chat.js) + 가짜 fetch.
 *   진짜 호출은 PM_CLAUDE_LIVE=1 일 때만(구독 사용량).
 */
const fs = require('fs'), path = require('path'), os = require('os');
process.env.PM_UI_SMOKE = '1';
const LOG = path.join(os.tmpdir(), 'fake-chat-' + process.pid + '.log');
process.env.FAKE_CHAT_LOG = LOG;
process.env.PM_CLAUDE_EXE = path.join(__dirname, 'fixtures', 'fake-claude-chat.js');
process.env.ANTHROPIC_API_KEY = 'sk-ant-env-key';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const CA = require('../core/claude-api'), CLI = require('../core/claude-cli'), SC = require('../core/spell-check'), ED = require('../core/edition');
let api = 0;
const T = global.__claudeApiTest = { cli: true, cfg: { key: 'KEY', model: 'claude-opus-5-5', uses: { vision: 'claude-sonnet-5-5' } },
  fetch: async () => { api++; return { status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ model: 'claude-opus-5-5', content: [{ type: 'text', text: 'API 답' }], usage: { input_tokens: 10, output_tokens: 10 } }) }; } };
const cliCalls = () => { try { return fs.readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const last = () => cliCalls().pop();
const said = []; CA.setLogger((m) => said.push(m));
const mode = (m) => { process.env.FAKE_CHAT_MODE = m; CA._resetCli(); api = 0; said.length = 0; };

(async () => {
  console.log('[1] 구독이 먼저');
  mode('ok');
  let r = await CA.ask({ use: 'prompt', system: '지시문', text: '안녕' });
  ok(r.ok && r.text === '구독 답' && r.via === 'cli' && api === 0, '구독이 답하면 API 를 부르지 않는다');
  ok(r.costUsd === 0 && CA.spent() === 0, 'API 요금 0 — 구독의 환산 금액을 충전금 지출로 세지 않는다');
  let c = last(); const at = (f) => c.args[c.args.indexOf(f) + 1];
  ok(at('--model') === 'claude-opus-5-5' && at('--system-prompt') === '지시문' && c.input === '안녕', '모델 = ⚙ 설정에서 고른 것 · 지시문 · 글은 stdin');
  ok(at('--tools') === '' && at('--setting-sources') === 'local' && !c.args.includes('--bare'), '도구 없음 · 설정·CLAUDE.md 안 실림 · --bare 아님');
  ok(c.apiKey === '', '🔴 환경 변수 ANTHROPIC_API_KEY 를 넘기지 않는다(있으면 구독 대신 그 키로 과금된다)');
  ok(!fs.existsSync(c.cwd), '빈 임시 폴더에서 돌고 지운다');
  ok(said.length === 1 && /🪪 Claude 구독/.test(said[0]) && /입력 10 · 출력 5/.test(said[0]), '로그 🪪: ' + said[0]);
  const img = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } };
  r = await CA.ask({ use: 'vision', content: [img, { type: 'text', text: '무엇?' }] });
  c = last();
  ok(r.ok && r.via === 'cli' && at('--input-format') === 'stream-json' && JSON.parse(c.input).message.content[0].source.data === 'AAAA' && at('--model') === 'claude-sonnet-5-5', '그림은 stream-json 블록으로 · 그림 검수에 고른 모델(Sonnet)');
  ok(at('--system-prompt') !== '', '지시문이 없으면 짧은 지시문을 넣는다(Claude Code 기본 지침이 안 실리게)');

  console.log('[2] 구독이 안 되면 API');
  for (const m of ['login', 'limit', 'odd', 'refusal', 'empty']) {
    mode(m); r = await CA.ask({ text: 'x', label: '시험' });
    ok(r.ok && r.via === 'api' && r.text === 'API 답' && api === 1 && /↪/.test(said[0]) && /💳 Claude API 시험/.test(said[1]), m + ' → API · ' + said[0]);
  }
  for (const m of ['login', 'limit']) {
    mode(m); await CA.ask({ text: 'x' }); const n = cliCalls().length; await CA.ask({ text: 'x' });
    ok(cliCalls().length === n && api === 2, m + ' 뒤 10분은 구독을 다시 두드리지 않는다');
    ok(CA.cliInfo().cooling !== '', '설정 화면이 「잠시 API 로」를 안다');
  }
  mode('odd'); await CA.ask({ text: 'x' }); let n = cliCalls().length; await CA.ask({ text: 'x' });
  ok(cliCalls().length === n + 1, '한 번 삐끗한 것(서버 붐빔)은 다음에 다시 구독부터');

  console.log('[3] API 키가 없는 PC · 구독이 없는 PC');
  T.cfg = { key: '' }; mode('ok');
  ok(CA.available() && (await CA.ask({ text: 'x' })).via === 'cli', '키가 없어도 구독이 있으면 된다');
  mode('login'); r = await CA.ask({ text: 'x' });
  ok(!r.ok && r.noKey && /로그인/.test(r.error) && api === 0, '키도 없고 로그인도 풀렸으면 로그인 안내: ' + r.error);
  mode('limit'); r = await CA.ask({ text: 'x' }); n = cliCalls().length; await CA.ask({ text: 'x' });
  ok(!r.ok && !r.noKey && cliCalls().length === n + 1, '키가 없으면 쉬지 않고 구독을 다시 본다');
  T.cfg = { key: 'KEY' }; mode('ok'); T.cli = false; n = cliCalls().length;
  r = await CA.ask({ text: 'x' });
  ok(r.via === 'api' && cliCalls().length === n && !CA.cliInfo().first, '구독 먼저가 아닌 판(판매판) = 예전 그대로 API');
  T.cli = true; process.env.PM_NO_PAID = '1';
  ok(!CA.available() && (await CA.ask({ text: 'x' })).noPaid && cliCalls().length === n, '무인 제작(PM_NO_PAID)은 구독도 부르지 않는다');
  delete process.env.PM_NO_PAID;
  ok(ED.has('claudeCli', 'studio') && !ED.has('claudeCli', 'member'), '판 표: 로이판만 구독 먼저');

  console.log('[4] 끊어 읽기·맞춤법도 같은 순서');
  mode('ok'); CLI.findExe(true); delete process.env.PM_CLAUDE_EXE;   // 찾은 가짜를 기억한 채 테스트 표지만 뗀다 → ask 를 탄다
  r = await SC.runClaude('글', { use: 'capmarks', system: 'S' });
  ok(r.ok && r.result === '구독 답' && r.via === 'cli' && api === 0, 'runClaude → 구독');
  mode('limit'); r = await SC.runClaude('글', { use: 'capmarks', system: 'S' });
  ok(r.ok && r.result === 'API 답' && r.via === 'api' && said.some((x) => /💳 Claude API 자막 끊어 읽기/.test(x)), '한도가 차면 API · 비용이 로그에 남는다(예전엔 안 남았다)');
  T.cfg = { key: '' }; mode('login'); r = await SC.runClaude('글', { system: 'S' });
  ok(!r.ok && /로그인/.test(r.error), '둘 다 안 되면 사람 말 한 줄');

  console.log('[5] 구독을 부르는 곳은 claude-cli 하나');
  const ROOT = path.join(__dirname, '..');
  const hits = fs.readdirSync(path.join(ROOT, 'core')).filter((f) => f.endsWith('.js') && /'--system-prompt'/.test(fs.readFileSync(path.join(ROOT, 'core', f), 'utf8')));
  ok(hits.join() === 'claude-cli.js', '인자를 만드는 파일: ' + hits.join());
  const M = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8'), A = fs.readFileSync(path.join(ROOT, 'renderer/src/App.jsx'), 'utf8');
  ok(/claude-api'\)\.setLogger\(/.test(M) && /cli: CA\.cliInfo\(\)/.test(M) && /data-testid="claude-cli-state"/.test(A), 'main 로그 연결 · ⚙ 설정에 순서 표시');

  if (process.env.PM_CLAUDE_LIVE === '1') {
    console.log('[6] 진짜 구독(PM_CLAUDE_LIVE=1)');
    CLI._resetExe(); CA._resetCli(); T.cfg = { key: '' };
    r = await CA.ask({ use: 'spell', system: SC.SYSTEM, text: '나는 슬픔을 느겼습니다.' });
    ok(r.ok && /느꼈습니다/.test(r.text) && r.via === 'cli', '글: ' + r.text);
    const png = path.join(os.tmpdir(), 'live-' + process.pid + '.png');
    require('child_process').spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=320x180', '-frames:v', '1', png]);
    r = await CA.ask({ use: 'vision', content: [CA.imageBlock(png), { type: 'text', text: '이 그림의 색을 영어 한 단어로.' }] });
    ok(r.ok && /red/i.test(r.text) && r.via === 'cli', '그림: ' + (r.text || r.error)); try { fs.unlinkSync(png); } catch (_) {}
  }
  try { fs.unlinkSync(LOG); } catch (_) {}
  console.log('\n' + (fail ? '❌' : '✅') + ' claude-cli — ' + pass + ' 통과 / ' + fail + ' 실패');
  process.exit(fail ? 1 : 0);
})();
