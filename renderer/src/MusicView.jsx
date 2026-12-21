// 🎵 음악 탭(v1.0.81 · 로이 2026-12-13 · 1~2단계) — 제작 요청 | 진행·미리듣기 | 내 음악함
//   저장·엔진 = main(core/music-service) · 단계 이름 = core/music-phase(⛔ % 를 지어내지 않는다)
//   🔴 라이선스(ACE Music v1 Flash Community License §3): 이 화면에 「ACE Music」 링크(https://acemusic.ai)를 늘 보인다.
//   🤖 v1.0.84(3단계): 공식 Claude·Codex 앱이 MCP 로 보낸 요청 = 제작 요청 칸(draft.from)·진행 칸(새 곡을 고름)·음악함·기록 줄에 출처와 함께 보인다
//      · [🤖 AI 연결 설정] = MusicAiConnect.jsx · 출처 낱말은 main(core/music-service SOURCE_LABEL)이 준 sourceLabel 만 쓴다
//   🔊 v1.0.88: [곡][플리][효과음] — 효과음 = SfxView.jsx(공용 Stable Audio Open · 「Powered by Stability AI」) · 효과음 화면에선 ACE 엔진 칸을 숨긴다
import React, { useEffect, useRef, useState } from 'react';
import MP from '../../core/music-phase.js';
import PlaylistView from './PlaylistView.jsx';
import MusicAiConnect from './MusicAiConnect.jsx';
import SfxView, { SfxAttribution } from './SfxView.jsx';
import './music.css';

