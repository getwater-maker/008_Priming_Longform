#!/usr/bin/env node
'use strict';
/**
 * mcp/music-mcp.js — 🎵 「프라이밍 롱폼」 음악 MCP 중계(stdio · v1.0.84 · 음악 탭 3단계)
 *
 *   공식 Claude 앱·Claude Code·Codex 앱이 띄운다(연결 이름 `priming-music`). 상태를 갖지 않는다.
 *   대화·계정·구독은 그 공식 앱이 맡는다 — 이 중계·앱은 로그인 토큰을 받거나 저장하지 않고, 유료 API 를 부르지 않는다.
 *   음악은 이 PC 의 ACE Music V1 Flash(로컬)가 만든다 — 요청은 앱의 core/music-service.create 한 곳으로(화면 [생성]과 같은 길 · GPU 막기도 같다).
 *
 *   통로 = core/mcp-bridge 의 'music' 종류(롱폼 도구와 따로 — 나중에 회원판에 음악 도구만 실을 수 있게).
 *   ⛔ 롱폼 만들기·업로드·설정 바꾸기 도구를 여기에 두지 않는다 · ⛔ 대화 전문을 앱에 보내지 않는다(요청 칸 값만).
 *   ⛔ 긴 생성 동안 연결을 붙잡지 않는다 — music_create 는 곧바로 jobId 를 돌려주고 music_job 으로 나중에 본다.
 *   🔊 효과음(v1.0.88) = music_sfx(영어 지시문 · 0.5~47초 · 변형 1~4) → 앱 core/sfx-service.create(화면과 같은 길) · jobId 는 sfx… · 조회는 같은 music_job · 엔진 = 이 PC 공용 Stable Audio Open(포트 23766).
 *   🎵 플리(v1.0.85) = music_playlist_form(양식·규칙 읽기) · music_playlist_plan(곡 목록 보내기 — 앱이 검사 · 출처 · 되돌리기) — ⛔ 플리 곡 생성(plRun)은 넣지 않는다(사람이 앱에서 누른다).
 *   출처: 실행 인자 `--client claude|codex`(설정 예시에 넣는다) > initialize 의 clientInfo.name.
 *   MCP 프로토콜(JSON-RPC 2.0 · 줄 단위)은 npm SDK 없이 직접 짠다 · ⛔ stdout 에는 JSON-RPC 만.
 *   시험용: PM_MUSIC_MCP_PIPE · PM_MUSIC_MCP_TOKEN_FILE
 * 테스트: test/music-mcp.test.js · test/music-mcp.smoke.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const BR = require(path.join(ROOT, 'core', 'mcp-bridge'));
const SERVER_NAME = 'priming-music';
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const OFF_MSG = '프라이밍 롱폼 앱이 꺼져 있습니다 — 앱을 켜고 🎵 음악 탭에서 엔진을 켜면 답합니다(AI 는 앱을 켜지 않습니다).';

function appVersion() { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version || ''; } catch (_) { return ''; } }
function argClient(argv = process.argv) {
  const i = argv.indexOf('--client');
  if (i >= 0 && argv[i + 1]) return String(argv[i + 1]).slice(0, 40);
  return process.env.PRIMING_MUSIC_CLIENT ? String(process.env.PRIMING_MUSIC_CLIENT).slice(0, 40) : '';
}
const CTX = { client: argClient(), clientInfo: '' };
function clientName() { return CTX.client || CTX.clientInfo || 'unknown'; }

const str = (description, extra) => ({ type: 'string', description, ...(extra || {}) });
const TOOLS = [
  {
    name: 'music_status',
    description: '음악을 만들 준비가 됐는지 본다: 생성 위치(이 PC), 음악 엔진 상태(꺼짐·켜는 중·준비됨), 만드는 곡 수, 그래픽카드를 음성·그림 제작이 쓰고 있어 막혔는지. 곡을 요청하기 전에 먼저 부른다. 읽기만 한다.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'music_project',
    description: '프라이밍 롱폼에서 지금 고른 영상 대본(작업 순서에서 보고 있는 편)의 제목·길이(음성 길이 또는 어림)·채널·앞부분 요약을 읽는다. 배경음악 분위기·길이를 정할 때 참고한다. 읽기만 한다(화면·대본을 바꾸지 않는다).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'music_create',
    description: '곡 하나를 만들어 달라고 요청한다(이 PC 의 ACE Music · 무료 로컬 생성). 사용자가 요청했을 때만 부른다. 곧바로 jobId 를 돌려주고 생성은 앱이 이어서 한다 — 진행은 music_job 으로 몇 십 초 간격으로 본다(30초 곡 ≈ 30초 안팎). requestKey 는 요청마다 새로 정한 고유값이고, 같은 요청을 다시 보낼 때(통신 재시도)는 같은 값을 쓴다 — 같은 키면 새로 만들지 않고 그 곡을 돌려준다(duplicate:true). 배경음악은 가사를 비운다. 실존 가수 목소리 흉내·남의 곡 베끼기·커버는 하지 않는다. 엔진이 꺼져 있거나 그래픽카드가 바쁘면 까닭과 함께 거절된다.',
    inputSchema: {
      type: 'object',
      properties: {
        requestKey: str('중복 방지 키 — 영문·숫자·. _ : - 6~80자(예: 2026-12-13-intro-bgm-01)'),
        title: str('곡 제목(120자 안)'),
        purpose: str('용도(예: 역사 영상 도입부 배경음악)'),
        kind: { type: 'string', enum: ['bgm', 'vocal'], description: 'bgm = 배경음악(가사 없음) · vocal = 보컬곡(가사 필요)' },
        mood: str('분위기·장르 설명(영어 권장 · 예: calm, warm morning, gentle documentary)'),
        instruments: str('악기(예: gayageum, soft janggu, strings)'),
        duration: { type: 'number', minimum: 10, maximum: 600, description: '길이(초) 10~600' },
        lyrics: str('보컬곡 가사 — 직접 쓰거나 쓸 권한이 있는 가사만([Verse]·[Chorus] 꼴 가능). 배경음악이면 비운다'),
        seed: { type: 'integer', minimum: 0, maximum: 2147483647, description: '시드(비우면 무작위)' },
      },
      required: ['requestKey', 'kind', 'duration'],
      additionalProperties: false,
    },
    write: true,
  },
  {
    name: 'music_sfx',
    description: '효과음 하나(변형 1~4개)를 만들어 달라고 요청한다(이 PC 의 공용 효과음 엔진 Stable Audio Open 1.0 · 무료 로컬 생성 · 배경음악이 아니라 문 닫는 소리·북소리·발소리 같은 짧은 소리). 사용자가 요청했을 때만 부른다. 🔴 prompt 는 영어만 받는다 — 사용자가 한국어로 말하면 Claude 가 영어 효과음 설명으로 바꿔 보낸다(무엇이·몇 번·어떤 공간에서, 예: "a single hit on a large traditional korean drum, one strike, room reverb", "realistic foley recording" · 음악·노래·말소리는 잘 안 나온다). 길이 0.5~47초. 곧바로 jobId(sfx 로 시작)를 돌려주고 생성은 앱이 이어서 한다 — 엔진이 꺼져 있으면 앱이 켠다. 1개에 약 30초(모델을 처음 올리면 +10~50초) — 진행은 music_job 으로 몇 십 초 간격으로 본다. requestKey 는 요청마다 새 고유값, 통신 재시도는 같은 값(같은 키 = 새로 만들지 않음 · 그 요청이 실패했으면 다시 시도). 「그래픽 메모리가 모자랍니다」로 실패하면(음악 생성과 메모리를 나눠 쓴다) 사용자에게 그대로 알리고, 원하면 잠시 뒤 같은 requestKey 로 다시 보낸다.',
    inputSchema: {
      type: 'object',
      properties: {
        requestKey: str('중복 방지 키 — 영문·숫자·. _ : - 6~80자(예: 2026-12-17-door-creak-01)'),
        prompt: str('영어 효과음 설명(500자 안 · 한국어 금지)'),
        seconds: { type: 'number', minimum: 0.5, maximum: 47, description: '길이(초) 0.5~47' },
        variants: { type: 'integer', minimum: 1, maximum: 4, description: '변형 개수 1~4(시드를 하나씩 올려 여러 개 — 고를 때 · 기본 1)' },
        seed: { type: 'integer', minimum: 0, maximum: 2147483647, description: '시드(비우면 무작위)' },
        name: str('목록·파일에 보일 짧은 이름(한국어 가능 · 40자 안 · 예: 북_한번)'),
      },
      required: ['requestKey', 'prompt', 'seconds'],
      additionalProperties: false,
    },
    write: true,
  },
  {
    name: 'music_job',
    description: 'music_create 나 music_sfx 가 돌려준 jobId 의 지금 상태: 단계(엔진 시작 중·대기·생성 중·받는 중·완료·중지됨·실패), 지금까지 만든 소리 길이, 완성 파일 경로(곡 MP3 · 효과음 WAV 변형마다)와 길이·시드, 실패 까닭. 읽기만 한다.',
    inputSchema: { type: 'object', properties: { jobId: str('music_create · music_sfx 가 돌려준 jobId') }, required: ['jobId'], additionalProperties: false },
  },
  {
    name: 'music_list',
    description: '음악함의 곡 목록과 효과음 목록(sfx · 최근 순): 제목·단계·길이·출처(Claude·Codex·직접 입력)·요청 시각·파일 경로, 그리고 최근 기록 줄. 읽기만 한다.',
    inputSchema: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 100, description: '최대 몇 곡(기본 20)' } }, additionalProperties: false },
  },
  {
    name: 'music_stop',
    description: '만들고 있는 곡 하나 또는 효과음 하나(jobId)의 생성을 멈춘다. 곡은 만든 데까지 남고, 효과음은 대기 중이면 바로 멈추고 만드는 중이면 다음 단계에서 멈춘다(phase 「멈추는 중」 → 「멈춤」 — 실패가 아니다 · 이미 만든 변형은 남는다). 멈춘 효과음을 같은 requestKey 로 music_sfx 에 다시 보내면 새로 만든다. 사용자가 멈추라고 했을 때만 부른다.',
    inputSchema: { type: 'object', properties: { jobId: str('멈출 곡의 jobId 또는 효과음 jobId(sfx…)') }, required: ['jobId'], additionalProperties: false },
    write: true, destructive: true,
  },
  {
    name: 'music_playlist_form',
    description: '플리(여러 곡을 이어 붙인 플레이리스트 영상)의 곡 목록을 쓰기 전에 그 플리의 양식을 읽는다: 카테고리(번호·이름·설명·음악 방향·카테고리 규칙), 콘셉트, 곡 수, 곡 길이(초), 보컬 여부(보컬곡·연주곡·섞기), 지금 들어 있는 곡 수, 그리고 곡 목록을 쓸 때 지킬 규칙(rules)과 보내는 법(send). id 를 주지 않으면 가장 최근에 고친 플리를 읽고 다른 플리 목록(others)도 준다. 읽기만 한다.',
    inputSchema: { type: 'object', properties: { id: str('플리 id(사용자가 붙여 넣은 요청 문장에 있다 · 비우면 가장 최근 플리)') }, additionalProperties: false },
  },
  {
    name: 'music_playlist_plan',
    description: 'music_playlist_form 의 규칙대로 쓴 곡 목록을 그 플리에 넣는다. 앱이 검사한다(곡 수·길이·가사·실존 가수·곡 흉내 표현은 거절). 넣으면 앱 화면 ③ 곡에 출처(Claude·Codex)와 함께 보이고, 사용자는 이전 목록으로 되돌릴 수 있다. 곡을 만들지는 않는다 — 생성은 사용자가 앱에서 버튼으로 한다(music_create 로 플리 곡을 만들지 않는다). 사용자가 곡 목록을 부탁했을 때만 부른다. requestKey 는 보낼 때마다 새 고유값, 통신 재시도는 같은 값.',
    inputSchema: {
      type: 'object',
      properties: {
        id: str('music_playlist_form 이 돌려준 플리 id'),
        requestKey: str('이번 보내기의 고유값(영문·숫자·._:- 6~80자) · 재시도는 같은 값'),
        concept: str('플리 콘셉트 한두 문장(한국어)'),
        tracks: {
          type: 'array', minItems: 1, maxItems: 30, description: '곡 목록(양식의 곡 수만큼 · 더 많으면 잘린다)',
          items: {
            type: 'object',
            properties: {
              title: str('짧은 한국어 곡 제목(15자 안팎 · 서로 겹치지 않게)'),
              description: str('영어 키워드 한 줄: 장르, 악기, 분위기, 목소리(보컬곡), BPM'),
              lyrics: str('새로 쓴 한국어 가사 + [Verse] [Chorus] [Bridge] 태그 · 연주곡은 빈 문자열'),
              duration: { type: 'integer', minimum: 10, maximum: 600, description: '길이(초)' },
            },
            required: ['title', 'description', 'duration'], additionalProperties: false,
          },
        },
      },
      required: ['id', 'requestKey', 'tracks'], additionalProperties: false,
    },
    write: true,
  },
];
const METHOD = { music_status: 'status', music_project: 'project', music_create: 'create', music_sfx: 'sfx', music_job: 'job', music_list: 'list', music_stop: 'stop', music_playlist_form: 'playlistForm', music_playlist_plan: 'playlistPlan' };

async function viaApp(method, params) {
  const r = await BR.call(method, { ...(params || {}), client: clientName() }, { kind: 'music', timeoutMs: method === 'create' || method === 'sfx' ? 45000 : 20000 });
  if (r && r.off) return { running: false, summary: OFF_MSG };
  if (!r || !r.ok) throw new Error((r && r.error) || '앱이 답하지 못했습니다');
  return r.result;
}

// ── JSON-RPC(stdio · 줄 단위) ──────────────────────────────────────────
function send(obj) { process.stdout.write(JSON.stringify(obj) + '\n'); }
function reply(id, result) { send({ jsonrpc: '2.0', id, result }); }
function fail(id, code, message) { send({ jsonrpc: '2.0', id, error: { code, message } }); }

async function handle(msg) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return fail(null, -32600, 'Invalid Request');
  const { id, method, params } = msg;
  const isNote = id === undefined || id === null;
  switch (method) {
    case 'initialize': {
      const want = params && params.protocolVersion;
      const ci = params && params.clientInfo;
      if (ci && ci.name) CTX.clientInfo = String(ci.name).slice(0, 40);
      // 연결 확인용 — 앱의 [AI 연결 설정] 창에 「마지막 연결」이 찍힌다(앱이 꺼져 있으면 그만 · 기다리지 않는다)
      BR.call('hello', { client: clientName(), version: (ci && ci.version) ? String(ci.version).slice(0, 20) : '' }, { kind: 'music', timeoutMs: 3000 }).catch(() => {});
      return reply(id, {
        protocolVersion: PROTOCOLS.includes(want) ? want : PROTOCOLS[1],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: SERVER_NAME, title: '프라이밍 롱폼 음악', version: appVersion() },
        instructions: '프라이밍 롱폼 🎵 음악 도구입니다. 대화는 이 앱에서 하고, 곡 생성은 사용자의 PC 에 있는 ACE Music(로컬 · 무료)이 합니다 — 유료 음악 API 는 쓰지 않습니다. 순서: music_status 로 엔진이 「준비됨」인지 본다 → (필요하면 music_project 로 영상 제목·길이를 본다) → 사용자가 원하는 곡을 music_create 로 요청(requestKey 는 요청마다 새 고유값 · 재시도는 같은 값) → music_job 으로 진행을 본다(긴 생성 동안 기다리며 붙잡지 말고 간격을 두고 조회). 완성 곡은 앱의 🎵 음악 탭에 출처와 함께 보이고 거기서 재생·저장한다. 플리 곡 목록을 부탁받으면 music_playlist_form 으로 양식·규칙을 읽고 규칙대로 쓴 목록을 music_playlist_plan 으로 보낸다 — 플리 곡은 만들지 않는다(사용자가 앱에서 버튼으로 만든다). 효과음(문 소리·북소리 같은 짧은 소리)은 music_sfx 로 — 이 PC 의 Stable Audio Open 이 만들고, 설명은 영어로 바꿔 보낸다(한국어 요청이면 Claude 가 번역) · 결과는 🎵 음악 탭 [효과음]에 보인다(Powered by Stability AI). 사용자가 요청하지 않은 생성·재생성은 하지 않는다. 실존 가수 목소리 흉내·남의 곡 베끼기·커버는 하지 않는다. 만든 곡으로 다른 AI 모델을 학습시키지 않는다. 시각은 KST 입니다.',
      });
    }
    case 'ping': return isNote ? undefined : reply(id, {});
    case 'tools/list': return reply(id, { tools: TOOLS.map(({ write, destructive, ...t }) => ({ ...t, annotations: { readOnlyHint: !write, destructiveHint: !!destructive, openWorldHint: false } })) });
    case 'tools/call': {
      const name = params && params.name;
      const m = METHOD[name];
      if (!m) return fail(id, -32602, `모르는 도구: ${name}`);
      try {
        const res = await viaApp(m, (params && params.arguments) || {});
        return reply(id, { content: [{ type: 'text', text: JSON.stringify(res, null, 1) }], structuredContent: res, isError: false });
      } catch (e) {
        return reply(id, { content: [{ type: 'text', text: '⚠ ' + ((e && e.message) || String(e)) }], isError: true });
      }
    }
    default:
      if (isNote || /^notifications\//.test(String(method || ''))) return undefined;
      return fail(id, -32601, `Method not found: ${method}`);
  }
}

function main() {
  console.log = console.info = console.debug = (...a) => { try { process.stderr.write(a.map(String).join(' ') + '\n'); } catch (_) {} };
  let buf = '';
  let pending = 0, ended = false;
  const maybeExit = () => { if (ended && pending === 0) process.exit(0); };
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => {
    buf += d;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).replace(/\r$/, '');
      buf = buf.slice(nl + 1);
      if (!line.trim()) continue;
      if (line.length > BR.MAX_LINE) { fail(null, -32600, '요청이 너무 큽니다'); continue; }
      let msg;
      try { msg = JSON.parse(line); } catch (_) { fail(null, -32700, 'Parse error'); continue; }
      pending++;
      Promise.resolve(handle(msg)).catch((e) => { try { fail(msg && msg.id != null ? msg.id : null, -32603, (e && e.message) || 'Internal error'); } catch (_) {} })
        .finally(() => { pending--; maybeExit(); });
    }
  });
  process.stdin.on('end', () => { ended = true; maybeExit(); });
}

if (require.main === module) main();
module.exports = { TOOLS, METHOD, handle, argClient, SERVER_NAME };
