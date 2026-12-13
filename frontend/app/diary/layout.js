import './diary.css';

export const metadata = {
  title: 'Sayme · 일기',
  description: '별과 먹으로 쓰는 나의 기록',
};

export default function DiaryLayout({ children }) {
  return (
    <>
      {/* 일기 전용 서체: 본문/제목은 나눔명조, UI는 고운돋움 (브라우저에서 로드) */}
      <link rel="preconnect" href="https://fonts.googleapis.com" />
      <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
      {/* eslint-disable-next-line @next/next/no-page-custom-font */}
      <link href="https://fonts.googleapis.com/css2?family=Gowun+Dodum&family=Nanum+Myeongjo:wght@400;700;800&display=swap" rel="stylesheet" />
      {children}
    </>
  );
}
