'use strict';
/**
 * core/playlist-plan.js — 🎵 플리 제작안·곡 목록 한 곳(순수 · v1.0.83 · 설계 docs/설계_플리영상_2026-12-13.md §4).
 *   buildAsk(form) → Claude 에게 줄 {system, text} · parsePlan(text, form) → 검증한 {concept, tracks}
 *   normTrack(t) → 엔진에 보낼 곡 하나(곡 설명 = 영어 키워드 · 가사 = 한국어 + [Verse]/[Chorus] · 비우면 연주곡)
 *   부르는 곳 = 음악 MCP(music_playlist_form → music_playlist_plan · music-service.plForm/plPlanFromAi) · 곡 칸 저장(music-service.plSave)
 *   🔑 v1.0.85(로이 2026-12-13): 곡 목록은 공식 Claude·Codex 앱(사용자 구독)이 MCP 로 써 보낸다 — ⛔ 유료 Claude API(claude-api)를 부르지 않는다.
 *      askText(pl) = 화면 [📋 AI에게 부탁하기]가 복사해 주는 요청 문장 · RULES = 양식 응답에 실리는 규칙 줄
 *   🔴 AUP(ACE Music): 실존 가수 흉내 금지 — 곡 설명에 「~처럼·~스타일·목소리 흉내」 꼴이 있으면 거절한다(styleCopy).
 *   ⛔ 기존 곡·찬송가 가사·멜로디를 베끼게 하지 않는다(프롬프트에 못박는다).
 */
const PC = require('./playlist-categories');

const LIMITS = { tracks: 30, desc: 1000, lyrics: 5000, title: 80, concept: 1200 };
const DUR_MIN = 10, DUR_MAX = 600;

// 실존 가수·곡 흉내 꼴(영어·한국어) — 장르 이름(「K-pop style」「trot style」)은 막지 않는다: 「style of <이름>」·「in the voice of」·「sounds like」 꼴만
const COPY_RE = /\b(in the style of|style of [A-Z]|sounds? like|in the voice of|voice of [A-Z]|imitat\w*|cover of)\b|[가-힣A-Za-z]+\s*(?:의\s*)?(?:목소리|창법)\s*(?:흉내|따라|처럼)|(?:가수|아티스트)\s*[가-힣A-Za-z]+\s*처럼/i;
function styleCopy(s) { const m = String(s || '').match(COPY_RE); return m ? m[0] : ''; }

const clip = (s, n) => String(s == null ? '' : s).trim().slice(0, n);

/** 곡 하나 정규화 — 틀리면 사람 말 오류(몇 번 곡인지 포함). kind 는 가사가 있으면 vocal. */
function normTrack(t = {}, i = 0) {
  const no = `${i + 1}번 곡`;
  const title = clip(t.title, LIMITS.title) || `곡 ${i + 1}`;
  const description = clip(t.description, LIMITS.desc);
  const lyrics = String(t.lyrics || '').trim();
  const duration = Math.round(Number(t.duration));
  if (!description) throw new Error(`${no}: 곡 설명(장르·악기·분위기·BPM)이 필요합니다.`);
  if (!Number.isFinite(duration) || duration < DUR_MIN || duration > DUR_MAX) throw new Error(`${no}: 길이는 ${DUR_MIN}~${DUR_MAX}초입니다.`);
  if (lyrics.length > LIMITS.lyrics) throw new Error(`${no}: 가사가 너무 깁니다(${LIMITS.lyrics}자 이하).`);
  const copy = styleCopy(description) || styleCopy(lyrics.slice(0, 400));
  if (copy) throw new Error(`${no}: 실존 가수·곡 흉내로 보이는 말(「${copy}」)은 쓸 수 없습니다 — 장르·악기·분위기로 적어 주세요.`);
  let seed = null;
  if (t.seed != null && t.seed !== '' && Number(t.seed) >= 0) {
    seed = Number(t.seed);
    if (!Number.isSafeInteger(seed) || seed > 2147483647) throw new Error(`${no}: 시드는 0~2147483647 정수입니다.`);
  }
  const kind = lyrics ? 'vocal' : 'bgm';
  // 연주곡은 노래가 들어가지 않게 설명 끝에 못박는다(음악 탭 normRequest 와 같은 규칙)
  const caption = kind === 'bgm' && !/instrumental/i.test(description) ? description + ', instrumental, no vocals' : description;
  const body = { caption, lyrics, duration }; if (seed != null) body.seed = seed;
  return { title, description, lyrics, duration, seed, kind, body };
}

/** 제작안 칸 정규화 — {category, concept, count, trackSec, vocal} */
function normForm(f = {}) {
  const cat = (f.cat && PC.byId(f.cat.id)) || PC.byId(f.category);   // 이미 정규화한 꼴(buildAsk().form)도 받는다
  if (!cat) throw new Error('카테고리를 먼저 고르세요.');
  const count = Math.round(Number(f.count) || 0);
  if (count < 1 || count > LIMITS.tracks) throw new Error(`곡 수는 1~${LIMITS.tracks}곡입니다.`);
  const trackSec = Math.round(Number(f.trackSec) || 0);
  if (trackSec < DUR_MIN || trackSec > DUR_MAX) throw new Error(`곡 길이는 ${DUR_MIN}~${DUR_MAX}초입니다.`);
  const vocal = ['vocal', 'bgm', 'mixed'].includes(f.vocal) ? f.vocal : cat.vocal;
  return { cat, concept: clip(f.concept, LIMITS.concept), count, trackSec, vocal, title: clip(f.title, LIMITS.title) };
}

