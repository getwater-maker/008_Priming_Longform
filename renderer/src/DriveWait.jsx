import React, { useEffect, useState } from 'react';

// 💽 저장 드라이브(G:)가 안 보여 기다리는 중 · 📦 이 PC 에 보관해 둔 MP4 (v1.0.99)
//   값은 main 의 'drive-wait' 그대로(core/drive-watch · core/mp4-store) — 여기선 표시만. 기다리는 것도 보관한 것도 없으면 아무것도 그리지 않는다.
const mins = (ms) => { const m = Math.floor(ms / 60000); return m < 1 ? '1분 미만' : m < 60 ? `${m}분째` : `${Math.floor(m / 60)}시간 ${m % 60}분째`; };

export default function DriveWait({ api }) {
  const [st, setSt] = useState(null);
  const [, tick] = useState(0);
  useEffect(() => {
    if (api.onDriveWait) api.onDriveWait((d) => setSt(d));
    if (api.driveState) api.driveState().then((d) => { if (d && Array.isArray(d.waits)) setSt(d); }).catch(() => {});
  }, []);
  const waits = (st && st.waits) || [], kept = (st && st.kept) || 0;
  useEffect(() => {
    if (!waits.length) return undefined;
    const t = setInterval(() => tick((x) => x + 1), 20000);
    return () => clearInterval(t);
  }, [waits.length]);
  if (!waits.length && !kept) return null;
  return (
    <div className="drive-wait" data-testid="drive-wait" title={waits.map((w) => w.dir).join('\n')}>
      {waits.map((w) => (
        <div key={w.dir}>💽 <b>{String(w.dir).slice(0, 2)} 드라이브가 안 보여 기다리는 중</b> · {mins(Date.now() - w.since)} — 돌아오면 저절로 이어 갑니다</div>
      ))}
      {kept > 0 && <div>📦 다 구운 MP4 {kept}개를 이 PC 에 보관 중 — 저장할 수 있게 되면 옮깁니다</div>}
    </div>
  );
}
