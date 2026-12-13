'use client';

import { useState } from 'react';
import { isoToLocalInput, slotToIso, fmtYmd } from '@/lib/diary';

/**
 * 한 단계(phase)에서 일기를 쓸 날짜·시간 미리 정하기 (KST)
 */
export default function SlotEditor({ phase, initial = [], onSave, busy = false, submitLabel = '이 일정으로 정하기' }) {
  const [values, setValues] = useState(() => Array.from({ length: phase.required }, (_, i) => isoToLocalInput(initial[i])));
  const min = `${phase.start}T00:00`;
  const max = `${phase.end}T23:59`;
  const filled = values.every(Boolean);
  const unique = new Set(values).size === values.length;

  return (
    <div>
      <p className="dy-muted" style={{ margin: '0 0 10px' }}>
        {phase.label}({fmtYmd(phase.start)} ~ {fmtYmd(phase.end)}) 동안 일기를 쓸 <b>{phase.required}번</b>의 날짜와 시간을 정해 주세요. 한국 시간 기준이고, 나중에 바꿀 수 있어요.
      </p>
      <div style={{ display: 'grid', gap: 8 }}>
        {values.map((v, i) => (
          <label key={i}>
            <span className="dy-label">{i + 1}번째 일기</span>
            <input
              className="dy-input"
              type="datetime-local"
              min={min}
              max={max}
              value={v}
              onChange={(e) => setValues((prev) => prev.map((x, j) => (j === i ? e.target.value : x)))}
            />
          </label>
        ))}
      </div>
      {!unique && <p className="dy-faint" style={{ color: 'var(--seal)' }}>서로 다른 시간으로 정해 주세요.</p>}
      <div className="dy-row" style={{ marginTop: 12 }}>
        <button type="button" className="dy-btn primary" disabled={!filled || !unique || busy} onClick={() => onSave(values.map(slotToIso))}>
          {busy ? '저장 중…' : submitLabel}
        </button>
      </div>
    </div>
  );
}
