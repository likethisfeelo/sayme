'use client';

import { useState } from 'react';
import Link from 'next/link';
import { diaryApi } from '@/lib/api/diary';
import { fmtDateTime, fmtYmd, isoToLocalInput } from '@/lib/diary';
import { ErrorBox } from '@/app/components/diary/DiaryShell';

function SlotPicker({ consult, program, initial, initialNote, busy, onSave, onCancel }) {
  const { from, to } = program.consultHours;
  const hours = Array.from({ length: to - from + 1 }, (_, i) => String(from + i).padStart(2, '0'));
  const toRow = (iso) => { const l = isoToLocalInput(iso); return { date: l.slice(0, 10), hour: l.slice(11, 13) }; };
  const [rows, setRows] = useState(initial.length ? initial.map(toRow) : [{ date: '', hour: '' }]);
  const [note, setNote] = useState(initialNote || '');
  const update = (i, patch) => setRows((prev) => prev.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const valid = rows.length > 0 && rows.every((r) => r.date && r.hour !== '');
  const keys = rows.map((r) => `${r.date}T${r.hour}`);
  const unique = new Set(keys).size === keys.length;

  return (
    <div style={{ marginTop: 10 }}>
      <p className="dy-muted" style={{ margin: '0 0 8px' }}>
        가능한 시간을 편하게 여러 개 골라 주세요. ({fmtYmd(consult.start)} ~ {fmtYmd(consult.end)}, 정각 기준 · 한국 시간)
      </p>
      <div style={{ display: 'grid', gap: 8 }}>
        {rows.map((r, i) => (
          <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 96px 34px', gap: 8 }}>
            <input className="dy-input" type="date" min={consult.start} max={consult.end} value={r.date} onChange={(e) => update(i, { date: e.target.value })} aria-label={`${i + 1}번째 날짜`} />
            <select className="dy-input" value={r.hour} onChange={(e) => update(i, { hour: e.target.value })} aria-label={`${i + 1}번째 시각`}>
              <option value="">시각</option>
              {hours.map((h) => <option key={h} value={h}>{h}:00</option>)}
            </select>
            <button type="button" className="dy-btn ghost small" style={{ padding: 0 }} disabled={rows.length === 1} onClick={() => setRows((p) => p.filter((_, j) => j !== i))} aria-label="삭제">✕</button>
          </div>
        ))}
      </div>
      {!unique && <p className="dy-faint" style={{ color: 'var(--seal)' }}>같은 시간이 겹쳐 있어요.</p>}
      <div className="dy-row" style={{ marginTop: 8 }}>
        {rows.length < program.maxConsultSlots && <button type="button" className="dy-btn small" onClick={() => setRows((p) => [...p, { date: '', hour: '' }])}>시간 추가</button>}
      </div>
      <label style={{ display: 'block', marginTop: 10 }}>
        <span className="dy-label">남기실 말씀 (선택)</span>
        <input className="dy-input" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="예: 저녁 시간이 편해요" />
      </label>
      <div className="dy-row" style={{ marginTop: 12 }}>
        <button type="button" className="dy-btn primary" disabled={!valid || !unique || busy} onClick={() => onSave(rows.map((r) => `${r.date}T${r.hour}:00:00+09:00`), note.trim())}>{busy ? '저장 중…' : '이 시간들로 알리기'}</button>
        <button type="button" className="dy-btn ghost" onClick={onCancel}>닫기</button>
      </div>
    </div>
  );
}

/** 상담 3회 안내 + 가능한 날짜·시간 제출 */
export default function ConsultCard({ me, onSaved }) {
  const { program } = me;
  const [openId, setOpenId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const save = async (consultId, slots, note) => {
    setBusy(true);
    setError('');
    try {
      await diaryApi.saveConsult(consultId, slots, note);
      setOpenId(null);
      await onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section id="consult" className="dy-card dy-rise">
      <h2 className="dy-h2">상담 일정</h2>
      <p className="dy-muted" style={{ margin: '0 0 6px' }}>추천 상담 일정을 보시고, <b>가능한 날짜와 시간</b>을 알려 주세요.</p>
      {error && <ErrorBox>{error}</ErrorBox>}
      {program.consults.map((c) => {
        const mine = me.consults?.[c.id];
        const closed = me.today > c.end;
        const dates = c.start === c.end ? fmtYmd(c.start) : `${fmtYmd(c.start)} ~ ${fmtYmd(c.end)}`;
        return (
          <div key={c.id} className="dy-slot" style={{ display: 'block' }}>
            <div className="dy-row" style={{ justifyContent: 'space-between' }}>
              <div>
                <b>{c.label}</b> <span className="dy-faint">{c.id === 'c3' ? `${fmtYmd(c.start)} 이후` : dates}{c.minutes ? ` · ${c.minutes}분 1:1` : ''}</span>
              </div>
              {mine?.confirmed ? <span className="dy-chip ok">✓ 확정 {fmtDateTime(mine.confirmed)}</span>
                : mine ? <span className="dy-chip gold">가능 시간 {mine.slots.length}개 전달</span>
                : closed ? <span className="dy-chip">기간 종료</span>
                : <span className="dy-chip seal">시간 알려주세요</span>}
            </div>
            {mine && !mine.confirmed && (
              <div className="dy-faint" style={{ marginTop: 4 }}>{mine.slots.map(fmtDateTime).join(' · ')} — 확정되면 여기에 표시돼요.</div>
            )}
            {openId === c.id ? (
              <SlotPicker consult={c} program={program} initial={mine?.slots || []} initialNote={mine?.note} busy={busy} onSave={(s, n) => save(c.id, s, n)} onCancel={() => setOpenId(null)} />
            ) : (
              <div className="dy-row" style={{ marginTop: 8 }}>
                {!closed && <button type="button" className="dy-btn small" onClick={() => setOpenId(c.id)}>{mine ? '가능 시간 바꾸기' : '가능한 시간 알려주기'}</button>}
                {c.id === 'c3' && <Link className="dy-btn small ghost" href="/diary/service/" style={{ textDecoration: 'none' }}>서비스 소개서 보기 →</Link>}
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}
