/**
 * 익명 댓글 별칭
 *  - 같은 일기(entry) 안에서는 같은 사람이 항상 같은 별칭 (대댓글 포함)
 *  - 다른 일기에서는 다른 별칭 (entryId 를 섞어 해시)
 *  - 일기 안에서 두 사람이 같은 별칭을 갖지 않도록 호출 측에서 이미 사용 중인 별칭을 건너뜀
 */
const crypto = require('crypto');

const ADJECTIVES = ['다정한', '느긋한', '엉뚱한', '씩씩한', '조용한', '반짝이는', '포근한', '단단한', '호기심 많은', '졸린',
  '용감한', '수줍은', '차분한', '명랑한', '깊은', '푸른', '따뜻한', '은은한', '재빠른', '듬직한'];
const NOUNS = ['여우', '고래', '수달', '부엉이', '고양이', '사슴', '토끼', '다람쥐', '펭귄', '나비',
  '해달', '오리', '거북이', '두루미', '너구리', '판다', '참새', '고슴도치', '달팽이', '곰'];

const ALIAS_COUNT = ADJECTIVES.length * NOUNS.length;

const aliasAt = (index) => {
  const i = ((index % ALIAS_COUNT) + ALIAS_COUNT) % ALIAS_COUNT;
  return `${ADJECTIVES[i % ADJECTIVES.length]} ${NOUNS[Math.floor(i / ADJECTIVES.length)]}`;
};

const startIndex = (entryId, userId) =>
  crypto.createHash('sha256').update(`${entryId}:${userId}`).digest().readUInt32BE(0) % ALIAS_COUNT;

module.exports = { aliasAt, startIndex, ALIAS_COUNT };
