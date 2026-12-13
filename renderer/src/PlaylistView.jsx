// 🎵 플리 화면(v1.0.83 · P1 — 설계 docs/설계_플리영상_2026-12-13.md) — ① 카테고리 ② 제작안 ③ 곡 (④ 배경 ⑤ 굽기 ⑥ 올리기 = P2~P4)
//   저장·줄 = main(core/music-service pl*) · 카테고리 = core/playlist-categories · 단계 이름 = core/music-phase(⛔ % 를 지어내지 않는다)
//   🤖 곡 목록 = [📋 AI에게 부탁하기](요청 문장 복사 · core/playlist-plan.askText) → 공식 Claude·Codex 앱이 음악 MCP 로 보낸다(v1.0.85)
//      ⛔ 이 화면에서 유료 Claude API 를 부르지 않는다 · 출처 = planFrom.label(main 이 준 낱말) · [↩ 이전 목록으로] = music-pl-restore
import React, { useEffect, useRef, useState } from 'react';
import MP from '../../core/music-phase.js';
import PC from '../../core/playlist-categories.js';
import PP from '../../core/playlist-plan.js';

const api = window.api;
const mmss = (sec) => { const s = Math.round(Number(sec) || 0); const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0'); };
const errOf = (e) => String((e && e.message) || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
const STEPS = [
  { id: 'cat', label: '① 카테고리' }, { id: 'plan', label: '② 제작안' }, { id: 'songs', label: '③ 곡' },
  { id: 'bg', label: '④ 배경', later: 'P3 — AI 그림·움직이는 배경' }, { id: 'render', label: '⑤ 굽기', later: 'P2 — 플리 영상 굽기' }, { id: 'upload', label: '⑥ 올리기', later: 'P4 — 채널사업부 결정 뒤' },
];
const kst = (iso) => { try { return new Date(iso).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch (_) { return ''; } };
const TRACK_STATE = { none: '아직', queued: '차례 기다림', done: '완료', failed: '실패', stopped: '중지됨' };

export default function PlaylistView({ engineState, busy, act, setMsg, play, audio, openAi }) {
  const [list, setList] = useState([]);
  const [cur, setCur] = useState(null);        // plView
  const [step, setStep] = useState('cat');
  const [edit, setEdit] = useState(null);      // 고치는 곡 목록(저장 전)
  const [open, setOpen] = useState('');        // 펼친 곡 칸 key
  const curId = useRef('');
  const planAt = useRef({});                   // 플리마다 마지막으로 본 AI 곡 목록 시각 — 새로 오면 ③ 곡으로

  async function reload(id = curId.current) {
    const l = await api.musicPlList(); setList(l || []);
    if (id) { const v = await api.musicPlGet({ id }); if (curId.current === id) setCur(v); }
  }
  useEffect(() => {
    let live = true, t = null;
    const loop = async () => { try { if (live) await reload(); } catch (_) {} if (live) t = setTimeout(loop, 3000); };
    loop();
    const off = api.onMusicChanged ? api.onMusicChanged(() => { if (live) reload().catch(() => {}); }) : null;
    return () => { live = false; clearTimeout(t); if (off) off(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  function pick(id) { curId.current = id; setEdit(null); setOpen(''); api.musicPlGet({ id }).then((v) => { if (curId.current === id) { setCur(v); setStep(v.tracks.length ? 'songs' : 'plan'); } }); }

  const running = !!(cur && cur.run && cur.run.active);
  // AI 곡 목록이 (MCP 로) 들어오면 — 고치던 칸을 버리고 ③ 곡으로 · 알림
  const fromAt = cur && cur.planFrom ? cur.planFrom.at : '';
  useEffect(() => {
    if (!cur) return;
    const seen = planAt.current;
    if (!(cur.id in seen)) { seen[cur.id] = fromAt; return; }
    if (fromAt && seen[cur.id] !== fromAt) {
      seen[cur.id] = fromAt;
      setEdit(null); setStep('songs');
      setMsg(`${cur.planFrom.label} 가 곡 목록 ${cur.tracks.length}곡을 보냈습니다 — 고치고, 대표 곡부터 만들어 들어 보세요.`);
    } else seen[cur.id] = fromAt;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur && cur.id, fromAt]);
  const restore = () => act(async () => {
    if (!window.confirm(`AI 가 보내기 전 곡 목록(${cur.prevCount}곡)으로 되돌립니다. 지금 목록에서 만든 곡 파일은 음악함에 그대로 남습니다. 되돌릴까요?`)) return;
    const v = await api.musicPlRestore({ id: cur.id }); setCur(v); setEdit(null); planAt.current[v.id] = v.planFrom ? v.planFrom.at : '';
    setMsg(`이전 곡 목록 ${v.tracks.length}곡으로 되돌렸습니다.`);
  });
  const fromBar = cur && cur.planFrom && (
    <div className="mu-from" data-testid="pl-from">
      <span>🤖 <b data-testid="pl-from-src">{cur.planFrom.label}</b> 가 보낸 곡 목록 · {cur.planFrom.count}곡 · {kst(cur.planFrom.at)}</span>
      {cur.canRestore && <button type="button" className="ghost" disabled={busy || running} onClick={restore} data-testid="pl-restore" title="AI 가 덮기 전 곡 목록·콘셉트로 되돌립니다">↩ 이전 목록으로</button>}
    </div>
  );
  const askAi = () => act(async () => {
    const c = await api.musicAiConnect().catch(() => null);
    const ck = (c && c.checks) || {};
    const linked = !!((ck.codex && ck.codex.configured) || (ck.claudeCode && ck.claudeCode.configured) || (ck.claudeDesktop && ck.claudeDesktop.configured));
    await api.musicAiCopy(PP.askText(cur));
    if (!linked) { setMsg('요청 문장을 복사했습니다. 먼저 공식 AI 앱에 음악 도구를 연결하세요 — [🤖 AI 연결 설정] 창을 엽니다.'); if (openAi) openAi(); }
    else setMsg('요청 문장을 복사했습니다 — 공식 Claude·Codex 앱 대화창에 붙여 넣으세요. AI 가 곡 목록을 보내면 ③ 곡에 출처와 함께 들어옵니다(곡은 여기서 직접 만듭니다).');
  });
  const tracks = edit || (cur ? cur.tracks : []);
  const dirty = !!edit;
  const setTrack = (i, k, v) => setEdit((e) => (e || cur.tracks).map((t, j) => (j === i ? { ...t, [k]: v } : t)));

  // ① 카테고리
  const catStep = (
    <div className="pl-cats" data-testid="pl-cats">
      {PC.CATEGORIES.map((c) => (
        <button key={c.id} type="button" className={'pl-cat' + (cur && cur.category === c.id ? ' on' : '')} disabled={busy || running} data-testid="pl-cat"
          title={`${c.desc}\n음악: ${c.music}\n기본: ${PC.VOCAL_LABEL[c.vocal]}${c.rules ? '\n' + c.rules : ''}`}
          onClick={() => act(async () => {
            if (cur && !cur.tracks.length) { const v = await api.musicPlSave({ id: cur.id, patch: { category: c.id, vocal: c.vocal, title: cur.title === (PC.byId(cur.category) || {}).name ? c.name : cur.title } }); setCur(v); setStep('plan'); }
            else { const v = await api.musicPlCreate({ category: c.id }); curId.current = v.id; setCur(v); setEdit(null); setStep('plan'); }
            await reload();
          })}>
          <b>{c.id}</b><span className="pl-cat-n">{c.name}</span><span className="pl-cat-d">{c.desc}</span>
        </button>
      ))}
    </div>
  );

  // ② 제작안
  const save = (patch) => act(async () => { setCur(await api.musicPlSave({ id: cur.id, patch })); });
  const planStep = cur && (
    <div className="pl-plan" data-testid="pl-plan">
      <label>플리 제목<input defaultValue={cur.title} key={'t' + cur.id} maxLength={80} onBlur={(e) => e.target.value !== cur.title && save({ title: e.target.value })} data-testid="pl-title" /></label>
      <label>분위기·콘셉트<textarea rows={3} defaultValue={cur.concept} key={'c' + cur.id + (cur.updatedAt || '')} maxLength={1200} placeholder="예: 비 오는 밤 창가, 혼자 일하며 듣는 잔잔한 곡" onBlur={(e) => e.target.value !== cur.concept && save({ concept: e.target.value })} data-testid="pl-concept" /></label>
      <div className="pl-row">
        <label>곡 수<input type="number" min={1} max={30} defaultValue={cur.count} key={'n' + cur.id} onBlur={(e) => Number(e.target.value) !== cur.count && save({ count: e.target.value })} data-testid="pl-count" /></label>
        <label>곡 길이(초)<input type="number" min={10} max={600} defaultValue={cur.trackSec} key={'s' + cur.id} onBlur={(e) => Number(e.target.value) !== cur.trackSec && save({ trackSec: e.target.value })} data-testid="pl-tracksec" /></label>
        <label>보컬<select value={cur.vocal} disabled={busy} onChange={(e) => save({ vocal: e.target.value })} data-testid="pl-vocal">
          {Object.entries(PC.VOCAL_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select></label>
      </div>
      <p className="mu-note">목표 길이 약 {mmss(cur.count * cur.trackSec)} · 카테고리 {cur.category}. {cur.catName}</p>
      {fromBar}
      <div className="pl-row">
        <button type="button" disabled={busy || running} data-testid="pl-ai-ask"
          title={'공식 Claude·Codex 앱(내 구독)에 붙여 넣을 요청 문장을 복사합니다. AI 가 카테고리·콘셉트대로 곡 제목·곡 설명(영어 키워드)·가사를 써서 보내면 ③ 곡에 들어옵니다 — 지금 곡 목록은 바뀌지만 [↩ 이전 목록으로]로 되돌릴 수 있고, 만든 곡은 음악함에 남습니다. 곡 생성은 여기서 직접 누릅니다.'}
          onClick={askAi}>📋 AI에게 부탁하기</button>
        <button type="button" className="ghost" disabled={busy || running} data-testid="pl-manual"
          onClick={() => { setEdit([...(cur.tracks || []), { title: '', description: '', lyrics: '', duration: cur.trackSec, seed: '' }]); setStep('songs'); }}>＋ 직접 쓰기</button>
      </div>
    </div>
  );

  // ③ 곡
  const songsStep = cur && (
    <div className="pl-songs" data-testid="pl-songs">
      <div className="pl-row pl-bar">
        <b>{cur.tracks.length}곡</b>
        <span className="mu-note">완료 {cur.done} · 만든 길이 {mmss(cur.total)} / 목표 {mmss(cur.target)}</span>
        {!running && <>
          <button type="button" disabled={busy || dirty || engineState !== 'ready' || !cur.tracks.length || cur.done === cur.tracks.length} data-testid="pl-run-sample" onClick={() => act(async () => { setCur(await api.musicPlRun({ id: cur.id, which: 'sample' })); setMsg('곡을 차례로 만듭니다 — 다른 탭으로 가도 계속됩니다.'); })} title="아직 안 만든 앞 2곡을 먼저 만듭니다 — 들어 보고 마음에 들면 나머지를 만드세요">🎵 대표 곡 만들기</button>
          <button type="button" disabled={busy || dirty || engineState !== 'ready' || !cur.tracks.length || cur.done === cur.tracks.length} data-testid="pl-run-rest" onClick={() => act(async () => { setCur(await api.musicPlRun({ id: cur.id, which: 'rest' })); setMsg('곡을 차례로 만듭니다 — 다른 탭으로 가도 계속됩니다.'); })} title="아직 안 만든 곡을 순서대로 모두 만듭니다(엔진은 한 번에 한 곡 · 끊기면 다시 켠 뒤 남은 곡부터)">🎵 나머지 만들기</button>
        </>}
        {running && <button type="button" disabled={busy} onClick={() => act(async () => setCur(await api.musicPlStop({ id: cur.id })))} data-testid="pl-stop">■ 멈춤</button>}
        {engineState !== 'ready' && !running && <span className="mu-note">엔진이 준비되면 만들 수 있습니다(위 [엔진 켜기]).</span>}
      </div>
      {fromBar}
      {running && <p className="mu-note" data-testid="pl-wait">{cur.wait || '한 곡씩 차례로 만드는 중 — 다른 탭으로 가도 계속됩니다.'}</p>}
      {dirty && <div className="pl-row pl-dirty">
        <span>고친 곡 목록이 아직 저장되지 않았습니다.</span>
        <button type="button" disabled={busy} data-testid="pl-save" onClick={() => act(async () => { const v = await api.musicPlSave({ id: cur.id, patch: { tracks: edit } }); setCur(v); setEdit(null); setMsg('곡 목록을 저장했습니다.'); })}>💾 저장</button>
        <button type="button" className="ghost" disabled={busy} onClick={() => setEdit(null)}>되돌리기</button>
      </div>}
      <ol className="pl-tracks">
        {tracks.map((t, i) => {
          const st = t.state === 'active' ? MP.phaseOf(t.song, engineState) : (t.state || 'none');
          const label = t.state === 'active' ? MP.PHASE_LABEL[st] : (TRACK_STATE[st] || '아직');
          const good = t.state === 'done' && t.song;
          return (
            <li key={t.key || 'new' + i} className={'pl-track st-' + st} data-testid="pl-track" data-state={t.state || 'none'}>
              <div className="pl-track-h" onClick={() => setOpen(open === (t.key || i) ? '' : (t.key || i))}>
                <span className="pl-no">{String(i + 1).padStart(2, '0')}</span>
                <input value={t.title} placeholder="곡 제목" maxLength={80} disabled={running} onClick={(e) => e.stopPropagation()} onChange={(e) => setTrack(i, 'title', e.target.value)} />
                <span className="pl-len">{good ? mmss(t.song.seconds) : mmss(t.duration)}</span>
                <b className="pl-st">{label}{t.state === 'active' && t.song && t.song.audioSec ? ` ${mmss(t.song.audioSec)}` : ''}{t.versions > 1 ? ` · ${t.versions}판` : ''}</b>
                {good && <button type="button" className="ghost" disabled={busy} onClick={(e) => { e.stopPropagation(); play(t.song); }} data-testid="pl-play">▶</button>}
                {!running && !dirty && t.key && (good
                  ? <button type="button" className="ghost" disabled={busy || engineState !== 'ready'} title="이 곡을 새로 만듭니다(지금 곡은 음악함에 남고 새 판이 이 칸에 들어옵니다)" onClick={(e) => { e.stopPropagation(); act(async () => { setCur(await api.musicPlRun({ id: cur.id, which: { key: t.key, redo: true } })); }); }}>↻ 다시</button>
                  : <button type="button" className="ghost" disabled={busy || engineState !== 'ready'} title="이 곡만 만듭니다" onClick={(e) => { e.stopPropagation(); act(async () => { setCur(await api.musicPlRun({ id: cur.id, which: { key: t.key } })); }); }}>이 곡만</button>)}
                {!running && <button type="button" className="ghost" title="곡 칸 빼기(만든 파일은 음악함에 남습니다)" onClick={(e) => { e.stopPropagation(); setEdit((x) => (x || cur.tracks).filter((_, j) => j !== i)); }}>✕</button>}
              </div>
              {audio && good && audio.id === t.song.id && audio.url && <audio controls autoPlay src={audio.url} data-testid="pl-audio" />}
              {open === (t.key || i) && <div className="pl-track-b">
                <label>곡 설명(영어 키워드 · 장르·악기·분위기·BPM)<textarea rows={2} maxLength={1000} value={t.description} disabled={running} onChange={(e) => setTrack(i, 'description', e.target.value)} /></label>
                <label>가사(비우면 연주곡 · [Verse] [Chorus])<textarea rows={6} maxLength={5000} value={t.lyrics} disabled={running} onChange={(e) => setTrack(i, 'lyrics', e.target.value)} /></label>
                <div className="pl-row">
                  <label>길이(초)<input type="number" min={10} max={600} value={t.duration} disabled={running} onChange={(e) => setTrack(i, 'duration', Number(e.target.value))} /></label>
                  <label>시드<input type="number" min={0} value={t.seed == null ? '' : t.seed} disabled={running} placeholder="무작위" onChange={(e) => setTrack(i, 'seed', e.target.value)} /></label>
                  {t.song && t.song.seed != null && <span className="mu-note">이 판 시드 {t.song.seed}</span>}
                </div>
                {t.song && t.song.error && <p className="mu-err">{t.song.error}</p>}
              </div>}
            </li>
          );
        })}
      </ol>
      {!running && <button type="button" className="ghost" onClick={() => setEdit([...(tracks || []), { title: '', description: '', lyrics: '', duration: cur.trackSec, seed: '' }])} data-testid="pl-add">＋ 곡 칸 더하기</button>}
      <p className="mu-note">실존 가수 흉내(「~처럼」「sounds like」)·남의 곡·찬송가 가사 베끼기는 하지 않습니다. 만든 곡으로 다른 AI 를 학습시키지 않습니다.</p>
    </div>
  );

  return (
    <div className="pl-view" data-testid="pl-view">
      <aside className="mu-card pl-side" data-testid="pl-list">
        <h3>플리 <small>{list.length}</small></h3>
        <button type="button" disabled={busy} onClick={() => { curId.current = ''; setCur(null); setEdit(null); setStep('cat'); }} data-testid="pl-new">＋ 새 플리</button>
        <button type="button" className="ghost" disabled={busy} title="루드 플리 스킬로 만든 프로젝트 폴더(project.json)를 읽어 들입니다 — 곡 파일은 음악함으로 복사하고 원본은 그대로 둡니다"
          onClick={() => act(async () => { const v = await api.musicPlImport(); if (v) { curId.current = v.id; setCur(v); setEdit(null); setStep('songs'); await reload(v.id); setMsg(`「${v.title}」 ${v.tracks.length}곡을 가져왔습니다(원본 폴더는 그대로).`); } })} data-testid="pl-import">📥 스킬 플리 가져오기</button>
        <div className="mu-list">
          {list.map((p) => (
            <div key={p.id} className={'mu-song' + (cur && cur.id === p.id ? ' sel' : '')} onClick={() => pick(p.id)} data-testid="pl-item">
              <div className="mu-song-t">{p.title}{p.running ? ' ⏳' : ''}</div>
              <div className="mu-song-m">{p.catName} · {p.done}/{p.count}곡 · {mmss(p.total)}{p.imported ? ' · 가져옴' : ''}</div>
            </div>
          ))}
          {!list.length && <p className="mu-note">아직 플리가 없습니다 — 카테고리를 고르면 시작합니다.</p>}
        </div>
      </aside>
      <section className="mu-card pl-main">
        <nav className="pl-steps" data-testid="pl-steps">
          {STEPS.map((s) => (
            <button key={s.id} type="button" className={step === s.id ? 'on' : 'ghost'} disabled={!!s.later || (s.id !== 'cat' && !cur)} title={s.later || ''} onClick={() => setStep(s.id)} data-step={s.id}>{s.label}</button>
          ))}
        </nav>
        {step === 'cat' && catStep}
        {step === 'plan' && planStep}
        {step === 'songs' && songsStep}
      </section>
    </div>
  );
}
