const test = require('node:test');
const assert = require('node:assert/strict');

const { createHandler } = require('../index');
const { createFakeDb } = require('./fakeDb');

const claims = (sub, extra = {}) => ({ sub, email: `${sub}@ex.com`, 'cognito:username': sub, 'cognito:groups': ['diary'], ...extra });
const ALICE = claims('alice');
const BOB = claims('bob');
const CAROL = claims('carol');
const OUTSIDER = claims('zed', { 'cognito:groups': [] });
const ADMIN = claims('admin-1', { 'cognito:groups': ['Admins'] });

const verifyToken = async (token) => {
  if (!token.startsWith('tok:')) throw new Error('bad token');
  return JSON.parse(token.slice(4));
};

function setup(startIso = '2026-12-14T01:00:00Z') {
  const db = createFakeDb();
  let nowMs = Date.parse(startIso);
  const handler = createHandler({ docClient: db, verifyToken, now: () => nowMs });
  const call = async (who, method, path, body) => {
    const res = await handler({
      httpMethod: method,
      path: `/dev/diary${path}`,
      headers: who ? { Authorization: `Bearer tok:${JSON.stringify(who)}` } : {},
      body: body ? JSON.stringify(body) : null,
    });
    return { status: res.statusCode, json: JSON.parse(res.body || 'null') };
  };
  return { db, call, advance: (ms) => { nowMs += ms; }, setNow: (iso) => { nowMs = Date.parse(iso); } };
}

async function onboard(call, who, nickname) {
  const r = await call(who, 'PUT', '/me/profile', { nickname, consent: true });
  assert.equal(r.status, 200, JSON.stringify(r.json));
}
async function writeFinal(call, who, text, phaseId = 'p1') {
  const c = await call(who, 'POST', '/entries', { phaseId });
  const id = c.json.entry.entryId;
  const p = await call(who, 'POST', `/entries/${id}/publish`, { text });
  assert.equal(p.status, 200, JSON.stringify(p.json));
  return id;
}

test('OPTIONS 200, unauthenticated 401, non-approved 403 (but /me explains)', async () => {
  const { call } = setup();
  assert.equal((await call(null, 'OPTIONS', '/me')).status, 200);
  assert.equal((await call(null, 'GET', '/me')).status, 401);
  const me = await call(OUTSIDER, 'GET', '/me');
  assert.equal(me.status, 200);
  assert.equal(me.json.approved, false);
  assert.equal(me.json.entries, undefined);
  const blocked = await call(OUTSIDER, 'GET', '/entries');
  assert.equal(blocked.status, 403);
  assert.equal(blocked.json.code, 'NOT_APPROVED');
});

test('/me returns the program schedule for approved users', async () => {
  const { call } = setup();
  const me = await call(ALICE, 'GET', '/me');
  assert.equal(me.json.approved, true);
  assert.equal(me.json.profile, null);
  assert.deepEqual(me.json.program.phases.map((p) => p.required), [3, 2, 1, 1]);
  assert.equal(me.json.program.end, '2027-01-10');
  assert.equal(me.json.currentPhaseId, 'p1');
});

test('onboarding: nickname rules, uniqueness, consent', async () => {
  const { call } = setup();
  assert.equal((await call(ALICE, 'PUT', '/me/profile', { nickname: 'a', consent: true })).status, 400);
  assert.equal((await call(ALICE, 'PUT', '/me/profile', { nickname: '관리자', consent: true })).status, 400);
  assert.equal((await call(ALICE, 'PUT', '/me/profile', { nickname: '앨리스' })).status, 400);
  await onboard(call, ALICE, '앨리스');
  const dup = await call(BOB, 'PUT', '/me/profile', { nickname: '앨리스', consent: true });
  assert.equal(dup.status, 409);
  // 본인은 닉네임 변경 가능(동의 재요구 없음)
  assert.equal((await call(ALICE, 'PUT', '/me/profile', { nickname: '앨리' })).status, 200);
});

test('writing requires onboarding', async () => {
  const { call } = setup();
  const r = await call(ALICE, 'POST', '/entries', { phaseId: 'p1' });
  assert.equal(r.status, 409);
  assert.equal(r.json.code, 'NOT_ONBOARDED');
});

