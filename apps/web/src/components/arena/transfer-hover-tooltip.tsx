"use client";

import { formatCanvasFee, type Point2D, type TimelineTransferEdgeLayout } from "@pel/graph-engine";
import { formatSeasonLabel, type GraphFranchise, PEL_TOKENS } from "@pel/shared";

interface TransferHoverTooltipProps {
  edge: TimelineTransferEdgeLayout | null;
  screenPos: Point2D | null;
  viewportWidth: number;
  viewportHeight: number;
  franchiseById: ReadonlyMap<string, GraphFranchise>;
}

const TOOLTIP_WIDTH_EST = 216;
const TOOLTIP_HEIGHT_EST = 78;

/**
 * Minimal high-contrast hover tooltip following the pointer over Canvas2D transfer curves.
 * Pure white surface + 1px sharp border + tabular-nums (NO neon glow, NO 45° chamfer).
 */
export function TransferHoverTooltip({
  edge,
  screenPos,
  viewportWidth,
  viewportHeight,
  franchiseById,
}: TransferHoverTooltipProps) {
  if (!edge || !screenPos) {
    return null;
  }

  const fromClub = edge.fromFranchiseId ? franchiseById.get(edge.fromFranchiseId) : null;
  const toClub = edge.toFranchiseId ? franchiseById.get(edge.toFranchiseId) : null;
  const playerHandle = edge.player?.currentHandle ?? edge.transfer.playerId;
  const feeText = formatCanvasFee(edge.transfer.feeCny) ?? "未公开";

  const clampedX = Math.max(12, Math.min(viewportWidth - TOOLTIP_WIDTH_EST - 12, screenPos.x + 14));
  const clampedY = Math.max(
    48,
    Math.min(viewportHeight - TOOLTIP_HEIGHT_EST - 12, screenPos.y - 16),
  );

  return (
    <div
      role="tooltip"
      className="pointer-events-none fixed z-30 min-w-[184px] max-w-[240px] border bg-surface-elevated px-2.5 py-2 text-ink shadow-xs"
      style={{
        left: clampedX,
        top: clampedY,
        borderColor: edge.transfer.isTopBid
          ? PEL_TOKENS.color.accentMarquee
          : PEL_TOKENS.color.borderStrong,
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-xs font-extrabold tracking-tight text-ink">
          {playerHandle}
        </span>
        {edge.transfer.isTopBid && (
          <span
            className="shrink-0 px-1 py-0.5 font-mono text-[9px] font-bold tracking-wider text-white uppercase"
            style={{ backgroundColor: PEL_TOKENS.color.accentMarquee }}
          >
            标王
          </span>
        )}
      </div>

      <div className="mt-1 flex items-center gap-1 font-mono text-[11px] font-semibold text-ink-secondary">
        <span>{fromClub?.canonicalCode ?? "自由人"}</span>
        <span className="text-ink-subtle">→</span>
        <span>{toClub?.canonicalCode ?? "离队"}</span>
      </div>

      <div className="mt-1 flex items-center justify-between gap-3 border-t border-border-subtle pt-1 font-mono text-[10px] tabular-nums">
        <span className="text-ink-muted">{formatSeasonLabel(edge.transfer.seasonCode)}</span>
        <span
          className="font-bold"
          style={{
            color: edge.transfer.isTopBid
              ? PEL_TOKENS.color.accentMarquee
              : PEL_TOKENS.color.inkPrimary,
          }}
        >
          {feeText}
        </span>
      </div>
    </div>
  );
}
