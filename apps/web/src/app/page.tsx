import { computeLaneCenterY } from "@pel/graph-engine";
import { PEL_TOKENS } from "@pel/shared";

export default function HomePage() {
  const firstLaneCenterY = computeLaneCenterY(0);

  return (
    <main
      className="relative flex min-h-screen w-full flex-col justify-between overflow-hidden bg-canvas p-6 text-ink"
      style={{
        backgroundImage:
          "linear-gradient(to right, var(--color-canvas-grid) 1px, transparent 1px), linear-gradient(to bottom, var(--color-canvas-grid) 1px, transparent 1px)",
        backgroundSize: "48px 48px",
      }}
    >
      {/* Top floating edge control: Chamfer surface #1 (Mode Switcher) */}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="font-mono text-xs font-semibold tracking-[0.18em] text-ink-muted uppercase">
            PEL LINEAGE · V2 ARENA BASELINE
          </span>
        </div>

        <div className="chamfer-sm chamfer-focus-strong">
          <div className="chamfer-sm-inner flex items-center gap-1 px-3 py-1.5 text-xs font-medium">
            <span className="bg-ink px-2 py-0.5 text-surface">谱系总览</span>
            <span className="px-2 py-0.5 text-ink-muted">单人聚焦</span>
            <span className="px-2 py-0.5 text-ink-muted">标王对比</span>
          </div>
        </div>
      </header>

      {/* Center skeleton validating V2 colors, typography, chamfer surfaces & focus tokens */}
      <section className="mx-auto my-auto grid w-full max-w-4xl grid-cols-1 gap-6 md:grid-cols-12">
        {/* Left column: Chamfer surface #2 (Team Lane Card — Focused vs Dimmed) */}
        <div className="flex flex-col gap-3 md:col-span-5">
          <p className="font-mono text-[11px] tracking-[0.14em] text-ink-muted uppercase">
            DOM Swimlane Badge · 20×20 Crest Slot
          </p>

          <div className="chamfer-sm chamfer-focus-strong w-full">
            <div className="chamfer-sm-inner flex items-center justify-between px-3 py-2.5">
              <div className="flex items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="inline-block shrink-0 rounded-[2px]"
                  style={{
                    width: PEL_TOKENS.geometry.crestSize,
                    height: PEL_TOKENS.geometry.crestSize,
                    background:
                      "linear-gradient(135deg, var(--color-accent-primary) 0%, var(--color-accent-marquee) 100%)",
                  }}
                />
                <div>
                  <div className="text-sm font-semibold tracking-tight text-ink">
                    聚焦态泳道占位
                  </div>
                  <div className="font-mono text-[11px] text-ink-muted">
                    100% FULL-COLOR · INK BORDER
                  </div>
                </div>
              </div>
              <span className="font-mono text-xs text-ink-secondary">Y={firstLaneCenterY}</span>
            </div>
          </div>

          <div className="chamfer-sm lane-dimmed w-full">
            <div className="chamfer-sm-inner flex items-center justify-between px-3 py-2.5">
              <div className="flex items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="inline-block shrink-0 rounded-[2px]"
                  style={{
                    width: PEL_TOKENS.geometry.crestSize,
                    height: PEL_TOKENS.geometry.crestSize,
                    background:
                      "linear-gradient(135deg, var(--color-accent-loan) 0%, var(--color-accent-academy) 100%)",
                  }}
                />
                <div>
                  <div className="text-sm font-semibold tracking-tight text-ink">
                    非关联泳道压暗态
                  </div>
                  <div className="font-mono text-[11px] text-ink-muted">
                    OPACITY {PEL_TOKENS.focus.dimmedOpacity} · GRAYSCALE 75%
                  </div>
                </div>
              </div>
              <span className="font-mono text-xs text-ink-muted">DIMMED</span>
            </div>
          </div>
        </div>

        {/* Right column: Chamfer surface #3 (Detail / Marquee Floating Card) */}
        <div className="md:col-span-7">
          <div className="chamfer-md h-full">
            <div className="chamfer-md-inner flex h-full flex-col justify-between gap-4 p-5">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] font-semibold tracking-[0.16em] text-accent-marquee uppercase">
                    PHASE 0/1 · DESIGN TOKEN VERIFICATION
                  </span>
                  <span className="font-mono text-[11px] text-ink-muted">
                    CHAMFER {PEL_TOKENS.geometry.chamferMd}px
                  </span>
                </div>
                <h1 className="mt-2 text-xl font-semibold tracking-tight text-ink">
                  PEL 转会谱系与 AI 电竞史官探索器
                </h1>
                <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
                  V2 浅冷灰 PEN 切角赛场风工程底座已就绪。当前页面仅用于验证双层嵌套 45°
                  切角描边、全彩队标控噪色板与字体层级；Canvas2D 图谱引擎与数据库 Schema
                  将在后续工单落地。
                </p>
              </div>

              <div className="grid grid-cols-3 gap-2 border-t border-border-subtle pt-3 font-mono text-xs">
                <div>
                  <div className="text-ink-muted">CANVAS</div>
                  <div className="font-semibold text-ink">{PEL_TOKENS.color.canvasBg}</div>
                </div>
                <div>
                  <div className="text-ink-muted">INK BORDER</div>
                  <div className="font-semibold text-ink">{PEL_TOKENS.color.borderStrong}</div>
                </div>
                <div>
                  <div className="text-ink-muted">EMBEDDING</div>
                  <div className="font-semibold text-ink">vector(1024)</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Bottom floating Cmd+K AI Historian placeholder bar (no 7:3 sidebar) */}
      <footer className="mx-auto flex w-full max-w-xl items-center justify-between rounded-sm border border-border-default bg-surface-elevated px-4 py-2.5 shadow-xs">
        <span className="text-xs text-ink-muted">
          AI 电竞史官指令条占位 · 按需浮窗模式（严禁常驻 7:3 侧边栏）
        </span>
        <kbd className="rounded-xs border border-border-subtle bg-surface-muted px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary">
          Cmd+K
        </kbd>
      </footer>
    </main>
  );
}
