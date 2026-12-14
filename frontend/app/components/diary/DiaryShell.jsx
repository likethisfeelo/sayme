'use client';

import Link from 'next/link';

/**
 * 일기 화면 공통 레이아웃: 밤하늘 헤더 + 한지 본문
 * @param {{title:string,sub?:React.ReactNode,back?:string,wide?:boolean,right?:React.ReactNode}} props
 */
export default function DiaryShell({ title, sub, back, wide = false, right, children }) {
  return (
    <div className="dy-root">
      <div className={`dy-wrap ${wide ? 'wide' : ''}`}>
        <header className="dy-sky">
          <div className="dy-moon" aria-hidden />
          <nav className="dy-nav">
            {back ? <Link href={back} aria-label="뒤로">‹ 뒤로</Link> : <Link href="/">홈</Link>}
            <span className="dy-spacer" />
            {right}
          </nav>
          <h1 className="dy-title dy-serif">{title}</h1>
          {sub && <div className="dy-sub">{sub}</div>}
        </header>
        <main className="dy-stack">{children}</main>
      </div>
    </div>
  );
}

export const Loading = ({ text = '불러오는 중…' }) => (
  <div className="dy-card flat dy-muted" style={{ textAlign: 'center', padding: 28 }}>{text}</div>
);

export const ErrorBox = ({ children }) => (
  <div className="dy-card seal dy-muted" role="alert" style={{ color: '#6e1a0e' }}>{children}</div>
);

export function Modal({ children, onClose }) {
  return (
    <div className="dy-modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div className="dy-modal dy-card dy-rise" role="dialog" aria-modal="true">{children}</div>
    </div>
  );
}