const api = window.api;
const EMPTY = { title: '', purpose: '', kind: 'bgm', mood: '', instruments: '', duration: 60, lyrics: '', seed: '' };
const DURS = [30, 60, 120, 180];
const kst = (iso) => { if (!iso) return ''; try { return new Date(iso).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }); } catch { return ''; } };
const mmss = (sec) => { const s = Math.round(Number(sec) || 0); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export function AceMusicLink({ children }) {
  return <a href="https://acemusic.ai" data-testid="ace-music-link" onClick={(e) => { e.preventDefault(); api.musicLink(); }}>{children || 'ACE Music'}</a>;
}

export default function MusicView() {
  const [draft, setDraft] = useState(EMPTY);
  const [ready, setReady] = useState(false);
  const [eng, setEng] = useState(null);         // status()
  const [cfg, setCfg] = useState(null);         // settings()
  const [lib, setLib] = useState({ songs: [], log: [] });
  const [sel, setSel] = useState('');
  const [audio, setAudio] = useState({ id: '', url: '' });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const playGen = useRef(0);
  const draftRev = useRef(null);                // AI 가 제작 요청 칸을 바꾼 표지(main list().draftRev)
  const [aiOpen, setAiOpen] = useState(false);
  // [곡] [플리] — 고른 쪽을 기억한다(v1.0.83 · P1)
  const [sub, setSub] = useState(() => { try { const v = localStorage.getItem('pm-music-sub'); return v === 'pl' || v === 'sfx' ? v : 'song'; } catch { return 'song'; } });
  const pickSub = (v) => { setSub(v); try { localStorage.setItem('pm-music-sub', v); } catch (_) {} };

  async function refresh() {
    const [s, l] = await Promise.all([api.musicStatus(), api.musicList()]);
    setEng(s); setLib(l || { songs: [], log: [] });
    // 🤖 AI(Claude·Codex)가 보낸 요청 → 제작 요청 칸을 그 요청으로 · 진행 칸은 그 곡을 고른다
    const rev = (l && l.draftRev) || '';
    if (draftRev.current === null) draftRev.current = rev;
    else if (rev && rev !== draftRev.current) {
      draftRev.current = rev;
      const d = await api.musicDraftGet();
      if (d) { setDraft({ ...EMPTY, ...d }); if (d.from && d.from.songId) { setSel(d.from.songId); setAudio({ id: '', url: '' }); } }
    }
    return l;
  }
  async function act(fn) { setBusy(true); setMsg(''); try { await fn(); } catch (e) { setMsg(String(e && e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); } finally { setBusy(false); } }

  useEffect(() => {
    let live = true, t = null;
    api.musicSettings().then((c) => live && setCfg(c)).catch(() => {});
    api.musicDraftGet().then((d) => { if (!live) return; if (d) setDraft({ ...EMPTY, ...d }); setReady(true); }).catch(() => setReady(true));
    const loop = async () => {
      try { if (live) await refresh(); } catch (e) { if (live) setMsg(String(e.message || e)); }
      if (live) t = setTimeout(loop, 3000);
    };
    loop();
    const off = api.onMusicChanged ? api.onMusicChanged(() => { if (live) refresh().catch(() => {}); }) : null;
    return () => { live = false; clearTimeout(t); if (off) off(); playGen.current++; };
  }, []);
  // 제작 요청 칸은 바로 저장(탭을 오가도·다시 켜도 그대로)
  useEffect(() => { if (!ready) return undefined; const t = setTimeout(() => { api.musicDraftSave(draft).catch(() => {}); }, 400); return () => clearTimeout(t); }, [draft, ready]);

  const songs = lib.songs || [];
  const cur = songs.find((s) => s.id === sel) || null;
  const state = eng ? eng.state : '';
  const phase = cur ? MP.phaseOf(cur, state) : '';
  const set = (k, v) => setDraft((d) => { const { from, prevDraft, ...rest } = d; return { ...rest, [k]: v }; });   // 고치면 내 입력(출처 표시를 뗀다)

  async function generate(e) {
    e.preventDefault();
    await act(async () => {
      const { from, prevDraft, ...req } = draft;
      const r = await api.musicCreate({ ...req, parentId: draft.parentId || null });
      setSel(r.id); setAudio({ id: '', url: '' });
      setDraft((d) => ({ ...d, parentId: null }));
      await refresh();
      setMsg('요청했습니다 — 다른 탭으로 가도 생성은 계속되고, 끝나면 음악함에 들어옵니다.');
    });
  }
  async function play(s) {
    const g = ++playGen.current;
    await act(async () => {
      const r = await api.musicPlay({ id: s.id });
      if (g !== playGen.current) return;
      setAudio({ id: s.id, url: 'media://' + encodeURIComponent(r.file) + '?t=' + Date.now() });
    });
  }
  function newVersion(s) {
    setDraft({ ...EMPTY, title: s.title, purpose: s.purpose || '', kind: s.kind, mood: s.mood || '', instruments: s.instruments || '', duration: s.duration, lyrics: s.lyrics || '', seed: '', parentId: s.id });
    setMsg(`「${s.title}」 설정을 왼쪽에 불러왔습니다 — 고칠 곳을 고친 뒤 [생성]을 누르면 v${(Math.max(1, ...songs.filter((x) => (x.root || x.id) === (s.root || s.id)).map((x) => x.version || 1))) + 1} 로 들어갑니다(원곡은 그대로).`);
  }

  const engOk = state === 'ready';
  const engineBar = (
    <div className="mu-top" data-testid="music-top">
      <span className="mu-h">🎵 음악</span>
      <span className="mu-seg mu-sub" role="tablist" aria-label="음악 작업">
        <button type="button" role="tab" aria-selected={sub === 'song'} className={sub === 'song' ? 'on' : 'ghost'} onClick={() => pickSub('song')} data-testid="music-sub-song">곡</button>
        <button type="button" role="tab" aria-selected={sub === 'pl'} className={sub === 'pl' ? 'on' : 'ghost'} onClick={() => pickSub('pl')} data-testid="music-sub-pl">플리</button>
        <button type="button" role="tab" aria-selected={sub === 'sfx'} className={sub === 'sfx' ? 'on' : 'ghost'} onClick={() => pickSub('sfx')} data-testid="music-sub-sfx" title="효과음(문 소리·북소리 같은 짧은 소리) — 이 PC 의 Stable Audio Open">효과음</button>
      </span>
      {sub !== 'sfx' && <>
      <label className="mu-where">생성 위치
        <select value="local" onChange={() => {}} data-testid="music-target">
          <option value="local">이 PC</option>
          <option value="remote" disabled>메인 PC (준비 중)</option>
        </select>
      </label>
      <span className={'mu-eng mu-eng-' + (state || 'unknown')} data-testid="music-engine-state">엔진: {MP.ENGINE_LABEL[state] || '확인 중'}{eng && eng.busy ? ' · 만드는 중' : ''}</span>
      {(state === 'off' || state === 'failed') && <button disabled={busy || !(cfg && cfg.canStart)} title={!cfg || !cfg.canStart ? 'ACE Music 앱을 설치하거나 엔진 폴더(start.ps1)를 먼저 지정하세요' : cfg.launcher === 'desktop' ? `ACE Music 앱을 켭니다(${cfg.desktopExe}) — 앱 창이 뜨고, 모델을 올리는 데 몇 분 걸립니다` : `ACE Music 을 켭니다(${cfg.enginePath}\\start.ps1) — 모델을 올리는 데 몇 분 걸립니다`} onClick={() => act(async () => { await api.musicEngineStart(); await refresh(); })} data-testid="music-engine-start">▶ 엔진 켜기</button>}
      {(state === 'ready' || state === 'cold') && <button className="ghost" disabled={busy || songs.some(MP.isActive)} title="엔진을 끄고 그래픽 메모리를 비웁니다 — 영상 제작(음성·그림) 전에 누르세요. ACE Music 앱으로 켠 엔진도 함께 꺼집니다(앱 창은 따로 닫으세요)." onClick={() => act(async () => { await api.musicEngineStop(); await refresh(); })} data-testid="music-engine-stop">■ 엔진 끄기</button>}
      <button className="ghost" disabled={busy} title={(cfg && cfg.launcher === 'desktop' ? 'ACE Music 앱이 설치돼 있어 [엔진 켜기]는 앱을 켭니다 — 이 폴더(start.ps1)는 앱이 없을 때만 씁니다. ' : '') + (cfg && cfg.enginePath ? 'ACE Music 폴더: ' + cfg.enginePath : 'ACE Music 폴더(start.ps1 이 있는 곳) 고르기')} onClick={() => act(async () => setCfg(await api.musicPickEngine()))}>📁 엔진 폴더</button>
      <button className="ghost" disabled={busy} title="만든 곡 파일(MP3·WAV)이 있는 폴더" onClick={() => act(() => api.musicFolder())}>📂 음악함 폴더</button>
      </>}
      <button className="ghost" title="공식 Codex·Claude 앱에서 대화로 곡을 요청하게 연결하는 방법(복사용 설정 · 연결 확인)" onClick={() => setAiOpen(true)} data-testid="music-ai-open">🤖 AI 연결 설정</button>
      {sub !== 'sfx' && <span className="mu-gpu" title="이 PC 의 그래픽카드(12GB)를 음성·그림과 나눠 씁니다. 음성·그림을 만드는 동안에는 음악 요청을 받지 않고, 음악을 만드는 동안에는 음성·제작이 멈춥니다. 엔진이 켜져 있으면 쉬는 동안에도 그래픽 메모리를 차지하니 영상 제작 전에는 [엔진 끄기]를 누르세요.">⚠ 그래픽카드를 음성·그림과 같이 씁니다</span>}
      {sub !== 'sfx' && <span className="mu-ace">음악 생성: <AceMusicLink /></span>}
    </div>
  );

  const left = (
    <form className="mu-card" onSubmit={generate} data-testid="music-request">
      <h3>제작 요청{draft.parentId ? <small> · 새 버전</small> : null}</h3>
      {draft.from && <p className="mu-from" data-testid="music-draft-from">🤖 <b>{draft.from.label}</b> 가 보낸 요청 · {kst(draft.from.at)}{draft.from.name ? ` (${draft.from.name})` : ''}
        {draft.prevDraft && <button type="button" className="ghost" onClick={() => act(async () => { const d = await api.musicDraftRestore(); setDraft({ ...EMPTY, ...(d || {}) }); })} data-testid="music-draft-restore">↩ 내가 쓰던 칸</button>}</p>}
      <label>제목<input value={draft.title} maxLength={120} placeholder="예: 조선 장터 아침" onChange={(e) => set('title', e.target.value)} /></label>
      <label>용도<input value={draft.purpose} maxLength={200} placeholder="예: 역사 영상 도입부 배경음악" onChange={(e) => set('purpose', e.target.value)} /></label>
      <div className="mu-seg" role="radiogroup" aria-label="종류">
        <button type="button" className={draft.kind === 'bgm' ? 'on' : 'ghost'} aria-pressed={draft.kind === 'bgm'} onClick={() => set('kind', 'bgm')} data-testid="music-kind-bgm">배경음악</button>
        <button type="button" className={draft.kind === 'vocal' ? 'on' : 'ghost'} aria-pressed={draft.kind === 'vocal'} onClick={() => set('kind', 'vocal')} data-testid="music-kind-vocal">보컬곡</button>
      </div>
      <label>분위기<textarea rows={3} maxLength={1000} value={draft.mood} placeholder="예: calm, warm morning, gentle documentary" onChange={(e) => set('mood', e.target.value)} data-testid="music-mood" /></label>
      <label>악기<input value={draft.instruments} maxLength={1000} placeholder="예: gayageum, soft janggu, strings" onChange={(e) => set('instruments', e.target.value)} /></label>
      <label>길이
        <span className="mu-row">
          {DURS.map((d) => <button type="button" key={d} className={Number(draft.duration) === d ? 'on' : 'ghost'} onClick={() => set('duration', d)}>{d < 60 ? d + '초' : (d / 60) + '분'}</button>)}
          <input type="number" min={10} max={600} value={draft.duration} onChange={(e) => set('duration', Number(e.target.value))} data-testid="music-duration" /><span>초</span>
        </span>
      </label>
      {draft.kind === 'vocal' && <label>가사<textarea rows={7} maxLength={12000} value={draft.lyrics} placeholder={'[Verse]\n직접 쓰거나 쓸 권한이 있는 가사\n\n[Chorus]\n…'} onChange={(e) => set('lyrics', e.target.value)} /></label>}
      <label>시드(비우면 무작위)<input type="number" min={0} max={2147483647} value={draft.seed} onChange={(e) => set('seed', e.target.value)} /></label>
      {draft.parentId && <p className="mu-note">원곡은 그대로 두고 새 버전을 만듭니다. <button type="button" className="ghost" onClick={() => set('parentId', null)}>새 곡으로</button></p>}
      <p className="mu-note">실존 가수의 목소리 흉내·남의 곡 베끼기는 하지 않습니다. 만든 곡으로 다른 AI 를 학습시키지 않습니다.</p>
      <button type="submit" className="mu-go" disabled={busy || !engOk} title={engOk ? '이 PC 에서 만듭니다' : '엔진이 준비되면 누를 수 있습니다'} data-testid="music-generate">🎵 생성</button>
    </form>
  );

  const steps = ['engine', 'waiting', 'running', 'download', 'done'];
  const mid = (
    <div className="mu-card" data-testid="music-progress">
      <h3>진행 · 미리듣기</h3>
      {!cur ? <p className="mu-note">오른쪽 음악함에서 곡을 고르세요.</p> : (<>
        <div className="mu-title">{cur.title}{cur.version > 1 ? <small> v{cur.version}</small> : null}</div>
        <ol className="mu-steps" data-testid="music-phase" data-phase={phase}>
          {steps.map((k) => <li key={k} className={k === phase ? 'on' : (steps.indexOf(k) < steps.indexOf(phase) ? 'past' : '')}>{MP.PHASE_LABEL[k]}</li>)}
          {(phase === 'stopped' || phase === 'failed') && <li className="on bad">{MP.PHASE_LABEL[phase]}</li>}
        </ol>
        {phase === 'running' && <p className="mu-note">{cur.stage ? `지금: ${MP.STAGE_LABEL[cur.stage] || cur.stage}` : '엔진이 만드는 중'}{cur.audioSec ? ` · 만든 소리 ${mmss(cur.audioSec)}` : ''} / 목표 {mmss(cur.duration)}</p>}
        {cur.offline && MP.isActive(cur) && <p className="mu-note">엔진에 닿지 않습니다 — 엔진이 켜지면 이어서 확인합니다.</p>}
        {cur.error && <p className="mu-err">{cur.error}</p>}
        {MP.isActive(cur) && phase !== 'download' && <button disabled={busy} onClick={() => act(async () => { await api.musicStop({ id: cur.id }); await refresh(); })} data-testid="music-stop">■ 중지</button>}
        {cur.phase === 'done' && cur.file && (<>
          <button disabled={busy} onClick={() => play(cur)} data-testid="music-play">▶ 재생</button>
          {audio.id === cur.id && audio.url && <audio controls autoPlay src={audio.url} data-testid="music-audio" onError={() => setMsg('파일을 재생하지 못했습니다 — [파일 저장] 뒤 다른 플레이어로 확인하세요.')} />}
        </>)}
        <dl className="mu-meta">
          <dt>종류</dt><dd>{cur.kind === 'vocal' ? '보컬곡' : '배경음악'}{cur.purpose ? ' · ' + cur.purpose : ''}</dd>
          <dt>설명</dt><dd>{cur.caption}</dd>
          <dt>길이</dt><dd>{cur.seconds ? mmss(cur.seconds) : '목표 ' + mmss(cur.duration)}{cur.seed != null && cur.seed !== '' ? ` · 시드 ${cur.seed}` : ''}</dd>
          <dt>요청</dt><dd>{kst(cur.createdAt)}{cur.doneAt ? ` → ${kst(cur.doneAt)}` : ''}</dd>
          <dt>출처</dt><dd data-testid="music-source">{cur.sourceLabel || '직접 입력'}{cur.sourceName ? ` (${cur.sourceName})` : ''}</dd>
        </dl>
        <button className="ghost" disabled={busy} onClick={() => newVersion(cur)} data-testid="music-new-version">↻ 이 설정으로 새 버전</button>
        <p className="mu-ace-small">이 곡은 <AceMusicLink /> V1 Flash 로 만들었습니다.</p>
      </>)}
    </div>
  );

  const right = (
    <div className="mu-card" data-testid="music-library">
      <h3>내 음악함 <small>{songs.length}곡</small></h3>
      <div className="mu-list">
        {songs.map((s) => {
          const ph = MP.phaseOf(s, state);
          return (
            <div key={s.id} className={'mu-song' + (s.id === sel ? ' sel' : '')} onClick={() => setSel(s.id)} data-testid="music-song">
              <div className="mu-song-t">{s.title}{s.version > 1 ? <small> v{s.version}</small> : null}{s.source && s.source !== 'manual' ? <span className={'mu-src mu-src-' + s.source} data-testid="music-song-src">{s.sourceLabel}</span> : null}</div>
              <div className="mu-song-m">{s.seconds ? mmss(s.seconds) : mmss(s.duration)} · {kst(s.createdAt)} · <b className={'ph-' + ph}>{MP.PHASE_LABEL[ph]}</b></div>
              {s.phase === 'done' && s.file && <span className="mu-song-b">
                <button className="ghost" disabled={busy} onClick={(e) => { e.stopPropagation(); setSel(s.id); play(s); }}>▶</button>
                <button className="ghost" disabled={busy} title="MP3 로 저장" onClick={(e) => { e.stopPropagation(); act(async () => { const r = await api.musicSave({ id: s.id, format: 'mp3' }); if (r && r.file) setMsg('저장했습니다: ' + r.file); }); }} data-testid="music-save-mp3">💾 MP3</button>
                <button className="ghost" disabled={busy} title="WAV 로 저장(엔진이 켜져 있어야 처음 한 번 받습니다)" onClick={(e) => { e.stopPropagation(); act(async () => { const r = await api.musicSave({ id: s.id, format: 'wav' }); if (r && r.file) setMsg('저장했습니다: ' + r.file); }); }}>💾 WAV</button>
              </span>}
            </div>
          );
        })}
        {!songs.length && <p className="mu-note">아직 만든 곡이 없습니다.</p>}
      </div>
    </div>
  );

  const logs = (lib.log || []).slice(-3).reverse();
  return (
    <section className="music-view" data-testid="music-view">
      {engineBar}
      {aiOpen && <MusicAiConnect onClose={() => setAiOpen(false)} />}
      {msg && <p className="mu-msg" role="status">{msg}</p>}
      {sub === 'pl'
        ? <PlaylistView engineState={state} busy={busy} act={act} setMsg={setMsg} play={play} audio={audio} openAi={() => setAiOpen(true)} />
        : sub === 'sfx' ? <SfxView busy={busy} act={act} setMsg={setMsg} />
        : <div className="mu-cols">{left}{mid}{right}</div>}
      <footer className="mu-log" data-testid="music-log">
        <span className="mu-ace-small">음악 생성 모델: <AceMusicLink>ACE Music</AceMusicLink> V1 Flash (ACE Music v1 Flash Community License · <a href="#" onClick={(e) => { e.preventDefault(); api.musicLink('license'); }}>라이선스</a>) · 효과음: Stable Audio Open 1.0 — <SfxAttribution /></span>
        <span className="mu-log-h">기록</span>
        {logs.length ? logs.map((l, i) => <span key={i}>{kst(l.at)} {l.text}</span>) : <span>아직 기록이 없습니다.</span>}
      </footer>
    </section>
  );
}