test('plan: exact count, within the phase (KST), editable with history', async () => {
  const { call } = setup();
  await onboard(call, ALICE, '앨리스');
  const slots = ['2026-12-15T20:00:00+09:00', '2026-12-17T21:00:00+09:00', '2026-12-19T22:00:00+09:00'];
  assert.equal((await call(ALICE, 'PUT', '/plan/p1', { slots: slots.slice(0, 2) })).status, 400);
  assert.equal((await call(ALICE, 'PUT', '/plan/p1', { slots: [...slots.slice(0, 2), '2026-12-20T09:00:00+09:00'] })).status, 400);
  assert.equal((await call(ALICE, 'PUT', '/plan/p1', { slots: [...slots.slice(0, 2), '2026-12-17T21:00:00+09:00'] })).status, 400, 'duplicates');
  assert.equal((await call(ALICE, 'PUT', '/plan/p1', { slots: ['bad', 'x', 'y'] })).status, 400);
  assert.equal((await call(ALICE, 'PUT', '/plan/p9', { slots })).status, 404);
  assert.equal((await call(ALICE, 'PUT', '/plan/p1', { slots: [slots[0], slots[1], '2026-12-19T22:30:00+09:00'] })).status, 400, 'on the hour only');
  // 12/19 23:00 KST 는 UTC 로는 14:30 — KST 기준으로 1단계 안
  const edge = await call(ALICE, 'PUT', '/plan/p1', { slots: [slots[0], slots[1], '2026-12-19T23:00:00+09:00'] });
  assert.equal(edge.status, 200);
  const ok = await call(ALICE, 'PUT', '/plan/p1', { slots });
  assert.equal(ok.status, 200);
  const me = await call(ALICE, 'GET', '/me');
  assert.equal(me.json.plans.p1.slots.length, 3);
  const ov = await call(ADMIN, 'GET', '/admin/overview');
  assert.equal(ov.json.members[0].phases[0].plan.changes, 1);
});

test('draft is stored separately from the final text; publish clears it; 2000 char limit', async () => {
  const { call, advance } = setup();
  await onboard(call, ALICE, '앨리스');
  const c = await call(ALICE, 'POST', '/entries', { phaseId: 'p1', text: '첫 임시저장' });
  const id = c.json.entry.entryId;
  assert.equal(c.json.entry.status, 'draft');

  assert.equal((await call(ALICE, 'PUT', `/entries/${id}/draft`, { text: 'x'.repeat(2001) })).status, 400);
  assert.equal((await call(ALICE, 'PUT', `/entries/${id}/draft`, { text: '가'.repeat(2000) })).status, 200);
  assert.equal((await call(ALICE, 'POST', `/entries/${id}/publish`, { text: '   ' })).status, 400);

  advance(60_000);
  const pub = await call(ALICE, 'POST', `/entries/${id}/publish`, { text: '최종본입니다' });
  assert.equal(pub.json.entry.status, 'final');
  assert.equal(pub.json.entry.submittedAt, '2026-12-14T01:01:00.000Z');

  // 최종본 위에 수정용 임시저장을 해도 최종본은 그대로
  await call(ALICE, 'PUT', `/entries/${id}/draft`, { text: '수정 중인 초안' });
  const d = await call(ALICE, 'GET', `/entries/${id}`);
  assert.equal(d.json.entry.text, '최종본입니다');
  assert.equal(d.json.entry.draftText, '수정 중인 초안');

  // 공개 상세에는 임시저장 비노출
  await onboard(call, BOB, '밥이');
  const asBob = await call(BOB, 'GET', `/entries/${id}`);
  assert.equal(asBob.json.entry.draftText, undefined);
  assert.equal(asBob.json.revisions.length, 0);
  assert.equal(asBob.json.entry.baselineText, undefined);
});

test('drafts are private: other members and admin cannot open them; feed excludes them', async () => {
  const { call } = setup();
  await onboard(call, ALICE, '앨리스');
  await onboard(call, BOB, '밥이');
  const c = await call(ALICE, 'POST', '/entries', { phaseId: 'p1', text: '비밀 초안' });
  const id = c.json.entry.entryId;
  assert.equal((await call(BOB, 'GET', `/entries/${id}`)).status, 404);
  assert.equal((await call(ADMIN, 'GET', `/entries/${id}`)).status, 404);
  assert.equal((await call(BOB, 'GET', '/entries')).json.entries.length, 0);
  const ov = await call(ADMIN, 'GET', '/admin/overview');
  const p1 = ov.json.members[0].phases[0];
  assert.equal(p1.draftCount, 1);
  assert.equal(p1.entries.length, 0);
  assert.ok(!JSON.stringify(ov.json).includes('비밀 초안'));
  // 제출 전 임시 일기는 삭제 가능, 제출 후엔 불가
  assert.equal((await call(ALICE, 'DELETE', `/entries/${id}`)).status, 200);
  const fid = await writeFinal(call, ALICE, '확정');
  assert.equal((await call(ALICE, 'DELETE', `/entries/${fid}`)).status, 400);
});

