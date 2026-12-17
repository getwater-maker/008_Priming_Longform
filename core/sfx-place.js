'use strict';
/**
 * sfx-place.js — 🔊 효과음을 영상 안에 놓기 · 덕킹(음악 탭 6단계 · v1.0.89) — 규칙 한 곳(순수 · fs·crypto 없음 · 렌더러 번들에도 들어갈 수 있다)
 *
 *  ① 대본 지시 줄 `> 🔊 효과음: <영어 지시문> | 2초 | 음량 60`
 *     — 그 줄 **바로 다음 낭독 문장이 시작할 때** 한 번 울린다. 길이(0.5~47초 · 기본 3)·음량(%) 은 적지 않아도 된다.
 *     — 만들기(⚡)가 음성 단계 뒤에 공용 효과음 엔진(Stable Audio Open · core/sfx-service)으로 만들고, 그 문장에 ➕ 오디오 삽입(sfx)으로 넣는다(main _sfxAutoPlace).
 *     — 🔒 .md 가 정본 — 같은 줄(지시문·길이)이면 다시 만들지도 다시 넣지도 않는다(열쇠 keyOf). 줄을 지우면 다음 만들기에서 그 자동 삽입도 뺀다.
 *     — 줄이 없으면 아무것도 바꾸지 않는다(test:nodirective).
 *  ② 효과음 삽입의 소리 — 앞을 깎지 않게 페이드를 아주 짧게(FADE) · 1회만(반복 안 함).
 *  ③ 덕킹 — 효과음이 울리는 동안 배경음악(채널 배경음 · 음악 삽입)만 잠깐 낮춘다(DUCK · ⛔ 내레이션·영상 소리는 건드리지 않는다 · ⛔ 압축·리미터 아님 — 정해진 구간의 음량 곡선).
 *     MP4 렌더러(core/vrew-render mixArgs)만 쓴다 — .vrew 에는 음량 곡선을 담을 자리가 없다(빌더가 효과음 트랙 id 를 `.vrew.fx.json` 의 sfx 로 알린다).
 */

const SFX_VOL = 50;             // 효과음 삽입 기본 음량(%) — 엔진 결과가 −1 dBFS 라 100 이면 내레이션만큼 크다 → 반(−6 dB)
const SEC_DEF = 3, SEC_MIN = 0.5, SEC_MAX = 47;
const FADE = { in: 0.01, out: 0.05 };   // 효과음 앞뒤 페이드(초) — 음악 삽입의 0.5초 페이드는 북·문 소리의 첫 타격을 지운다
const DUCK = { gain: 0.35, attack: 0.15, release: 0.6, merge: 0.3 };   // 0.35 ≈ −9 dB · 효과음 0.15초 전부터 내려가 끝나고 0.6초에 걸쳐 돌아온다 · 0.3초 안에 붙은 효과음은 한 구간

