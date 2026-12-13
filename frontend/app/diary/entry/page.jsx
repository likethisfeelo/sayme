'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import DiaryShell, { Loading, ErrorBox } from '@/app/components/diary/DiaryShell';
import DiffText from '@/app/components/diary/DiffText';
import CommentThread from '@/app/components/diary/CommentThread';
import { NotApprovedNotice } from '@/app/components/diary/useDiaryMe';
import { diaryApi } from '@/lib/api/diary';
import { fmtDateTime } from '@/lib/diary';

function EntryInner() {
  const router = useRouter();
  const params = useSearchParams();
  const id = params.get('id');
  const done = params.get('done');

  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notApproved, setNotApproved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [acked, setAcked] = useState(false);
  const [showDeleted, setShowDeleted] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      setError('');
      setData(await diaryApi.get(id));
    } catch (err) {
      if (err.status === 401) { router.push('/login'); return; }
      if (err.code === 'NOT_APPROVED') { setNotApproved(true); return; }
      setError(err.message);
    }
  }, [id, router]);

  useEffect(() => { load(); }, [load]);

  const post = (thread) => async (text, parentId) => {
    setBusy(true);
    try {
      await diaryApi.comment(id, { thread, text, parentId, ack: thread === 'peer' && !data.entry.mine && !data.author });
      await load();
      return true;
    } catch (err) {
      window.alert(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const remove = async (commentId) => {
    try { await diaryApi.deleteComment(id, commentId); await load(); } catch (err) { window.alert(err.message); }
  };

  if (notApproved) return <DiaryShell title="일기" back="/me"><NotApprovedNotice /></DiaryShell>;
  if (!id) return <DiaryShell title="일기" back="/diary"><ErrorBox>일기를 찾을 수 없어요.</ErrorBox></DiaryShell>;
  if (error) return <DiaryShell title="일기" back="/diary"><ErrorBox>{error}</ErrorBox></DiaryShell>;
  if (!data) return <DiaryShell title="일기" back="/diary"><Loading /></DiaryShell>;

  const { entry, comments, revisions, author, program } = data;
  const isAdmin = !!author;
  const mine = entry.mine;
  const privileged = mine || isAdmin;
  const peerComments = comments.filter((c) => c.thread === 'peer');
  const feedback = comments.filter((c) => c.thread === 'feedback');
  const showDiff = privileged && entry.changedSinceFeedback && entry.baselineText != null;
  const isPeer = !mine && !isAdmin;
  const backTo = isAdmin ? '/admin/diary' : mine ? '/diary' : '/diary/feed';

  const toggleHidden = async () => {
    setBusy(true);
    try { await diaryApi.adminSetHidden(id, !entry.hidden); await load(); } catch (err) { window.alert(err.message); } finally { setBusy(false); }
  };
  const removeEntry = async () => {
    if (!window.confirm('이 일기를 수정이력·댓글과 함께 완전히 삭제할까요? 되돌릴 수 없어요.')) return;
    try { await diaryApi.adminDelete(id); router.replace('/admin/diary'); } catch (err) { window.alert(err.message); }
  };

  return (
    <DiaryShell
      eyebrow={`${mine ? '내 일기' : isAdmin ? `관리자 열람 · ${author.nickname || ''}` : '함께 읽는 일기'}`}
      title={mine ? '나의 기록' : `${entry.nickname}의 기록`}
      back={backTo}
      sub={<>{entry.phaseId.replace('p', '')}단계 · 제출 {fmtDateTime(entry.submittedAt)}{entry.revisionCount > 1 && <> · 마지막 수정 {fmtDateTime(entry.lastEditedAt)}</>}</>}
    >
      <section className="dy-card dy-rise">
        <div className="dy-row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <div className="dy-row">
            {entry.revisionCount > 1 && <span className="dy-chip gold">수정 {entry.revisionCount - 1}회</span>}
            {entry.hidden && <span className="dy-chip dark">{isAdmin ? '다른 참여자에게 숨김' : '관리자가 비공개로 설정했어요 (나와 관리자만 볼 수 있어요)'}</span>}
            {entry.changedSinceFeedback && privileged && <span className="dy-chip seal">피드백 후 수정됨</span>}
            {mine && entry.draftText && <span className="dy-chip">수정 중 임시저장본 있음</span>}
          </div>
          {done && <span className="dy-stamp fresh" aria-label="제출 완료">제출<br />완료</span>}
        </div>

        {isAdmin && (
          <div className="dy-card flat" style={{ margin: '10px 0', padding: 10 }}>
            <div className="dy-faint">작성자 (관리자에게만 보임)</div>
            <div style={{ fontSize: 13 }}><b>{author.nickname}</b> · {author.username} · {author.email}</div>
          </div>
        )}

        <div style={{ marginTop: 12 }}>
          {showDiff
            ? <DiffText before={entry.baselineText} after={entry.text} showDeleted={showDeleted} />
            : <div className="dy-body">{entry.text}</div>}
        </div>

        {showDiff && (
          <div className="dy-row" style={{ marginTop: 12, justifyContent: 'space-between' }}>
            <span className="dy-faint"><mark className="dy-add">이렇게 표시된 부분</mark>이 마지막 피드백({fmtDateTime(entry.lastFeedbackAt)}) 이후 고치거나 덧붙인 내용이에요.</span>
            <label className="dy-faint" style={{ cursor: 'pointer' }}><input type="checkbox" checked={showDeleted} onChange={(e) => setShowDeleted(e.target.checked)} /> 지운 부분도 보기</label>
          </div>
        )}

        <div className="dy-row" style={{ marginTop: 14 }}>
          {mine && program && <Link className="dy-btn small primary" style={{ textDecoration: 'none' }} href={`/diary/write/?id=${id}`}>✎ 고쳐 쓰기</Link>}
          {isAdmin && <button type="button" className="dy-btn small" disabled={busy} onClick={toggleHidden}>{entry.hidden ? '👁 다른 참여자에게 보이기' : '🙈 다른 참여자에게 숨기기'}</button>}
          {isAdmin && <button type="button" className="dy-btn small ghost" onClick={removeEntry}>삭제</button>}
        </div>
      </section>

      {privileged && revisions.length > 1 && (
        <details className="dy-card flat dy-rise">
          <summary className="dy-h2" style={{ cursor: 'pointer', margin: 0 }}>수정 이력 ({revisions.length}개 버전)</summary>
          <div style={{ marginTop: 10, display: 'grid', gap: 14 }}>
            {[...revisions].reverse().map((r, i, arr) => {
              const prev = arr[i + 1];
              return (
                <div key={r.rev}>
                  <div className="dy-row" style={{ marginBottom: 4 }}>
                    <span className="dy-chip dark">v{r.rev}</span>
                    <span className="dy-faint">{fmtDateTime(r.at)} · {r.charCount.toLocaleString()}자</span>
                    {r.afterFeedback && <span className="dy-chip seal">피드백 후</span>}
                    {r.rev === 1 && <span className="dy-chip ok">최초 제출</span>}
                  </div>
                  {prev ? <DiffText before={prev.text} after={r.text} showDeleted /> : <div className="dy-body">{r.text}</div>}
                </div>
              );
            })}
          </div>
        </details>
      )}

      {privileged && (
        <section className="dy-card seal dy-rise">
          <h2 className="dy-h2">관리자 피드백 <span className="dy-faint" style={{ fontFamily: 'inherit', fontWeight: 400 }}>· 작성자와 관리자만 볼 수 있어요</span></h2>
          <CommentThread
            comments={feedback}
            canStart={isAdmin}
            canReply
            isAdmin={isAdmin}
            busy={busy}
            maxChars={program.maxCommentChars}
            startPlaceholder="목표·가치관을 점검할 수 있도록 피드백을 남겨 주세요"
            emptyText={isAdmin ? '아직 피드백이 없어요.' : '아직 관리자의 피드백이 없어요. 피드백이 오면 여기에 표시돼요.'}
            onPost={post('feedback')}
            onDelete={remove}
          />
        </section>
      )}

      <section className="dy-card flat dy-rise">
        <h2 className="dy-h2">익명 댓글 {peerComments.filter((c) => !c.deleted).length > 0 && <span className="dy-faint" style={{ fontFamily: 'inherit', fontWeight: 400 }}>· {peerComments.filter((c) => !c.deleted).length}</span>}</h2>
        {isPeer && <p className="dy-faint" style={{ margin: '0 0 6px' }}>내 이름 대신 익명 이름으로 표시돼요. 이 일기 안에서는 같은 이름이 유지돼요.</p>}
        <CommentThread
          comments={peerComments}
          canStart={!mine}
          canReply
          isAdmin={isAdmin}
          busy={busy}
          maxChars={program.maxCommentChars}
          needAck={isPeer}
          acked={acked}
          onAck={() => setAcked(true)}
          startPlaceholder="응원과 진솔한 의견을 남겨 주세요"
          emptyText={mine ? '아직 댓글이 없어요.' : '첫 댓글을 남겨 보세요.'}
          onPost={post('peer')}
          onDelete={remove}
        />
      </section>
    </DiaryShell>
  );
}

export default function DiaryEntryPage() {
  return (
    <Suspense fallback={<DiaryShell title="일기" back="/diary"><Loading /></DiaryShell>}>
      <EntryInner />
    </Suspense>
  );
}
