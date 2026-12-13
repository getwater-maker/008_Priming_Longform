'use strict';
/**
 * core/music-phase.js — 🎵 음악 진행 단계 이름 한 곳(순수 · 렌더러와 시험이 같이 쓴다 · v1.0.81).
 *   엔진 시작 중 → 대기 → 생성 중 → 받는 중 → 완료 (그 밖: 중지 · 실패)
 *   ⛔ % 를 만들지 않는다 — 엔진이 주는 것은 상태·단계 이름·만든 소리 길이뿐이다.
 */
const PHASE_LABEL = { engine: '엔진 시작 중', waiting: '대기', running: '생성 중', download: '받는 중', done: '완료', stopped: '중지됨', failed: '실패' };
const ENGINE_LABEL = { off: '꺼짐', starting: '켜는 중', warming: '모델 올리는 중', cold: '대기(모델 안 올림)', ready: '준비됨', failed: '시작 실패', unknown: '알 수 없음' };
const STAGE_LABEL = { plan: '곡 계획', abc: '악보', music: '소리 만들기' };

/** song = music-service 기록(view) · engine = status().state */
function phaseOf(song, engine) {
  if (!song) return '';
  if (song.phase === 'done') return song.status === 'complete' ? 'done' : song.status === 'stopped' ? 'stopped' : 'failed';
  if (song.phase === 'download') return 'download';
  if (song.status === 'failed') return 'failed';
  if (engine === 'starting' || engine === 'warming' || engine === 'cold') return 'engine';
  if (song.status === 'running' || song.status === 'pausing') return 'running';
  return 'waiting';
}
function isActive(song) { return !!song && song.phase !== 'done'; }

module.exports = { PHASE_LABEL, ENGINE_LABEL, STAGE_LABEL, phaseOf, isActive };
