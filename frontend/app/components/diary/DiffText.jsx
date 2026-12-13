'use client';

import { useMemo } from 'react';
import { diffWords, tidyDiff } from '@/lib/diary';

/**
 * before(기준 본문) 대비 after(현재 본문)에서 추가·변경된 부분을 표시
 * showDeleted 가 true 이면 지워진 부분도 취소선으로 표시
 */
export default function DiffText({ before, after, showDeleted = false }) {
  const segments = useMemo(() => (before == null ? null : tidyDiff(diffWords(before, after))), [before, after]);
  if (!segments) return <div className="dy-body">{after}</div>;
  return (
    <div className="dy-body">
      {segments.map((s, i) => {
        if (s.type === 'add') return <mark key={i} className="dy-add">{s.text}</mark>;
        if (s.type === 'del') return showDeleted ? <del key={i} className="dy-del">{s.text}</del> : null;
        return <span key={i}>{s.text}</span>;
      })}
    </div>
  );
}