const LINE_RE = /^[ \t]*>[ \t]*🔊[ \t]*효과음[ \t]*[:：][ \t]*(.*?)[ \t]*$/u;
const HEAD_RE = /^(#{1,6})\s+(.+?)\s*$/;
const HANGUL = /[ㄱ-ㆎ가-힣]/;

const r1 = (v) => Math.round(v * 10) / 10;
/** 지시 줄의 꼬리(| 2초 | 음량 60)를 읽는다 */
function parseTail(parts) {
  const o = {}; const bad = [];
  for (const raw of parts) {
    const t = String(raw || '').trim().replace(/\s+/g, ''); if (!t) continue;
    let m;
    if ((m = /^(?:길이[=:：]?)?(\d+(?:\.\d+)?)(?:초|s|sec)$/i.exec(t)) || (m = /^길이[=:：]?(\d+(?:\.\d+)?)$/.exec(t))) o.sec = +m[1];
    else if ((m = /^음량[=:：]?(\d+(?:\.\d+)?)%?$/.exec(t)) || (m = /^(?:vol(?:ume)?)[=:：]?(\d+(?:\.\d+)?)%?$/i.exec(t))) o.vol = +m[1];
    else bad.push(raw.trim());
  }
  return { ...o, bad };
}
/** 열쇠 — 지시문(공백 정리)·길이가 같으면 같은 효과음(FNV-1a 32비트 · 영문 숫자 8자) */
function keyOf(prompt, sec) {
  const s = String(prompt || '').trim().replace(/\s+/g, ' ').toLowerCase() + '|' + r1(+sec || SEC_DEF);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return 'sx' + h.toString(36).padStart(7, '0');
}

/**
 * 대본 글 → 효과음 지시 [{ line, raw, prompt, sec, vol, key, first:{text, ord}|null, error? }]
 *   first = 그 줄 다음의 첫 낭독 문장(앱과 같은 문장 나누기 splitHybrid 로 센다 — 인용 `>` 줄은 낭독이 아니다).
 */
function parse(rawText) {
  const text = String(rawText == null ? '' : rawText).replace(/\r\n?/g, '\n').replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ''));
  const lines = text.split('\n');
  const out = []; let fence = false;
  lines.forEach((ln, i) => {
    if (/^\s*```/.test(ln)) { fence = !fence; return; }
    if (fence) return;
    const m = LINE_RE.exec(ln); if (!m) return;
    const parts = m[1].split(/[|｜]/);
    const prompt = String(parts[0] || '').trim();
    const tail = parseTail(parts.slice(1));
    const d = { line: i + 1, raw: ln.trim(), prompt, sec: SEC_DEF, vol: SFX_VOL };
    if (tail.sec != null) d.sec = Math.max(SEC_MIN, Math.min(SEC_MAX, r1(tail.sec)));
    if (tail.vol != null) d.vol = Math.max(0, Math.min(200, Math.round(tail.vol)));
    if (!prompt) d.error = '효과음 지시문이 비었습니다';
    else if (HANGUL.test(prompt)) d.error = '효과음 지시문은 영어로 적어야 합니다(엔진이 영어만 알아듣습니다)';
    else if (tail.bad.length) d.warn = `모르는 값은 건너뜀: ${tail.bad.join(', ')}(길이는 「2초」, 음량은 「음량 60」)`;
    d.key = keyOf(prompt, d.sec);
    out.push(d);
  });
  if (!out.length) return out;
  const SS = require('./sentence-splitter');
  let all = []; try { all = SS.splitHybrid(lines.join('\n')).items || []; } catch (_) {}
  for (const d of out) {
    let before = []; try { before = SS.splitHybrid(lines.slice(0, d.line - 1).join('\n')).items || []; } catch (_) {}
    const it = all[before.length];
    d.first = it ? { text: String(it.text || ''), ord: before.length } : null;
    if (!d.first && !d.error) d.error = '이 줄 뒤에 낭독 문장이 없습니다';
  }
  return out;
}

const norm = (t) => String(t == null ? '' : t).normalize('NFC').replace(/[\s\p{P}\p{S}]/gu, '');
/** 지시 → 문장 id(그 줄 다음 첫 낭독 문장 · 같은 글이 여럿이면 순번이 가까운 것) · 못 찾으면 null */
function sentenceOf(project, d) {
  if (!d || !d.first || !d.first.text) return null;
  const order = [];
  for (const g of (project && project.groups) || []) for (const id of (g.sentenceIds || [])) order.push(id);
  const byId = new Map(((project && project.sentences) || []).map((s) => [s.id, s]));
  const k = norm(d.first.text);
  const hit = order.map((id, i) => (norm((byId.get(id) || {}).text) === k ? i : -1)).filter((i) => i >= 0);
  if (!hit.length) return null;
  const i = hit.reduce((a, b) => (Math.abs(b - d.first.ord) < Math.abs(a - d.first.ord) ? b : a));
  return order[i];
}

/**
 * 덕킹 구간 — 효과음 삽입들(t0 · t1 = 걸린 클립 구간 · dur = 소리 길이) → [{a, b}] (겹치거나 merge 초 안에 붙으면 하나로)
 *   들리는 끝 = t0 + min(dur, t1 − t0) (1회 재생 · 구간이 끝나면 잘린다)
 */
function duckWins(items, opt = {}) {
  const gap = opt.merge != null ? opt.merge : DUCK.merge;
  const w = (items || []).filter((x) => x && x.sfx && x.t1 > x.t0)
    .map((x) => ({ a: +x.t0, b: +x.t0 + Math.min(x.dur > 0 ? +x.dur : Infinity, x.t1 - x.t0) }))
    .filter((x) => isFinite(x.a) && isFinite(x.b) && x.b > x.a)
    .sort((p, q) => p.a - q.a);
  const out = [];
  for (const x of w) { const l = out[out.length - 1]; if (l && x.a <= l.b + gap) l.b = Math.max(l.b, x.b); else out.push({ ...x }); }
  return out;
}
/**
 * ffmpeg volume 식(시각 t · 타임라인 초) — 구간마다 attack 동안 내려가 b 뒤 release 동안 올라오는 사다리꼴, 겹치면 큰 쪽(max) · 구간이 없으면 ''
 *   gain = 1 − (1 − g) · max(env_i) · env_i = min(clip((t − a + att)/att, 0, 1), clip((b + rel − t)/rel, 0, 1))
 */
function duckExpr(wins, opt = {}) {
  const g = opt.gain != null ? opt.gain : DUCK.gain, att = opt.attack || DUCK.attack, rel = opt.release || DUCK.release;
  if (!wins || !wins.length || !(g < 1)) return '';
  const f = (v) => (+v).toFixed(3);
  const env = wins.map((w) => `min(clip((t-${f(w.a - att)})/${f(att)},0,1),clip((${f(w.b + rel)}-t)/${f(rel)},0,1))`);
  let e = env[0];
  for (let i = 1; i < env.length; i++) e = `max(${e},${env[i]})`;
  return `1-${f(1 - g)}*${e}`;
}
/** 식 그대로의 값(시험·그래프용) — duckExpr 와 같은 모양 */
function duckGainAt(wins, t, opt = {}) {
  const g = opt.gain != null ? opt.gain : DUCK.gain, att = opt.attack || DUCK.attack, rel = opt.release || DUCK.release;
  const cl = (v) => Math.max(0, Math.min(1, v));
  let e = 0;
  for (const w of wins || []) e = Math.max(e, Math.min(cl((t - (w.a - att)) / att), cl((w.b + rel - t) / rel)));
  return 1 - (1 - g) * e;
}

module.exports = { SFX_VOL, SEC_DEF, SEC_MIN, SEC_MAX, FADE, DUCK, LINE_RE, parse, parseTail, keyOf, sentenceOf, duckWins, duckExpr, duckGainAt };
