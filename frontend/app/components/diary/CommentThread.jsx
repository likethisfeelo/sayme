'use client';

import { useState } from 'react';
import { fmtDateTime } from '@/lib/diary';
import { Modal } from '@/app/components/diary/DiaryShell';

/** 익명 댓글 작성 전에 보여주는 안내 */
export function GuidelineModal({ onConfirm, onClose }) {
  const [checked, setChecked] = useState(false);
  return (
    <Modal onClose={onClose}>
      <h3 className="dy-h2">댓글을 남기기 전에</h3>
      <ul className="dy-muted" style={{ paddingLeft: 18, margin: '0 0 10px' }}>
        <li style={{ marginBottom: 6 }}>내 기준에서 해줄 수 있는 <b>최고의 응원과 조언</b>을 남겨주세요.</li>
        <li>관점이 달라 읽는 사람이 불편하더라도 <b>진솔한 의견</b>이면 남겨주셔도 좋아요.</li>
      </ul>
      <p className="dy-faint" style={{ margin: '0 0 10px' }}>
        댓글은 익명으로 표시돼요. 같은 일기 안에서는 같은 익명 이름이 유지되고, 다른 일기에서는 다른 이름이 쓰입니다. (관리자는 작성자를 확인할 수 있어요.)
      </p>
      <label className="dy-row" style={{ gap: 8, marginBottom: 12, cursor: 'pointer' }}>
        <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
        <span style={{ fontSize: 14 }}>읽고 이해했어요</span>
      </label>
      <div className="dy-row" style={{ justifyContent: 'flex-end' }}>
        <button type="button" className="dy-btn ghost small" onClick={onClose}>취소</button>
        <button type="button" className="dy-btn seal small" disabled={!checked} onClick={onConfirm}>댓글 쓰기</button>
      </div>
    </Modal>
  );
}

function Composer({ placeholder, maxChars, busy, onSubmit, onCancel, submitLabel = '남기기' }) {
  const [text, setText] = useState('');
  return (
    <div style={{ marginTop: 8 }}>
      <textarea className="dy-textarea" rows={3} value={text} maxLength={maxChars} placeholder={placeholder} onChange={(e) => setText(e.target.value)} />
      <div className="dy-row" style={{ justifyContent: 'space-between', marginTop: 6 }}>
        <span className="dy-counter">{text.length}/{maxChars}</span>
        <span className="dy-row">
          {onCancel && <button type="button" className="dy-btn ghost small" onClick={onCancel}>취소</button>}
          <button type="button" className="dy-btn primary small" disabled={!text.trim() || busy} onClick={async () => { const ok = await onSubmit(text.trim()); if (ok !== false) setText(''); }}>
            {busy ? '…' : submitLabel}
          </button>
        </span>
      </div>
    </div>
  );
}

/**
 * 댓글 스레드
 * @param {object} props
 * @param {Array} props.comments  서버에서 받은 댓글(스레드 하나)
 * @param {boolean} props.canStart  최상위 댓글 작성 가능 여부
 * @param {boolean} props.canReply  대댓글 작성 가능 여부
 * @param {boolean} props.isAdmin
 * @param {(text:string, parentId?:string)=>Promise<boolean|void>} props.onPost
 * @param {(commentId:string)=>Promise<void>} props.onDelete
 * @param {boolean} props.busy
 * @param {string} props.startPlaceholder
 * @param {number} props.maxChars
 * @param {boolean} [props.needAck]  작성 전에 댓글 안내(응원·진솔한 의견)를 확인받아야 하는지
 * @param {boolean} [props.acked]
 * @param {() => void} [props.onAck]
 */
export default function CommentThread({ comments, canStart, canReply, isAdmin, onPost, onDelete, busy, startPlaceholder, maxChars = 1000, needAck = false, acked = false, onAck, emptyText = '아직 댓글이 없어요.' }) {
  const [replyTo, setReplyTo] = useState(null);
  const [composing, setComposing] = useState(false);
  const tops = comments.filter((c) => !c.parentId);
  const repliesOf = (id) => comments.filter((c) => c.parentId === id);

  const [pending, setPending] = useState(null);
  const open = (setter, value) => {
    if (needAck && !acked) { setPending({ setter, value }); return; }
    setter(value);
  };

  const renderItem = (c, reply) => (
    <div key={c.commentId} className={`dy-cmt ${reply ? 'reply' : ''}`}>
      <div className="dy-row" style={{ justifyContent: 'space-between' }}>
        <span className="who">
          {c.role === 'admin' && <span className="badge-admin">관리자</span>}
          {c.role === 'author' && <span className="badge-author">글쓴이</span>}
          {c.role === 'peer' && <span>🫧 {c.label}</span>}
          {isAdmin && c.role === 'peer' && c.authorNickname && <span className="dy-real">실제: {c.authorNickname}</span>}
          {c.mine && !isAdmin && <span className="dy-faint">(나)</span>}
        </span>
        <span className="dy-faint">{fmtDateTime(c.createdAt)}</span>
      </div>
      {c.deleted ? <div className="txt dy-faint">삭제된 댓글입니다.</div> : <div className="txt">{c.text}</div>}
      {!c.deleted && (
        <div className="dy-row" style={{ gap: 12 }}>
          {!reply && canReply && <button type="button" className="dy-faint" style={{ background: 'none', border: 0, cursor: 'pointer', padding: 0 }} onClick={() => open(setReplyTo, replyTo === c.commentId ? null : c.commentId)}>답글</button>}
          {(c.mine || isAdmin) && <button type="button" className="dy-faint" style={{ background: 'none', border: 0, cursor: 'pointer', padding: 0 }} onClick={() => { if (window.confirm('이 댓글을 삭제할까요?')) onDelete(c.commentId); }}>삭제</button>}
        </div>
      )}
    </div>
  );

  return (
    <div>
      {pending && (
        <GuidelineModal
          onClose={() => setPending(null)}
          onConfirm={() => { onAck?.(); pending.setter(pending.value); setPending(null); }}
        />
      )}
      {tops.length === 0 && <p className="dy-faint" style={{ margin: '4px 0 8px' }}>{emptyText}</p>}
      {tops.map((c) => (
        <div key={c.commentId}>
          {renderItem(c, false)}
          {repliesOf(c.commentId).map((r) => renderItem(r, true))}
          {replyTo === c.commentId && (
            <div style={{ marginLeft: 18 }}>
              <Composer placeholder="답글을 남겨 주세요" maxChars={maxChars} busy={busy} submitLabel="답글" onCancel={() => setReplyTo(null)}
                onSubmit={async (text) => { const ok = await onPost(text, c.commentId); if (ok !== false) setReplyTo(null); return ok; }} />
            </div>
          )}
        </div>
      ))}
      {canStart && (composing
        ? <Composer placeholder={startPlaceholder} maxChars={maxChars} busy={busy} onCancel={() => setComposing(false)} onSubmit={(text) => onPost(text)} />
        : <button type="button" className="dy-btn small" style={{ marginTop: 8 }} onClick={() => open(setComposing, true)}>＋ 댓글 쓰기</button>)}
    </div>
  );
}