test('edits after final keep a revision history; admin sees real completion time', async () => {
  const { call, advance } = setup();
  await onboard(call, ALICE, '앨리스');
  const id = await writeFinal(call, ALICE, '버전 1');
  advance(3_600_000);
  assert.equal((await call(ALICE, 'POST', `/entries/${id}/publish`, { text: '버전 1' })).status, 400, 'no change');
  const e = await call(ALICE, 'POST', `/entries/${id}/publish`, { text: '버전 2' });
  assert.equal(e.status, 200);
  const d = await call(ALICE, 'GET', `/entries/${id}`);
  assert.deepEqual(d.json.revisions.map((r) => r.text), ['버전 1', '버전 2']);
  assert.equal(d.json.entry.text, '버전 2');

  const ov = await call(ADMIN, 'GET', '/admin/overview');
  const entry = ov.json.members[0].phases[0].entries[0];
  assert.equal(entry.submittedAt, '2026-12-14T01:00:00.000Z');
  assert.equal(entry.lastEditedAt, '2026-12-14T02:00:00.000Z');
  assert.equal(entry.revisionCount, 2);
  const ad = await call(ADMIN, 'GET', `/entries/${id}`);
  assert.equal(ad.json.revisions.length, 2);
  assert.equal(ad.json.author.nickname, '앨리스');
});

test('admin feedback is private; edits after feedback are flagged against the feedback-time baseline', async () => {
  const { call, advance } = setup();
  await onboard(call, ALICE, '앨리스');
  await onboard(call, BOB, '밥이');
  const id = await writeFinal(call, ALICE, '오늘은 목표를 생각했다.');

  advance(1000);
  const fb = await call(ADMIN, 'POST', `/entries/${id}/comments`, { thread: 'feedback', text: '구체적인 목표를 더 써보세요.' });
  assert.equal(fb.status, 200);
  assert.equal(fb.json.comment.label, '관리자');

  // 피드백은 작성자·관리자에게만 보임
  const bobView = await call(BOB, 'GET', `/entries/${id}`);
  assert.equal(bobView.json.comments.length, 0);
  assert.equal((await call(BOB, 'POST', `/entries/${id}/comments`, { thread: 'feedback', text: 'x', ack: true })).status, 403);
  const aliceView = await call(ALICE, 'GET', `/entries/${id}`);
  assert.equal(aliceView.json.comments.length, 1);
  assert.equal(aliceView.json.entry.baselineText, '오늘은 목표를 생각했다.');
  assert.equal(aliceView.json.entry.changedSinceFeedback, false);

  // 작성자는 최상위 피드백을 시작할 수 없고 답글만 가능
  assert.equal((await call(ALICE, 'POST', `/entries/${id}/comments`, { thread: 'feedback', text: '질문' })).status, 400);
  const rep = await call(ALICE, 'POST', `/entries/${id}/comments`, { thread: 'feedback', text: '감사합니다', parentId: fb.json.comment.commentId });
  assert.equal(rep.json.comment.label, '글쓴이');

  advance(1000);
  await call(ALICE, 'POST', `/entries/${id}/publish`, { text: '오늘은 목표를 생각했다. 올해 안에 책 한 권을 쓰겠다.' });
  const after = await call(ADMIN, 'GET', `/entries/${id}`);
  assert.equal(after.json.entry.changedSinceFeedback, true);
  assert.equal(after.json.entry.baselineText, '오늘은 목표를 생각했다.');
  assert.deepEqual(after.json.revisions.map((r) => r.afterFeedback), [false, true]);

  // 새 피드백을 주면 기준이 갱신되고 "수정됨" 표시가 해제됨
  advance(1000);
  await call(ADMIN, 'POST', `/entries/${id}/comments`, { thread: 'feedback', text: '좋아요!' });
  const again = await call(ADMIN, 'GET', `/entries/${id}`);
  assert.equal(again.json.entry.changedSinceFeedback, false);
  assert.equal(again.json.entry.feedbackCount, 2);
  assert.match(again.json.entry.baselineText, /책 한 권/);
});

