'use client';

import Link from 'next/link';
import DiaryShell from '@/app/components/diary/DiaryShell';
import { SERVICE } from '@/lib/serviceIntro';
import { KAKAO_CHAT_URL } from '@/app/components/PremiumOnlyCard';

/** /diary/service : 정식 서비스(10만원) 소개서 */
export default function DiaryServicePage() {
  return (
    <DiaryShell title={SERVICE.name} back="/diary" sub={SERVICE.tagline}>
      <section className="dy-card dy-rise">
        <p className="dy-serif" style={{ margin: 0, fontSize: 16, lineHeight: 1.9, wordBreak: 'keep-all' }}>{SERVICE.summary}</p>
      </section>

      <div className="dy-grid" style={{ gap: 14 }}>
        {SERVICE.pillars.map((p, i) => (
          <section key={p.title} className="dy-card dy-rise" style={{ animationDelay: `${i * 60}ms` }}>
            <div style={{ fontSize: 24 }}>{p.icon}</div>
            <h2 className="dy-h2" style={{ marginTop: 6 }}>{p.title}</h2>
            <p className="dy-muted" style={{ margin: 0 }}>{p.body}</p>
          </section>
        ))}
      </div>

      <section className="dy-card flat dy-rise">
        <h2 className="dy-h2">지금 일기 프로그램에서 먼저 경험하고 계신 것</h2>
        <ul className="dy-muted" style={{ margin: 0, paddingLeft: 18 }}>
          {SERVICE.experienced.map((t) => <li key={t}>{t}</li>)}
        </ul>
      </section>

      <section className="dy-card dy-rise">
        <h2 className="dy-h2">이렇게 시작해요</h2>
        <ol style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 12 }}>
          {SERVICE.steps.map((s, i) => (
            <li key={s.title} style={{ display: 'grid', gridTemplateColumns: '28px 1fr', gap: 10 }}>
              <span className="dy-phase-no" style={{ margin: 0 }}>{i + 1}</span>
              <div><b>{s.title}</b><div className="dy-muted">{s.body}</div></div>
            </li>
          ))}
        </ol>
      </section>

      <section className="dy-card seal dy-rise">
        <div className="dy-row" style={{ justifyContent: 'space-between' }}>
          <h2 className="dy-h2" style={{ margin: 0 }}>서비스 비용</h2>
          <span className="dy-serif" style={{ fontSize: 26, fontWeight: 800 }}>{SERVICE.price}</span>
        </div>
        <p className="dy-faint" style={{ margin: '8px 0 14px' }}>{SERVICE.note}</p>
        <div className="dy-row">
          <Link className="dy-btn primary" href="/diary/#consult" style={{ textDecoration: 'none' }}>{SERVICE.consult.minutes}분 상담 시간 알려주기</Link>
          <button type="button" className="dy-btn" onClick={() => window.open(KAKAO_CHAT_URL, '_blank', 'noopener')}>카카오톡으로 문의</button>
        </div>
      </section>
    </DiaryShell>
  );
}
