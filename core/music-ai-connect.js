'use strict';
/**
 * core/music-ai-connect.js — 🎵 음악 AI 연결(MCP) 한 곳(v1.0.84 · 음악 탭 3단계)
 *
 *   · jobView(song, engine)  : 곡 기록 → AI 에게 돌려줄 작업 상태(단계 이름은 core/music-phase 그대로 · ⛔ % 없음)
 *   · setup({exe, script})   : [AI 연결 설정] 창의 복사용 설정 — Codex(config.toml) · Claude Code(claude mcp add) · Claude 데스크톱(JSON)
 *       문법 근거(2026-12-13 공식 문서): Codex = learn.chatgpt.com/docs/extend/mcp(`[mcp_servers.<이름>]` command·args·env · 앱·CLI·IDE 가 같은 ~/.codex/config.toml)
 *         · Claude Code = code.claude.com/docs/en/mcp(`claude mcp add --env K=V --scope user <이름> -- <명령> [인자]`)
 *         · Claude 데스크톱 = modelcontextprotocol.io/docs/develop/connect-local-servers(%APPDATA%\Claude\claude_desktop_config.json 의 mcpServers)
 *       명령 = 앱 실행 파일 + ELECTRON_RUN_AS_NODE=1(PC 에 Node 가 없어도 된다) · 인자 = mcp/music-mcp.js --client <claude|codex>(출처 표시)
 *   · checks({home})         : 설정 파일에 priming-music 이 들어 있는지 **읽기만** 한다(⛔ 남의 설정 파일을 고치지 않는다 · 값·토큰은 읽어 돌려주지 않는다)
 *   · noteSeen / loadSeen    : 중계가 initialize 때 알린 「마지막 연결」(프로그램별 시각) — 음악 저장소(ai-clients.json)
 *   ⛔ 로그인 토큰·대화 내용을 받거나 저장하지 않는다.
 * 테스트: test/music-mcp.test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const MP = require('./music-phase');

const NAME = 'priming-music';

function _src(s) { const t = String(s || '').toLowerCase(); return /codex|openai|chatgpt/.test(t) ? 'codex' : /claude|anthropic/.test(t) ? 'claude' : t ? 'other' : 'manual'; }

/** 곡 기록(view) → AI 에게 줄 작업 상태 */
function jobView(s, engine) {
  if (!s) return null;
  const phase = MP.phaseOf(s, engine);
  const o = {
    jobId: s.id, title: s.title, phase, phaseLabel: MP.PHASE_LABEL[phase] || phase,
    kind: s.kind === 'vocal' ? '보컬곡' : '배경음악', targetSec: s.duration,
    source: s.sourceLabel || s.source || '직접 입력', requestedAt: s.createdAt,
  };
  if (s.version > 1) o.version = s.version;
  if (s.stage && phase === 'running') o.stage = MP.STAGE_LABEL[s.stage] || s.stage;
  if (s.audioSec && MP.isActive(s)) o.madeSec = Math.round(s.audioSec * 10) / 10;
  if (s.offline && MP.isActive(s)) o.note = '음악 엔진에 닿지 않습니다 — 엔진이 켜지면 이어서 확인합니다';
  if (s.phase === 'done') { o.doneAt = s.doneAt; if (s.file) o.file = s.file; if (s.seconds) o.seconds = s.seconds; }
  if (s.error) o.error = s.error;
  if (s.duplicate) o.duplicate = true;
  o.summary = `${o.title} — ${o.phaseLabel}${o.madeSec ? ` · 만든 소리 ${o.madeSec}초` : ''}${o.seconds ? ` · ${o.seconds}초` : ''}${o.error ? ` · ${o.error}` : ''}${o.duplicate ? ' (이미 받은 요청 — 새로 만들지 않음)' : ''}`;
  return o;
}

// ── 복사용 설정 ─────────────────────────────────────────
function _tomlLit(s) {   // 작은따옴표 문자열(이스케이프 없음) — 작은따옴표가 든 경로만 큰따옴표로
  s = String(s);
  return s.includes("'") ? JSON.stringify(s) : `'${s}'`;
}
function _psArg(s) { s = String(s); return /[\s'"]/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s; }
function setup({ exe, script } = {}) {
  const env = { ELECTRON_RUN_AS_NODE: '1' };
  const codexToml = [
    `[mcp_servers.${NAME}]`,
    `command = ${_tomlLit(exe)}`,
    `args = [${_tomlLit(script)}, '--client', 'codex']`,
    'startup_timeout_sec = 30',
    '',
    `[mcp_servers.${NAME}.env]`,
    'ELECTRON_RUN_AS_NODE = "1"',
  ].join('\n');
  const claudeCmd = `claude mcp add --env ELECTRON_RUN_AS_NODE=1 --scope user ${NAME} -- ${_psArg(exe)} ${_psArg(script)} --client claude`;
  const desktopJson = JSON.stringify({ mcpServers: { [NAME]: { command: exe, args: [script, '--client', 'claude'], env } } }, null, 2);
  return { name: NAME, command: exe, args: [script], env, codexToml, claudeCmd, desktopJson };
}

// ── 설정 파일에 들어 있나(읽기만) ─────────────────────────
function _read(p) { try { return fs.readFileSync(p, 'utf8'); } catch (_) { return null; } }
function checks({ home = os.homedir(), appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming') } = {}) {
  const codexFile = path.join(home, '.codex', 'config.toml');
  const ct = _read(codexFile);
  const codex = { file: codexFile, installed: fs.existsSync(path.join(home, '.codex')), configured: !!(ct && new RegExp(`^\\s*\\[mcp_servers\\.(?:"${NAME}"|${NAME})\\]`, 'm').test(ct)) };
  const ccFile = path.join(home, '.claude.json');
  let cc = { file: ccFile, installed: fs.existsSync(ccFile) || fs.existsSync(path.join(home, '.claude')), configured: false };
  try { const j = JSON.parse(_read(ccFile) || '{}'); cc.configured = !!(j.mcpServers && j.mcpServers[NAME]); } catch (_) {}
  const dFile = path.join(appData, 'Claude', 'claude_desktop_config.json');
  const desk = { file: dFile, installed: fs.existsSync(path.join(appData, 'Claude')), configured: false };
  try { const j = JSON.parse(_read(dFile) || '{}'); desk.configured = !!(j.mcpServers && j.mcpServers[NAME]); } catch (_) {}
  return { codex, claudeCode: cc, claudeDesktop: desk };
}

// ── 마지막 연결 ─────────────────────────────────────────
function _seenFile(musicHome) { return path.join(musicHome, 'ai-clients.json'); }
function loadSeen(musicHome) { try { const j = JSON.parse(fs.readFileSync(_seenFile(musicHome), 'utf8')); return j && typeof j === 'object' ? j : {}; } catch (_) { return {}; } }
function noteSeen(musicHome, client, version) {
  const name = String(client || 'unknown').slice(0, 40);
  const all = loadSeen(musicHome);
  all[name] = { source: _src(name), at: new Date().toISOString(), version: String(version || '').slice(0, 20) };
  try {
    fs.mkdirSync(musicHome, { recursive: true });
    const tmp = _seenFile(musicHome) + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(all, null, 2));
    fs.renameSync(tmp, _seenFile(musicHome));
  } catch (_) {}
  return all[name];
}

module.exports = { NAME, jobView, setup, checks, loadSeen, noteSeen };
