import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "PEL Lineage — 和平精英职业联赛人员流动谱系与 AI 电竞史官",
  description:
    "PEL (2021 S1 — 2026 夏) 全屏交互式人员流动谱系图谱与 AI 电竞史官探索器（V2 浅冷灰 PEN 切角赛场风）",
};

interface RootLayoutProps {
  children: ReactNode;
}

export default function RootLayout({ children }: RootLayoutProps) {
  return (
    <html lang="zh-CN">
      <body className="min-h-screen bg-canvas text-ink antialiased selection:bg-ink selection:text-surface">
        {children}
      </body>
    </html>
  );
}
