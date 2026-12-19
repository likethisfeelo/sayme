/**
 * Lambda: sayme-diary
 *
 * 승인된 사용자(Cognito 그룹 `diary`) 전용 일기 프로그램. 단일 Lambda + 내부 라우팅.
 * API Gateway: /diary/{proxy+}  ANY → Lambda 프록시 통합
 *
 * [참여자]
 *   GET    /diary/me                          일정(program) + 내 프로필/계획/일기 요약
 *   PUT    /diary/me/profile                  온보딩 { nickname, consent:true }
 *   PUT    /diary/plan/{phaseId}              이번 단계에 일기 쓸 날짜·시간 { slots:[ISO...] }
 *   PUT    /diary/consult/{consultId}         상담 가능한 날짜·시간 { slots:[ISO...], note? }
 *   GET    /diary/entries                     다른 사람들의 공개 일기 목록 (숨김 제외)
 *   POST   /diary/entries                     일기 시작 { phaseId, text? }  → 임시저장 상태
 *   PUT    /diary/entries/{id}/draft          임시저장 { text }   (최종본과 별도 저장)
 *   POST   /diary/entries/{id}/publish        최종 제출/수정 { text? }  (text 생략 시 임시저장본)
 *   DELETE /diary/entries/{id}                제출 전 임시 일기 삭제
 *   GET    /diary/entries/{id}                상세 (+댓글, 작성자/관리자는 수정이력)
 *   POST   /diary/entries/{id}/comments       댓글/대댓글 { thread:'peer'|'feedback', text, parentId?, ack? }
 *   DELETE /diary/entries/{id}/comments/{cid} 내 댓글 삭제
 *
 * [관리자] (cognito:groups 에 Admins)
 *   GET    /diary/admin/overview              참여자별·단계별 계획 vs 실제 작성 현황
 *   PUT    /diary/admin/consult/{userId}/{consultId}  상담 시간 확정/취소 { confirmed: ISO|null }
 *   PUT    /diary/admin/entries/{id}/hidden   다른 참여자에게 숨기기/보이기 { hidden }
 *   DELETE /diary/admin/entries/{id}          일기 삭제
 *   (댓글/피드백은 참여자와 같은 comments 엔드포인트 사용. 관리자는 익명 댓글의 실제 작성자 확인 가능)
 *
 * 테이블: sayme-diary (PK pk, SK sk, GSI gsi1: gsi1pk/gsi1sk)
 *   USER#<uid>   / PROFILE | PLAN#<phaseId> | CONSULT#<consultId>
 *   ENTRY#<id>   / META | REV#0001.. | CMT#<iso>#<cid> | ALIAS#<alias>
 */
const crypto = require('crypto');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, PutCommand, GetCommand, QueryCommand, DeleteCommand } = require('@aws-sdk/lib-dynamodb');

const { authenticate } = require('./lib/auth');
const { PROGRAM, kstDate, getPhase, getConsult, currentPhase, isOpen } = require('./lib/program');
const { aliasAt, startIndex, ALIAS_COUNT } = require('./lib/alias');

const TABLE_NAME = process.env.DIARY_TABLE || 'sayme-diary';
const GSI = process.env.DIARY_GSI || 'gsi1';
const ROUTE_PREFIX = '/diary';
const MEMBER_GROUP = process.env.DIARY_GROUP || 'diary';
const MAX_OPEN_DRAFTS = 10;
const RESERVED_NICKNAMES = ['관리자', '운영자', '글쓴이', '익명', 'admin'];

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
};

let defaultDocClient = null;
function getDocClient() {
  if (!defaultDocClient) {
    const client = new DynamoDBClient({ region: process.env.AWS_REGION || 'ap-northeast-2' });
    defaultDocClient = DynamoDBDocumentClient.from(client, { marshallOptions: { removeUndefinedValues: true } });
  }
  return defaultDocClient;
}

// ---------- 공통 유틸 ----------

class HttpError extends Error {
  constructor(statusCode, message, extra = {}) {
    super(message);
    this.statusCode = statusCode;
    this.extra = extra;
  }
}

const respond = (statusCode, body) => ({
  statusCode,
  headers: JSON_HEADERS,
  body: typeof body === 'string' ? body : JSON.stringify(body),
});
const ok = (body) => respond(200, { success: true, ...body });

const getMethod = (event) => (event.httpMethod || event.requestContext?.http?.method || 'GET').toUpperCase();

function getSubPath(event) {
  let path = event.path || event.rawPath || '/';
  if (event.pathParameters?.proxy !== undefined) {
    path = `/${event.pathParameters.proxy}`;
  } else {
    const idx = path.indexOf(ROUTE_PREFIX);
    path = idx >= 0 ? path.slice(idx + ROUTE_PREFIX.length) : path;
  }
  path = path.replace(/\/+$/, '');
  return path === '' ? '/' : path;
}

