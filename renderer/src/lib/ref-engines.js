// 참조음성(srv:<이름>)으로 읽는 엔진 — tts/tts-engines.js 의 REF_ENGINES 와 같은 표(그 파일은 fs 를 써서 화면 번들에 넣지 않는다 · test/voxcpm.test.js 가 둘을 대조한다)
export const REF_ENGINES = ['omnivoice', 'voxcpm'];
export const isRefEngine = (id) => REF_ENGINES.includes(id || 'omnivoice');
