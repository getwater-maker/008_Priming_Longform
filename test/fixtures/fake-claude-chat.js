// 🧪 가짜 claude(claude -p) — test/claude-cli.test.js 용. 받은 인자·환경·입력을 FAKE_CHAT_LOG 에 한 줄씩 적고 FAKE_CHAT_MODE 대로 답한다.
const fs = require('fs');
let input = '';
process.stdin.on('data', (d) => { input += d; });
process.stdin.on('end', () => {
  const args = process.argv.slice(2), stream = args.includes('stream-json');
  fs.appendFileSync(process.env.FAKE_CHAT_LOG, JSON.stringify({ args, input, cwd: process.cwd(), apiKey: process.env.ANTHROPIC_API_KEY || '' }) + '\n');
  const mode = process.env.FAKE_CHAT_MODE || 'ok';
  const res = (o) => ({ type: 'result', subtype: 'success', is_error: false, usage: { input_tokens: 3, cache_creation_input_tokens: 7, output_tokens: 5 }, total_cost_usd: 0.5, ...o });
  const out = { ok: res({ result: '구독 답' }), login: res({ is_error: true, result: 'Not logged in · Please run /login' }), limit: res({ is_error: true, result: "You've hit your session limit · resets 3pm" }),
    odd: res({ is_error: true, result: 'overloaded' }), refusal: res({ result: '', stop_reason: 'refusal' }), empty: res({ result: '' }) }[mode];
  process.stdout.write((stream ? JSON.stringify({ type: 'system', subtype: 'init' }) + '\n' : '') + JSON.stringify(out) + '\n');
});
