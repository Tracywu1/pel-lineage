"use client";

import type { Point2D } from "@pel/graph-engine";
import { formatSeasonLabel, type GraphFranchise, PEL_TOKENS } from "@pel/shared";
import type { TimelineTransferEdgeLayout } from "@/adapters/_legacy-bridge";
import {
  formatTransferFeeDisplay,
  formatTransferType,
  isCommunityReportedFee,
  isHighValueNonTopBid,
  resolveTransferEndpointDisplay,
  shouldShowFeeSourceNote,
} from "@/lib/format";

interface TransferHoverTooltipProps {
  edge: TimelineTransferEdgeLayout | null;
  screenPos: Point2D | null;
  viewportWidth: number;
  viewportHeight: number;
  franchiseById: ReadonlyMap<string, GraphFranchise>;
}

const TOOLTIP_WIDTH_EST = 248;
const TOOLTIP_HEIGHT_EST = 96;

/**
 * Minimal high-contrast hover tooltip following the pointer over Canvas2D movement curves.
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
  const fromFallback = !fromClub
    ? resolveTransferEndpointDisplay({
        direction: "from",
        externalTeam: edge.transfer.fromExternalTeam,
        transferType: edge.transfer.transferType,
      })
    : null;
  const toFallback = !toClub
    ? resolveTransferEndpointDisplay({
        direction: "to",
        externalTeam: edge.transfer.toExternalTeam,
        transferType: edge.transfer.transferType,
      })
    : null;

  const playerHandle = edge.player?.currentHandle ?? edge.transfer.playerId;
  const feeText = formatTransferFeeDisplay({
    feeCny: edge.transfer.feeCny,
    transferType: edge.transfer.transferType,
    isTopBid: edge.transfer.isTopBid,
  });
  const isHighValue = isHighValueNonTopBid(edge.transfer.isTopBid, edge.transfer.feeCny);
  const showNote = shouldShowFeeSourceNote({
    feeSource: edge.transfer.feeSource,
    feeCny: edge.transfer.feeCny,
    isTopBid: edge.transfer.isTopBid,
    feeSourceNote: edge.transfer.feeSourceNote,
  });

  const clampedX = Math.max(12, Math.min(viewportWidth - TOOLTIP_WIDTH_EST - 12, screenPos.x + 14));
  const clampedY = Math.max(
    48,
    Math.min(viewportHeight - TOOLTIP_HEIGHT_EST - 12, screenPos.y - 16),
  );

  return (
    <div
      role="tooltip"
      className="pointer-events-none fixed z-30 min-w-[200px] max-w-[264px] border bg-surface-elevated px-2.5 py-2 text-ink shadow-xs"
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
        {edge.transfer.isTopBid ? (
          <span
            className="shrink-0 px-1 py-0.5 font-mono text-[9px] font-bold tracking-wider text-white uppercase"
            style={{ backgroundColor: PEL_TOKENS.color.accentMarquee }}
          >
            当期标王
          </span>
        ) : isHighValue ? (
          <span className="shrink-0 border border-border-strong bg-surface-muted px-1 py-0.5 font-mono text-[9px] font-bold text-ink">
            重磅转会
          </span>
        ) : null}
      </div>

      <div className="mt-1 flex flex-wrap items-center gap-1 font-mono text-[11px] font-semibold text-ink-secondary">
        <span>{fromClub?.canonicalCode ?? fromFallback?.label ?? "自由身"}</span>
        <span className="text-ink-subtle">→</span>
        <span>{toClub?.canonicalCode ?? toFallback?.label ?? "离队"}</span>
      </div>

      <div className="mt-1 flex items-center justify-between gap-3 border-t border-border-subtle pt-1 font-mono text-[10px] tabular-nums">
        <span className="truncate text-ink-muted">
          {formatSeasonLabel(edge.transfer.seasonCode)} ·{" "}
          {formatTransferType(edge.transfer.transferType)}
        </span>
        <span className="flex shrink-0 items-center gap-1">
          <span
            className="font-bold"
            style={{
              color: edge.transfer.isTopBid
                ? PEL_TOKENS.color.accentMarquee
                : edge.transfer.feeCny
                  ? PEL_TOKENS.color.inkPrimary
                  : PEL_TOKENS.color.inkMuted,
            }}
          >
            {feeText}
          </span>
          {isCommunityReportedFee(edge.transfer.feeSource, edge.transfer.feeCny) && (
            <span className="border border-border-default bg-surface-muted px-1 py-0.25 text-[8px] font-semibold text-ink-secondary">
              媒报
            </span>
          )}
        </span>
      </div>

      {showNote && edge.transfer.feeSourceNote && (
        <p className="mt-1 line-clamp-2 text-[9px] leading-snug text-ink-muted">
          {edge.transfer.feeSourceNote}
        </p>
      )}
    </div>
  );
}
