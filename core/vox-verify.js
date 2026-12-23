'use strict';
/**
 * core/vox-verify.js — 🔎 VoxCPM2 음성 몰아서 확인하고 틀린 문장만 다시 만들기 (v1.0.97 · 비교 규칙은 core/vox-check)
 *   순서: 음성 모델 내리기 → 한꺼번에 받아쓰기 → 의심 문장만 다른 시드로 다시 만들기 → 다시 받아쓰기 → 나은 것 쓰기
 *   왜 몰아서 — 음성(6.4GB)과 받아쓰기(4.7GB)가 한 그래픽카드(12GB)에 같이 못 올라간다. 문장마다 하면 모델을 매번 갈아 끼운다.
 *   일본어·베트남어 문장은 비교 규칙만 다르다 — h.checkForeign(역대조 core/tts-backcheck · v1.0.98)이 있으면 그 문장은 그것으로 듣고 채점한다.
 *   받아쓰기가 안 되면 「확인 못 함」으로 두고 그대로 쓴다(음성 만들기를 막지 않는다).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const VC = require('./vox-check');
const Lang = require('./lang');

const SMALL_JOB = 3;    // 이만큼 이하의 작은 작업(클립 하나 다시 만들기·미리듣기)은 확인을 미룬다 — 모델을 내렸다 올리는 데 몇 분이 든다
const RETRY_SEEDS = 2;  // 의심 문장마다 다시 만들어 보는 수

/** 이 문장 음성이 아직 확인되지 않은 VoxCPM2 음성인가(음성 파일이 그대로일 때만) */
function isPending(s) {
  const b = s && s.backcheck;
  if (!b || b.engine !== 'voxcpm' || !b.pending || !s.ttsAudioPath || s.voiceOwn) return false;
  return b.audio === s.ttsAudioPath || (s.quiet && b.audio === s.quiet.src);
}

/**
 * @param {object[]} sentences  확인할 문장(isPending)
 * @param {object} h  { transcribe(path)→글, release(why), freeAsr(), synth(s, seed)→res, commit(s, res, rec), mark(s, rec), sayText(s)→보낸 글, seedOf(s), log, aborted,
 *                      checkForeign(path, s, lang)→역대조 결과(checkAudio 꼴 · 일본어·베트남어 문장) }
 */
