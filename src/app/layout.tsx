import type { Metadata } from "next";
import { connection } from "next/server";
import "./globals.css";
import { LocaleProvider } from "@/components/providers/LocaleProvider";
import { PRETENDARD_CSS_HREF, PretendardFont } from "@/components/providers/PretendardFont";
import { ToastProvider } from "@/components/ui/Toast";
import { BRAND } from "@/lib/branding";

export const metadata: Metadata = {
  title: `${BRAND.productName} — ${BRAND.tagline}`,
  description: "WBS · 일정 · 멤버를 하나의 흐름으로. 계획부터 완료까지 투명하게 관리하세요.",
};

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  // 모든 경로를 요청 때 그린다 — 엄격한 CSP(미들웨어)는 Next 의 인라인 스크립트에 요청마다 다른 nonce 를 요구하는데, 빌드 때 굳은 HTML 에는
  // nonce 가 없어 스크립트가 통째로 막힌다. 요청 API 를 읽지 않는 화면(not-found 등)이 정적으로 굳지 않게 여기서 한 번 건다.
  await connection();
  return (
    <html lang="ko">
      <head>
        {/* Pretendard(dynamic subset) — 외부 CDN CSS 가 첫 페인트(FCP)를 막지 않도록 preload 로 병렬 선행 다운로드하고
            수화 직후 PretendardFont 가 stylesheet 로 연결한다(인라인 onload 없이 엄격 CSP 준수). */}
        <link rel="preconnect" href="https://cdn.jsdelivr.net" />
        <link rel="preconnect" href="https://cdn.jsdelivr.net" crossOrigin="anonymous" />
        <link rel="preload" as="style" href={PRETENDARD_CSS_HREF} />
        <noscript>
          <link rel="stylesheet" href={PRETENDARD_CSS_HREF} />
        </noscript>
      </head>
      <body className="font-sans antialiased">
        <PretendardFont />
        <LocaleProvider>
          <ToastProvider>{children}</ToastProvider>
        </LocaleProvider>
      </body>
    </html>
  );
}
