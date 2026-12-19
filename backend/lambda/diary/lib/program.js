/**
 * 일기 프로그램 일정 정의 (모든 날짜는 KST, 종료일 포함)
 *
 *   1단계  12/14 ~ 12/19  3회
 *   2단계  12/20 ~ 12/27  2회
 *   3단계  12/28 ~ 01/02  1회
 *   4단계  01/03 ~ 01/08  1회
 *   프로그램 종료 01/10 (01/09~01/10 은 마무리: 수정·댓글만 가능, 새 단계 없음)
 *
 * - 먼저 작성하는 것, 횟수를 넘겨 추가 작성하는 것 모두 허용 (entry.phaseId 는 작성자가 고른 단계)
 * - 이 파일이 일정의 단일 출처이며 프론트는 GET /diary/me 의 program 으로 받아서 사용
 */
const PROGRAM = {
  id: 'diary-2026-12',
  title: '연말연시 일기 프로그램',
  start: '2026-12-14',
  end: '2027-01-10',
  maxChars: 2000,
  maxCommentChars: 1000,
  phases: [
    { id: 'p1', order: 1, label: '1단계', start: '2026-12-14', end: '2026-12-19', required: 3 },
    { id: 'p2', order: 2, label: '2단계', start: '2026-12-20', end: '2026-12-27', required: 2 },
    { id: 'p3', order: 3, label: '3단계', start: '2026-12-28', end: '2027-01-02', required: 1 },
    { id: 'p4', order: 4, label: '4단계', start: '2027-01-03', end: '2027-01-08', required: 1 },
  ],
  // 1:1 상담 (참여자가 가능한 시간을 알려 주면 관리자가 확정). 날짜는 KST, 종료일 포함
  consults: [
    { id: 'c1', label: '1차 상담', start: '2026-12-19', end: '2026-12-20', minutes: null },
    { id: 'c2', label: '2차 상담', start: '2026-12-27', end: '2026-12-29', minutes: null },
    { id: 'c3', label: '정식 서비스 상담', start: '2027-01-08', end: '2027-01-31', minutes: 30 },
  ],
  consultHours: { from: 9, to: 22 }, // 선택 가능한 시작 시각(정각) 범위, 포함
  maxConsultSlots: 6,
};

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** ISO(UTC) → KST 기준 'YYYY-MM-DD' */
const kstDate = (iso) => new Date(new Date(iso).getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);

const getPhase = (id) => PROGRAM.phases.find((p) => p.id === id) || null;
const getConsult = (id) => PROGRAM.consults.find((c) => c.id === id) || null;

/** 오늘(KST 날짜 문자열)에 해당하는 단계. 시작 전이면 첫 단계, 마지막 단계 이후면 마지막 단계 */
function currentPhase(dateStr) {
  const found = PROGRAM.phases.find((p) => dateStr >= p.start && dateStr <= p.end);
  if (found) return found;
  if (dateStr < PROGRAM.start) return PROGRAM.phases[0];
  const upcoming = PROGRAM.phases.find((p) => dateStr < p.start);
  return upcoming || PROGRAM.phases[PROGRAM.phases.length - 1];
}

/** 프로그램 종료일(KST) 이후에는 참여자 쓰기 불가 */
const isOpen = (dateStr) => dateStr <= PROGRAM.end;

module.exports = { PROGRAM, kstDate, getPhase, getConsult, currentPhase, isOpen };
