'use strict';
/**
 * core/playlist-categories.js — 🎵 플리 카테고리 16개 한 곳(순수 · 화면·main·시험 공용 · v1.0.83 · 설계 docs/설계_플리영상_2026-12-13.md §4).
 *   원본 = 루드 플리 스킬(D:\AI_Models\ACE-Music-V1-Flash\playlist-auto · references/카테고리.md · SKILL.md 요령) — 번호는 바꾸지 않는다.
 *   music = ACE Music 곡 설명에 넣을 영어 키워드(장르·악기·BPM) · vocal = 기본 보컬 방식('vocal' 보컬 · 'bgm' 연주 · 'mixed' 섞어)
 *   look = 그림 방향(P3) · rules = Claude 에게 함께 주는 주의(카테고리 고유 규칙)
 *   ⛔ 번호·id 를 바꾸지 않는다(플리 기록이 id 로 가리킨다).
 */
const CATEGORIES = [
  { id: 1, name: '여성 일러스트 · 팝', desc: '밝고 세련된 인물과 일상용 팝', vocal: 'vocal', music: 'bright modern K-pop style pop, catchy hooks, clean synths, 110-120 BPM', look: 'stylish adult woman, 2D illustration, bright daily scenes' },
  { id: 2, name: '여성 일러스트 · R&B', desc: '차분한 인물과 밤에 듣는 R&B', vocal: 'vocal', music: 'smooth late-night R&B, warm electric piano, soft groove, 80-95 BPM', look: 'calm adult woman, 2D illustration, night city interior' },
  { id: 3, name: '여성 일러스트 · 인디팝', desc: '자연스러운 인물과 산책·카페 음악', vocal: 'vocal', music: 'cozy indie pop, acoustic guitar, light drums, airy vocals, 95-110 BPM', look: 'natural adult woman, 2D illustration, walk and cafe' },
  { id: 4, name: '여성 일러스트 · 팝 발라드', desc: '서정적인 인물과 휴식용 음악', vocal: 'vocal', music: 'emotional pop ballad, piano and strings, gentle build, 65-80 BPM', look: 'lyrical adult woman, 2D illustration, soft window light' },
  { id: 5, name: '여성 일러스트 · 댄스팝', desc: '생기 있는 인물과 경쾌한 음악', vocal: 'vocal', music: 'upbeat dance pop, four-on-the-floor, bright synth bass, 118-128 BPM', look: 'lively adult woman, 2D illustration, colorful stage' },
  { id: 6, name: '감성 카페', desc: '비 오는 창가·커피·따뜻한 조명', vocal: 'mixed', music: 'cafe lofi jazz, soft piano, brushed drums, upright bass, 75-90 BPM', look: 'rainy cafe window, coffee, warm lamps, no people focus' },
  { id: 7, name: '도시 야경', desc: '도심 옥상·골목·네온 거리', vocal: 'mixed', music: 'city night chillhop and city pop, mellow synths, groovy bass, 85-100 BPM', look: 'rooftop and alley at night, neon street' },
  { id: 8, name: '자연 힐링', desc: '숲·호수·정원', vocal: 'bgm', music: 'peaceful ambient acoustic, nature-inspired, soft guitar and piano, 60-75 BPM', look: 'forest, lake, garden, calm daylight' },
  { id: 9, name: '바다·휴양지', desc: '해변·테라스·노을', vocal: 'mixed', music: 'tropical chill house and bossa nova, warm guitar, light percussion, 95-110 BPM', look: 'beach terrace at sunset' },
  { id: 10, name: '공부·집중', desc: '도서관·책상·조용한 작업실', vocal: 'bgm', music: 'focus lofi hip hop, steady soft beat, mellow keys, no distracting melody, 70-85 BPM', look: 'library desk, quiet study room' },
  { id: 11, name: '계절 감성', desc: '벚꽃·여름 정원·단풍·눈 내리는 마을', vocal: 'mixed', music: 'seasonal acoustic pop, warm and nostalgic, guitar and piano, 80-100 BPM', look: 'cherry blossom, summer garden, autumn leaves, snowy village' },
  { id: 12, name: '여행·창밖', desc: '기차 창가·드라이브·여행지 골목', vocal: 'mixed', music: 'road trip indie and soft rock, open feeling, driving rhythm, 100-115 BPM', look: 'train window, scenic drive, travel alley' },
  { id: 13, name: '일러스트 배경', desc: '애니메이션풍 카페·수채화 마을·픽셀 작업실', vocal: 'bgm', music: 'gentle anime-style background music, piano, light strings, chill beats, 80-95 BPM', look: 'anime-style cafe, watercolor village, pixel workshop (space, not a woman portrait)' },
  { id: 14, name: '조선힙합', desc: '국악 장단과 힙합 비트, 한국어 훅으로 시작하는 랩', vocal: 'vocal', music: 'Korean traditional fusion hip hop, boom bap beat with gugak instruments (gayageum, haegeum, daegeum, janggu), Korean rap, 85-95 BPM', look: 'Joseon-era 2D illustration, rappers in gat and dopo, hanok and fortress at night',
    rules: '곡마다 국악기·장단을 다르게 한다(가야금·해금·대금·거문고·아쟁·피리·장구·태평소 등). 가사는 한국어 훅으로 시작한다. 남녀 랩을 섞어도 된다.' },
  { id: 15, name: '시니어 한국 댄스 트로트', desc: '경쾌한 댄스 리듬과 또렷한 한국어 보컬, 따라 부르기 쉬운 후렴', vocal: 'vocal', music: 'Korean dance trot, four-on-the-floor, synth brass, accordion, clear trot vocal, 125-135 BPM', look: 'bright festival stage, cheerful seniors dancing',
    rules: '춤추기 좋은 박자로 한다. 트로트 창법. 후렴은 짧고 따라 부르기 쉽게 반복한다.' },
  { id: 16, name: 'CCM · 교회찬양', desc: '예배·묵상·기도용 한국어 찬양', vocal: 'mixed', music: 'Korean contemporary worship, warm piano, pads, gentle build, 65-80 BPM', look: 'sunlit chapel, cross on a field, dawn lake (no face of Jesus unless asked)',
    rules: '세부 결 하나를 정한다(워십 발라드·모던 워십 밴드·어쿠스틱 묵상·가스펠 콰이어·피아노 연주 찬양). 가사는 새로 쓴 한국어 신앙고백·찬양이다. 기존 CCM·찬송가 가사·멜로디, 성경 번역본 문장을 통째로 쓰지 않는다. 교회 채널에 올릴 영상이면 교회 명의 계정을 쓴다.' },
];
const VOCAL_LABEL = { vocal: '보컬곡', bgm: '연주곡', mixed: '보컬·연주 섞어' };

function byId(id) { return CATEGORIES.find((c) => c.id === Number(id)) || null; }
// 「시니어 한국 트롯트 댄스풍」 처럼 이름·낱말로 말해도 고른다(스킬 규칙) — 못 찾으면 null
function find(text) {
  const t = String(text || '').replace(/\s+/g, '');
  if (!t) return null;
  const m = t.match(/^(\d{1,2})번?$/); if (m) return byId(m[1]);
  const ALIAS = [[/트로?트|트롯/, 15], [/찬양|워십|ccm|교회/i, 16], [/조선|국악힙합/, 14], [/공부|집중/, 10], [/카페/, 6], [/야경|도시/, 7]];
  for (const [re, id] of ALIAS) if (re.test(t)) return byId(id);
  return CATEGORIES.find((c) => t.includes(c.name.replace(/\s|·/g, ''))) || null;
}

module.exports = { CATEGORIES, VOCAL_LABEL, byId, find };
