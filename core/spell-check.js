'use strict';
/**
 * spell-check.js — 로이가 고친 🟥·🟨 문단 맞춤법 검사 (2026-10-06, v0.7.13 · 채널사업부 요청 · 화자 규약 §4-1)
 *   엔진 = Claude(순서·모델은 core/claude-api 한 곳 · 로이판 = 구독 claude -p 먼저). **제안만** 한다(고치는 것은 로이의 「반영」).
 *   main 전용(자식 프로세스) — 렌더러 번들에 넣지 않는다.
 *
 * 호출 = 채널사업부 실측 그대로(2026-10-06 · 1007 문단: 느겼습니다→느꼈습니다 · 부인 할수록→부인할수록 · 틀린 지적 0 · 5~7초):
 *   빈 임시 폴더에서 문단을 stdin 으로
 *   claude -p --model sonnet --system-prompt <SYSTEM> --tools "" --strict-mcp-config --no-session-persistence --setting-sources local --output-format json
 *   - 🔑 옵션을 빼면 Claude Code 기본 지침·도구·전역 CLAUDE.md 가 실려 같은 문단에 30배 가까이 든다 · `--setting-sources local` = 전역 훅도 안 돈다.
 *   - ⛔ `--model haiku`(진짜 오타를 놓치고 복수 표준어를 틀렸다고 했다) · ⛔ `--bare`(구독 OAuth 를 안 받는다).
 * 🔑 claude.cmd(npm 껍데기)를 거치지 않고 claude.exe 를 직접 부른다 — 따옴표·한글이 든 지시문이 cmd 를 지나며 깨지지 않게.
 * 실패(이 PC 에 claude 없음 · 로그인 만료 · 30초 초과)는 사람 말 한 줄로 돌려준다 — 렌더를 막지 않는다(fail-open · 제안 기능이다).
 */
const CA = require('./claude-api');
const CLI = require('./claude-cli');
const { readClaudeJson, findClaude, exeFromCmd } = CLI;

const SYSTEM = '너는 한국어 교정자다. 받은 문단에서 표준국어대사전·한글 맞춤법 기준의 확실한 오류(없는 낱말·맞춤법·명백한 띄어쓰기)만 찾는다. 복수 표준어와 허용 규정(보조용언 붙여 쓰기·띄어 쓰기)은 오류가 아니다. 말투·표현·내용은 고치지 않는다. 확실하지 않으면 넣지 않는다. JSON 배열로만 답한다: [{"틀림":"...","바름":"..."}] 없으면 []';
const MODEL = 'sonnet';
const TIMEOUT_MS = 30000;
/** 맞춤법·끊어 읽기의 실측 호출 인자(모델 sonnet) — 만드는 곳은 claude-cli 한 곳 */
const argsFor = (system = SYSTEM) => CLI.argsFor({ model: MODEL, system });

/** 모델 답 → [{틀림, 바름}] — ```json 펜스를 벗기고 첫 [ ~ 끝 ] 만 읽는다. 원문에 없는 「틀림」·같은 짝은 버린다(지어낸 지적 방지). */
function parseItems(resultText, text) {
  let r = String(resultText == null ? '' : resultText).trim();
  const f = r.match(/```(?:json)?\s*([\s\S]*?)```/i); if (f) r = f[1].trim();
  const a = r.indexOf('['), b = r.lastIndexOf(']');
  if (a < 0 || b < a) return null;
  let arr; try { arr = JSON.parse(r.slice(a, b + 1)); } catch { return null; }
  if (!Array.isArray(arr)) return null;
  const out = [], seen = new Set();
  for (const x of arr) {
    const w = x && String(x['틀림'] == null ? '' : x['틀림']), c = x && String(x['바름'] == null ? '' : x['바름']);
    if (!w || !c || w === c || seen.has(w)) continue;
    if (text != null && !String(text).includes(w)) continue;
    seen.add(w); out.push({ 틀림: w, 바름: c });
  }
  return out;
}

/** claude 의 JSON 출력 한 덩어리 → {ok, items} | {ok:false, error} */
function readOutput(stdout, text) {
  const r = readClaudeJson(stdout);
  if (!r.ok) return r.error === 'claude 답을 읽지 못했습니다' ? { ok: false, error: '맞춤법 검사 답을 읽지 못했습니다' } : r;
  const items = parseItems(r.result, text);
  if (!items) return { ok: false, error: '맞춤법 검사 답이 목록 형식이 아닙니다' };
  return { ok: true, items, costUsd: r.costUsd };
}

