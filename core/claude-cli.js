'use strict';
/**
 * claude-cli.js — 🪪 Claude 구독으로 묻기(`claude -p`) 한 곳 (v1.1.1 · 로이 2026-12-24 「claude -p 가 우선」)
 *   실행 파일 찾기 · 인자 · 프로세스 · 답 읽기. 순서(구독 → API)와 모델 고르기는 core/claude-api.ask 한 곳이 정한다.
 *   - 빈 임시 폴더 + `--setting-sources local` = 프로젝트·전역 CLAUDE.md, 훅, 설정이 실리지 않는다(같은 글에 30배 차이 — 2026-10-06 실측).
 *   - 도구는 하나도 주지 않는다(`--tools ""`) — 그림도 파일 읽기가 아니라 stream-json 의 그림 블록으로 바로 보낸다(2026-12-24 실측).
 *   - 🔴 환경 변수 ANTHROPIC_API_KEY 가 있으면 claude 는 구독 대신 그 키로 과금한다(공식 문서) → 자식 환경에서 뺀다.
 *   - ⛔ `--bare`(구독 로그인을 안 쓴다) · ⛔ haiku.
 *   main 전용(자식 프로세스) — 렌더러 번들에 넣지 않는다.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

let _nullAt = 0;
let _exe;   // undefined = 아직 안 찾음 · null = 없음
const exists = (p) => { try { return !!p && fs.statSync(p).isFile(); } catch { return false; } };
/** npm 껍데기(claude.cmd)가 가리키는 claude.exe — `"%dp0%\node_modules\…\claude.exe"` */
function exeFromCmd(cmdPath) {
  try {
    const t = fs.readFileSync(cmdPath, 'utf8');
    const m = t.match(/"%dp0%\\?([^"]+?\.exe)"/i);
    if (m) { const p = path.join(path.dirname(cmdPath), m[1]); if (exists(p)) return p; }
  } catch (_) {}
  return null;
}
/** PATH 에서 찾기(where 대신 직접 — available() 이 바로 답해야 해서 동기) */
function _onPath() {
  const out = [];
  for (const d of String(process.env.PATH || process.env.Path || '').split(path.delimiter)) {
    if (!d) continue;
    for (const n of (process.platform === 'win32' ? ['claude.exe', 'claude.cmd'] : ['claude'])) { const p = path.join(d.replace(/^"|"$/g, ''), n); if (exists(p)) out.push(p); }
  }
  return out;
}
/** Claude 데스크톱 앱이 따로 두는 claude.exe — `%APPDATA%\Claude\claude-code\<버전>\<해시>\claude.exe` · Microsoft Store 판은 `%LOCALAPPDATA%\Packages\Claude_*\LocalCache\Roaming\Claude\claude-code` 아래(앱 데이터 가상화) — 모두 모아 가장 높은 버전 */
function desktopExe(appdata, localAppdata) {
  const roots = [path.join(appdata, 'Claude', 'claude-code')];
  try {
    const pk = path.join(localAppdata || path.join(path.dirname(path.dirname(appdata)), 'Local'), 'Packages');
    for (const d of fs.readdirSync(pk)) if (/^(?:.*\.)?Claude_/i.test(d)) roots.push(path.join(pk, d, 'LocalCache', 'Roaming', 'Claude', 'claude-code'));
  } catch (_) {}
  const ver = (s) => s.split('.').map((n) => parseInt(n, 10) || 0);
  const cmp = (a, b) => { const x = ver(a.v), y = ver(b.v); for (let i = 0; i < 4; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (y[i] || 0) - (x[i] || 0); } return 0; };
  const found = [];
  for (const root of roots) {
    try {
      for (const v of fs.readdirSync(root)) for (const h of fs.readdirSync(path.join(root, v))) {
        const p = path.join(root, v, h, process.platform === 'win32' ? 'claude.exe' : 'claude');
        if (exists(p)) found.push({ v, p });
      }
    } catch (_) {}
  }
  found.sort(cmp);
  return found.length ? found[0].p : null;
}
/** claude 실행 파일 — PM_CLAUDE_EXE > 기본 설치 자리 > PATH · 없으면 null */
function findExe(force = false) {
  if (!force && _exe && exists(_exe)) return _exe;
  if (!force && _exe === null && Date.now() - _nullAt < 60000) return null;   // 없는 PC — 1분에 한 번만 다시 찾는다(그 사이 설치하면 잡힌다)
  const env = process.env.PM_CLAUDE_EXE;
  if (env) return (_exe = exists(env) ? env : null);
  const home = os.homedir(), appdata = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
  const cands = [
    path.join(home, '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude'),
    path.join(appdata, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'),
  ];
  for (const c of cands) if (exists(c)) return (_exe = c);
  const d = desktopExe(appdata, process.env.LOCALAPPDATA); if (d) return (_exe = d);
  for (const w of _onPath()) {
    if (/\.exe$/i.test(w) && exists(w)) return (_exe = w);
    if (/\.cmd$/i.test(w)) { const e = exeFromCmd(w); if (e) return (_exe = e); }
    if (process.platform !== 'win32' && exists(w)) return (_exe = w);
  }
  _nullAt = Date.now();
  return (_exe = null);
}
const findClaude = async (force) => findExe(force);


const argsFor = ({ model = 'sonnet', system = '', effort = '', stream = false } = {}) => ['-p', '--model', model, '--system-prompt', system, '--tools', '', '--strict-mcp-config', '--no-session-persistence', '--setting-sources', 'local',
  ...(effort ? ['--effort', effort] : []), ...(stream ? ['--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'] : ['--output-format', 'json'])];

/** 자식 환경 — 구독이 아닌 과금 길(API 키·다른 주소)과 「Claude Code 안에서 실행 중」 표지를 뺀다 */
function childEnv(extra) {
  const e = { ...process.env, ...extra };
  for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT']) delete e[k];
  return e;
}

/** claude -p --output-format json 출력 → {ok, result(모델 답 글), costUsd} | {ok:false, error} — 맞춤법·끊어 읽기 공용 */
function readClaudeJson(stdout) {
  let j; try { j = JSON.parse(String(stdout || '').trim()); } catch { return { ok: false, error: 'claude 답을 읽지 못했습니다' }; }
  if (j.is_error || j.subtype !== 'success') {
    const msg = String(j.result || j.subtype || '');
    if (/log ?in|auth|401|403|credential|oauth|token/i.test(msg)) return { ok: false, error: 'claude 로그인이 필요합니다(터미널에서 claude 를 한 번 실행해 로그인)' };
    return { ok: false, error: 'claude 오류 — ' + msg.slice(0, 80) };
  }
  if (j.stop_reason === 'refusal') return { ok: false, error: 'Claude 가 이 요청을 거절했습니다' };
  return { ok: true, result: String(j.result == null ? '' : j.result), costUsd: Number(j.total_cost_usd) || 0, usage: j.usage || null };
}

/** stream-json 출력(줄마다 JSON) → 마지막 result 줄 */
function lastResultLine(stdout) {
  const L = String(stdout || '').split(/\r?\n/);
  for (let i = L.length - 1; i >= 0; i--) if (/"type"\s*:\s*"result"/.test(L[i])) return L[i];
  return '';
}

/**
 * claude 한 번 부르기.
 * @param {{text?:string, content?:Array, system?:string, model?:string, effort?:string, timeoutMs?:number, exe?:string, preArgs?:string[], tmpPrefix?:string, read?:(stdout)=>object}} o
 *   content = 그림이 든 메시지 블록(claude-api 와 같은 모양) · exe·preArgs 는 테스트용(가짜 claude)
 * @returns {Promise<{ok:true, ms, …read 결과} | {ok:false, error, ms}>}
 */
async function run(o = {}) {
  const t0 = Date.now();
  if (process.env.PM_NO_PAID === '1') throw new Error('무인 제작 — Claude 를 부르지 않습니다');   // 🤖 v1.0.18
  let exe = o.exe || findExe();
  let pre = o.preArgs || [], env = childEnv();
  // 🧪 가짜 claude(.js · 테스트)는 node 로 돌린다(Electron 안이면 ELECTRON_RUN_AS_NODE)
  if (exe && /\.js$/i.test(exe)) { pre = [exe, ...pre]; exe = process.execPath; env = childEnv({ ELECTRON_RUN_AS_NODE: '1' }); }
  if (!exe) return { ok: false, error: '이 PC 에 claude 가 없습니다(Claude Code 가 설치·로그인된 PC 에서만)', ms: 0 };
  const stream = Array.isArray(o.content);
  const input = stream ? JSON.stringify({ type: 'user', message: { role: 'user', content: o.content } }) + '\n' : String(o.text == null ? '' : o.text);
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), o.tmpPrefix || 'priming-claude-'));   // 빈 폴더 — 프로젝트 CLAUDE.md 가 안 실리게
  const timeoutMs = o.timeoutMs || 120000;
  const read = o.read || readClaudeJson;
  try {
    return await new Promise((res) => {
      let out = '', err = '', done = false, tm = null;
      const fin = (r) => { if (done) return; done = true; clearTimeout(tm); res({ ...r, ms: Date.now() - t0 }); };
      let ch;
      try { ch = spawn(exe, [...pre, ...argsFor({ model: o.model, system: o.system, effort: o.effort, stream })], { cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }); }
      catch (e) { return fin({ ok: false, error: 'claude 를 실행하지 못했습니다 — ' + e.message }); }
      tm = setTimeout(() => { try { ch.kill(); } catch (_) {} fin({ ok: false, error: `${Math.round(timeoutMs / 1000)}초 안에 답이 없습니다` }); }, timeoutMs);
      ch.stdout.setEncoding('utf8'); ch.stderr.setEncoding('utf8');   // 한글이 조각 경계에서 깨지지 않게
      ch.stdout.on('data', (d) => { out += d; });
      ch.stderr.on('data', (d) => { err += d; });
      ch.on('error', (e) => fin({ ok: false, error: e.code === 'ENOENT' ? '이 PC 에 claude 가 없습니다' : 'claude 를 실행하지 못했습니다 — ' + e.message }));
      ch.on('close', (code) => {
        if (!out.trim()) return fin({ ok: false, error: /log ?in|auth/i.test(err) ? 'claude 로그인이 필요합니다(터미널에서 claude 를 한 번 실행해 로그인)' : `claude 가 답 없이 끝났습니다(코드 ${code}) ${err.slice(0, 80)}`.trim() });
        fin(read(stream ? lastResultLine(out) : out));
      });
      ch.stdin.on('error', () => {});
      ch.stdin.end(input, 'utf8');
    });
  } finally { try { fs.rmSync(cwd, { recursive: true, force: true }); } catch (_) {} }
}

module.exports = { run, argsFor, childEnv, findExe, findClaude, exeFromCmd, readClaudeJson, lastResultLine, _resetExe: () => { _exe = undefined; } };
