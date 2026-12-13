'use strict';
/**
 * mcp-bridge.js — 🤖 Claude 연결(MCP) 통로(v1.0.77 · 1단계 읽기 전용 · 기획 docs/기획_MCP연결_2026-12-09.md)
 *
 *   Claude 가 띄우는 stdio 중계(mcp/priming-mcp.js)와 켜진 앱(main) 사이의 길이다. 두 쪽이 이 파일 하나를 같이 쓴다.
 *     · 통로 = Windows named pipe `\\.\pipe\priming-longform-mcp-<사용자>` — 네트워크 포트를 열지 않는다(⛔ 방화벽·네트워크 설정 변경 없음).
 *     · 열쇠 = 앱이 켜질 때 만든 무작위 토큰 → `~\.priming-maker\mcp-token`(앱이 닫히면 지운다). 틀리면 답하지 않는다.
 *     · 한 번 = 요청 한 줄(JSON) → 답 한 줄(JSON) → 끊음.  {token, method, params} → {ok:true, result} | {ok:false, error}
 *   main 은 startServer({methods, allow, log}) 로 연다 · 중계는 call(method, params) 로 묻는다(앱이 꺼져 있으면 {off:true}).
 *   ⛔ 이 통로로 「바꾸는」 일을 하지 않는다(1단계) — 실행 도구는 2단계에서 허락 창과 함께 넣는다.
 *   ⚠ core/ 규칙: 렌더러 번들에 들어가지 않지만 CJS 런타임 자기검사를 쓰지 않는다 · npm 의존성 없음(라이트 업데이트).
 *   🎵 v1.0.84: 통로 종류 kind = 'longform'(기본) | 'music' — 음악 도구(mcp/music-mcp.js)는 자기 통로·토큰을 쓴다.
 * 테스트: test/mcp.test.js · test/mcp.smoke.js · test/music-mcp.test.js
 */
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const crypto = require('crypto');

const MAX_LINE = 256 * 1024;      // 요청 한 줄 상한(이보다 크면 끊는다 · v1.0.85 64K→256K — 플리 곡 목록 30곡 가사가 64K 를 넘을 수 있다)
const CALL_TIMEOUT_MS = 20000;    // 중계가 앱 답을 기다리는 최대 시간

function _userTag() {
  let u = '';
  try { u = os.userInfo().username || ''; } catch (_) {}
  return (u || 'user').replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 40) || 'user';
}
/**
 * 통로 종류(v1.0.84) — 'longform'(롱폼 도구 · priming-mcp.js) · 'music'(🎵 음악 도구 · music-mcp.js)
 *   음악은 통로·토큰을 따로 둔다 — 나중에 회원판에 음악 도구만 실을 수 있게(롱폼 유료·업로드 도구와 섞지 않는다).
 */
const KINDS = {
  longform: { pipe: 'priming-longform-mcp', token: 'mcp-token', envPipe: 'PM_MCP_PIPE', envToken: 'PM_MCP_TOKEN_FILE' },
  music: { pipe: 'priming-music-mcp', token: 'music-mcp-token', envPipe: 'PM_MUSIC_MCP_PIPE', envToken: 'PM_MUSIC_MCP_TOKEN_FILE' },
};
function _kind(k) { const d = KINDS[k || 'longform']; if (!d) throw new Error('모르는 통로 종류: ' + k); return d; }
/** 통로 이름 — 시험은 PM_MCP_PIPE·PM_MUSIC_MCP_PIPE 로 따로(로이 앱과 겹치지 않게) */
function pipeName(kind) {
  const d = _kind(kind);
  if (process.env[d.envPipe]) return process.env[d.envPipe];
  return process.platform === 'win32' ? `\\\\.\\pipe\\${d.pipe}-${_userTag()}` : path.join(os.tmpdir(), `${d.pipe}-${_userTag()}.sock`);
}
/** 토큰 파일 — 시험은 PM_MCP_TOKEN_FILE·PM_MUSIC_MCP_TOKEN_FILE 로 따로 */
function tokenFile(kind) {
  const d = _kind(kind);
  return process.env[d.envToken] || path.join(os.homedir(), '.priming-maker', d.token);
}
function _readToken(kind) { try { return fs.readFileSync(tokenFile(kind), 'utf8').trim(); } catch (_) { return ''; } }
function _sameToken(a, b) {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y);
}

/**
 * 앱(main) 쪽 — 통로를 연다.
 *   methods: { 이름: async (params) => 결과 }   allow(): 거짓이면 「로그인이 필요합니다」   log(줄)
 *   돌려주는 것: { close(), token, name } · 열지 못하면(같은 통로가 이미 열림 등) null 과 까닭을 log 로
 */