/**
 * claude 한 번 부르기(맞춤법·끊어 읽기 공용 · v0.7.23 에 check 에서 꺼냄) — input 은 stdin 으로, 빈 임시 폴더에서.
 * @param {string} input
 * @param {{system?:string, exe?:string, preArgs?:string[], timeoutMs?:number, read?:(stdout)=>object}} o  exe·preArgs 는 테스트용(가짜 claude)
 * @returns {Promise<{ok:true, ms, …read 결과} | {ok:false, error, ms}>}
 */
async function runClaude(input, o = {}) {
  // 🤖 순서(구독 먼저 · 실패하면 API)는 claude-api.ask 한 곳이 정한다(v1.1.1 · 로이 2026-12-24) — 여기서는 답을 CLI 와 같은 모양으로 감싸 같은 파서를 탄다.
  //   테스트가 가짜 claude(exe·PM_CLAUDE_EXE)를 주면 ask 를 건너뛰고 바로 CLI 로.
  if (!o.exe && !process.env.PM_CLAUDE_EXE && CA.available()) {
    const a = await CA.ask({ use: o.use || 'spell', system: o.system || SYSTEM, text: String(input), timeoutMs: Math.max(o.timeoutMs || TIMEOUT_MS, 120000) });   // API 는 생각할 시간이 더 든다
    if (a.ok) {
      const read = o.read || readClaudeJson;
      return { ...read(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: a.text, total_cost_usd: a.costUsd, usage: a.usage })), ms: a.ms, via: a.via };
    }
    if (CA.cliFirst()) return { ok: false, error: a.error, ms: a.ms };   // 로이판 — ask 가 이미 구독·API 를 다 써 봤다
    const c = await runCli(input, o);   // 판매판 — 예전 그대로(API 실패 → CLI)
    return c.ok ? c : { ...c, error: a.error + (/claude 가 없습니다/.test(c.error || '') ? '' : ' · CLI 도 실패 — ' + c.error) };
  }
  return runCli(input, o);
}
const runCli = (input, o = {}) => CLI.run({ text: input, system: o.system || SYSTEM, model: MODEL, exe: o.exe, preArgs: o.preArgs, timeoutMs: o.timeoutMs || TIMEOUT_MS, tmpPrefix: o.tmpPrefix, read: o.read });

/**
 * 문단 하나 검사.
 * @param {string} text
 * @param {{exe?:string, preArgs?:string[], timeoutMs?:number}} o  exe·preArgs 는 테스트용(가짜 claude)
 * @returns {Promise<{ok:true, items, ms, costUsd} | {ok:false, error, ms}>}
 */
async function check(text, o = {}) {
  const body = String(text || '').trim();
  if (!body) return { ok: true, items: [], ms: 0, costUsd: 0 };
  const r = await runClaude(body, { tmpPrefix: 'priming-spell-', ...o, read: (out) => readOutput(out, body) });
  if (!r.ok && /^이 PC 에 claude 가 없습니다\(/.test(r.error)) return { ...r, error: '이 PC 에 claude 가 없습니다(맞춤법 검사는 Claude Code 가 설치·로그인된 PC 에서만)' };
  return r;
}

/** 고친 글 — 고른 짝마다 **첫 자리 하나만** 바꾼다(없는 짝은 건너뛰고 skipped 로 알린다) */
function applyItems(text, items) {
  let t = String(text || '');
  const applied = [], skipped = [];
  for (const it of items || []) {
    const i = t.indexOf(it['틀림']);
    if (i < 0) { skipped.push(it); continue; }
    t = t.slice(0, i) + it['바름'] + t.slice(i + it['틀림'].length);
    applied.push(it);
  }
  return { text: t, applied, skipped };
}
/** 은행 「교정」 칸 글 — 손으로 넣은 1007 줄과 같은 꼴 */
const correctionNote = (items) => `맞춤법만 — ${(items || []).map((x) => `${x['틀림']}→${x['바름']}`).join(' · ')} (claude -p ${MODEL} 검사 · 로이 「반영」)`;

module.exports = { check, runClaude, readClaudeJson, findClaude, parseItems, readOutput, applyItems, correctionNote, exeFromCmd, SYSTEM, MODEL, argsFor, _resetExe: CLI._resetExe };
