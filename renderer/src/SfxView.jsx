// 🔊 효과음 화면(v1.0.88 · 로이 2026-12-17 · 음악 탭 [효과음]) — 요청 | 진행·미리듣기 | 효과음 목록
//   저장·엔진 = main(core/sfx-service · 이 PC 의 공용 Stable Audio Open · 포트 23766) — 단계 이름은 main 이 준 phaseLabel 만 쓴다
//   🔴 라이선스(Stability AI Community License): 이 화면에 「Powered by Stability AI」를 늘 보인다(SfxAttribution)
//   🤖 공식 Claude·Codex 앱이 MCP(music_sfx)로 보낸 요청도 같은 목록에 출처와 함께 보인다
import React, { useEffect, useRef, useState } from 'react';

const api = window.api;
const ENGINE_LABEL = { off: '꺼짐(만들 때 켭니다)', starting: '켜는 중', unloaded: '켜짐(모델은 첫 요청 때 올림)', loading: '모델 올리는 중', ready: '준비됨', busy: '만드는 중' };
const SECS = [1, 3, 5, 10];
const EMPTY = { prompt: '', seconds: 3, variants: 1, seed: '', name: '' };
const kst = (iso) => { if (!iso) return ''; try { return new Date(iso).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }); } catch { return ''; } };
const DRAFT_KEY = 'pm-sfx-draft';

export function SfxAttribution() {
  return <a href="https://stability.ai/community-license" data-testid="sfx-attribution" onClick={(e) => { e.preventDefault(); api.sfxLink(); }}>Powered by Stability AI</a>;
}

