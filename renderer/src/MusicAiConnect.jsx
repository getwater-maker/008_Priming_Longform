// 🎵 [AI 연결 설정] 창(v1.0.84 · 음악 탭 3단계) — 공식 Codex·Claude 앱에 음악 MCP(priming-music)를 붙이는 방법
//   값·설정 문법은 main → core/music-ai-connect 한 곳(공식 문서 근거는 그 파일 머리) · 이 창은 보여 주고 복사만 한다.
//   ⛔ 남의 설정 파일을 앱이 고치지 않는다(복사해서 붙이는 것은 사람) · ⛔ 로그인·토큰을 묻지 않는다(계정은 공식 앱이 맡는다)
import React, { useEffect, useState } from 'react';

const api = window.api;
const kst = (iso) => { if (!iso) return ''; try { return new Date(iso).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }); } catch { return ''; } };
const SRC = { claude: 'Claude', codex: 'Codex', other: '다른 AI' };

function Block({ title, text, testid }) {
  const [done, setDone] = useState(false);
  return (
    <div className="mai-block">
      <div className="mai-bh"><b>{title}</b><button type="button" className="ghost" data-testid={testid} onClick={async () => { await api.musicAiCopy(text); setDone(true); setTimeout(() => setDone(false), 1500); }}>{done ? '✓ 복사함' : '📋 복사'}</button></div>
      <pre>{text}</pre>
    </div>
  );
}
function Check({ c, label }) {
  if (!c) return null;
  return <span className={'mai-ck ' + (c.configured ? 'ok' : 'no')}>{label}: {c.configured ? '✅ 설정 파일에 있음' : c.installed ? '설정 안 됨' : '설치 안 보임'}</span>;
}

export default function MusicAiConnect({ onClose }) {
  const [info, setInfo] = useState(null);
  const [err, setErr] = useState('');
  const load = () => api.musicAiConnect().then(setInfo).catch((e) => setErr(String(e && e.message || e)));
  useEffect(() => { load(); }, []);
  const seen = info ? Object.entries(info.seen || {}).sort((a, b) => String(b[1].at).localeCompare(String(a[1].at))) : [];
  return (
    <div className="modal-bg show" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} data-testid="music-ai-modal">
      <div className="modal-card wide mai">
        <h3>🤖 AI 연결 설정 — 대화로 곡 요청하기</h3>
        <p className="mu-note">공식 <b>Codex</b> 앱이나 <b>Claude</b> 앱(각자 본인 구독)에서 대화로 곡을 요청하면, 이 PC 의 음악 엔진이 만들어 이 음악 탭에 <b>출처와 함께</b> 들어옵니다. 계정·구독은 그 공식 앱이 관리하고, 이 앱은 로그인 정보를 받지 않습니다. 유료 음악 API 는 쓰지 않습니다.</p>
        {err && <p className="mu-err">{err}</p>}
        {!info ? <p className="mu-note">불러오는 중…</p> : (<>
          <div className="mai-state" data-testid="music-ai-state">
            <span className={'mai-ck ' + (info.pipeOpen ? 'ok' : 'no')}>앱 연결 통로: {info.pipeOpen ? '✅ 열림' : '닫힘(로그인 필요 또는 시험 실행)'}</span>
            <Check c={info.checks && info.checks.codex} label="Codex" />
            <Check c={info.checks && info.checks.claudeCode} label="Claude Code" />
            <Check c={info.checks && info.checks.claudeDesktop} label="Claude 데스크톱" />
            <button type="button" className="ghost" onClick={load} data-testid="music-ai-recheck">↻ 다시 확인</button>
          </div>
          <div className="mai-seen" data-testid="music-ai-seen">
            <b>마지막 연결</b>{seen.length ? seen.map(([name, v]) => <span key={name}>{SRC[v.source] || v.source} ({name}) · {kst(v.at)}</span>) : <span>아직 없음 — 설정을 붙인 뒤 대화창에서 「priming-music 음악 엔진 상태 알려줘」라고 하면 여기에 찍힙니다.</span>}
          </div>
          <h4>① Codex (앱·CLI 공용 — <code>%USERPROFILE%\.codex\config.toml</code>)</h4>
          <p className="mu-note">config.toml 맨 아래에 붙여 넣고 Codex 를 다시 켭니다. (CLI 라면 <code>codex mcp list</code> 로 확인)</p>
          <Block title="config.toml 에 붙일 내용" text={info.codexToml} testid="music-ai-copy-codex" />
          <h4>② Claude Code (터미널)</h4>
          <p className="mu-note">PowerShell 에 한 번 실행합니다(모든 폴더에서 쓰게 <code>--scope user</code>). 확인: <code>claude mcp get priming-music</code></p>
          <Block title="명령" text={info.claudeCmd} testid="music-ai-copy-claude" />
          <h4>③ Claude 데스크톱 앱</h4>
          <p className="mu-note">설정 → 개발자 → 설정 편집(<code>%APPDATA%\Claude\claude_desktop_config.json</code>)의 <code>mcpServers</code> 안에 넣고 Claude 앱을 완전히 껐다 켭니다. 이미 다른 서버가 있으면 <code>priming-music</code> 칸만 옮겨 넣습니다.</p>
          <Block title="claude_desktop_config.json" text={info.desktopJson} testid="music-ai-copy-desktop" />
          <p className="mu-note">쓸 때: 이 앱을 켜 두고 🎵 음악 탭에서 [▶ 엔진 켜기] → 대화창에서 「30초짜리 잔잔한 배경음악 만들어 줘」. 긴 생성 동안 대화가 붙잡히지 않고, 끝나면 이 탭에 들어옵니다. 실존 가수 목소리 흉내·남의 곡 베끼기·커버는 하지 않습니다.</p>
        </>)}
        <div className="mai-foot"><button type="button" onClick={onClose} data-testid="music-ai-close">닫기</button></div>
      </div>
    </div>
  );
}
