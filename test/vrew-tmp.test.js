'use strict';
// node test/vrew-tmp.test.js — .vrew 를 만든 뒤 임시 파일이 남지 않는지(v1.0.93).
//   옛 코드는 문장 MP3 사본(%TEMP% 의 pf_tts_*.mp3)을 지우지 않아 로이 PC 에 12만 개 · 13GB 가 쌓였다.
//   진짜 빌더로 만들어 본다: ① 성공 ② 도중 실패 ③ 두 편 동시 — 셋 다 임시 폴더가 비어야 하고, 음성은 .vrew 안에 온전해야 한다.
const fs = require('fs'), os = require('os'), path = require('path');
const { spawnSync } = require('child_process');
const AdmZip = require('adm-zip');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vrewtmp-'));
const tmp = path.join(root, 'tmp'); fs.mkdirSync(tmp);
process.env.TEMP = tmp; process.env.TMP = tmp; process.env.TMPDIR = tmp;
const P = require('../core/pipeline');
const FF = require('../core/media-utils').getFfmpegPath();

let n = 0, bad = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.log('  ✗ ' + m); } };
const left = () => fs.readdirSync(tmp).filter((f) => /^(pf_tts_|vrew_build_)/.test(f));

(async () => {
  try {
    ok(path.resolve(os.tmpdir()) === path.resolve(tmp), '임시 폴더를 시험용으로 돌렸다');
    const wav = path.join(root, '1.wav');
    spawnSync(FF, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2:sample_rate=24000', '-ac', '1', wav]);
    const project = (name) => {
      const pr = P.parseScriptText('# t\n## 장\n### 장면\n가나다라마바사입니다. 두 번째 문장입니다.\n', 'longform', {}).projects[0];
      P.fillSilent(pr, path.join(root, 'tts_' + name));
      pr.sentences.forEach((s, i) => { s.ttsAudioPath = path.join(root, `${name}_${i}.wav`); fs.copyFileSync(wav, s.ttsAudioPath); s.ttsDurationSec = 2; });
      return pr;
    };
    const build = async (name, out) => { const pr = project(name); await P.buildProjectVrew(pr, out || path.join(root, name + '.vrew'), {}, () => {}, 20, 1); return pr; };
    const check = (name, pr) => {
      const mp3 = new AdmZip(path.join(root, name + '.vrew')).getEntries().filter((e) => /^media\/.*\.mp3$/i.test(e.entryName));
      ok(mp3.length === pr.sentences.length, `${name}: 문장 음성 ${mp3.length}개가 .vrew 안에`);
      const f = path.join(root, 'chk.mp3'); fs.writeFileSync(f, mp3[0].getData());
      const vol = /mean_volume:\s*(-?[\d.]+)/.exec(spawnSync(FF, ['-hide_banner', '-i', f, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr || '');
      ok(vol && parseFloat(vol[1]) > -40, `${name}: 소리가 들어 있다`);
      ok(pr.sentences.every((s) => fs.existsSync(s.ttsAudioPath)), `${name}: 원본 음성은 그대로`);
    };

    check('ok', await build('ok'));
    ok(left().length === 0, '성공 뒤 남은 임시 파일 0 — ' + left().join());

    const blocked = path.join(root, '막힘.vrew'); fs.mkdirSync(blocked); fs.writeFileSync(path.join(blocked, 'x'), 'x');   // 같은 이름 폴더 = 마지막에 쓰기 실패
    let threw = false; try { await build('fail', blocked); } catch (_) { threw = true; }
    ok(threw, '쓰기 실패는 그대로 알려진다');
    ok(left().length === 0, '실패해도 남은 임시 파일 0 — ' + left().join());

    const [a, b] = await Promise.all([build('p1'), build('p2')]);
    check('p1', a); check('p2', b);
    ok(left().length === 0, '두 편을 동시에 만들어도 0 — ' + left().join());
  } catch (e) { ok(false, String(e && e.stack || e)); }
  finally { try { fs.rmSync(root, { recursive: true, force: true }); } catch (_) {} }
  console.log(bad ? `✗ ${bad}/${n} 실패` : `✓ ${n}개 통과`);
  process.exit(bad ? 1 : 0);
})();
