'use client';

import { useState } from 'react';
import { isoToLocalInput, fmtYmd } from '@/lib/diary';

const HOURS = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, '0'));

/**
 * 한 단계(phase)에서 일기를 쓸 날짜·시간 미리 정하기 (KST)
 */
export default function SlotEditor({ phase, initial = [], onSave, busy = false, submitLabel = '저장' }) {
  // 정각만 선택 가능: 날짜 + 시(hour) 를 따로 고름
  const [values, setValues] = useState(() => Array.from({ length: phase.required }, (_, i) => {
    const local = isoToLocalInput(initial[i]); // 'YYYY-MM-DDTHH:mm' (KST)
    return { date: local.slice(0, 10), hour: local ? local.slice(11, 13) : '' };
  }));
  const filled = values.every((v) => v.date && v.hour !== '');
  const keys = values.map((v) => `${v.date}T${v.hour}`);
  const unique = new Set(keys).size === keys.length;
  const update = (i, patch) => setValues((prev) => prev.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  return (
    <div>
      <p className="dy-muted" style={{ margin: '0 0 10px' }}>
        {fmtYmd(phase.start)} ~ {fmtYmd(phase.end)} 중 {phase.required}번, 정각 기준(한국 시간)으로 정해 주세요. 나중에 바꿀 수 있어요.
      </p>
      <div style={{ display: 'grid', gap: 8 }}>
        {values.map((v, i) => (
          <label key={i}>
            <span className="dy-label">{i + 1}번째</span>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px', gap: 8 }}>
              <input className="dy-input" type="date" min={phase.start} max={phase.end} value={v.date} onChange={(e) => update(i, { date: e.target.value })} aria-label={`${i + 1}번째 날짜`} />
              <select className="dy-input" value={v.hour} onChange={(e) => update(i, { hour: e.target.value })} aria-label={`${i + 1}번째 시각`}>
                <option value="">시각</option>
                {HOURS.map((h) => <option key={h} value={h}>{h}:00</option>)}
              </select>
            </div>
          </label>
        ))}
      </div>
      {!unique && <p className="dy-faint" style={{ color: 'var(--seal)' }}>서로 다른 시간으로 정해 주세요.</p>}
      <div className="dy-row" style={{ marginTop: 12 }}>
        <button type="button" className="dy-btn primary" disabled={!filled || !unique || busy} onClick={() => onSave(values.map((v) => `${v.date}T${v.hour}:00:00+09:00`))}>
          {busy ? '저장 중…' : submitLabel}
        </button>
      </div>
    </div>
  );
}
