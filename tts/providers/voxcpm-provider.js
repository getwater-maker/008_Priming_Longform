'use strict';
/**
 * VoxCPM2 Provider (이 PC 의 로컬 엔진 · v1.0.97) — 서버를 켜고 내리는 일은 core/voxcpm-service 한 곳
 *   - 목소리 = OmniVoice 와 같은 참조음성(wav + 같은 이름 .txt). `srv:<이름>`(refName)은 이 PC 의 참조음성 폴더에서 찾는다.
 *   - 합성은 언제나 정속 · 음질 설정은 서버에 고정(cfg·steps 를 받지 않는다).
 *   - 문장 앞 침묵은 여기서 0.2초만 남긴다(길이를 재기 전 — core/audio-normalize.trimLeadSilence).
 *   - 한 번에 못 읽는 긴 문장은 쉼표·마침표에서 나눠 읽고 이어 붙인다.
 */
const fs = require('fs');
const path = require('path');
const AN = require('../../core/audio-normalize');
const { measureWav, MIN_AUDIO_SEC } = require('./omnivoice-provider');

/** 긴 글을 둘로 — 가운데에 가까운 문장 끝 > 쉼표 > 빈칸. 못 나누면 null */
function splitText(text) {
  const t = String(text || '').trim();
  if (t.length < 24) return null;
  const mid = t.length / 2;
  for (const re of [/[.?!…。！？]["'”’」』)]*\s+/g, /[,;:，、·—]\s*/g, /\s+/g]) {
    let best = -1, m;
    while ((m = re.exec(t))) { const at = m.index + m[0].length; if (at >= 8 && t.length - at >= 8 && (best < 0 || Math.abs(at - mid) < Math.abs(best - mid))) best = at; }
    if (best > 0 && Math.abs(best - mid) < t.length * 0.35) return [t.slice(0, best).trim(), t.slice(best).trim()];
  }
  return null;
}

class VoxcpmProvider {
  constructor(opts = {}) {
    this.id = 'voxcpm';
    this.label = 'VoxCPM2 (이 PC)';
    this.ready = false;
    this.why = '';
    this.svc = opts.service || require('../../core/voxcpm-service').service();
  }

  async init() {
    const i = this.svc.info();
    this.ready = i.installed; this.why = i.why;
    return this.ready;
  }

  _ref(opts) {
    let wav = opts.refAudioPath || '';
    if (opts.refName) wav = path.join(require('../../core/ref-voice').REF_DIR(), String(opts.refName) + '.wav');
    const stop = (m) => Object.assign(new Error(m), { serverStuck: true });   // 다음 문장도 똑같다 → 문장마다 세 번씩 되풀이하지 않게
    if (!wav) throw stop('VoxCPM2 는 참조음성이 있어야 읽습니다 — 🔊 음성 엔진에서 목소리를 고르세요');
    if (!fs.existsSync(wav)) throw stop(`참조음성 「${opts.refName || path.basename(wav)}」 이 이 PC 에 없습니다 — 다른 목소리를 고르세요`);
    let txt = '';
    try { txt = fs.readFileSync(wav.replace(/\.[^.\\/]+$/, '.txt'), 'utf8').replace(/^\uFEFF/, '').trim(); } catch (_) { txt = ''; }
    txt = txt || String(opts.refText || '').trim();
    if (!txt) throw stop(`참조음성 「${opts.refName || path.basename(wav)}」 에 글(.txt)이 없습니다 — VoxCPM2 는 녹음과 그 글이 함께 있어야 합니다`);
    return { wav, txt };
  }

  async synthesize(text, opts = {}) {
    if (!this.ready) throw new Error(this.why || 'VoxCPM2 미준비');
    const ref = this._ref(opts);
    const seed = opts.seed != null && opts.seed !== '' && isFinite(Number(opts.seed)) ? parseInt(opts.seed, 10) : 1;   // 시드가 없어도 결정적으로
    const callOpt = {
      log: typeof opts.onGpuWait === 'function' ? opts.onGpuWait : (m) => console.log('[VoxCPM2]' + m),
      aborted: opts.gpuWaitAborted || (() => false), maxWaitMs: opts.maxWaitMs || 0,
    };
    let gap = 0, cut = 0;
    const one = async (t) => {
      let r;
      try { r = await this.svc.tts({ text: t, refWav: ref.wav, refText: ref.txt, seed }, callOpt); }
      catch (e) {
        if (!e.tooLong) throw e;
        const two = splitText(t);
        if (!two) throw new Error('VoxCPM2 가 한 번에 읽기엔 긴 문장인데 나눌 자리(쉼표·마침표)가 없습니다 — 대본에서 문장을 나눠 주세요');
        return [...await one(two[0]), ...await one(two[1])];
      }
      const tr = AN.trimLeadSilence(r.buf);
      if (!tr) return [r.buf];
      gap = Math.max(gap, tr.gapSec); if (!cut) cut = tr.cutSec;
      return [tr.buf];
    };
    const parts = await one(String(text));
    const wav = parts.length > 1 ? AN.joinWavs(parts) : parts[0];
    const { durationSec } = measureWav(wav);
    if (!(durationSec >= MIN_AUDIO_SEC)) throw Object.assign(new Error('VoxCPM2 가 빈 음성을 돌려줬습니다'), { emptyAudio: true });
    return { mp3Buffer: wav, durationSec, innerGapSec: gap, leadCutSec: cut, parts: parts.length, providerUsed: 'voxcpm', format: 'wav' };
  }

  // ⚠ 매니저가 새로 연결할 때마다 부른다 — 서버를 끄지 않는다(다시 켜는 데 몇 분 · 내리기는 service.release)
  async stop() { this.ready = false; }
}

module.exports = { VoxcpmProvider, splitText };
