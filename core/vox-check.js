'use strict';
/**
 * core/vox-check.js — 🔎 VoxCPM2 음성이 대본대로 읽혔나(받아쓰기 ↔ 대본 비교 · 순수 함수 · v1.0.97)
 *
 * 왜 글자 그대로 비교하지 않나 — 받아쓰기는 **소리대로** 적는다. 맞게 읽어도 「일흔셋」을 「이른 셋」, 「예순하나」를 「61」로 적는다.
 *   그래서 두 글을 모두 소리(자모)로 바꿔 비교하고, 숫자는 값과 읽는 법을 함께 본다.
 *   ① 숫자: 대본에 아라비아 숫자가 있으면 받아쓰기에 **그 값**이 있어야 한다(숫자든 한글 읽기든) — 1388→1380 은 글자 하나 차이라 거리로는 안 잡힌다.
 *   ② 소리: 이어 읽기(연음)·받침 소리·ㅐ/ㅔ·된소리를 같게 본 자모 거리(전체 비율 + 한곳에 몰린 정도).
 *   ③ 쉼: 문장 안쪽 침묵이 GAP_BAD_SEC 를 넘으면 의심.
 * 기준값은 [역사_1124] 359문장 실측(D:\TTS_Model\voxcpm2\ep1124)으로 맞췄다 — test/vox-check.test.js 가 대표 문장을 지킨다.
 */

const GAP_BAD_SEC = 1.3;     // 문장 안쪽 침묵(초) — 실측 중앙 0.5 · 정상 최대 1.1 · 이상 1.32·1.36
const DIST_BAD = 0.05;       // 소리 거리 ÷ 대본 자모 수
const LOCAL_BAD = 3;         // 한 낱말 안팎(자모 12칸)에 몰린 소리 차이
const LOCAL_WIN = 12;