test('peer comments: guideline ack required, anonymous, stable alias per entry, differ across entries', async () => {
  const { call } = setup();
  await onboard(call, ALICE, '앨리스');
  await onboard(call, BOB, '밥이');
  await onboard(call, CAROL, '캐럴');
  const e1 = await writeFinal(call, ALICE, '일기 1');
  const e2 = await writeFinal(call, ALICE, '일기 2');

  const noAck = await call(BOB, 'POST', `/entries/${e1}/comments`, { thread: 'peer', text: '응원해요' });
  assert.equal(noAck.status, 400);
  assert.equal(noAck.json.code, 'ACK_REQUIRED');

  const c1 = await call(BOB, 'POST', `/entries/${e1}/comments`, { thread: 'peer', text: '응원해요', ack: true });
  assert.equal(c1.status, 200);
  const bobAlias = c1.json.comment.label;
  assert.ok(bobAlias && bobAlias !== '밥이');
  assert.equal(c1.json.comment.authorId, undefined, 'peer must not receive authorId');

  // 같은 일기에 다시 → 같은 별칭 / 대댓글에서도 유지
  const reply = await call(BOB, 'POST', `/entries/${e1}/comments`, { thread: 'peer', text: '추가로 답글', parentId: c1.json.comment.commentId, ack: true });
  assert.equal(reply.json.comment.label, bobAlias);
  // 다른 일기 → 다른 별칭
  const c2 = await call(BOB, 'POST', `/entries/${e2}/comments`, { thread: 'peer', text: '여기서도', ack: true });
  assert.notEqual(c2.json.comment.label, bobAlias);
  // 같은 일기의 다른 사람 → 다른 별칭
  const carolC = await call(CAROL, 'POST', `/entries/${e1}/comments`, { thread: 'peer', text: '저도 응원', ack: true });
  assert.notEqual(carolC.json.comment.label, bobAlias);

  // 대댓글에 대댓글 불가
  const nested = await call(CAROL, 'POST', `/entries/${e1}/comments`, { thread: 'peer', text: 'x', parentId: reply.json.comment.commentId, ack: true });
  assert.equal(nested.status, 400);

  // 작성자(앨리스)는 별칭만 보이고 실제 작성자는 모름
  const aliceView = await call(ALICE, 'GET', `/entries/${e1}`);
  assert.equal(aliceView.json.comments.length, 3);
  const raw = JSON.stringify(aliceView.json);
  assert.ok(!raw.includes('bob') && !raw.includes('밥이') && !raw.includes('carol') && !raw.includes('캐럴'));
  // 다른 참여자(밥)가 보는 화면에서도 타인의 정체는 알 수 없음
  const bobView = await call(BOB, 'GET', `/entries/${e1}`);
  assert.ok(!JSON.stringify(bobView.json).includes('carol'));
  assert.equal(bobView.json.comments.filter((c) => c.mine).length, 2);

  // 관리자는 실제 작성자를 볼 수 있음
  const adminView = await call(ADMIN, 'GET', `/entries/${e1}`);
  const byAlias = Object.fromEntries(adminView.json.comments.map((c) => [c.label, c.authorNickname]));
  assert.equal(byAlias[bobAlias], '밥이');
  assert.ok(Object.values(byAlias).includes('캐럴'));

  // 글쓴이는 댓글에 답글만 가능
  assert.equal((await call(ALICE, 'POST', `/entries/${e1}/comments`, { thread: 'peer', text: '혼자 댓글' })).status, 400);
  const ar = await call(ALICE, 'POST', `/entries/${e1}/comments`, { thread: 'peer', text: '고마워요', parentId: c1.json.comment.commentId });
  assert.equal(ar.json.comment.label, '글쓴이');
});

test('comment deletion: only own (or admin); keeps thread with blanked text', async () => {
  const { call } = setup();
  await onboard(call, ALICE, '앨리스');
  await onboard(call, BOB, '밥이');
  await onboard(call, CAROL, '캐럴');
  const id = await writeFinal(call, ALICE, '일기');
  const c = await call(BOB, 'POST', `/entries/${id}/comments`, { thread: 'peer', text: '지울 댓글', ack: true });
  const cid = c.json.comment.commentId;
  assert.equal((await call(CAROL, 'DELETE', `/entries/${id}/comments/${cid}`)).status, 403);
  assert.equal((await call(BOB, 'DELETE', `/entries/${id}/comments/${cid}`)).status, 200);
  const v = await call(ALICE, 'GET', `/entries/${id}`);
  assert.equal(v.json.comments[0].deleted, true);
  assert.equal(v.json.comments[0].text, '');
});