const SYSTEM = [
  '너는 유튜브 플레이리스트(플리) 영상에 들어갈 곡 목록을 짜는 음악 기획자다. 곡은 ACE Music V1 Flash(로컬 음악 생성 모델)로 만든다.',
  '규칙:',
  '- description 은 영어 키워드 한 줄: 장르, 악기, 분위기, 목소리(보컬곡일 때), BPM. 예: "cozy cafe lofi jazz, soft piano, brushed drums, 80 BPM".',
  '- 실존 가수·밴드·곡 이름을 쓰지 않는다. 「in the style of」「sounds like」 같은 흉내 표현을 쓰지 않는다.',
  '- lyrics 는 새로 쓴 한국어 가사에 [Verse] [Chorus] [Bridge] 태그를 붙인다. 연주곡은 빈 문자열.',
  '- 기존 노래·찬송가·CCM 가사나 멜로디, 성경 번역본 문장을 베끼거나 통째로 쓰지 않는다.',
  '- 곡마다 악기·리듬·분위기를 조금씩 달리해 한 편 안에서 지루하지 않게 한다. 같은 description 을 되풀이하지 않는다.',
  '- title 은 짧은 한국어 곡 제목(15자 안팎). 서로 겹치지 않게.',
  '- duration 은 초(정수).',
  '답은 JSON 하나만: {"concept": "한두 문장 한국어 콘셉트", "tracks": [{"title": "", "description": "", "lyrics": "", "duration": 150}]}',
].join('\n');

/** Claude 에게 줄 질문. */
function buildAsk(form) {
  const f = normForm(form);
  const v = f.vocal === 'vocal' ? '모든 곡을 보컬곡(가사 있음)으로' : f.vocal === 'bgm' ? '모든 곡을 연주곡(가사 빈 문자열)으로' : '보컬곡과 연주곡을 섞어서';
  const lines = [
    `카테고리: ${f.cat.id}. ${f.cat.name} — ${f.cat.desc}`,
    `음악 방향(참고 키워드): ${f.cat.music}`,
    f.cat.rules ? `이 카테고리 규칙: ${f.cat.rules}` : '',
    f.title ? `플리 제목(가안): ${f.title}` : '',
    f.concept ? `로이가 원하는 분위기·콘셉트: ${f.concept}` : '콘셉트는 카테고리에 맞게 네가 하나 정한다.',
    `곡 수: ${f.count}곡 · 곡마다 약 ${f.trackSec}초 · ${v}.`,
  ].filter(Boolean);
  return { system: SYSTEM, text: lines.join('\n'), form: f };
}

/** Claude 답 → {concept, tracks}. 곡 수가 다르면 잘라 내거나(많으면) 그대로(적으면 — 사람이 더한다). 곡마다 normTrack 으로 검증. */
function parsePlan(json, form) {
  const f = normForm(form);
  if (!json || typeof json !== 'object' || !Array.isArray(json.tracks) || !json.tracks.length) throw new Error('AI 답에 곡 목록이 없습니다 — tracks 배열에 곡을 담아 다시 보내 주세요.');
  const tracks = json.tracks.slice(0, f.count).map((t, i) => {
    const d = Number(t && t.duration);
    const raw = { title: t && t.title, description: t && t.description, lyrics: f.vocal === 'bgm' ? '' : (t && t.lyrics) || '', duration: Number.isFinite(d) && d >= DUR_MIN && d <= DUR_MAX ? d : f.trackSec };
    const n = normTrack(raw, i);
    if (f.vocal === 'vocal' && !n.lyrics) throw new Error(`${i + 1}번 곡에 가사가 없습니다 — 보컬곡 플리입니다. 가사를 넣어 다시 보내 주세요.`);
    return { title: n.title, description: n.description, lyrics: n.lyrics, duration: n.duration };
  });
  return { concept: clip(json.concept, LIMITS.concept), tracks };
}

/** 양식 응답에 싣는 규칙 줄(SYSTEM 의 「- 」 줄) */
const RULES = SYSTEM.split('\n').filter((l) => l.startsWith('- ')).map((l) => l.slice(2));

/** 화면 [📋 AI에게 부탁하기]가 복사해 주는 요청 문장 — 공식 앱에 붙여 넣는다(곡 생성은 시키지 않는다) */
function askText(pl = {}) {
  const id = String(pl.id || '');
  const title = clip(pl.title, LIMITS.title) || '플리';
  const n = Math.round(Number(pl.count) || 0);
  return [
    `프라이밍 롱폼 🎵 음악 탭의 플리 「${title}」(id: ${id}) 곡 목록을 써 줘.`,
    `1) priming-music 도구의 music_playlist_form(id: ${id})으로 카테고리·콘셉트·곡 수·곡 길이·보컬 여부와 규칙을 읽고`,
    `2) 규칙대로 ${n ? n + '곡을' : '곡 목록을'} 써서 music_playlist_plan 으로 보내 줘.`,
    '곡 생성(music_create)은 하지 마 — 곡은 내가 앱에서 직접 만들게.',
  ].join('\n');
}

module.exports = { LIMITS, DUR_MIN, DUR_MAX, normTrack, normForm, buildAsk, parsePlan, styleCopy, SYSTEM, RULES, askText };
