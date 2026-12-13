'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import DiaryShell, { Loading, ErrorBox } from '@/app/components/diary/DiaryShell';
import SlotEditor from '@/app/components/diary/SlotEditor';
import useDiaryMe, { NotApprovedNotice, isDiaryParticipant } from '@/app/components/diary/useDiaryMe';
import { diaryApi } from '@/lib/api/diary';
import { fmtDateTime, fmtYmd, deltaLabel } from '@/lib/diary';

const daysLeft = (today, end) => Math.max(0, Math.round((Date.parse(end) - Date.parse(today)) / 86400000));

/**
 * /diary : 프로그램 홈 — 단계별 진행(예정 vs 작성 완료), 내 일기, 다른 사람 일기로 이동
 */
export default function DiaryHomePage() {
  const router = useRouter();
  const { me, loading, error, reload } = useDiaryMe();
  const [editing, setEditing] = useState(null); // phaseId
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState('');

  const entriesByPhase = useMemo(() => {
    const map = {};
    for (const e of me?.entries || []) (map[e.phaseId] ||= []).push(e);
    return map;
  }, [me]);

  const participant = !!me && (!me.isAdmin || isDiaryParticipant());
  const needsOnboarding = !!me && me.approved && !me.profile && participant;
  useEffect(() => {
    if (needsOnboarding) router.replace('/diary/onboarding');
  }, [needsOnboarding, router]);

  if (loading) return <DiaryShell title="일기" back="/me"><Loading /></DiaryShell>;
  if (error) return <DiaryShell title="일기" back="/me"><ErrorBox>{error}</ErrorBox></DiaryShell>;
  if (!me.approved) return <DiaryShell title={me.program?.title || '일기'} back="/me"><NotApprovedNotice /></DiaryShell>;
  if (needsOnboarding) return <DiaryShell title="일기" back="/me"><Loading text="온보딩으로 이동 중…" /></DiaryShell>;

  const { program } = me;
  const left = daysLeft(me.today, program.end);
  const drafts = (me.entries || []).filter((e) => e.status === 'draft');

  const savePlan = async (phaseId, slots) => {
    setBusy(true);
    setSaveError('');
    try {
      await diaryApi.savePlan(phaseId, slots);
      setEditing(null);
      await reload();
    } catch (err) {
      setSaveError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <DiaryShell
      title={program.title}
      back="/me"
      sub={<>{fmtYmd(program.start)} ~ {fmtYmd(program.end)} · {me.open ? <>마무리까지 <b>D-{left}</b></> : '프로그램이 종료되었어요'}{me.profile && <> · 🫧 {me.profile.nickname}</>}</>}
      right={<>{me.isAdmin && <Link href="/admin/diary">관리자 현황</Link>}{participant && <Link href="/diary/feed">다른 사람 일기</Link>}</>}
    >
      {saveError && <ErrorBox>{saveError}</ErrorBox>}

      {program.phases.map((ph, idx) => {
        const mine = (entriesByPhase[ph.id] || []).filter((e) => e.status === 'final').sort((a, b) => a.submittedAt.localeCompare(b.submittedAt));
        const plan = me.plans?.[ph.id];
        const isNow = me.currentPhaseId === ph.id && me.today >= ph.start && me.today <= ph.end;
        const isPast = me.today > ph.end;
        const dots = Math.max(ph.required, mine.length);
        return (
          <section key={ph.id} className={`dy-card dy-rise ${isNow ? 'seal' : ''}`} style={{ animationDelay: `${idx * 90}ms`, marginLeft: idx % 2 ? 10 : 0, marginRight: idx % 2 ? 0 : 10 }}>
            <div className={`dy-phase ${isNow ? 'is-now' : ''}`}>
              <div className="dy-num">{ph.order}</div>
              <div>
                <div className="dy-row" style={{ justifyContent: 'space-between' }}>
                  <h2 className="dy-h2" style={{ margin: 0 }}>{fmtYmd(ph.start)} ~ {fmtYmd(ph.end)}</h2>
                  {isNow ? <span className="dy-chip seal">진행 중</span> : isPast ? <span className="dy-chip">지난 단계</span> : <span className="dy-chip gold">예정</span>}
                </div>
                <div className="dy-faint">{ph.required}회 작성 · 먼저 써도, 더 써도 좋아요</div>

                <div className="dy-dots" aria-label={`${mine.length}/${ph.required} 작성`}>
                  {Array.from({ length: dots }, (_, i) => <span key={i} className={`dy-dot ${i < Math.min(mine.length, ph.required) ? 'on' : i < mine.length ? 'extra' : ''}`} />)}
                  <span className="dy-faint" style={{ marginLeft: 4 }}>{mine.length}/{ph.required}{mine.length > ph.required && ` (+${mine.length - ph.required})`}</span>
                </div>

                {/* 계획한 일정 vs 실제 작성 */}
                {plan ? (
                  <div style={{ marginBottom: 8 }}>
                    {plan.slots.map((s, i) => {
                      const done = mine[i];
                      const d = done ? deltaLabel(s, done.submittedAt) : null;
                      return (
                        <div key={s} className="dy-slot">
                          <span style={{ minWidth: 92 }}>📅 {fmtDateTime(s)}</span>
                          {done ? <><span className="dy-chip ok">완료 {fmtDateTime(done.submittedAt)}</span><span className="dy-faint">{d.text}</span></> : <span className="dy-chip">작성 전</span>}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="dy-muted" style={{ margin: '0 0 8px' }}>아직 일기 쓸 날짜·시간을 정하지 않았어요.</p>
                )}

                {editing === ph.id ? (
                  <SlotEditor phase={ph} initial={plan?.slots || []} busy={busy} onSave={(slots) => savePlan(ph.id, slots)} />
                ) : (
                  <div className="dy-row">
                    {me.open && participant && <button type="button" className="dy-btn small" onClick={() => setEditing(ph.id)}>{plan ? '일정 바꾸기' : '일정 정하기'}</button>}
                    {me.open && participant && <Link className="dy-btn small primary" href={`/diary/write/?phase=${ph.id}`} style={{ textDecoration: 'none' }}>✎ 일기 쓰기</Link>}
                  </div>
                )}

                {mine.length > 0 && (
                  <ul style={{ listStyle: 'none', padding: 0, margin: '12px 0 0' }}>
                    {mine.map((e) => (
                      <li key={e.entryId} className="dy-slot">
                        <Link href={`/diary/entry/?id=${e.entryId}`} style={{ color: 'inherit', flex: 1, textDecoration: 'none' }}>
                          <span className="dy-serif">{e.preview || '(내용 없음)'}</span>
                        </Link>
                        {e.changedSinceFeedback && <span className="dy-chip seal">피드백 후 수정</span>}
                        {e.feedbackCount > 0 && !e.changedSinceFeedback && <span className="dy-chip gold">피드백 {e.feedbackCount}</span>}
                        {e.hidden && <span className="dy-chip dark">숨김</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </section>
        );
      })}

      {drafts.length > 0 && (
        <section className="dy-card flat dy-rise">
          <h2 className="dy-h2">임시저장 중인 일기</h2>
          {drafts.map((e) => (
            <div key={e.entryId} className="dy-slot">
              <Link href={`/diary/write/?id=${e.entryId}`} style={{ color: 'inherit', flex: 1, textDecoration: 'none' }}>
                <span className="dy-serif">{e.preview || '(빈 일기)'}</span>
              </Link>
              <span className="dy-faint">{fmtDateTime(e.draftSavedAt || e.createdAt)}</span>
            </div>
          ))}
        </section>
      )}

      <p className="dy-faint" style={{ textAlign: 'center' }}>이 일기는 참여자와 관리자만 볼 수 있어요. 최종 제출 전 임시저장본은 나만 볼 수 있어요.</p>
    </DiaryShell>
  );
}