test('hidden entries: invisible to other members, visible to author and admin; admin can toggle', async () => {
  const { call } = setup();
  await onboard(call, ALICE, '앨리스');
  await onboard(call, BOB, '밥이');
  const id = await writeFinal(call, ALICE, '숨길 일기');
  assert.equal((await call(BOB, 'GET', '/entries')).json.entries.length, 1);

  assert.equal((await call(ALICE, 'PUT', `/admin/entries/${id}/hidden`, { hidden: true })).status, 403, 'only admin');
  assert.equal((await call(ADMIN, 'PUT', `/admin/entries/${id}/hidden`, { hidden: true })).status, 200);

  assert.equal((await call(BOB, 'GET', '/entries')).json.entries.length, 0);
  assert.equal((await call(BOB, 'GET', `/entries/${id}`)).status, 404);
  assert.equal((await call(BOB, 'POST', `/entries/${id}/comments`, { thread: 'peer', text: 'x', ack: true })).status, 404);
  const own = await call(ALICE, 'GET', `/entries/${id}`);
  assert.equal(own.status, 200);
  assert.equal(own.json.entry.hidden, true);
  assert.equal((await call(ADMIN, 'GET', `/entries/${id}`)).status, 200);
  assert.equal((await call(ALICE, 'GET', '/me')).json.entries[0].hidden, true);

  await call(ADMIN, 'PUT', `/admin/entries/${id}/hidden`, { hidden: false });
  assert.equal((await call(BOB, 'GET', '/entries')).json.entries.length, 1);
});

test('feed excludes own entries; admin endpoints reject members', async () => {
  const { call } = setup();
  await onboard(call, ALICE, '앨리스');
  await onboard(call, BOB, '밥이');
  await writeFinal(call, ALICE, '앨리스 글');
  await writeFinal(call, BOB, '밥 글');
  const feed = await call(ALICE, 'GET', '/entries');
  assert.deepEqual(feed.json.entries.map((e) => e.nickname), ['밥이']);
  assert.equal((await call(ALICE, 'GET', '/admin/overview')).status, 403);
  // 피드에는 작성자 userId 가 노출되지 않음
  assert.ok(!JSON.stringify(feed.json).includes('bob'));
});

test('overview: planned vs actual per phase, early and extra entries counted', async () => {
  const { call } = setup('2026-12-13T03:00:00Z'); // 프로그램 시작 전날 (선 작성 허용)
  await onboard(call, ALICE, '앨리스');
  await writeFinal(call, ALICE, '미리 쓴 1단계', 'p1');
  await writeFinal(call, ALICE, '미리 쓴 3단계', 'p3');
  for (let i = 0; i < 4; i += 1) await writeFinal(call, ALICE, `추가 ${i}`, 'p1');
  const ov = await call(ADMIN, 'GET', '/admin/overview');
  const [p1, p2, p3] = ov.json.members[0].phases;
  assert.equal(p1.done, 5); // 필수 3회를 넘겨 작성 가능
  assert.equal(p1.required, 3);
  assert.equal(p2.done, 0);
  assert.equal(p3.done, 1);
});

test('program closes after 2027-01-10 (KST) for members, not admin', async () => {
  const { call, setNow } = setup('2027-01-10T14:00:00Z'); // 01-10 23:00 KST: 아직 열림
  await onboard(call, ALICE, '앨리스');
  const id = await writeFinal(call, ALICE, '마지막 날', 'p4');
  setNow('2027-01-10T15:30:00Z'); // 01-11 00:30 KST
  assert.equal((await call(ALICE, 'POST', `/entries/${id}/publish`, { text: '수정' })).status, 403);
  assert.equal((await call(ALICE, 'POST', '/entries', { phaseId: 'p4' })).status, 403);
  assert.equal((await call(ALICE, 'GET', `/entries/${id}`)).status, 200, 'read-only still works');
  assert.equal((await call(ADMIN, 'POST', `/entries/${id}/comments`, { thread: 'feedback', text: '마무리 피드백' })).status, 200);
});

