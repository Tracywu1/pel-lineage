"use client";

import dynamic from "next/dynamic";
import { Suspense } from "react";

const TransferArenaClient = dynamic(
  () => import("./transfer-arena-client").then((mod) => mod.TransferArenaClient),
  {
    ssr: false,
    loading: () => (
      <main className="flex h-screen w-screen items-center justify-center overflow-hidden bg-canvas text-ink">
        <div className="border border-border-default bg-surface-elevated px-5 py-3 font-mono text-xs text-ink-secondary">
          正在初始化 PEL V2 谱系画布引擎...
        </div>
      </main>
    ),
  },
);

export function ArenaLoader() {
  return (
    <Suspense
      fallback={
        <main className="flex h-screen w-screen items-center justify-center overflow-hidden bg-canvas text-ink">
          <div className="border border-border-default bg-surface-elevated px-5 py-3 font-mono text-xs text-ink-secondary">
            正在初始化 PEL V2 谱系画布引擎...
          </div>
        </main>
      }
    >
      <TransferArenaClient />
    </Suspense>
  );
}
