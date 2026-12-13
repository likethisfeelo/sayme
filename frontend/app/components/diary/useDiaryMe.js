'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { diaryApi } from '@/lib/api/diary';
import { getIdTokenPayload } from '@/app/utils/auth';

/** 토큰의 cognito:groups 에 diary 가 있으면 참여자(관리자여도 참여 가능) */
export const isDiaryParticipant = () => {
  const groups = getIdTokenPayload()?.['cognito:groups'] || [];
  return Array.isArray(groups) && groups.includes('diary');
};

/** /diary/me 로드. 로그인 만료 시 로그인 화면으로 보냄 */
export default function useDiaryMe() {
  const router = useRouter();
  const [me, setMe] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const reload = useCallback(async () => {
    try {
      setError('');
      const data = await diaryApi.me();
      setMe(data);
      return data;
    } catch (err) {
      if (err.status === 401) {
        try { localStorage.setItem('sayme-after-login', window.location.pathname + window.location.search); } catch { /* ignore */ }
        router.push('/login');
        return null;
      }
      setError(err.message || '불러오지 못했습니다.');
      return null;
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => { reload(); }, [reload]);

  return { me, loading, error, reload };
}

/** 승인되지 않은 사용자에게 보여줄 안내 */
export const NotApprovedNotice = () => (
  <div className="dy-card seal dy-rise">
    <div className="dy-stamp" style={{ marginBottom: 10 }}>비공<br />개</div>
    <h2 className="dy-h2">승인된 분들만 이용할 수 있어요</h2>
    <p className="dy-muted">
      이 일기 프로그램은 관리자가 승인한 참여자 전용입니다. 참여 중인데 이 화면이 보인다면, 승인 직후에는
      로그아웃 후 다시 로그인해야 반영될 수 있어요.
    </p>
  </div>
);