test('admin delete removes entry with its revisions, comments and aliases', async () => {
  const { call, db } = setup();
  await onboard(call, ALICE, '앨리스');
  await onboard(call, BOB, '밥이');
  const id = await writeFinal(call, ALICE, '삭제될 일기');
  await call(BOB, 'POST', `/entries/${id}/comments`, { thread: 'peer', text: '댓글', ack: true });
  assert.equal((await call(ADMIN, 'DELETE', `/admin/entries/${id}`)).status, 200);
  assert.ok(![...db.rows.values()].some((r) => r.pk === `ENTRY#${id}`));
  assert.equal((await call(ALICE, 'GET', `/entries/${id}`)).status, 404);
});

test('consult: availability within window/hours/future, admin confirms, conflicts rejected', async () => {
  const { call } = setup('2026-12-19T01:00:00Z'); // 12/19 10:00 KST
  await onboard(call, ALICE, '앨리스');
  await onboard(call, BOB, '밥이');
  const me = await call(ALICE, 'GET', '/me');
  assert.deepEqual(me.json.program.consults.map((c) => c.id), ['c1', 'c2', 'c3']);
  assert.deepEqual(me.json.consults, {});

  const ok1 = ['2026-12-19T15:00:00+09:00', '2026-12-20T14:00:00+09:00'];
  assert.equal((await call(ALICE, 'PUT', '/consult/c1', { slots: [] })).status, 400);
  assert.equal((await call(ALICE, 'PUT', '/consult/c1', { slots: ['2026-12-21T15:00:00+09:00'] })).status, 400, 'outside window');
  assert.equal((await call(ALICE, 'PUT', '/consult/c1', { slots: ['2026-12-19T15:30:00+09:00'] })).status, 400, 'on the hour');
  assert.equal((await call(ALICE, 'PUT', '/consult/c1', { slots: ['2026-12-19T07:00:00+09:00'] })).status, 400, 'hour range');
  assert.equal((await call(ALICE, 'PUT', '/consult/c1', { slots: ['2026-12-19T09:00:00+09:00'] })).status, 400, 'past');
  assert.equal((await call(ALICE, 'PUT', '/consult/c9', { slots: ok1 })).status, 404);
  assert.equal((await call(ALICE, 'PUT', '/consult/c1', { slots: ok1, note: '오후 선호' })).status, 200);
  assert.equal((await call(BOB, 'PUT', '/consult/c1', { slots: [ok1[0]] })).status, 200);

  assert.equal((await call(ALICE, 'PUT', '/admin/consult/alice/c1', { confirmed: ok1[0] })).status, 403);
  const c = await call(ADMIN, 'PUT', '/admin/consult/alice/c1', { confirmed: ok1[0] });
  assert.equal(c.status, 200);
  assert.equal(c.json.consult.confirmed, '2026-12-19T06:00:00.000Z');
  const clash = await call(ADMIN, 'PUT', '/admin/consult/bob/c1', { confirmed: ok1[0] });
  assert.equal(clash.status, 409);
  assert.equal((await call(ADMIN, 'PUT', '/admin/consult/bob/c2', { confirmed: ok1[0] })).status, 404, 'no availability submitted');

  // 참여자가 가능 시간을 수정해도 확정은 유지, 본인 화면에 확정 시간이 보임
  await call(ALICE, 'PUT', '/consult/c1', { slots: [ok1[1]] });
  const mine = await call(ALICE, 'GET', '/me');
  assert.equal(mine.json.consults.c1.confirmed, '2026-12-19T06:00:00.000Z');
  assert.equal(mine.json.consults.c1.slots.length, 1);

  const ov = await call(ADMIN, 'GET', '/admin/overview');
  const a = ov.json.members.find((m) => m.nickname === '앨리스');
  assert.equal(a.consults.c1.note, '오후 선호');
  assert.equal((await call(ADMIN, 'PUT', '/admin/consult/alice/c1', { confirmed: null })).json.consult.confirmed, null);
});

test('consult: closed after window end; c3 (정식 서비스 상담) opens in January', async () => {
  const { call, setNow } = setup('2026-12-21T01:00:00Z');
  await onboard(call, ALICE, '앨리스');
  assert.equal((await call(ALICE, 'PUT', '/consult/c1', { slots: ['2026-12-20T14:00:00+09:00'] })).status, 403);
  assert.equal((await call(ALICE, 'PUT', '/consult/c3', { slots: ['2027-01-09T11:00:00+09:00'] })).status, 200);
  setNow('2027-02-01T01:00:00Z');
  assert.equal((await call(ALICE, 'PUT', '/consult/c3', { slots: ['2027-01-09T11:00:00+09:00'] })).status, 403);
});
