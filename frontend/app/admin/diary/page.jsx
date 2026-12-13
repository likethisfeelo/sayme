'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import DiaryShell, { Loading, ErrorBox } from '@/app/components/diary/DiaryShell';
import { diaryApi } from '@/lib/api/diary';
import { isAdmin } from '@/lib/auth/checkAdmin';
import { fmtDateTime, fmtYmd, deltaLabel } from '@/lib/diary';

const TONE = { ok: 'ok', early: 'gold', late: 'seal' };

/** /admin/diary : 참여자별·단계별 일기 계획 vs 실제 작성 시각, 피드백/수정/숨김 현황 */
export default function AdminDiaryPage() {
  const router = useRouter();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isAdmin()) { router.push('/me'); return; }
    diaryApi.adminOverview().then(setData).catch((err) => {
      if (err.status === 401) router.push('/login');
      else setError(err.message);
    });
  }, [router]);

  return (
    <DiaryShell eyebrow="Admin" title="일기 현황" back="/admin" wide sub={data && <>오늘 {data.today} · 참여자 {data.members.length}명 · 제출 시각은 실제 최종 제출 시간(KST)이에요.</>}>
      {error && <ErrorBox>{error}</ErrorBox>}
      {!data && !error && <Loading />}
      {data && data.members.length === 0 && <div className="dy-card flat dy-muted">아직 온보딩을 마친 참여자가 없어요. 참여자는 Cognito 그룹 <code>diary</code> 에 추가하면 승인돼요.</div>}

      {data?.members.map((m) => {
        const total = m.phases.reduce((n, p) => n + p.done, 0);
        const required = m.phases.reduce((n, p) => n + p.required, 0);
        return (
          <section key={m.userId} className="dy-card dy-rise">
            <div className="dy-row" style={{ justifyContent: 'space-between' }}>
              <div>
                <h2 className="dy-h2" style={{ margin: 0 }}>🫧 {m.nickname}</h2>
                <div className="dy-faint">{m.username} · {m.email}</div>
              </div>
              <span className="dy-chip dark">전체 {total}/{required}회</span>
            </div>

            <div style={{ overflowX: 'auto', marginTop: 10 }}>
              <table className="dy-table">
                <thead>
                  <tr><th>단계</th><th>계획한 일정</th><th>실제 제출 (수정)</th><th>상태</th></tr>
                </thead>
                <tbody>
                  {m.phases.map((p) => {
                    const ph = data.program.phases.find((x) => x.id === p.phaseId);
                    const ended = data.today > ph.end;
                    const short = p.done < p.required;
                    return (
                      <tr key={p.phaseId}>
                        <td style={{ whiteSpace: 'nowrap' }}><b>{ph.order}단계</b><div className="dy-faint">{fmtYmd(ph.start)}~{fmtYmd(ph.end)}</div></td>
                        <td>
                          {p.plan ? p.plan.slots.map((s) => <div key={s}>📅 {fmtDateTime(s)}</div>) : <span className="dy-faint">미지정</span>}
                          {p.plan?.changes > 0 && <div className="dy-faint">일정 변경 {p.plan.changes}회</div>}
                        </td>
                        <td>
                          {p.entries.length === 0 && <span className="dy-faint">—</span>}
                          {p.entries.map((e, i) => {
                            const slot = p.plan?.slots[i];
                            const d = slot ? deltaLabel(slot, e.submittedAt) : null;
                            return (
                              <div key={e.entryId} style={{ marginBottom: 6 }}>
                                <Link href={`/diary/entry/?id=${e.entryId}`} style={{ color: 'var(--ink)' }}>
                                  <b>{fmtDateTime(e.submittedAt)}</b>
                                </Link>
                                {d && <span className={`dy-chip ${TONE[d.tone]}`} style={{ marginLeft: 6 }}>{d.text}</span>}
                                <div className="dy-faint">
                                  {e.charCount.toLocaleString()}자
                                  {e.revisionCount > 1 && <> · 수정 {e.revisionCount - 1}회 (최근 {fmtDateTime(e.lastEditedAt)})</>}
                                </div>
                                <div className="dy-row" style={{ gap: 4, marginTop: 2 }}>
                                  {e.feedbackCount === 0 && <span className="dy-chip">피드백 전</span>}
                                  {e.feedbackCount > 0 && !e.changedSinceFeedback && <span className="dy-chip gold">피드백 {e.feedbackCount}</span>}
                                  {e.changedSinceFeedback && <span className="dy-chip seal">피드백 후 수정 → 확인 필요</span>}
                                  {e.hidden && <span className="dy-chip dark">숨김</span>}
                                </div>
                              </div>
                            );
                          })}
                          {p.draftCount > 0 && <div className="dy-faint">✎ 쓰는 중 {p.draftCount}편 (내용은 비공개)</div>}
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          <span className={`dy-chip ${p.done >= p.required ? 'ok' : ended && short ? 'seal' : ''}`}>{p.done}/{p.required}{p.done > p.required && ` (+${p.done - p.required})`}</span>
                          {ended && short && <div className="dy-faint" style={{ color: 'var(--seal)' }}>미달</div>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
    </DiaryShell>
  );
}
