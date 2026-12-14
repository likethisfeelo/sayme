'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import DiaryShell, { Loading, ErrorBox } from '@/app/components/diary/DiaryShell';
import SlotEditor from '@/app/components/diary/SlotEditor';
import useDiaryMe, { NotApprovedNotice } from '@/app/components/diary/useDiaryMe';
import { diaryApi } from '@/lib/api/diary';

/**
 * /diary/onboarding : ① 닉네임·공개 범위 동의 → ② 이번 단계에 일기 쓸 날짜·시간 정하기
 */
export default function DiaryOnboardingPage() {
  const router = useRouter();
  const { me, loading, error, reload } = useDiaryMe();
  const [step, setStep] = useState(null); // null: me 로드 후 결정
  const [nickname, setNickname] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');

  if (loading) return <DiaryShell title="온보딩" back="/diary"><Loading /></DiaryShell>;
  if (error) return <DiaryShell title="온보딩" back="/diary"><ErrorBox>{error}</ErrorBox></DiaryShell>;
  if (!me.approved) return <DiaryShell title="온보딩" back="/me"><NotApprovedNotice /></DiaryShell>;

  const phase = me.program.phases.find((p) => p.id === me.currentPhaseId) || me.program.phases[0];
  const current = step ?? (me.profile ? 2 : 1);

  const submitProfile = async () => {
    setBusy(true);
    setFormError('');
    try {
      await diaryApi.saveProfile(nickname.trim(), consent);
      await reload();
      setStep(2);
    } catch (err) {
      setFormError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const submitPlan = async (slots) => {
    setBusy(true);
    setFormError('');
    try {
      await diaryApi.savePlan(phase.id, slots);
      router.replace('/diary');
    } catch (err) {
      setFormError(err.message);
      setBusy(false);
    }
  };

  return (
    <DiaryShell title="일기, 시작해볼까요" back="/diary" sub={`${current}/2 단계`}>
      {formError && <ErrorBox>{formError}</ErrorBox>}

      {current === 1 && (
        <section className="dy-card dy-rise">
          <h2 className="dy-h2">닉네임</h2>
          <label>
            <span className="dy-label">2~12자 · 다른 참여자에게 보여요</span>
            <input className="dy-input" value={nickname} maxLength={12} onChange={(e) => setNickname(e.target.value)} placeholder="예: 달빛" />
          </label>
          <ul className="dy-muted" style={{ paddingLeft: 18, margin: '14px 0' }}>
            <li>글로만 쓰고, 한 편에 {me.program.maxChars.toLocaleString()}자까지예요.</li>
            <li>제출한 일기는 관리자와 다른 참여자가 읽어요. 임시저장은 나만 봐요.</li>
            <li>댓글은 익명이고, 관리자는 작성자를 알 수 있어요.</li>
            <li>제출한 시간과 고친 기록은 관리자에게 보여요.</li>
          </ul>
          <label className="dy-row" style={{ gap: 8, cursor: 'pointer', marginBottom: 12 }}>
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            <span style={{ fontSize: 14 }}>위 내용을 확인했고 동의해요</span>
          </label>
          <button type="button" className="dy-btn primary" disabled={busy || nickname.trim().length < 2 || !consent} onClick={submitProfile}>
            {busy ? '저장 중…' : '다음 →'}
          </button>
        </section>
      )}

      {current === 2 && (
        <section className="dy-card dy-rise">
          <h2 className="dy-h2">일기 쓸 시간 정하기</h2>
          <SlotEditor phase={phase} initial={me.plans?.[phase.id]?.slots || []} busy={busy} onSave={submitPlan} submitLabel="정하고 시작하기" />
          <div style={{ marginTop: 12 }}>
            <button type="button" className="dy-btn ghost small" onClick={() => router.replace('/diary')}>나중에 정할게요</button>
          </div>
        </section>
      )}
    </DiaryShell>
  );
}