async function run(sentences, h) {
  const log = h.log || (() => {}), aborted = h.aborted || (() => false);
  const list = sentences.filter(isPending);
  const sum = { checked: 0, suspect: 0, fixed: 0, left: [], unknown: 0 };
  if (!list.length) return sum;
  log(`🔎 VoxCPM2 음성 ${list.length}문장을 받아쓰기로 확인합니다 — 잘못 읽은 문장만 다시 만듭니다`);
  await h.release('받아쓰기 확인');
  const hear = async (file) => { try { const t = await h.transcribe(file); return typeof t === 'string' ? t : String((t && t.text) || ''); } catch (_) { return null; } };
  const foreign = (s) => { const L = Lang.detectLang(s.text); return h.checkForeign && Lang.isForeignLang(L) ? L : null; };
  // 한 음성을 듣고 채점 → { r, heard } · 받아쓰기가 안 됐으면 null
  const check = async (s, file, gapSec) => {
    const L = foreign(s);
    if (!L) { const heard = await hear(file); return heard == null ? null : { r: VC.compare({ text: s.text, say: h.sayText(s), heard, gapSec }), heard }; }
    let c = null;
    try { c = await h.checkForeign(file, s, L); } catch (_) { c = null; }
    if (!c || (c.unknown && !c.heard)) return null;   // 답이 없다(서버)
    const d = c.detail || {}, miss = d.rubyMiss || [];
    const why = [`원문과 ${Math.round((c.score || 0) * 100)}% 일치`, ...(miss.length ? ['루비 틀림 ' + miss.join('·')] : [])];
    return { r: { ok: !!c.ok, num: miss.length, score: c.score, why: c.ok ? [] : why, gapSec, lang: L, unknown: !!c.unknown, tone: d.toneErrors || 0, rubyMiss: miss }, heard: c.heard };
  };
  const rec = (s, r, heard, retries) => (r.lang
    ? { lang: r.lang, engine: 'voxcpm', score: r.score, ok: r.ok, unknown: r.unknown, heard: heard || '', why: r.why, retries, gap: r.gapSec, tone: r.tone, rubyMiss: r.rubyMiss }   // 결과표(역대조_보고)가 받아쓰기·루비를 적는다
    : { lang: 'ko', engine: 'voxcpm', score: r.score, ok: r.ok, unknown: false, heard: r.ok ? '' : heard, why: r.why, retries, gap: r.gapSec });
  const bad = []; let fail = 0, n = 0;
  for (const s of list) {
    if (aborted()) return sum;
    const c = await check(s, s.backcheck.audio, s.backcheck.gap || 0);
    if (!c) {
      sum.unknown++;
      if (++fail >= 3) { log('⚠ 🔎 받아쓰기 서버가 답하지 않아 음성 확인을 건너뜁니다 — 음성은 그대로 쓰고, 다음에 음성을 만들 때 다시 확인합니다'); await h.freeAsr(); return sum; }
      continue;
    }
    fail = 0; sum.checked++;
    const { r, heard } = c;
    if (r.ok) h.mark(s, rec(s, r, heard, 0)); else bad.push({ s, r, heard });
    if (++n % 50 === 0) log(`  🔎 받아쓰기 ${n}/${list.length}`);
  }
  sum.suspect = bad.length;
  if (!bad.length) { log(`🔎 ${sum.checked}문장 확인 — 잘못 읽은 문장이 없습니다`); await h.freeAsr(); return sum; }
  log(`🔎 ${sum.checked}문장 가운데 ${bad.length}문장이 의심스럽습니다(컷 ${bad.slice(0, 12).map((x) => x.s.num).join(', ')}${bad.length > 12 ? ' …' : ''}) — 다른 시드로 다시 만듭니다`);
  await h.freeAsr();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'priming-vox-check-'));
  try {
    for (const x of bad) {
      x.alt = [];
      for (let k = 1; k <= RETRY_SEEDS && !aborted(); k++) {
        const seed = (Number(h.seedOf(x.s)) || 1) + k * 1000;
        try { const res = await h.synth(x.s, seed); const f = path.join(dir, `${x.s.num}_${k}.wav`); fs.writeFileSync(f, res.mp3Buffer); x.alt.push({ res, seed, f }); }
        catch (e) { if (e && e.serverStuck) { log(`⚠ 🔎 다시 만들기를 멈춥니다 — ${e.message}`); break; } }
      }
      if (aborted()) return sum;
    }
    await h.release('받아쓰기 확인');
    for (const x of bad) {
      if (aborted()) return sum;
      let best = { r: x.r, heard: x.heard, res: null };
      for (const a of x.alt) { const c = await check(x.s, a.f, a.res.innerGapSec || 0); if (!c || c.r.unknown) continue; if (VC.better(c.r, best.r)) best = { r: c.r, heard: c.heard, res: a.res, seed: a.seed }; }
      const record = { ...rec(x.s, best.r, best.heard, x.alt.length), ...(best.seed ? { seed: best.seed } : {}) };
      if (best.res) await h.commit(x.s, best.res, record); else h.mark(x.s, record);
      if (best.r.ok) sum.fixed++; else sum.left.push(x.s.num);
      const cut = (t) => String(t || '').slice(0, 60);
      log(best.r.ok ? `  ✓ 컷${x.s.num} 다시 만들어 고침 (${x.r.why.join(' · ')})` : `  ⚠ 컷${x.s.num} 아직 의심(${best.r.why.join(' · ')}) — 대본 「${cut(x.s.text)}」 · 받아쓰기 「${cut(best.heard)}」`);
    }
    await h.freeAsr();
  } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {} }
  log(`🔎 확인 끝 — 다시 만들어 고친 문장 ${sum.fixed}개${sum.left.length ? ` · 직접 들어 볼 문장 ${sum.left.length}개(컷 ${sum.left.join(', ')})` : ''}`);
  return sum;
}

module.exports = { run, isPending, SMALL_JOB, RETRY_SEEDS };
