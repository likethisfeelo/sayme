'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import DiaryShell, { Loading, ErrorBox, Modal } from '@/app/components/diary/DiaryShell';
import useDiaryMe, { NotApprovedNotice } from '@/app/components/diary/useDiaryMe';
import { diaryApi } from '@/lib/api/diary';
import { charCount, fmtDateTime, fmtYmd } from '@/lib/diary';

const AUTOSAVE_MS = 1500;

function WriteInner() {
  const router = useRouter();
  const params = useSearchParams();
  const idParam = params.get('id');
  const phaseParam = params.get('phase');
  const { me, loading: meLoading, error: meError } = useDiaryMe();

  const [entryId, setEntryId] = useState(idParam);
  const [phaseId, setPhaseId] = useState(phaseParam);
  const [status, setStatus] = useState('draft');
  const [finalText, setFinalText] = useState('');
  const [hasFeedback, setHasFeedback] = useState(false);
  const [text, setText] = useState('');
  const [loaded, setLoaded] = useState(!idParam);
  const [dirty, setDirty] = useState(false);
  const [savedAt, setSavedAt] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const idRef = useRef(idParam);
  const textRef = useRef('');
  const maxChars = me?.program?.maxChars || 2000;

  // 기존 일기 불러오기
  useEffect(() => {
    if (!idParam || !me?.approved) return undefined;
    if (idRef.current === idParam && loaded) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const data = await diaryApi.get(idParam);
        if (cancelled) return;
        if (!data.entry.mine) { router.replace(`/diary/entry/?id=${idParam}`); return; }
        idRef.current = idParam;
        setEntryId(idParam);
        setPhaseId(data.entry.phaseId);
        setStatus(data.entry.status);
        setFinalText(data.entry.text || '');
        setHasFeedback((data.entry.feedbackCount || 0) > 0);
        const initial = data.entry.draftText || data.entry.text || '';
        textRef.current = initial;
        setText(initial);
        setSavedAt(data.entry.draftSavedAt || null);
        setLoaded(true);
      } catch (err) {
        if (!cancelled) setError(err.message);
      }
    })();
    return () => { cancelled = true; };
  }, [idParam, me, router, loaded]);

  // 새 일기는 첫 저장 시 서버에 만들어짐
  const ensureEntry = useCallback(async (initialText) => {
    if (idRef.current) return idRef.current;
    const pid = phaseId || me?.currentPhaseId;
    const res = await diaryApi.createEntry(pid, initialText);
    idRef.current = res.entry.entryId;
    setEntryId(res.entry.entryId);
    setPhaseId(res.entry.phaseId);
    window.history.replaceState(null, '', `/diary/write/?id=${res.entry.entryId}`);
    return idRef.current;
  }, [phaseId, me]);

  const saveDraftNow = useCallback(async () => {
    const value = textRef.current;
    if (!value.trim() && !idRef.current) return;
    try {
      setError('');
      if (!idRef.current) {
        await ensureEntry(value);
        setSavedAt(new Date().toISOString());
      } else {
        const res = await diaryApi.saveDraft(idRef.current, value);
        setSavedAt(res.entry.draftSavedAt || new Date().toISOString());
      }
      setDirty(false);
    } catch (err) {
      setError(`임시저장 실패: ${err.message}`);
    }
  }, [ensureEntry]);

  // 자동 임시저장
  useEffect(() => {
    if (!dirty) return undefined;
    const t = setTimeout(saveDraftNow, AUTOSAVE_MS);
    return () => clearTimeout(t);
  }, [dirty, text, saveDraftNow]);

  // 저장 안 된 변경이 있으면 이탈 경고
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const onChange = (e) => {
    textRef.current = e.target.value;
    setText(e.target.value);
    setDirty(true);
  };

  const manualSave = async () => {
    setBusy(true);
    await saveDraftNow();
    setBusy(false);
  };

  const publish = async () => {
    setBusy(true);
    setError('');
    try {
      const id = await ensureEntry(undefined);
      await diaryApi.publish(id, textRef.current);
      setDirty(false);
      router.replace(`/diary/entry/?id=${id}&done=${status === 'final' ? 'edit' : 'new'}`);
    } catch (err) {
      setError(err.message);
      setConfirming(false);
      setBusy(false);
    }
  };

  if (meLoading || !loaded) return <DiaryShell title="일기 쓰기" back="/diary"><Loading />{error && <ErrorBox>{error}</ErrorBox>}</DiaryShell>;
  if (meError) return <DiaryShell title="일기 쓰기" back="/diary"><ErrorBox>{meError}</ErrorBox></DiaryShell>;
  if (!me.approved) return <DiaryShell title="일기 쓰기" back="/diary"><NotApprovedNotice /></DiaryShell>;
  if (!me.open) return <DiaryShell title="일기 쓰기" back="/diary"><ErrorBox>프로그램이 종료되어 더 이상 쓸 수 없어요.</ErrorBox></DiaryShell>;

  const phase = me.program.phases.find((p) => p.id === (phaseId || me.currentPhaseId));
  const n = charCount(text);
  const over = n > maxChars;
  const isEdit = status === 'final';
  const unchanged = isEdit && text === finalText;

  return (
    <DiaryShell
      eyebrow={isEdit ? 'Revise' : 'Write'}
      title={isEdit ? '일기 고쳐 쓰기' : '오늘의 일기'}
      back={isEdit ? `/diary/entry/?id=${entryId}` : '/diary'}
      sub={phase && <>{phase.label} · {fmtYmd(phase.start)} ~ {fmtYmd(phase.end)}</>}
    >
      {error && <ErrorBox>{error}</ErrorBox>}

      {!isEdit && me.program.phases.length > 0 && !entryId && (
        <label className="dy-card flat" style={{ display: 'block' }}>
          <span className="dy-label">어느 단계의 일기인가요? (먼저 쓰거나 더 쓰는 것도 괜찮아요)</span>
          <select className="dy-input" value={phaseId || me.currentPhaseId} onChange={(e) => setPhaseId(e.target.value)}>
            {me.program.phases.map((p) => <option key={p.id} value={p.id}>{p.label} ({fmtYmd(p.start)}~{fmtYmd(p.end)}, {p.required}회)</option>)}
          </select>
        </label>
      )}

      {isEdit && (
        <div className="dy-card flat dy-muted">
          제출한 일기를 고치는 중이에요. 저장하면 이전 버전은 <b>이력</b>으로 남고
          {hasFeedback ? <>, 관리자 피드백 이후에 <b>고치거나 덧붙인 부분은 따로 표시</b>돼요.</> : '.'} 지금 쓰는 내용은 임시저장되고, 제출 전까지 기존 최종본이 유지돼요.
        </div>
      )}

      <div className="dy-rise">
        <textarea
          className="dy-paper"
          value={text}
          onChange={onChange}
          placeholder={'오늘 마음에 남은 것, 요즘 붙잡고 있는 목표, 지키고 싶은 가치에 대해 편하게 적어 주세요.\n\n보통 800자 안팎으로 쓰시는 분이 많아요.'}
          aria-label="일기 본문"
          autoFocus
        />
        <div className="dy-row" style={{ justifyContent: 'space-between', marginTop: 10 }}>
          <span className={`dy-counter ${over ? 'over' : n > maxChars * 0.9 ? 'warn' : ''}`}>{n.toLocaleString()} / {maxChars.toLocaleString()}자</span>
          <span className="dy-faint">{dirty ? '저장 대기 중…' : savedAt ? `임시저장됨 · ${fmtDateTime(savedAt)}` : '아직 저장되지 않았어요'}</span>
        </div>
      </div>

      <div className="dy-row">
        <button type="button" className="dy-btn" disabled={busy || !text.trim() || over} onClick={manualSave}>임시저장</button>
        <button type="button" className="dy-btn seal" disabled={busy || !text.trim() || over || unchanged} onClick={() => setConfirming(true)}>
          {isEdit ? '수정본 제출' : '최종 제출'}
        </button>
      </div>
      <p className="dy-faint" style={{ margin: 0 }}>임시저장본은 나만 볼 수 있어요. 제출하면 관리자와 다른 참여자에게 공개돼요.</p>

      {confirming && (
        <Modal onClose={() => !busy && setConfirming(false)}>
          <h3 className="dy-h2">{isEdit ? '수정본을 제출할까요?' : '일기를 제출할까요?'}</h3>
          <p className="dy-muted">
            {isEdit ? '이전 버전은 이력에 남고, 지금 내용이 최종본이 돼요.' : '제출 후에도 고칠 수 있어요. 고친 기록은 이력으로 남고, 제출한 시각은 관리자에게 보여요.'}
          </p>
          <div className="dy-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="dy-btn ghost small" disabled={busy} onClick={() => setConfirming(false)}>더 쓸게요</button>
            <button type="button" className="dy-btn seal small" disabled={busy} onClick={publish}>{busy ? '제출 중…' : '제출하기'}</button>
          </div>
        </Modal>
      )}
    </DiaryShell>
  );
}

export default function DiaryWritePage() {
  return (
    <Suspense fallback={<DiaryShell title="일기 쓰기" back="/diary"><Loading /></DiaryShell>}>
      <WriteInner />
    </Suspense>
  );
}