function parseBody(event) {
  if (!event.body) return {};
  try {
    const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf-8') : event.body;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    throw new HttpError(400, '요청 본문(JSON) 형식이 올바르지 않습니다.');
  }
}

const cleanString = (v, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const charCount = (s) => Array.from(s || '').length;
const normalizeText = (s) => String(s ?? '').replace(/\r\n?/g, '\n');

const userKey = (userId) => `USER#${userId}`;
const entryKey = (entryId) => `ENTRY#${entryId}`;

// ---------- 핸들러 팩토리 (테스트를 위해 의존성 주입 가능) ----------

function createHandler(deps = {}) {
  const db = () => deps.docClient || getDocClient();
  const authDeps = deps.verifyToken ? { verifyToken: deps.verifyToken } : {};
  const clock = () => (deps.now ? new Date(deps.now()) : new Date());
  const nowIso = () => clock().toISOString();

  // ----- DB 헬퍼 -----
  const getItem = async (pk, sk) => (await db().send(new GetCommand({ TableName: TABLE_NAME, Key: { pk, sk } }))).Item || null;
  const putItem = (Item, condition) =>
    db().send(new PutCommand({ TableName: TABLE_NAME, Item, ...(condition ? { ConditionExpression: condition } : {}) }));
  const delItem = (pk, sk) => db().send(new DeleteCommand({ TableName: TABLE_NAME, Key: { pk, sk } }));

  async function queryAll(params) {
    let items = [];
    let lastKey;
    do {
      const res = await db().send(new QueryCommand({ TableName: TABLE_NAME, ...params, ...(lastKey ? { ExclusiveStartKey: lastKey } : {}) }));
      items = items.concat(res.Items || []);
      lastKey = res.LastEvaluatedKey;
    } while (lastKey);
    return items;
  }
  const queryPartition = (pk, prefix) =>
    queryAll(prefix
      ? { KeyConditionExpression: 'pk = :pk AND begins_with(sk, :sk)', ExpressionAttributeValues: { ':pk': pk, ':sk': prefix } }
      : { KeyConditionExpression: 'pk = :pk', ExpressionAttributeValues: { ':pk': pk } });
  const queryIndex = (gsi1pk, newestFirst = true) =>
    queryAll({ IndexName: GSI, KeyConditionExpression: 'gsi1pk = :p', ExpressionAttributeValues: { ':p': gsi1pk }, ScanIndexForward: !newestFirst });

  // ----- 권한/기간 -----
  function requireMember(auth) {
    if (auth.isAdmin) return;
    if (!auth.groups.includes(MEMBER_GROUP)) {
      throw new HttpError(403, '승인된 사용자만 이용할 수 있는 서비스입니다.', { code: 'NOT_APPROVED' });
    }
  }
  function requireOpen(auth) {
    if (auth.isAdmin) return;
    if (!isOpen(kstDate(nowIso()))) throw new HttpError(403, '프로그램이 종료되어 더 이상 작성하거나 수정할 수 없습니다.', { code: 'PROGRAM_CLOSED' });
  }

  async function getProfile(userId) {
    return getItem(userKey(userId), 'PROFILE');
  }
  async function requireProfile(auth) {
    const profile = await getProfile(auth.userId);
    if (!profile) throw new HttpError(409, '먼저 온보딩(닉네임 설정)을 완료해 주세요.', { code: 'NOT_ONBOARDED' });
    return profile;
  }

  async function requireEntry(entryId) {
    const entry = await getItem(entryKey(entryId), 'META');
    if (!entry) throw new HttpError(404, '일기를 찾을 수 없습니다.');
    return entry;
  }

  /** 열람 권한: 관리자(임시 일기 제외) / 작성자 / 공개 중인 최종 일기의 다른 참여자 */
  function canView(entry, auth) {
    if (entry.userId === auth.userId) return true;
    if (entry.status !== 'final') return false;
    if (auth.isAdmin) return true;
    return !entry.hidden;
  }
  async function requireViewable(entryId, auth) {
    const entry = await requireEntry(entryId);
    if (!canView(entry, auth)) throw new HttpError(404, '일기를 찾을 수 없습니다.');
    return entry;
  }

  // ----- 뷰 -----
  const wordsFor = (entry) => ({
    entryId: entry.entryId,
    phaseId: entry.phaseId,
    status: entry.status,
    submittedAt: entry.submittedAt || null,
    lastEditedAt: entry.lastEditedAt || null,
    createdAt: entry.createdAt,
    revisionCount: entry.revisionCount || 0,
    charCount: entry.text ? charCount(entry.text) : 0,
  });

  /** 내 일기 요약 (임시저장 포함) */
  const ownSummary = (entry) => ({
    ...wordsFor(entry),
    preview: (entry.text || entry.draftText || '').slice(0, 80),
    hasDraft: !!entry.draftText,
    draftSavedAt: entry.draftSavedAt || null,
    hidden: !!entry.hidden,
    feedbackCount: entry.feedbackCount || 0,
    changedSinceFeedback: changedSinceFeedback(entry),
  });

  const changedSinceFeedback = (entry) =>
    !!entry.editedAfterFeedbackAt && !!entry.lastFeedbackAt && entry.editedAfterFeedbackAt > entry.lastFeedbackAt;

  function shapeComment(c, { viewer, isAdmin }) {
    const base = {
      commentId: c.commentId,
      thread: c.thread,
      role: c.role,
      label: c.role === 'admin' ? '관리자' : c.role === 'author' ? '글쓴이' : c.alias,
      text: c.deleted ? '' : c.text,
      deleted: !!c.deleted,
      parentId: c.parentId || null,
      createdAt: c.createdAt,
      mine: c.authorId === viewer.userId,
    };
    // 익명 댓글의 실제 작성자는 관리자에게만 공개
    if (isAdmin && c.role === 'peer') base.authorId = c.authorId;
    return base;
  }

  async function nicknameMap(userIds) {
    const map = {};
    await Promise.all([...new Set(userIds)].map(async (id) => {
      const p = await getProfile(id);
      map[id] = p?.nickname || '(알 수 없음)';
    }));
    return map;
  }

  async function listComments(entry, auth) {
    const items = await queryPartition(entryKey(entry.entryId), 'CMT#');
    const isOwner = entry.userId === auth.userId;
    const canSeeFeedback = isOwner || auth.isAdmin;
    const visible = items.filter((c) => (c.thread === 'feedback' ? canSeeFeedback : true));
    const shaped = visible.map((c) => shapeComment(c, { viewer: auth, isAdmin: auth.isAdmin }));
    if (auth.isAdmin) {
      const peers = shaped.filter((c) => c.authorId);
      const names = await nicknameMap(peers.map((c) => c.authorId));
      peers.forEach((c) => { c.authorNickname = names[c.authorId]; });
    }
    return shaped;
  }

  // ----- 별칭 -----
  async function aliasFor(entryId, userId) {
    const existing = await queryPartition(entryKey(entryId), 'ALIAS#');
    const mine = existing.find((a) => a.userId === userId);
    if (mine) return mine.alias;
    const taken = new Set(existing.map((a) => a.alias));
    const start = startIndex(entryId, userId);
    for (let i = 0; i < ALIAS_COUNT; i += 1) {
      const alias = aliasAt(start + i);
      if (taken.has(alias)) continue;
      try {
        await putItem({ pk: entryKey(entryId), sk: `ALIAS#${alias}`, alias, userId, createdAt: nowIso() }, 'attribute_not_exists(pk)');
        return alias;
      } catch (error) {
        if (error.name !== 'ConditionalCheckFailedException') throw error;
      }
    }
    throw new HttpError(500, '익명 이름을 만들 수 없습니다.');
  }

  // ----- 참여자 라우트 -----

  async function getMe(auth) {
    const today = kstDate(nowIso());
    const [profile, planItems, consultItems, entries] = await Promise.all([
      getProfile(auth.userId),
      queryPartition(userKey(auth.userId), 'PLAN#'),
      queryPartition(userKey(auth.userId), 'CONSULT#'),
      queryIndex('ENTRY').then((all) => all.filter((e) => e.userId === auth.userId)),
    ]);
    const plans = {};
    for (const p of planItems) plans[p.phaseId] = { slots: p.slots, updatedAt: p.updatedAt };
    const consults = Object.fromEntries(consultItems.map((c) => [c.consultId, consultView(c)]));
    return ok({
      program: PROGRAM,
      today,
      currentPhaseId: currentPhase(today).id,
      open: isOpen(today),
      isAdmin: auth.isAdmin,
      profile: profile ? { nickname: profile.nickname, createdAt: profile.createdAt } : null,
      plans,
      consults,
      entries: entries.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')).map(ownSummary),
    });
  }

  async function saveProfile(event, auth) {
    requireOpen(auth);
    const body = parseBody(event);
    const nickname = cleanString(body.nickname, 30);
    if (charCount(nickname) < 2 || charCount(nickname) > 12) throw new HttpError(400, '닉네임은 2~12자로 입력해 주세요.');
    if (!/^[\p{L}\p{N}_ ]+$/u.test(nickname)) throw new HttpError(400, '닉네임에는 글자, 숫자, 밑줄(_), 공백만 쓸 수 있어요.');
    if (RESERVED_NICKNAMES.includes(nickname.toLowerCase())) throw new HttpError(400, '사용할 수 없는 닉네임입니다.');

    const existing = await getProfile(auth.userId);
    if (!existing && body.consent !== true) throw new HttpError(400, '공개 범위 안내에 동의해 주세요.');

    const profiles = await queryIndex('PROFILE');
    if (profiles.some((p) => p.userId !== auth.userId && p.nickname.toLowerCase() === nickname.toLowerCase())) {
      throw new HttpError(409, '이미 사용 중인 닉네임입니다.');
    }

    const now = nowIso();
    const item = {
      pk: userKey(auth.userId),
      sk: 'PROFILE',
      userId: auth.userId,
      nickname,
      username: auth.username || existing?.username || null,
      email: auth.email || existing?.email || null,
      consentAt: existing?.consentAt || now,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
      gsi1pk: 'PROFILE',
      gsi1sk: existing?.createdAt || now,
    };
    await putItem(item);
    return ok({ profile: { nickname, createdAt: item.createdAt } });
  }

  /** '2026-12-15T20:00:00+09:00' 같은 ISO → UTC ISO */
  function parseSlot(value) {
    if (typeof value !== 'string' || !/(Z|[+-]\d{2}:?\d{2})$/.test(value.trim())) {
      throw new HttpError(400, '날짜와 시간 형식이 올바르지 않습니다.');
    }
    const ms = Date.parse(value.trim());
    if (Number.isNaN(ms)) throw new HttpError(400, '날짜와 시간 형식이 올바르지 않습니다.');
    return new Date(ms).toISOString();
  }

  async function savePlan(event, auth, phaseId) {
    requireOpen(auth);
    await requireProfile(auth);
    const phase = getPhase(phaseId);
    if (!phase) throw new HttpError(404, '존재하지 않는 단계입니다.');
    const body = parseBody(event);
    if (!Array.isArray(body.slots)) throw new HttpError(400, '일기 쓸 날짜와 시간을 지정해 주세요.');
    const slots = [...new Set(body.slots.map(parseSlot))].sort();
    if (slots.length !== phase.required) {
      throw new HttpError(400, `${phase.label}에는 ${phase.required}번의 날짜·시간을 지정해 주세요. (서로 다른 시간이어야 해요)`);
    }
    for (const s of slots) {
      const dt = new Date(s);
      if (dt.getUTCMinutes() !== 0 || dt.getUTCSeconds() !== 0) throw new HttpError(400, '시간은 정각(00분)으로만 정할 수 있어요.');
      const d = kstDate(s);
      if (d < phase.start || d > phase.end) {
        throw new HttpError(400, `${phase.label}(${phase.start.slice(5)} ~ ${phase.end.slice(5)}) 기간 안의 날짜를 골라 주세요.`);
      }
    }

    const existing = await getItem(userKey(auth.userId), `PLAN#${phaseId}`);
    const now = nowIso();
    const history = [...(existing?.history || []), { at: now, slots }].slice(-20);
    await putItem({ pk: userKey(auth.userId), sk: `PLAN#${phaseId}`, userId: auth.userId, phaseId, slots, updatedAt: now, createdAt: existing?.createdAt || now, history });
    return ok({ phaseId, plan: { slots, updatedAt: now } });
  }

  const consultView = (c) => ({ slots: c.slots || [], note: c.note || '', confirmed: c.confirmed || null, updatedAt: c.updatedAt });

  async function saveConsult(event, auth, consultId) {
    await requireProfile(auth);
    const consult = getConsult(consultId);
    if (!consult) throw new HttpError(404, '존재하지 않는 상담입니다.');
    const now = nowIso();
    if (!auth.isAdmin && kstDate(now) > consult.end) throw new HttpError(403, '신청 기간이 지났어요.', { code: 'CONSULT_CLOSED' });
    const body = parseBody(event);
    if (!Array.isArray(body.slots)) throw new HttpError(400, '가능한 날짜와 시간을 골라 주세요.');
    const slots = [...new Set(body.slots.map(parseSlot))].sort();
    if (slots.length < 1) throw new HttpError(400, '가능한 시간을 하나 이상 골라 주세요.');
    if (slots.length > PROGRAM.maxConsultSlots) throw new HttpError(400, `가능한 시간은 최대 ${PROGRAM.maxConsultSlots}개까지 고를 수 있어요.`);
    const { from, to } = PROGRAM.consultHours;
    for (const s of slots) {
      const d = kstDate(s);
      const dt = new Date(s);
      if (dt.getUTCMinutes() !== 0 || dt.getUTCSeconds() !== 0) throw new HttpError(400, '시간은 정각(00분)으로만 정할 수 있어요.');
      if (d < consult.start || d > consult.end) throw new HttpError(400, `${consult.label}은 ${consult.start.slice(5)} ~ ${consult.end.slice(5)} 사이에서 골라 주세요.`);
      const hour = Number(new Date(new Date(s).getTime() + 9 * 3600 * 1000).toISOString().slice(11, 13));
      if (hour < from || hour > to) throw new HttpError(400, `상담은 ${from}:00 ~ ${to}:00 사이에 시작할 수 있어요.`);
      if (!auth.isAdmin && s <= now) throw new HttpError(400, '이미 지난 시간은 고를 수 없어요.');
    }
    const existing = await getItem(userKey(auth.userId), `CONSULT#${consultId}`);
    const item = {
      pk: userKey(auth.userId),
      sk: `CONSULT#${consultId}`,
      userId: auth.userId,
      consultId,
      slots,
      note: body.note === undefined ? (existing?.note || '') : cleanString(body.note, 200),
      confirmed: existing?.confirmed || undefined,
      confirmedAt: existing?.confirmedAt || undefined,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
      gsi1pk: 'CONSULT',
      gsi1sk: `${consultId}#${auth.userId}`,
    };
    await putItem(item);
    return ok({ consultId, consult: consultView(item) });
  }

  async function adminConfirmConsult(event, userId, consultId) {
    const consult = getConsult(consultId);
    if (!consult) throw new HttpError(404, '존재하지 않는 상담입니다.');
    const item = await getItem(userKey(userId), `CONSULT#${consultId}`);
    if (!item) throw new HttpError(404, '참여자가 아직 가능한 시간을 알려주지 않았어요.');
    const body = parseBody(event);
    if (body.confirmed === null) {
      item.confirmed = undefined;
      item.confirmedAt = undefined;
    } else {
      const slot = parseSlot(body.confirmed);
      const d = kstDate(slot);
      if (d < consult.start || d > consult.end) throw new HttpError(400, '상담 기간 밖의 시간입니다.');
      const others = (await queryIndex('CONSULT')).filter((c) => c.consultId === consultId && c.userId !== userId && c.confirmed === slot);
      if (others.length) throw new HttpError(409, '같은 시간에 이미 다른 참여자의 상담이 확정되어 있어요.');
      item.confirmed = slot;
      item.confirmedAt = nowIso();
    }
    await putItem(item);
    return ok({ consultId, userId, consult: consultView(item) });
  }

  async function feed(auth) {
    await requireProfile(auth);
    const all = (await queryIndex('ENTRY')).filter((e) => e.status === 'final' && e.userId !== auth.userId && !e.hidden);
    const names = await nicknameMap(all.map((e) => e.userId));
    const counts = await Promise.all(all.map(async (e) => {
      const items = await queryPartition(entryKey(e.entryId), 'CMT#');
      return items.filter((c) => c.thread === 'peer' && !c.deleted).length;
    }));
    return ok({
      entries: all
        .sort((a, b) => (b.submittedAt || '').localeCompare(a.submittedAt || ''))
        .map((e, i) => ({ ...wordsFor(e), nickname: names[e.userId], preview: e.text.slice(0, 120), commentCount: counts[i] })),
    });
  }

  function validateText(raw, { required }) {
    const text = normalizeText(raw);
    const n = charCount(text);
    if (required && !text.trim()) throw new HttpError(400, '내용을 입력해 주세요.');
    if (n > PROGRAM.maxChars) throw new HttpError(400, `일기는 ${PROGRAM.maxChars}자까지 쓸 수 있어요. (현재 ${n}자)`);
    return text;
  }

  async function createEntry(event, auth) {
    requireOpen(auth);
    await requireProfile(auth);
    const body = parseBody(event);
    const phase = getPhase(body.phaseId);
    if (!phase) throw new HttpError(400, '단계를 선택해 주세요.');
    const text = body.text === undefined ? '' : validateText(body.text, { required: false });

    const mine = (await queryIndex('ENTRY')).filter((e) => e.userId === auth.userId && e.status === 'draft');
    if (mine.length >= MAX_OPEN_DRAFTS) throw new HttpError(400, '제출하지 않은 일기가 너무 많아요. 먼저 정리해 주세요.');

    const now = nowIso();
    const entry = {
      pk: entryKey(crypto.randomUUID()),
      sk: 'META',
      userId: auth.userId,
      phaseId: phase.id,
      status: 'draft',
      draftText: text || undefined,
      draftSavedAt: text ? now : undefined,
      revisionCount: 0,
      hidden: false,
      feedbackCount: 0,
      createdAt: now,
      gsi1pk: 'ENTRY',
    };
    entry.entryId = entry.pk.slice('ENTRY#'.length);
    entry.gsi1sk = `${now}#${entry.entryId}`;
    await putItem(entry, 'attribute_not_exists(pk)');
    return ok({ entry: ownSummary(entry) });
  }

  async function requireOwn(entryId, auth) {
    const entry = await requireEntry(entryId);
    if (entry.userId !== auth.userId) throw new HttpError(404, '일기를 찾을 수 없습니다.');
    return entry;
  }

  async function saveDraft(event, auth, entryId) {
    requireOpen(auth);
    const entry = await requireOwn(entryId, auth);
    const body = parseBody(event);
    const text = validateText(body.text, { required: false });
    entry.draftText = text || undefined;
    entry.draftSavedAt = text ? nowIso() : undefined;
    await putItem(entry);
    return ok({ entry: ownSummary(entry) });
  }

  async function publish(event, auth, entryId) {
    requireOpen(auth);
    const entry = await requireOwn(entryId, auth);
    const body = parseBody(event);
    const text = validateText(body.text !== undefined ? body.text : entry.draftText, { required: true });
    const now = nowIso();

    if (entry.status === 'final' && text === entry.text) throw new HttpError(400, '변경된 내용이 없습니다.');

    const rev = (entry.revisionCount || 0) + 1;
    const afterFeedback = entry.status === 'final' && !!entry.lastFeedbackAt;
    await putItem({
      pk: entryKey(entryId),
      sk: `REV#${String(rev).padStart(4, '0')}`,
      entryId,
      rev,
      text,
      at: now,
      afterFeedback,
      charCount: charCount(text),
    });

    if (entry.status !== 'final') {
      entry.status = 'final';
      entry.submittedAt = now;
    } else if (afterFeedback) {
      entry.editedAfterFeedbackAt = now;
    }
    entry.text = text;
    entry.lastEditedAt = now;
    entry.revisionCount = rev;
    entry.draftText = undefined; // 제출하면 임시저장본은 비움
    entry.draftSavedAt = undefined;
    await putItem(entry);
    return ok({ entry: ownSummary(entry), message: rev === 1 ? '일기를 제출했어요.' : '수정본을 저장했어요. 이전 버전은 이력에 남아 있어요.' });
  }

  async function deleteDraftEntry(auth, entryId) {
    requireOpen(auth);
    const entry = await requireOwn(entryId, auth);
    if (entry.status === 'final') throw new HttpError(400, '제출된 일기는 삭제할 수 없어요. 수정은 가능해요.');
    await delItem(entry.pk, 'META');
    return ok({ entryId });
  }

  async function getEntry(auth, entryId) {
    const entry = await requireViewable(entryId, auth);
    const isOwner = entry.userId === auth.userId;
    const privileged = isOwner || auth.isAdmin;
    const [comments, profile] = await Promise.all([
      entry.status === 'final' ? listComments(entry, auth) : [],
      getProfile(entry.userId),
    ]);

    const view = {
      ...wordsFor(entry),
      nickname: profile?.nickname || '(알 수 없음)',
      mine: isOwner,
      text: entry.text || '',
    };
    if (privileged) {
      view.hidden = !!entry.hidden;
      view.feedbackCount = entry.feedbackCount || 0;
      view.firstFeedbackAt = entry.firstFeedbackAt || null;
      view.lastFeedbackAt = entry.lastFeedbackAt || null;
      view.baselineText = entry.feedbackBaseline ?? null; // 마지막 피드백 시점의 본문 (수정·추가 표시 기준)
      view.changedSinceFeedback = changedSinceFeedback(entry);
    }
    if (isOwner) {
      view.draftText = entry.draftText || '';
      view.draftSavedAt = entry.draftSavedAt || null;
    }

    let revisions = [];
    if (privileged && entry.status === 'final') {
      revisions = (await queryPartition(entryKey(entryId), 'REV#')).map((r) => ({
        rev: r.rev, at: r.at, text: r.text, afterFeedback: !!r.afterFeedback, charCount: r.charCount,
      }));
    }

    const out = { entry: view, comments, revisions, program: { maxChars: PROGRAM.maxChars, maxCommentChars: PROGRAM.maxCommentChars } };
    if (auth.isAdmin) out.author = { userId: entry.userId, nickname: profile?.nickname || null, username: profile?.username || null, email: profile?.email || null };
    return ok(out);
  }

  async function addComment(event, auth, entryId) {
    requireOpen(auth);
    const entry = await requireViewable(entryId, auth);
    if (entry.status !== 'final') throw new HttpError(400, '제출된 일기에만 댓글을 남길 수 있어요.');
    const isOwner = entry.userId === auth.userId;
    const body = parseBody(event);
    const text = normalizeText(cleanString(body.text, PROGRAM.maxCommentChars + 1)).trim();
    if (!text) throw new HttpError(400, '내용을 입력해 주세요.');
    if (charCount(text) > PROGRAM.maxCommentChars) throw new HttpError(400, `댓글은 ${PROGRAM.maxCommentChars}자까지 쓸 수 있어요.`);

    const thread = body.thread === 'feedback' ? 'feedback' : 'peer';
    let parent = null;
    if (body.parentId) {
      const items = await queryPartition(entryKey(entryId), 'CMT#');
      parent = items.find((c) => c.commentId === body.parentId) || null;
      if (!parent || parent.deleted) throw new HttpError(404, '댓글을 찾을 수 없습니다.');
      if (parent.parentId) throw new HttpError(400, '대댓글에는 다시 답글을 달 수 없어요. 원 댓글에 이어서 남겨 주세요.');
      if (parent.thread !== thread) throw new HttpError(400, '잘못된 요청입니다.');
    }

    // 역할 결정
    let role;
    if (auth.isAdmin) role = 'admin';
    else if (isOwner) role = 'author';
    else role = 'peer';

    if (thread === 'feedback') {
      // 피드백 스레드: 관리자가 시작, 작성자는 답글만 (작성자·관리자 외에는 접근 불가)
      if (role === 'peer') throw new HttpError(403, '권한이 없습니다.');
      if (role === 'author' && !parent) throw new HttpError(400, '관리자 피드백에 답글로 남겨 주세요.');
    } else {
      if (role === 'author' && !parent) throw new HttpError(400, '내 일기에는 댓글에 대한 답글로만 남길 수 있어요.');
      if (role === 'peer') {
        await requireProfile(auth);
        if (body.ack !== true) throw new HttpError(400, '댓글 작성 안내를 확인해 주세요.', { code: 'ACK_REQUIRED' });
      }
    }

    const now = nowIso();
    const commentId = crypto.randomUUID().slice(0, 12);
    const comment = {
      pk: entryKey(entryId),
      sk: `CMT#${now}#${commentId}`,
      entryId,
      commentId,
      thread,
      role,
      text,
      parentId: parent?.commentId || undefined,
      authorId: auth.userId,
      alias: role === 'peer' ? await aliasFor(entryId, auth.userId) : undefined,
      createdAt: now,
    };
    await putItem(comment);

    // 관리자 피드백(최상위)이면 이후 수정·추가를 구분하기 위한 기준 시점/본문을 기록
    if (thread === 'feedback' && role === 'admin' && !parent) {
      entry.feedbackCount = (entry.feedbackCount || 0) + 1;
      entry.firstFeedbackAt = entry.firstFeedbackAt || now;
      entry.lastFeedbackAt = now;
      entry.feedbackBaseline = entry.text;
      await putItem(entry);
    }

    return ok({ comment: shapeComment(comment, { viewer: auth, isAdmin: auth.isAdmin }) });
  }

  async function deleteComment(auth, entryId, commentId) {
    requireOpen(auth);
    const entry = await requireViewable(entryId, auth);
    const items = await queryPartition(entryKey(entryId), 'CMT#');
    const target = items.find((c) => c.commentId === commentId);
    if (!target) throw new HttpError(404, '댓글을 찾을 수 없습니다.');
    if (target.thread === 'feedback' && entry.userId !== auth.userId && !auth.isAdmin) throw new HttpError(404, '댓글을 찾을 수 없습니다.');
    if (target.authorId !== auth.userId && !auth.isAdmin) throw new HttpError(403, '내가 쓴 댓글만 삭제할 수 있어요.');
    // 답글 흐름이 끊기지 않도록 내용만 비움
    await putItem({ ...target, deleted: true, text: '', deletedAt: nowIso() });
    return ok({ commentId });
  }

  // ----- 관리자 라우트 -----

  async function adminOverview() {
    const [profiles, entries] = await Promise.all([queryIndex('PROFILE', false), queryIndex('ENTRY')]);
    const members = await Promise.all(profiles.map(async (p) => {
      const planItems = await queryPartition(userKey(p.userId), 'PLAN#');
      const consultItems = await queryPartition(userKey(p.userId), 'CONSULT#');
      const consults = Object.fromEntries(consultItems.map((c) => [c.consultId, consultView(c)]));
      const plans = Object.fromEntries(planItems.map((x) => [x.phaseId, { slots: x.slots, updatedAt: x.updatedAt, changes: Math.max(0, (x.history || []).length - 1) }]));
      const mine = entries.filter((e) => e.userId === p.userId);
      const phases = PROGRAM.phases.map((ph) => {
        const inPhase = mine.filter((e) => e.phaseId === ph.id);
        const finals = inPhase.filter((e) => e.status === 'final').sort((a, b) => a.submittedAt.localeCompare(b.submittedAt));
        return {
          phaseId: ph.id,
          required: ph.required,
          plan: plans[ph.id] || null,
          done: finals.length,
          draftCount: inPhase.filter((e) => e.status === 'draft' && e.draftText).length,
          entries: finals.map((e) => ({
            ...wordsFor(e),
            hidden: !!e.hidden,
            feedbackCount: e.feedbackCount || 0,
            changedSinceFeedback: changedSinceFeedback(e),
            preview: e.text.slice(0, 60),
          })),
        };
      });
      return { userId: p.userId, nickname: p.nickname, username: p.username, email: p.email, joinedAt: p.createdAt, phases, consults };
    }));
    return ok({ program: PROGRAM, today: kstDate(nowIso()), members });
  }

  async function adminSetHidden(event, entryId) {
    const entry = await requireEntry(entryId);
    if (entry.status !== 'final') throw new HttpError(400, '제출된 일기만 공개 여부를 바꿀 수 있어요.');
    const body = parseBody(event);
    if (typeof body.hidden !== 'boolean') throw new HttpError(400, 'hidden 값(true/false)이 필요합니다.');
    entry.hidden = body.hidden;
    entry.hiddenAt = body.hidden ? nowIso() : undefined;
    await putItem(entry);
    return ok({ entryId, hidden: entry.hidden });
  }

  async function adminDelete(entryId) {
    const entry = await requireEntry(entryId);
    const children = await queryPartition(entryKey(entryId));
    await Promise.all(children.map((c) => delItem(c.pk, c.sk)));
    return ok({ entryId: entry.entryId });
  }

  // ----- 라우터 -----

  return async function handler(event) {
    const method = getMethod(event);
    if (method === 'OPTIONS') return respond(200, '');

    const path = getSubPath(event);
    const seg = path.split('/').filter(Boolean);

    try {
      let auth;
      try {
        auth = await authenticate(event, authDeps);
      } catch (error) {
        console.warn('auth failed:', error.message);
        throw new HttpError(401, '로그인이 만료되었습니다. 다시 로그인해 주세요.');
      }
      if (!auth) throw new HttpError(401, '로그인이 필요합니다.');

      // /me 는 승인 여부와 관계없이 응답 (프론트가 안내 화면을 그리도록 approved 로 구분)
      if (seg[0] === 'me' && seg.length === 1 && method === 'GET') {
        if (!auth.isAdmin && !auth.groups.includes(MEMBER_GROUP)) {
          return ok({ approved: false, program: { title: PROGRAM.title, start: PROGRAM.start, end: PROGRAM.end } });
        }
        const res = await getMe(auth);
        return { ...res, body: JSON.stringify({ ...JSON.parse(res.body), approved: true }) };
      }

      requireMember(auth);

      if (seg[0] === 'admin') {
        if (!auth.isAdmin) throw new HttpError(403, '관리자 권한이 필요합니다.');
        if (seg[1] === 'overview' && seg.length === 2 && method === 'GET') return await adminOverview();
        if (seg[1] === 'consult' && seg.length === 4 && method === 'PUT') return await adminConfirmConsult(event, seg[2], seg[3]);
        if (seg[1] === 'entries' && seg.length === 4 && seg[3] === 'hidden' && method === 'PUT') return await adminSetHidden(event, seg[2]);
        if (seg[1] === 'entries' && seg.length === 3 && method === 'DELETE') return await adminDelete(seg[2]);
        throw new HttpError(404, `Not found: ${method} ${path}`);
      }

      if (seg[0] === 'me' && seg[1] === 'profile' && seg.length === 2 && method === 'PUT') return await saveProfile(event, auth);
      if (seg[0] === 'plan' && seg.length === 2 && method === 'PUT') return await savePlan(event, auth, seg[1]);
      if (seg[0] === 'consult' && seg.length === 2 && method === 'PUT') return await saveConsult(event, auth, seg[1]);

      if (seg[0] === 'entries') {
        if (seg.length === 1 && method === 'GET') return await feed(auth);
        if (seg.length === 1 && method === 'POST') return await createEntry(event, auth);
        if (seg.length === 2 && method === 'GET') return await getEntry(auth, seg[1]);
        if (seg.length === 2 && method === 'DELETE') return await deleteDraftEntry(auth, seg[1]);
        if (seg.length === 3 && seg[2] === 'draft' && method === 'PUT') return await saveDraft(event, auth, seg[1]);
        if (seg.length === 3 && seg[2] === 'publish' && method === 'POST') return await publish(event, auth, seg[1]);
        if (seg.length === 3 && seg[2] === 'comments' && method === 'POST') return await addComment(event, auth, seg[1]);
        if (seg.length === 4 && seg[2] === 'comments' && method === 'DELETE') return await deleteComment(auth, seg[1], seg[3]);
      }

      throw new HttpError(404, `Not found: ${method} ${path}`);
    } catch (error) {
      if (error instanceof HttpError) {
        return respond(error.statusCode, { success: false, error: error.message, message: error.message, ...error.extra });
      }
      console.error('Unhandled error:', error);
      return respond(500, { success: false, error: '처리 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.' });
    }
  };
}

exports.createHandler = createHandler;
exports.handler = createHandler();
exports.TABLE_NAME = TABLE_NAME;
