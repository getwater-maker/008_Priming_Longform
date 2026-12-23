'use strict';
/**
 * script-folders.js — 📁 채널 「대본 폴더」의 옛 주소 (v1.1.0 · 요청서 2026-12-23 대본 주소 G 드라이브)
 *
 *   대본 폴더를 다른 드라이브로 옮겨도(D → G) 옛 주소의 대본 — 넘어가는 동안의 쪽지 · 로이가 옛 자리에서 연 편 — 을 같은 채널로 받는다.
 *   채널 저장(tts/preset-store.update)이 대본 폴더가 바뀌는 순간 옛 주소를 여기에 적는다(손으로 적지 않는다).
 *   🔑 채널 설정 칸이 아니라 따로 둔 파일이다 — 채널을 복사해 새 채널을 만들 때 옛 주소까지 따라가면 한 대본이 두 채널에 걸린다.
 *   고르는 순서 = 지금 주소가 먼저 · 옛 주소는 지금 주소로 못 찾은 때만(core/inbox.pickChannel).
 * 파일 ~/.priming-maker/script-folders-old.json = { "<채널 이름>": ["옛 폴더", …] }
 * 시험: test/script-address.test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const KEEP = 5;
const file = () => path.join(os.homedir(), '.priming-maker', 'script-folders-old.json');
const norm = (p) => path.resolve(String(p)).replace(/[\\/]+$/, '').toLowerCase();

function load() { try { const j = JSON.parse(fs.readFileSync(file(), 'utf8').replace(/^\uFEFF/, '')); return j && typeof j === 'object' && !Array.isArray(j) ? j : {}; } catch (_) { return {}; } }
function _save(j) {
  try { fs.mkdirSync(path.dirname(file()), { recursive: true }); require('./atomic-write').writeTextAtomicSync(file(), JSON.stringify(j, null, 1)); return true; } catch (_) { return false; }
}
/** 채널 값이 바뀔 때 — 대본 폴더가 달라졌으면 옛 주소를 적고, 이름이 바뀌었으면 적어 둔 것도 옮긴다 */
function onChange(before, after) {
  const a = before || {}, b = after || {};
  const nameA = String(a.name || ''), nameB = String(b.name || '');
  const moved = a.scriptFolder && b.scriptFolder && norm(a.scriptFolder) !== norm(b.scriptFolder);
  const renamed = nameA && nameB && nameA !== nameB;
  if (!nameB || (!moved && !renamed)) return false;
  const j = load();
  let L = Array.isArray(j[nameA]) ? j[nameA] : [];
  if (moved) L = [a.scriptFolder, ...L].filter((p, i, all) => norm(p) !== norm(b.scriptFolder) && all.findIndex((q) => norm(q) === norm(p)) === i).slice(0, KEEP);
  if (renamed) delete j[nameA];
  // 한 폴더를 여러 채널이 차례로 썼으면 **마지막에 쓴 채널 하나만** 갖는다(둘이 갖고 있으면 「채널 둘 이상」으로 거절된다)
  if (moved) for (const k of Object.keys(j)) if (k !== nameB && Array.isArray(j[k])) { j[k] = j[k].filter((p) => norm(p) !== norm(a.scriptFolder)); if (!j[k].length) delete j[k]; }
  if (L.length) j[nameB] = L; else delete j[nameB];
  return _save(j);
}
function onRemove(name) { const j = load(); if (!(name in j)) return false; delete j[name]; return _save(j); }
/** 채널 목록에 옛 주소(altFolders)를 붙인다 — 다른 채널이 지금 쓰는 폴더와 같은 옛 주소는 뺀다 */
function withOld(channels) {
  const j = load(), now = new Set((channels || []).filter((c) => c && c.scriptFolder).map((c) => norm(c.scriptFolder)));
  return (channels || []).map((c) => { const L = (c && Array.isArray(j[c.name]) ? j[c.name] : []).filter((p) => typeof p === 'string' && p && !now.has(norm(p))); return L.length ? { ...c, altFolders: L } : c; });
}
/**
 * 같은 편인가를 가르는 열쇠 — 대본 이름 앞 `[약칭_MMDD]`(없으면 경로). 같은 편이 D 와 G 두 주소로 와도 하나로 본다(v1.1.0).
 */
function episodeKey(scriptPath) {
  const m = path.basename(String(scriptPath || '')).match(/^\[([^\]\r\n]+_\d{4})\]/);
  return m ? '편:' + m[1].trim().toLowerCase() : path.resolve(String(scriptPath || '')).toLowerCase();
}
module.exports = { episodeKey, file, load, onChange, onRemove, withOld };