export default function SfxView({ busy, act, setMsg }) {
  const [draft, setDraft] = useState(() => { try { return { ...EMPTY, ...(JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null') || {}) }; } catch { return EMPTY; } });
  const [eng, setEng] = useState(null);
  const [lib, setLib] = useState({ items: [], log: [] });
  const [sel, setSel] = useState('');
  const [audio, setAudio] = useState({ key: '', url: '' });
  const playGen = useRef(0);
  const seen = useRef(null);

  async function refresh() {
    const [s, l] = await Promise.all([api.sfxStatus(), api.sfxList()]);
    setEng(s); setLib(l || { items: [], log: [] });
    // 🤖 AI 가 보낸 새 요청이 들어오면 그걸 고른다
    const ids = ((l && l.items) || []).map((x) => x.id);
    if (seen.current === null) seen.current = new Set(ids);
    else { const fresh = ((l && l.items) || []).find((x) => !seen.current.has(x.id) && x.source !== 'manual'); ids.forEach((i) => seen.current.add(i)); if (fresh) setSel(fresh.id); }
    return l;
  }
  useEffect(() => {
    let live = true, t = null;
    const loop = async () => { try { if (live) await refresh(); } catch (e) { if (live) setMsg(String(e.message || e)); } if (live) t = setTimeout(loop, 3000); };
    loop();
    const off = api.onMusicChanged ? api.onMusicChanged(() => { if (live) refresh().catch(() => {}); }) : null;
    return () => { live = false; clearTimeout(t); if (off) off(); playGen.current++; };
  }, []);
  useEffect(() => { try { localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch (_) {} }, [draft]);

  const items = lib.items || [];
  const cur = items.find((x) => x.id === sel) || null;
  const state = eng ? eng.state : '';
  const set = (k, v) => setDraft((d) => ({ ...d, [k]: v }));
  const hangul = /[가-힣ㄱ-ㅎㅏ-ㅣ]/.test(draft.prompt);

  async function make(e) {
    e.preventDefault();
    await act(async () => {
      const r = await api.sfxCreate({ prompt: draft.prompt, seconds: Number(draft.seconds), variants: Number(draft.variants), seed: draft.seed, name: draft.name });
      setSel(r.id); setAudio({ key: '', url: '' });
      await refresh();
      setMsg(state === 'off' ? '효과음 엔진을 켜고 보냅니다 — 1개에 약 30초(처음엔 모델을 올리느라 더 걸립니다).' : '요청했습니다 — 1개에 약 30초 걸립니다. 다른 탭으로 가도 계속됩니다.');
    });
  }
  async function play(it, k) {
    const g = ++playGen.current;
    await act(async () => {
      const r = await api.sfxPlay({ id: it.id, k });
      if (g !== playGen.current) return;
      setAudio({ key: it.id + ':' + k, url: 'media://' + encodeURIComponent(r.file) + '?t=' + Date.now() });
    });
  }

  const left = (
    <form className="mu-card" onSubmit={make} data-testid="sfx-request">
      <h3>효과음 요청</h3>
      <label>효과음 설명(영어)<textarea rows={4} maxLength={500} value={draft.prompt} placeholder="예: a single wooden door creak, slow, realistic foley recording" onChange={(e) => set('prompt', e.target.value)} data-testid="sfx-prompt" /></label>
      {hangul && <p className="mu-err" data-testid="sfx-hangul">영어로 적어 주세요 — 이 엔진은 영어만 알아듣습니다(한국어로 말하고 싶으면 🤖 Claude 에게 「문 삐걱 소리 만들어 줘」처럼 부탁하면 영어로 바꿔 보냅니다).</p>}
      <p className="mu-note">요령: 무엇이 · 몇 번 · 어떤 공간에서(single · one strike · room reverb · field recording). 음악·노래·말소리는 잘 안 나옵니다.</p>
      <label>이름(선택 · 목록·파일 이름)<input value={draft.name} maxLength={40} placeholder="예: 문_삐걱" onChange={(e) => set('name', e.target.value)} data-testid="sfx-name" /></label>
      <label>길이
        <span className="mu-row">
          {SECS.map((d) => <button type="button" key={d} className={Number(draft.seconds) === d ? 'on' : 'ghost'} onClick={() => set('seconds', d)}>{d}초</button>)}
          <input type="number" min={0.5} max={47} step={0.5} value={draft.seconds} onChange={(e) => set('seconds', e.target.value)} data-testid="sfx-seconds" /><span>초(0.5~47)</span>
        </span>
      </label>
      <label>변형 개수(고를 때 여러 개)
        <span className="mu-row" role="radiogroup" aria-label="변형 개수">
          {[1, 2, 3, 4].map((v) => <button type="button" key={v} className={Number(draft.variants) === v ? 'on' : 'ghost'} aria-pressed={Number(draft.variants) === v} onClick={() => set('variants', v)} data-testid={'sfx-var-' + v}>{v}개</button>)}
        </span>
      </label>
      <label>시드(비우면 무작위)<input type="number" min={0} max={2147483647} value={draft.seed} onChange={(e) => set('seed', e.target.value)} /></label>
      <p className="mu-note">1개에 약 30초 · 그래픽 메모리 약 3GB(음악 엔진과 나눠 씁니다).</p>
      <button type="submit" className="mu-go" disabled={busy || !draft.prompt.trim() || hangul} data-testid="sfx-generate">🔊 효과음 만들기</button>
    </form>
  );

  const mid = (
    <div className="mu-card" data-testid="sfx-progress">
      <h3>진행 · 미리듣기</h3>
      {!cur ? <p className="mu-note">오른쪽 목록에서 효과음을 고르세요.</p> : (<>
        <div className="mu-title">{cur.title}</div>
        <p className="mu-note" data-testid="sfx-phase" data-phase={cur.phaseView}><b>{cur.phaseLabel}</b>{cur.position && cur.phaseView === 'queued' ? ` · ${cur.position}번째` : ''}{cur.wait ? ` · ${cur.wait}` : ''}{cur.offline && cur.phase !== 'done' && !cur.wait ? ' · 엔진에 닿지 않습니다(켜지면 이어서 보냅니다)' : ''}</p>
        {cur.progress != null && ['queued', 'running', 'canceling'].includes(cur.phaseView) && (
          <div className="sfx-prog" data-testid="sfx-progress-bar" data-pct={Math.round(cur.progress * 100)} title="엔진이 알려 준 진행률(변형 전체 합산)">
            <i style={{ width: Math.round(cur.progress * 100) + '%' }} /><span>{Math.round(cur.progress * 100)}%</span>
          </div>)}
        {cur.error && <p className="mu-err" data-testid="sfx-error">{cur.error}</p>}
        {cur.phaseView === 'stopped' && <p className="mu-note" data-testid="sfx-stopped">멈췄습니다{(cur.files || []).length ? ` — 그때까지 만든 ${cur.files.length}개는 남겼습니다` : ''}.</p>}
        {['pending', 'starting', 'queued', 'running'].includes(cur.phaseView) && <button disabled={busy} title="효과음 만들기를 멈춥니다(대기 중이면 바로 · 만드는 중이면 다음 단계에서)" onClick={() => act(async () => { await api.sfxStop({ id: cur.id }); await refresh(); })} data-testid="sfx-stop">■ 멈추기</button>}
        {(cur.phaseView === 'failed' || cur.phaseView === 'stopped') && <button disabled={busy} onClick={() => act(async () => { await api.sfxRetry({ id: cur.id }); await refresh(); })} data-testid="sfx-retry">↻ {cur.phaseView === 'stopped' ? '다시 만들기' : '다시 시도'}</button>}
        {(cur.phaseView === 'done' || cur.phaseView === 'stopped') && (cur.files || []).map((f, k) => (
          <div key={k} className="sfx-var" data-testid="sfx-variant">
            <span>#{k + 1}{f.seed != null ? ` · 시드 ${f.seed}` : ''}</span>
            <button disabled={busy} onClick={() => play(cur, k)} data-testid="sfx-play">▶ 재생</button>
            <button className="ghost" disabled={busy} title="WAV 로 저장" onClick={() => act(async () => { const r = await api.sfxSave({ id: cur.id, k }); if (r && r.file) setMsg('저장했습니다: ' + r.file); })} data-testid="sfx-save">💾 WAV</button>
            {audio.key === cur.id + ':' + k && audio.url && <audio controls autoPlay src={audio.url} data-testid="sfx-audio" onError={() => setMsg('파일을 재생하지 못했습니다 — [WAV] 저장 뒤 다른 플레이어로 확인하세요.')} />}
          </div>
        ))}
        <dl className="mu-meta">
          <dt>설명</dt><dd>{cur.prompt}</dd>
          <dt>길이</dt><dd>{cur.seconds}초 × {cur.variants}개{cur.seed != null && cur.seed !== '' ? ` · 시드 ${cur.seed}` : ''}</dd>
          <dt>요청</dt><dd>{kst(cur.createdAt)}{cur.doneAt ? ` → ${kst(cur.doneAt)}` : ''}{cur.attempt > 1 ? ` · ${cur.attempt}번째 시도` : ''}</dd>
          <dt>출처</dt><dd data-testid="sfx-source">{cur.sourceLabel || '직접 입력'}{cur.sourceName ? ` (${cur.sourceName})` : ''}</dd>
          <dt>모델</dt><dd>{lib.model || 'Stable Audio Open 1.0'}</dd>
        </dl>
        <button className="ghost" disabled={busy} onClick={() => { setDraft({ prompt: cur.prompt, seconds: cur.seconds, variants: cur.variants, seed: '', name: cur.title === cur.prompt.slice(0, 40) ? '' : cur.title }); setMsg('이 설정을 왼쪽에 불러왔습니다 — 고친 뒤 [효과음 만들기].'); }} data-testid="sfx-reuse">↻ 이 설정으로 다시</button>
        <p className="mu-ace-small">이 소리는 Stable Audio Open 1.0 으로 만들었습니다 · <SfxAttribution /></p>
      </>)}
    </div>
  );

  const right = (
    <div className="mu-card" data-testid="sfx-library">
      <h3>효과음 목록 <small>{items.length}건</small></h3>
      <div className="mu-list">
        {items.map((it) => (
          <div key={it.id} className={'mu-song' + (it.id === sel ? ' sel' : '')} onClick={() => setSel(it.id)} data-testid="sfx-item">
            <div className="mu-song-t">{it.title}{it.source && it.source !== 'manual' ? <span className={'mu-src mu-src-' + it.source} data-testid="sfx-item-src">{it.sourceLabel}</span> : null}</div>
            <div className="mu-song-m">{it.seconds}초 × {it.variants} · {kst(it.createdAt)} · <b className={'ph-' + (it.phaseView === 'stopped' ? 'sfx-stopped' : it.phaseView)} data-testid="sfx-item-phase">{it.phaseLabel}{it.progress != null && it.phaseView === 'running' ? ` ${Math.round(it.progress * 100)}%` : ''}</b></div>
          </div>
        ))}
        {!items.length && <p className="mu-note">아직 만든 효과음이 없습니다.</p>}
      </div>
    </div>
  );

  return (<>
    <div className="mu-top sfx-top" data-testid="sfx-top">
      <span className={'mu-eng mu-eng-' + ({ ready: 'ready', busy: 'ready', unloaded: 'cold', loading: 'warming', starting: 'starting', off: 'off' }[state] || 'unknown')} data-testid="sfx-engine-state">효과음 엔진: {ENGINE_LABEL[state] || '확인 중'}{eng && eng.queue ? ` · 대기 ${eng.queue}` : ''}</span>
      {state === 'off' && <button disabled={busy || !(eng && eng.hasStart)} title={eng && eng.hasStart ? `공용 효과음 엔진을 켭니다(${eng.enginePath}\\start.ps1)` : '효과음 엔진 폴더가 없습니다'} onClick={() => act(async () => { await api.sfxEngineStart(); await refresh(); })} data-testid="sfx-engine-start">▶ 효과음 엔진 켜기</button>}
      <button className="ghost" disabled={busy} title="만든 효과음 WAV 가 있는 폴더(출처 .json 이 옆에 있습니다)" onClick={() => act(() => api.sfxFolder())}>📂 효과음 폴더</button>
      <span className="mu-gpu" title="효과음 엔진은 쓰지 않으면 5분 뒤 모델을 내려 그래픽 메모리를 비웁니다. 음악을 만드는 중이면 메모리가 모자라 실패할 수 있습니다 — 그때는 잠시 뒤 [다시 시도].">⚠ 그래픽카드를 음악·음성과 같이 씁니다</span>
      <span className="mu-ace" data-testid="sfx-powered">효과음 생성: Stable Audio Open · <SfxAttribution /></span>
    </div>
    <div className="mu-cols">{left}{mid}{right}</div>
  </>);
}
