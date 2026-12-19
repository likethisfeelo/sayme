// 일기 프로그램 API 클라이언트 (승인된 사용자 전용)
// 백엔드: backend/lambda/diary (API Gateway /diary/{proxy+})
import { ensureFreshSession } from '@/app/utils/auth';
import { getAnalysisAuthToken, ApiError } from '@/lib/api/analysis';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'https://h1l7cj53v9.execute-api.ap-northeast-2.amazonaws.com/dev';
const BASE = `${API_BASE_URL}/diary`;

async function request(path, { method = 'GET', body } = {}) {
  await ensureFreshSession();
  const token = getAnalysisAuthToken();
  if (!token) throw new ApiError('로그인이 필요합니다.', 401, null);

  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    cache: 'no-store',
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  if (!res.ok || (data && data.success === false)) {
    const err = new ApiError(data?.error || data?.message || `요청 실패 (${res.status})`, res.status, data);
    err.code = data?.code;
    throw err;
  }
  return data;
}

const enc = encodeURIComponent;

export const diaryApi = {
  me: () => request('/me'),
  saveProfile: (nickname, consent) => request('/me/profile', { method: 'PUT', body: { nickname, consent } }),
  savePlan: (phaseId, slots) => request(`/plan/${enc(phaseId)}`, { method: 'PUT', body: { slots } }),
  saveConsult: (consultId, slots, note) => request(`/consult/${enc(consultId)}`, { method: 'PUT', body: { slots, ...(note !== undefined ? { note } : {}) } }),
  feed: () => request('/entries'),
  createEntry: (phaseId, text) => request('/entries', { method: 'POST', body: { phaseId, ...(text ? { text } : {}) } }),
  saveDraft: (id, text) => request(`/entries/${enc(id)}/draft`, { method: 'PUT', body: { text } }),
  publish: (id, text) => request(`/entries/${enc(id)}/publish`, { method: 'POST', body: { text } }),
  removeDraftEntry: (id) => request(`/entries/${enc(id)}`, { method: 'DELETE' }),
  get: (id) => request(`/entries/${enc(id)}`),
  comment: (id, { thread, text, parentId, ack }) =>
    request(`/entries/${enc(id)}/comments`, { method: 'POST', body: { thread, text, ...(parentId ? { parentId } : {}), ...(ack ? { ack: true } : {}) } }),
  deleteComment: (id, commentId) => request(`/entries/${enc(id)}/comments/${enc(commentId)}`, { method: 'DELETE' }),
  // 관리자
  adminOverview: () => request('/admin/overview'),
  adminConfirmConsult: (userId, consultId, confirmed) => request(`/admin/consult/${enc(userId)}/${enc(consultId)}`, { method: 'PUT', body: { confirmed } }),
  adminSetHidden: (id, hidden) => request(`/admin/entries/${enc(id)}/hidden`, { method: 'PUT', body: { hidden } }),
  adminDelete: (id) => request(`/admin/entries/${enc(id)}`, { method: 'DELETE' }),
};