const CHO = ['ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
const JUNG = ['ㅏ', 'ㅐ', 'ㅑ', 'ㅒ', 'ㅓ', 'ㅔ', 'ㅕ', 'ㅖ', 'ㅗ', 'ㅘ', 'ㅙ', 'ㅚ', 'ㅛ', 'ㅜ', 'ㅝ', 'ㅞ', 'ㅟ', 'ㅠ', 'ㅡ', 'ㅢ', 'ㅣ'];
const JONG = ['', 'ㄱ', 'ㄲ', 'ㄳ', 'ㄴ', 'ㄵ', 'ㄶ', 'ㄷ', 'ㄹ', 'ㄺ', 'ㄻ', 'ㄼ', 'ㄽ', 'ㄾ', 'ㄿ', 'ㅀ', 'ㅁ', 'ㅂ', 'ㅄ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
// 겹받침 → [남는 받침, 넘어가는 소리]
const SPLIT = { ㄳ: ['ㄱ', 'ㅅ'], ㄵ: ['ㄴ', 'ㅈ'], ㄶ: ['ㄴ', 'ㅎ'], ㄺ: ['ㄹ', 'ㄱ'], ㄻ: ['ㄹ', 'ㅁ'], ㄼ: ['ㄹ', 'ㅂ'], ㄽ: ['ㄹ', 'ㅅ'], ㄾ: ['ㄹ', 'ㅌ'], ㄿ: ['ㄹ', 'ㅍ'], ㅀ: ['ㄹ', 'ㅎ'], ㅄ: ['ㅂ', 'ㅅ'] };
const CODA = { ㄲ: 'ㄱ', ㅋ: 'ㄱ', ㄳ: 'ㄱ', ㄺ: 'ㄱ', ㅅ: 'ㄷ', ㅆ: 'ㄷ', ㅈ: 'ㄷ', ㅊ: 'ㄷ', ㅌ: 'ㄷ', ㅎ: 'ㄷ', ㅍ: 'ㅂ', ㅄ: 'ㅂ', ㄿ: 'ㅂ', ㄵ: 'ㄴ', ㄶ: 'ㄴ', ㄻ: 'ㅁ', ㄼ: 'ㄹ', ㄽ: 'ㄹ', ㄾ: 'ㄹ', ㅀ: 'ㄹ' };
// 받아쓰기가 가려 적지 못하는 소리는 한 가지로 본다(된소리 = 예사소리 · ㅐ=ㅔ · ㅚ=ㅙ=ㅞ · ㅢ=ㅣ · ㅖ=ㅔ · ㅒ=ㅔ)
const PLAIN = { ㄲ: 'ㄱ', ㄸ: 'ㄷ', ㅃ: 'ㅂ', ㅆ: 'ㅅ', ㅉ: 'ㅈ' };
const VOW = { ㅐ: 'ㅔ', ㅒ: 'ㅔ', ㅖ: 'ㅔ', ㅙ: 'ㅞ', ㅚ: 'ㅞ', ㅢ: 'ㅣ' };

/** 한글 글 → 소리 자모 배열(한글 밖 글자는 그대로 한 칸 · 공백·부호 버림) */
function sounds(text) {
  const syl = [];
  for (const ch of String(text || '').normalize('NFC')) {
    const c = ch.codePointAt(0);
    if (c >= 0xac00 && c <= 0xd7a3) { const k = c - 0xac00; syl.push([CHO[Math.floor(k / 588)], JUNG[Math.floor((k % 588) / 28)], JONG[k % 28]]); }
    else if (/[\p{L}\p{N}]/u.test(ch)) syl.push([ch.toLowerCase()]);
  }
  for (let i = 0; i < syl.length; i++) {
    const a = syl[i], b = syl[i + 1];
    if (a.length < 3 || !a[2]) continue;
    const next = b && b.length === 3 ? b[0] : null;
    let j = a[2];
    if (next === 'ㅇ' && j !== 'ㅇ') {                     // 이어 읽기
      const sp = SPLIT[j];
      const keep = sp ? sp[0] : '', mv = sp ? sp[1] : j;
      a[2] = keep;
      if (mv === 'ㅎ') { if (keep) { b[0] = keep; a[2] = ''; } }   // 많아 → 마나 · 좋아 → 조아
      else if ((mv === 'ㄷ' || mv === 'ㅌ') && b[1] === 'ㅣ') b[0] = mv === 'ㄷ' ? 'ㅈ' : 'ㅊ';   // 굳이·같이
      else b[0] = mv;
      continue;
    }
    if (next === 'ㅎ') {                                   // 거센소리 · 약한 ㅎ(일흔 → 이른)
      const sp = SPLIT[j]; const mv = sp ? sp[1] : j;
      const asp = { ㄱ: 'ㅋ', ㄷ: 'ㅌ', ㅂ: 'ㅍ', ㅈ: 'ㅊ', ㅅ: 'ㅌ' }[mv];
      if (asp) { a[2] = sp ? sp[0] : ''; b[0] = asp; continue; }
      if (j === 'ㄴ' || j === 'ㄹ' || j === 'ㅁ') { b[0] = j; a[2] = ''; continue; }
    }
    if ((j === 'ㅎ' || j === 'ㄶ' || j === 'ㅀ') && next) {
      const asp = { ㄱ: 'ㅋ', ㄷ: 'ㅌ', ㅈ: 'ㅊ' }[next];
      a[2] = j === 'ㅎ' ? '' : SPLIT[j][0];
      if (asp) b[0] = asp;
      continue;
    }
    let c = CODA[j] || j;
    if (next === 'ㄴ' || next === 'ㅁ') c = { ㄱ: 'ㅇ', ㄷ: 'ㄴ', ㅂ: 'ㅁ' }[c] || c;           // 콧소리
    if (c === 'ㄴ' && next === 'ㄹ') c = 'ㄹ';                                                  // 흐름소리(신라)
    else if (c === 'ㄹ' && next === 'ㄴ') b[0] = 'ㄹ';
    else if ((c === 'ㅁ' || c === 'ㅇ') && next === 'ㄹ') b[0] = 'ㄴ';
    else if ((c === 'ㄱ' || c === 'ㅂ') && next === 'ㄹ') { c = c === 'ㄱ' ? 'ㅇ' : 'ㅁ'; b[0] = 'ㄴ'; }
    a[2] = c;
  }
  const out = [];
  for (const s of syl) {
    if (s.length === 1) { out.push(s[0]); continue; }
    if (s[0] !== 'ㅇ') out.push(PLAIN[s[0]] || s[0]);
    out.push(VOW[s[1]] || s[1]);
    if (s[2]) out.push(s[2]);
  }
  return out;
}

// ── 숫자 ────────────────────────────────────────────────
const DIG = ['', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구'];
/** 한자어 읽기(1388 → 천삼백팔십팔) */
function sino(n) {
  n = Math.floor(Math.abs(Number(n)));
  if (!n) return '영';
  const four = (x) => { let o = ''; [[1000, '천'], [100, '백'], [10, '십'], [1, '']].forEach(([u, w]) => { const d = Math.floor(x / u) % 10; if (d) o += (d === 1 && w ? '' : DIG[d]) + w; }); return o; };
  let out = '', k = 0;
  for (const big of ['', '만', '억', '조']) { const part = n % 10000; if (part) out = (part === 1 && big === '만' ? '' : four(part)) + big + out; n = Math.floor(n / 10000); if (!n && ++k) break; }
  return out;
}
const N1 = ['', '하나', '둘', '셋', '넷', '다섯', '여섯', '일곱', '여덟', '아홉'];
const N1A = ['', '한', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉'];
const N10 = ['', '열', '스물', '서른', '마흔', '쉰', '예순', '일흔', '여든', '아흔'];
/** 고유어 읽기 후보(1~99) — 예순하나 · 예순한 */
function native(n) {
  n = Number(n);
  if (!(n >= 1 && n <= 99)) return [];
  const t = Math.floor(n / 10), u = n % 10;
  return [...new Set([N10[t] + N1[u], (t === 2 && !u ? '스무' : N10[t]) + N1A[u]])];
}
const NUM_RE = /\d[\d,]*(?:\.\d+)?/g;
const numsOf = (t) => (String(t || '').match(NUM_RE) || []).map((x) => x.replace(/,/g, '').replace(/\.$/, ''));
/** 한 숫자를 소리로 읽는 후보(소수·긴 번호는 한 자리씩도) */
function readings(x) {
  if (x.includes('.')) { const [a, b] = x.split('.'); return [sino(a) + '점' + [...b].map((d) => DIG[d] || '영').join('')]; }
  const out = [sino(x), ...native(x)];
  if (x === '6') out.push('유'); if (x === '10') out.push('시');      // 유월 · 시월
  if (x.length > 1) out.push([...x].map((d) => DIG[d] || '공').join(''), [...x].map((d) => DIG[d] || '영').join(''));
  return [...new Set(out.filter(Boolean))];
}

function lev(a, b) {
  let p = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const c = [i];
    for (let j = 1; j <= b.length; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    p = c;
  }
  return p[b.length];
}
/** 편집 자리 표시 — 대본 자모 자리마다 틀린 수(한곳에 몰렸는지 보려고) */
function edits(a, b) {
  const D = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i++) {
    D[i] = [i];
    for (let j = 1; j <= b.length; j++) D[i][j] = Math.min(D[i - 1][j] + 1, D[i][j - 1] + 1, D[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  const at = new Array(a.length + 1).fill(0);
  let i = a.length, j = b.length;
  while (i || j) {
    if (i && j && D[i][j] === D[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)) { if (a[i - 1] !== b[j - 1]) at[i - 1]++; i--; j--; }
    else if (i && D[i][j] === D[i - 1][j] + 1) { at[i - 1]++; i--; }
    else { at[i]++; j--; }
  }
  return { dist: D[a.length][b.length], at };
}

/** 받아쓰기 속 숫자를, 대본 소리와 가장 가까운 읽기로 바꾼다(「61」 → 「예순하나」) */
function spell(heard, target) {
  let t = String(heard || '');
  const tj = sounds(target).join('');
  return t.replace(NUM_RE, (m) => {
    const x = m.replace(/,/g, '').replace(/\.$/, '');
    const c = readings(x);
    const hit = c.filter((r) => tj.includes(sounds(r).join(''))).sort((p, q) => q.length - p.length)[0];   // 대본에 그대로 있는 읽기가 있으면 그것
    return hit || c[0] || m;
  });
}

/**
 * 비교 — text 화면 글 · say 실제로 보낸 글(발음사전·숫자 가공 뒤) · heard 받아쓰기 · gapSec 안쪽 가장 긴 침묵
 *   → { ok, score(0~1), why:[…사람 말], num, dist, local, gapSec }
 */
function compare({ text, say, heard, gapSec = 0 } = {}) {
  const why = [];
  const h = String(heard || '').trim();
  const src = String(say || text || '');
  // ① 숫자 — 대본(화면 글)의 숫자마다 그 값이 들려야 한다
  let num = 0;
  const hn = numsOf(h), hj = sounds(h).join('');
  for (const x of numsOf(text)) {
    const k = hn.indexOf(x);
    if (k >= 0) { hn.splice(k, 1); continue; }
    if (readings(x).some((r) => hj.includes(sounds(r).join('')))) continue;
    num++; why.push(`숫자 ${x}${hn.length ? ' → ' + hn[0] : ''}`);
  }
  // ② 소리 — 화면 글·보낸 글 중 가까운 쪽
  const best = [src, String(text || '')].filter(Boolean).map((t) => {
    const a = sounds(spell(t, t)), b = sounds(spell(h, spell(t, t)));
    const e = edits(a, b);
    let local = 0, sum = 0;
    for (let i = 0; i < e.at.length; i++) { sum += e.at[i]; if (i >= LOCAL_WIN) sum -= e.at[i - LOCAL_WIN]; if (sum > local) local = sum; }
    return { dist: e.dist, ratio: a.length ? e.dist / a.length : 1, local };
  }).sort((p, q) => p.ratio - q.ratio)[0] || { dist: 0, ratio: 1, local: 0 };
  if (!h) why.push('받아쓴 글이 없음');
  else if (best.local >= LOCAL_BAD || best.ratio >= DIST_BAD) why.push(`소리 차이 ${Math.round(best.ratio * 100)}%`);
  // ③ 쉼
  const gap = Number(gapSec) || 0;
  if (gap > GAP_BAD_SEC) why.push(`문장 안 쉼 ${gap.toFixed(1)}초`);
  const score = Math.max(0, 1 - best.ratio - num * 0.2 - (gap > GAP_BAD_SEC ? 0.05 : 0));
  return { ok: why.length === 0, score: Math.round(score * 1000) / 1000, why, num, dist: best.dist, ratio: best.ratio, local: best.local, gapSec: gap };
}

/** 두 결과 중 나은 쪽인가(b 가 a 보다) — 통과 > 숫자 틀림이 적음 > 점수 */
function better(b, a) {
  if (!a) return true;
  if (b.ok !== a.ok) return b.ok;
  if (b.num !== a.num) return b.num < a.num;
  return b.score > a.score;
}

module.exports = { compare, better, sounds, sino, native, readings, spell, lev, numsOf, GAP_BAD_SEC, DIST_BAD, LOCAL_BAD };