function startServer({ methods = {}, allow = () => true, log = () => {}, kind = 'longform', tag = 'MCP' } = {}) {
  const name = pipeName(kind);
  const TF = tokenFile(kind);
  const token = crypto.randomBytes(32).toString('hex');
  const server = net.createServer((sock) => {
    let buf = '', done = false;
    const reply = (obj) => { if (done) return; done = true; try { sock.end(JSON.stringify(obj) + '\n'); } catch (_) {} };
    sock.setEncoding('utf8');
    sock.setTimeout(CALL_TIMEOUT_MS + 5000, () => { try { sock.destroy(); } catch (_) {} });
    sock.on('error', () => {});
    sock.on('data', async (d) => {
      if (done) return;
      buf += d;
      if (buf.length > MAX_LINE) { reply({ ok: false, error: '요청이 너무 큽니다' }); return; }
      const nl = buf.indexOf('\n');
      if (nl < 0) return;
      let req = null;
      try { req = JSON.parse(buf.slice(0, nl)); } catch (_) { reply({ ok: false, error: 'JSON 이 아닙니다' }); return; }
      if (!req || !_sameToken(req.token, token)) { log(`🤖 [${tag}] 열쇠가 맞지 않는 요청을 거절했습니다`); reply({ ok: false, error: '열쇠(토큰)가 맞지 않습니다' }); return; }
      const m = String(req.method || '');
      const fn = Object.prototype.hasOwnProperty.call(methods, m) ? methods[m] : null;
      if (!fn) { reply({ ok: false, error: `모르는 요청: ${m}` }); return; }
      if (!allow()) { reply({ ok: false, error: '로그인이 필요합니다 — 프라이밍 롱폼 회원으로 로그인하세요.' }); return; }
      try {
        const result = await fn(req.params && typeof req.params === 'object' ? req.params : {});
        log(`🤖 [${tag}] ${m} 답함`);
        reply({ ok: true, result });
      } catch (e) {
        log(`🤖 [${tag}] ${m} ⚠ 실패: ${e && e.message ? e.message : e}`);
        reply({ ok: false, error: (e && e.message) || String(e) });
      }
    });
  });
  return new Promise((resolve) => {
    server.once('error', (e) => { log(`🤖 [MCP] 통로를 열지 못했습니다(${e.code || e.message}) — Claude 연결 없이 계속합니다`); resolve(null); });
    server.listen(name, () => {
      try {
        fs.mkdirSync(path.dirname(TF), { recursive: true });
        const tmp = TF + '.' + process.pid + '.tmp';
        fs.writeFileSync(tmp, token, { encoding: 'utf8', mode: 0o600 });
        fs.renameSync(tmp, TF);
      } catch (e) { log('🤖 [MCP] 토큰 파일을 쓰지 못했습니다: ' + e.message); try { server.close(); } catch (_) {} resolve(null); return; }
      resolve({
        name, token,
        close() {
          try { server.close(); } catch (_) {}
          try { if (_readToken(kind) === token) fs.rmSync(TF, { force: true }); } catch (_) {}   // 남의(다시 켠 앱의) 토큰은 지우지 않는다
        },
      });
    });
  });
}

/**
 * 중계 쪽 — 앱에 묻는다. 앱이 꺼져 있으면(통로·토큰 없음) { off:true } · 그 밖의 실패는 { ok:false, error }
 */
function call(method, params = {}, { timeoutMs = CALL_TIMEOUT_MS, kind = 'longform' } = {}) {
  const token = _readToken(kind);
  if (!token) return Promise.resolve({ off: true });
  return new Promise((resolve) => {
    let buf = '', settled = false;
    const end = (v) => { if (settled) return; settled = true; clearTimeout(t); try { sock.destroy(); } catch (_) {} resolve(v); };
    const sock = net.connect(pipeName(kind));
    const t = setTimeout(() => end({ ok: false, error: `앱이 ${Math.round(timeoutMs / 1000)}초 안에 답하지 않았습니다` }), timeoutMs);
    sock.setEncoding('utf8');
    sock.on('connect', () => { sock.write(JSON.stringify({ token, method, params }) + '\n'); });
    sock.on('data', (d) => {
      buf += d;
      const nl = buf.indexOf('\n');
      if (nl < 0) return;
      try { end(JSON.parse(buf.slice(0, nl))); } catch (_) { end({ ok: false, error: '앱 답을 읽지 못했습니다' }); }
    });
    sock.on('error', (e) => end((e && (e.code === 'ENOENT' || e.code === 'ECONNREFUSED')) ? { off: true } : { ok: false, error: (e && e.message) || String(e) }));
    sock.on('end', () => { if (!settled) end({ ok: false, error: '앱이 답 없이 끊었습니다' }); });
  });
}

module.exports = { pipeName, tokenFile, startServer, call, KINDS, MAX_LINE, CALL_TIMEOUT_MS };
