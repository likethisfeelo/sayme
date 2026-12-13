// 일기 프로그램 공용 헬퍼 (KST 표시, 슬롯 변환, 수정 부분 diff)

const WEEK = ['일', '월', '화', '수', '목', '금', '토'];

const kstParts = (iso) => {
  const d = new Date(new Date(iso).getTime() + 9 * 3600 * 1000);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), w: WEEK[d.getUTCDay()], hh: String(d.getUTCHours()).padStart(2, '0'), mm: String(d.getUTCMinutes()).padStart(2, '0') };
};

/** '12/15(화) 20:12' (KST) */
export const fmtDateTime = (iso) => {
  if (!iso) return '';
  const p = kstParts(iso);
  return `${p.m}/${p.d}(${p.w}) ${p.hh}:${p.mm}`;
};
/** '12/15(화)' (KST) */
export const fmtDate = (iso) => {
  if (!iso) return '';
  const p = kstParts(iso);
  return `${p.m}/${p.d}(${p.w})`;
};
/** 'YYYY-MM-DD' → '12/14' */
export const fmtYmd = (ymd) => `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}`;

/** <input type="datetime-local"> 값(KST 로 해석) → ISO(+09:00) */
export const slotToIso = (local) => (local ? `${local}:00+09:00` : '');
/** ISO → <input type="datetime-local"> 값 (KST) */
export const isoToLocalInput = (iso) => (iso ? new Date(new Date(iso).getTime() + 9 * 3600 * 1000).toISOString().slice(0, 16) : '');

/** 예정 대비 실제 작성 시각 차이를 사람이 읽기 쉽게 */
export function deltaLabel(plannedIso, actualIso) {
  const diffMin = Math.round((new Date(actualIso) - new Date(plannedIso)) / 60000);
  const abs = Math.abs(diffMin);
  if (abs < 30) return { text: '예정대로', tone: 'ok' };
  const h = Math.floor(abs / 60);
  const body = h >= 24 ? `${Math.floor(h / 24)}일` : h >= 1 ? `${h}시간` : `${abs}분`;
  return diffMin < 0 ? { text: `${body} 일찍`, tone: 'early' } : { text: `${body} 늦게`, tone: 'late' };
}

export const charCount = (s) => Array.from(s || '').length;

/**
 * 단어 단위 diff (LCS). before → after 에서 추가/변경된 부분을 표시하기 위한 세그먼트 반환
 * @returns {{type:'same'|'add'|'del', text:string}[]}
 */
export function diffWords(before = '', after = '') {
  const a = before.split(/(\s+)/).filter((t) => t !== '');
  const b = after.split(/(\s+)/).filter((t) => t !== '');
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out = [];
  const push = (type, text) => {
    const last = out[out.length - 1];
    if (last && last.type === type) last.text += text;
    else out.push({ type, text });
  };
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { push('same', b[j]); i += 1; j += 1; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { push('del', a[i]); i += 1; }
    else { push('add', b[j]); j += 1; }
  }
  while (i < n) { push('del', a[i]); i += 1; }
  while (j < m) { push('add', b[j]); j += 1; }
  return out;
}

/** 공백만 있는 add/del 세그먼트는 same 으로 흡수 (눈에 띄는 노이즈 방지) */
export function tidyDiff(segments) {
  return segments.map((s) => (s.type !== 'same' && !s.text.trim() ? { type: s.type === 'add' ? 'same' : 'del', text: s.type === 'add' ? s.text : '' } : s))
    .filter((s) => s.text !== '');
}
