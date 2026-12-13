'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import DiaryShell, { Loading, ErrorBox } from '@/app/components/diary/DiaryShell';
import { NotApprovedNotice } from '@/app/components/diary/useDiaryMe';
import { diaryApi } from '@/lib/api/diary';
import { fmtDateTime } from '@/lib/diary';

/** /diary/feed : 다른 참여자들이 제출한 일기 (관리자가 숨긴 일기 제외) */
export default function DiaryFeedPage() {
  const router = useRouter();
  const [entries, setEntries] = useState(null);
  const [error, setError] = useState('');
  const [notApproved, setNotApproved] = useState(false);

  useEffect(() => {
    diaryApi.feed().then((d) => setEntries(d.entries)).catch((err) => {
      if (err.status === 401) router.push('/login');
      else if (err.code === 'NOT_APPROVED') setNotApproved(true);
      else if (err.code === 'NOT_ONBOARDED') router.replace('/diary/onboarding');
      else setError(err.message);
    });
  }, [router]);

  return (
    <DiaryShell eyebrow="Together" title="함께 읽는 일기" back="/diary" sub="응원과 진솔한 의견을 익명으로 남겨 보세요.">
      {notApproved && <NotApprovedNotice />}
      {error && <ErrorBox>{error}</ErrorBox>}
      {!entries && !error && !notApproved && <Loading />}
      {entries && entries.length === 0 && <div className="dy-card flat dy-muted">아직 다른 참여자의 일기가 없어요.</div>}
      {entries?.map((e, i) => (
        <Link key={e.entryId} href={`/diary/entry/?id=${e.entryId}`} style={{ color: 'inherit', textDecoration: 'none' }}>
          <article className="dy-card dy-rise" style={{ animationDelay: `${i * 70}ms`, marginLeft: i % 2 ? 8 : 0, marginRight: i % 2 ? 0 : 8 }}>
            <div className="dy-row" style={{ justifyContent: 'space-between' }}>
              <b>🫧 {e.nickname}</b>
              <span className="dy-faint">{fmtDateTime(e.submittedAt)}</span>
            </div>
            <p className="dy-serif" style={{ margin: '8px 0', lineHeight: 1.8, wordBreak: 'keep-all' }}>{e.preview}{e.charCount > 120 && '…'}</p>
            <div className="dy-row">
              <span className="dy-chip">{e.phaseId.replace('p', '')}단계</span>
              <span className="dy-chip">댓글 {e.commentCount}</span>
              {e.revisionCount > 1 && <span className="dy-chip gold">수정됨</span>}
            </div>
          </article>
        </Link>
      ))}
    </DiaryShell>
  );
}
