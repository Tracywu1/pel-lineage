"use client";

import {
  formatSeasonLabel,
  type GraphFranchise,
  type GraphPlayer,
  type GraphTransfer,
  PEL_TOKENS,
} from "@pel/shared";
import Link from "next/link";
import { useRef } from "react";
import type { ClubFocusDirection } from "@/adapters/pel-graph-adapter";
import { ClubName } from "@/components/club-name";
import { PlayerAvatar } from "@/components/player-avatar";
import { TeamCrest } from "@/components/team-crest";
import {
  formatRoleLabel,
  formatTransferFeeDisplay,
  formatTransferType,
  isCommunityReportedFee,
  isHighValueNonTopBid,
  resolveTransferEndpointDisplay,
  shouldShowFeeSourceNote,
} from "@/lib/format";
import { useDraggableCard } from "./use-draggable-card";

interface FocusDetailCardProps {
  focusedPlayer: GraphPlayer | null;
  focusedFranchise: GraphFranchise | null;
  selectedTransfer: GraphTransfer | null;
  playerTransfers: readonly GraphTransfer[];
  playerRelatedLaneCount: number;
  collapseToFocusedLanes: boolean;
  onToggleCollapseLanes: () => void;
  franchiseById: ReadonlyMap<string, GraphFranchise>;
  playerById: ReadonlyMap<string, GraphPlayer>;
  franchiseTransferCount: number;
  franchiseTopBidCount: number;
  franchiseTopBidInCount: number;
  franchiseTopBidOutCount: number;
  franchiseChampionshipCount: number;
  clubFocusDirection: ClubFocusDirection;
  clubVisibleEdgeCounts: { all: number; in: number; out: number };
  clubCrossClubTransfers: readonly GraphTransfer[];
  clubRelatedLaneCount: number;
  onChangeClubFocusDirection: (direction: ClubFocusDirection) => void;
  onSelectTransfer: (transferId: number, playerId: string) => void;
  onSwitchToTeammatesFocusPlayer?: (playerId: string) => void;
  onClearFocus: () => void;
}

/**
 * Chamfer surface #3: On-demand draggable 45° chamfer detail floating card (.chamfer-md + .chamfer-md-inner).
 * Anchored top-right by default when a player, movement edge, or club is actively focused,
 * and freely movable within the viewport via pointer drag.
 */
export function FocusDetailCard({
  focusedPlayer,
  focusedFranchise,
  selectedTransfer,
  playerTransfers,
  playerRelatedLaneCount,
  collapseToFocusedLanes,
  onToggleCollapseLanes,
  franchiseById,
  playerById,
  franchiseTransferCount,
  franchiseTopBidCount,
  franchiseTopBidInCount,
  franchiseTopBidOutCount,
  franchiseChampionshipCount,
  clubFocusDirection,
  clubVisibleEdgeCounts,
  clubCrossClubTransfers,
  clubRelatedLaneCount,
  onChangeClubFocusDirection,
  onSelectTransfer,
  onSwitchToTeammatesFocusPlayer,
  onClearFocus,
}: FocusDetailCardProps) {
  const cardRef = useRef<HTMLElement | null>(null);
  const isVisible = Boolean(focusedPlayer || focusedFranchise);
  const { offset, isDragging, isMoved, resetPosition } = useDraggableCard({
    cardRef,
    enabled: isVisible,
  });

  if (!isVisible) {
    return null;
  }

  const activeTransfer = selectedTransfer ?? playerTransfers[0] ?? null;
  const isCrossClubOnCanvas = (tr: GraphTransfer) =>
    Boolean(
      tr.fromFranchiseId &&
        tr.toFranchiseId &&
        tr.fromFranchiseId !== tr.toFranchiseId &&
        franchiseById.has(tr.fromFranchiseId) &&
        franchiseById.has(tr.toFranchiseId),
    );
  const activeIsCrossClub = activeTransfer ? isCrossClubOnCanvas(activeTransfer) : false;
  const fromClub = activeTransfer?.fromFranchiseId
    ? (franchiseById.get(activeTransfer.fromFranchiseId) ?? null)
    : null;
  const toClub = activeTransfer?.toFranchiseId
    ? (franchiseById.get(activeTransfer.toFranchiseId) ?? null)
    : null;
  const fromEndpoint =
    activeTransfer && !fromClub
      ? resolveTransferEndpointDisplay({
          direction: "from",
          externalTeam: activeTransfer.fromExternalTeam,
          transferType: activeTransfer.transferType,
        })
      : null;
  const toEndpoint =
    activeTransfer && !toClub
      ? resolveTransferEndpointDisplay({
          direction: "to",
          externalTeam: activeTransfer.toExternalTeam,
          transferType: activeTransfer.transferType,
        })
      : null;
  const playerClub = focusedPlayer?.currentFranchiseId
    ? (franchiseById.get(focusedPlayer.currentFranchiseId) ?? null)
    : (toClub ?? fromClub);

  const activeIsHighValue = activeTransfer
    ? isHighValueNonTopBid(activeTransfer.isTopBid, activeTransfer.feeCny)
    : false;
  const activeShowFeeNote = activeTransfer
    ? shouldShowFeeSourceNote({
        feeSource: activeTransfer.feeSource,
        feeCny: activeTransfer.feeCny,
        isTopBid: activeTransfer.isTopBid,
        feeSourceNote: activeTransfer.feeSourceNote,
      })
    : false;

  return (
    <aside
      ref={cardRef}
      aria-label="聚焦详情浮卡"
      style={{
        transform: `translate3d(${offset.x}px, ${offset.y}px, 0)`,
      }}
      className={`pointer-events-auto absolute top-14 right-4 z-20 w-[340px] max-w-[calc(100vw-2rem)] ${
        isDragging ? "cursor-grabbing shadow-md" : "shadow-sm"
      }`}
    >
      <div className="chamfer-md chamfer-focus-strong">
        <div className="chamfer-md-inner flex flex-col">
          {/* Draggable tactile top strip (double-click resets position) */}
          <div className="flex touch-none items-center justify-between gap-2 border-b border-border-subtle bg-surface/80 py-1.5 pr-3 pl-4 select-none">
            <button
              type="button"
              data-drag-handle="true"
              onDoubleClick={resetPosition}
              aria-label="按住拖动移动浮卡，双击恢复默认位置"
              title="按住拖动移动浮卡，双击恢复默认位置"
              className={`flex flex-1 items-center gap-1.5 text-left text-ink-muted focus:outline-none ${
                isDragging ? "cursor-grabbing" : "cursor-grab"
              }`}
            >
              <svg
                aria-hidden="true"
                width="10"
                height="10"
                viewBox="0 0 10 10"
                fill="currentColor"
                className="shrink-0 text-ink-subtle"
              >
                <circle cx="2" cy="2" r="1" />
                <circle cx="5" cy="2" r="1" />
                <circle cx="8" cy="2" r="1" />
                <circle cx="2" cy="6" r="1" />
                <circle cx="5" cy="6" r="1" />
                <circle cx="8" cy="6" r="1" />
              </svg>
              <span className="font-mono text-[10px] font-medium tracking-[0.12em] uppercase">
                {focusedPlayer ? "FOCUS · 拖动浮卡" : "CLUB · 拖动浮卡"}
              </span>
            </button>

            <div className="flex items-center gap-1">
              {isMoved && (
                <button
                  type="button"
                  onClick={resetPosition}
                  aria-label="重置浮卡位置"
                  title="恢复右上角默认位置"
                  className="cursor-pointer px-1.5 py-0.5 font-mono text-[10px] text-ink-muted hover:bg-surface-muted hover:text-ink"
                >
                  复位
                </button>
              )}
              <button
                type="button"
                onClick={onClearFocus}
                aria-label={focusedPlayer ? "关闭聚焦卡片" : "关闭俱乐部聚焦"}
                className="shrink-0 cursor-pointer px-1.5 py-0.5 font-mono text-[11px] text-ink-muted hover:bg-surface-muted hover:text-ink"
              >
                ESC ×
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-3 p-4">
            {focusedPlayer ? (
              <>
                <div
                  className={`flex touch-none items-start justify-between gap-2 ${
                    isDragging ? "cursor-grabbing" : "cursor-grab"
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <PlayerAvatar
                      src={focusedPlayer.avatarUrl}
                      handle={focusedPlayer.currentHandle}
                      subtitle={focusedPlayer.realNameZh}
                      ringColor={playerClub?.brandColor ?? PEL_TOKENS.color.inkPrimary}
                      size={42}
                      zoomable
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-[10px] font-semibold tracking-[0.14em] text-ink-muted uppercase">
                          {formatRoleLabel(focusedPlayer.primaryRole)} · LINEAGE FOCUS
                        </span>
                        {activeTransfer?.isTopBid ? (
                          <span
                            className="shrink-0 whitespace-nowrap px-1.5 py-0.5 font-mono text-[10px] font-bold tracking-wider text-white uppercase"
                            style={{ backgroundColor: PEL_TOKENS.color.accentMarquee }}
                          >
                            当期标王
                          </span>
                        ) : activeIsHighValue ? (
                          <span className="shrink-0 whitespace-nowrap border border-border-strong bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] font-bold text-ink">
                            重磅转会
                          </span>
                        ) : null}
                      </div>
                      <h2 className="mt-0.5 truncate text-lg font-extrabold tracking-tight text-ink">
                        {focusedPlayer.currentHandle}
                      </h2>
                      {(focusedPlayer.realNameZh || focusedPlayer.realNamePinyin) && (
                        <p className="truncate text-xs text-ink-muted">
                          {[focusedPlayer.realNameZh, focusedPlayer.realNamePinyin]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                {activeTransfer ? (
                  <div className="flex flex-col gap-2 border-y border-border-subtle py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs font-semibold text-ink">
                        {fromClub ? (
                          <Link
                            href={`/teams/${fromClub.id}`}
                            className="flex items-center gap-1 hover:underline"
                          >
                            <TeamCrest
                              src={fromClub.logoUrl}
                              alt={fromClub.canonicalCode}
                              size={18}
                            />
                            <span className="italic">{fromClub.canonicalCode}</span>
                          </Link>
                        ) : fromEndpoint ? (
                          <span className="inline-flex items-center gap-1">
                            <span
                              className={
                                fromEndpoint.isPelHistoricalSeat
                                  ? "font-bold text-ink"
                                  : "text-ink-muted"
                              }
                            >
                              {fromEndpoint.label}
                            </span>
                            {fromEndpoint.badgeLabel && (
                              <span className="border border-border-subtle bg-surface px-1 py-0.25 font-mono text-[9px] font-normal text-ink-muted">
                                {fromEndpoint.badgeLabel}
                              </span>
                            )}
                          </span>
                        ) : null}
                        <span className="font-mono text-ink-subtle">→</span>
                        {toClub ? (
                          <Link
                            href={`/teams/${toClub.id}`}
                            className="flex items-center gap-1 hover:underline"
                          >
                            <TeamCrest src={toClub.logoUrl} alt={toClub.canonicalCode} size={18} />
                            <span className="italic">{toClub.canonicalCode}</span>
                          </Link>
                        ) : toEndpoint ? (
                          <span className="inline-flex items-center gap-1">
                            <span
                              className={
                                toEndpoint.isPelHistoricalSeat
                                  ? "font-bold text-ink"
                                  : "text-ink-muted"
                              }
                            >
                              {toEndpoint.label}
                            </span>
                            {toEndpoint.badgeLabel && (
                              <span className="border border-border-subtle bg-surface px-1 py-0.25 font-mono text-[9px] font-normal text-ink-muted">
                                {toEndpoint.badgeLabel}
                              </span>
                            )}
                          </span>
                        ) : null}
                      </div>
                      <span className="shrink-0 font-mono text-[11px] font-medium text-ink-secondary tabular-nums">
                        {activeTransfer.transferDate}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <div className="font-mono text-[10px] text-ink-muted">转会费</div>
                        <div className="flex items-center gap-1.5">
                          <span
                            className="font-mono text-xs font-bold tabular-nums"
                            style={{
                              color: activeTransfer.isTopBid
                                ? PEL_TOKENS.color.accentMarquee
                                : activeTransfer.feeCny
                                  ? PEL_TOKENS.color.inkPrimary
                                  : PEL_TOKENS.color.inkMuted,
                            }}
                          >
                            {formatTransferFeeDisplay({
                              feeCny: activeTransfer.feeCny,
                              transferType: activeTransfer.transferType,
                              isTopBid: activeTransfer.isTopBid,
                            })}
                          </span>
                          {isCommunityReportedFee(
                            activeTransfer.feeSource,
                            activeTransfer.feeCny,
                          ) && (
                            <span
                              title={activeTransfer.feeSourceNote ?? "多方媒体报道转会费"}
                              className="border border-border-default bg-surface-muted px-1 py-0.5 font-mono text-[9px] font-semibold text-ink-secondary"
                            >
                              媒报
                            </span>
                          )}
                        </div>
                        {activeShowFeeNote && activeTransfer.feeSourceNote && (
                          <p className="mt-0.5 text-[10px] leading-snug text-ink-muted">
                            {activeTransfer.feeSourceNote}
                          </p>
                        )}
                      </div>
                      <div>
                        <div className="font-mono text-[10px] text-ink-muted">赛季 / 变动类型</div>
                        <div className="text-xs font-medium text-ink">
                          {formatSeasonLabel(activeTransfer.seasonCode)} ·{" "}
                          {formatTransferType(activeTransfer.transferType)}
                        </div>
                      </div>
                    </div>

                    {activeTransfer.sourceUrl && (
                      <a
                        href={activeTransfer.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="truncate font-mono text-[11px] text-accent-primary hover:underline"
                      >
                        信源链接 ↗
                      </a>
                    )}
                    {!activeIsCrossClub && (
                      <p className="font-mono text-[10px] leading-snug text-ink-muted">
                        此条为单端入队/离队档案记录，转会画布仅绘制俱乐部间跨队弧线。
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="border-y border-border-subtle py-2 text-xs text-ink-muted">
                    当前筛选条件下暂无该成员的可见变动记录。
                  </p>
                )}

                {playerTransfers.length > 1 && (
                  <div className="flex flex-col gap-1">
                    <div className="font-mono text-[10px] tracking-wider text-ink-muted uppercase">
                      职业生涯变动轨迹（共 {playerTransfers.length} 条）
                    </div>
                    <div
                      data-no-drag="true"
                      className="flex max-h-28 flex-col gap-1 overflow-y-auto pr-0.5"
                    >
                      {playerTransfers.map((tr) => {
                        const fClub = tr.fromFranchiseId
                          ? franchiseById.get(tr.fromFranchiseId)
                          : null;
                        const tClub = tr.toFranchiseId ? franchiseById.get(tr.toFranchiseId) : null;
                        const fLabel =
                          fClub?.canonicalCode ??
                          resolveTransferEndpointDisplay({
                            direction: "from",
                            externalTeam: tr.fromExternalTeam,
                            transferType: tr.transferType,
                          }).label;
                        const tLabel =
                          tClub?.canonicalCode ??
                          resolveTransferEndpointDisplay({
                            direction: "to",
                            externalTeam: tr.toExternalTeam,
                            transferType: tr.transferType,
                          }).label;
                        const isExplicitlySelected = selectedTransfer?.id === tr.id;
                        const isPreviewCurrent = !selectedTransfer && activeTransfer?.id === tr.id;
                        const onCanvas = isCrossClubOnCanvas(tr);
                        const selectedBg = tr.isTopBid
                          ? PEL_TOKENS.color.accentMarquee
                          : PEL_TOKENS.color.inkPrimary;
                        return (
                          <button
                            key={tr.id}
                            type="button"
                            onClick={() => onSelectTransfer(tr.id, focusedPlayer.id)}
                            title={
                              !onCanvas
                                ? "单端入队/离队档案记录（画布无跨队连线），点击查看详情"
                                : isExplicitlySelected
                                  ? "再次点击取消单笔锁定，恢复全生涯等权高亮"
                                  : "点击高亮锁定这一笔转会轨道"
                            }
                            style={
                              isExplicitlySelected
                                ? { backgroundColor: selectedBg, color: "#FFFFFF" }
                                : undefined
                            }
                            className={`flex cursor-pointer items-center justify-between gap-2 px-2 py-1 text-left text-[11px] transition-colors ${
                              isExplicitlySelected
                                ? "font-semibold"
                                : isPreviewCurrent
                                  ? "border border-border-strong bg-surface-muted text-ink"
                                  : onCanvas
                                    ? "bg-surface text-ink-secondary hover:bg-surface-muted"
                                    : "bg-surface/60 text-ink-muted hover:bg-surface-muted"
                            }`}
                          >
                            <span className="truncate font-medium">
                              {isExplicitlySelected
                                ? `▸ ${fLabel} → ${tLabel}`
                                : `${fLabel} → ${tLabel}`}
                            </span>
                            <span className="flex shrink-0 items-center gap-1.5 font-mono tabular-nums">
                              {!onCanvas && (
                                <span
                                  className={`px-1 py-0.25 text-[9px] leading-none ${
                                    isExplicitlySelected
                                      ? "bg-white/20 text-white"
                                      : "border border-border-subtle bg-surface-elevated text-ink-muted"
                                  }`}
                                >
                                  仅档案
                                </span>
                              )}
                              {tr.isTopBid && (
                                <span
                                  className="inline-block h-1.5 w-1.5 rounded-full"
                                  style={{
                                    backgroundColor: isExplicitlySelected
                                      ? "#FFFFFF"
                                      : PEL_TOKENS.color.accentMarquee,
                                  }}
                                />
                              )}
                              <span>{tr.transferDate.slice(0, 7)}</span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {playerRelatedLaneCount > 0 && (
                  <button
                    type="button"
                    onClick={onToggleCollapseLanes}
                    aria-pressed={collapseToFocusedLanes}
                    className={`flex w-full cursor-pointer items-center justify-between border px-2.5 py-1.5 font-mono text-[11px] font-semibold transition-colors ${
                      collapseToFocusedLanes
                        ? "border-border-strong bg-ink text-surface"
                        : "border-border-default bg-surface text-ink-secondary hover:border-border-strong hover:text-ink"
                    }`}
                  >
                    <span>
                      {collapseToFocusedLanes
                        ? `已收拢关联泳道（${playerRelatedLaneCount} 队）`
                        : `收拢关联泳道（仅看 ${playerRelatedLaneCount} 队）`}
                    </span>
                    <span className="text-[10px] opacity-80">
                      {collapseToFocusedLanes ? "恢复" : "收拢"}
                    </span>
                  </button>
                )}

                <div className="flex flex-col gap-1.5 pt-0.5">
                  {focusedPlayer.primaryRole === "player" && onSwitchToTeammatesFocusPlayer && (
                    <button
                      type="button"
                      onClick={() => onSwitchToTeammatesFocusPlayer(focusedPlayer.id)}
                      className="w-full cursor-pointer border border-border-strong bg-surface px-3 py-1.5 text-center text-xs font-semibold text-ink transition-colors hover:bg-surface-muted"
                    >
                      在队友关系图谱中查看 TA 的队友圈 →
                    </button>
                  )}
                  <div className="flex items-center gap-2">
                    <Link
                      href={`/players/${focusedPlayer.id}`}
                      className="flex-1 bg-ink px-3 py-1.5 text-center text-xs font-semibold text-surface transition-opacity hover:opacity-90"
                    >
                      {focusedPlayer.primaryRole === "player"
                        ? "查看选手完整档案 →"
                        : "查看成员完整档案 →"}
                    </Link>
                    {(toClub ?? fromClub) && (
                      <Link
                        href={`/teams/${(toClub ?? fromClub)?.id}`}
                        className="border border-border-default bg-surface px-2.5 py-1.5 text-xs font-medium text-ink hover:border-border-strong"
                      >
                        {(toClub ?? fromClub)?.canonicalCode}
                      </Link>
                    )}
                  </div>
                </div>
              </>
            ) : focusedFranchise ? (
              <>
                <div
                  className={`flex touch-none items-start justify-between gap-2 ${
                    isDragging ? "cursor-grabbing" : "cursor-grab"
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <TeamCrest
                      src={focusedFranchise.logoUrl}
                      alt={focusedFranchise.canonicalNameZh}
                      size={32}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <ClubName
                          nameZh={focusedFranchise.canonicalNameZh}
                          code={focusedFranchise.canonicalCode}
                          className="truncate pr-1 text-base font-extrabold italic tracking-tight text-ink"
                        />
                      </div>
                      <p className="truncate text-xs text-ink-muted">
                        {focusedFranchise.canonicalNameEn}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 border-y border-border-subtle py-2.5 font-mono">
                  <div>
                    <div className="text-[10px] text-ink-muted">变动记录</div>
                    <div className="text-sm font-bold text-ink tabular-nums">
                      {franchiseTransferCount}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-ink-muted">标王记录</div>
                    <div className="flex items-baseline gap-1">
                      <span
                        className="text-sm font-bold tabular-nums"
                        style={{
                          color:
                            franchiseTopBidCount > 0
                              ? PEL_TOKENS.color.accentMarquee
                              : PEL_TOKENS.color.inkPrimary,
                        }}
                      >
                        {franchiseTopBidCount}
                      </span>
                      {franchiseTopBidCount > 0 && (
                        <span className="text-[10px] font-normal text-ink-muted tabular-nums">
                          {franchiseTopBidInCount}入/{franchiseTopBidOutCount}出
                        </span>
                      )}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-ink-muted">PEL 冠军</div>
                    <div className="text-sm font-bold text-ink tabular-nums">
                      {franchiseChampionshipCount}
                    </div>
                  </div>
                </div>

                <div className="flex flex-col gap-2">
                  <div className="grid grid-cols-3 gap-1 font-mono text-[11px]">
                    {(
                      [
                        { key: "all", label: "全部", count: clubVisibleEdgeCounts.all },
                        { key: "in", label: "仅转入", count: clubVisibleEdgeCounts.in },
                        { key: "out", label: "仅转出", count: clubVisibleEdgeCounts.out },
                      ] as const
                    ).map((item) => {
                      const active = clubFocusDirection === item.key;
                      return (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => onChangeClubFocusDirection(item.key)}
                          aria-pressed={active}
                          className={`cursor-pointer border px-1.5 py-1 text-center font-semibold transition-colors tabular-nums ${
                            active
                              ? "border-border-strong bg-ink text-surface"
                              : "border-border-subtle bg-surface text-ink-secondary hover:border-border-strong hover:text-ink"
                          }`}
                        >
                          {item.label} {item.count}
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex items-center justify-between font-mono text-[10px] text-ink-muted">
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className="inline-block h-0.5 w-4"
                        style={{ backgroundColor: PEL_TOKENS.color.edgeActive }}
                      />
                      <span>实线转入</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className="inline-block h-0 w-4 border-t-2 border-dashed"
                        style={{ borderColor: PEL_TOKENS.color.inkMuted }}
                      />
                      <span>虚线转出</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className="inline-block h-0.5 w-3"
                        style={{ backgroundColor: PEL_TOKENS.color.accentMarquee }}
                      />
                      <span>标王</span>
                    </span>
                  </div>
                </div>

                {clubCrossClubTransfers.length > 0 && (
                  <div className="flex flex-col gap-1">
                    <div className="font-mono text-[10px] tracking-wider text-ink-muted uppercase">
                      当前视图跨队变动（共 {clubCrossClubTransfers.length} 笔 · 标王置顶）
                    </div>
                    <div
                      data-no-drag="true"
                      className="flex max-h-36 flex-col gap-1 overflow-y-auto pr-0.5"
                    >
                      {clubCrossClubTransfers.map((tr) => {
                        const isIncoming = tr.toFranchiseId === focusedFranchise.id;
                        const counterpartyId = isIncoming ? tr.fromFranchiseId : tr.toFranchiseId;
                        const counterparty = counterpartyId
                          ? franchiseById.get(counterpartyId)
                          : undefined;
                        const member = playerById.get(tr.playerId);
                        return (
                          <button
                            key={tr.id}
                            type="button"
                            onClick={() => onSelectTransfer(tr.id, tr.playerId)}
                            title="点击定位并锁定该笔跨队转会轨道"
                            className="flex cursor-pointer items-center justify-between gap-2 bg-surface px-2 py-1 text-left text-[11px] text-ink-secondary transition-colors hover:bg-surface-muted hover:text-ink"
                          >
                            <span className="flex min-w-0 items-center gap-1.5">
                              <span
                                className={`shrink-0 px-1 py-0.25 font-mono text-[9px] leading-none font-bold ${
                                  isIncoming
                                    ? "bg-ink text-surface"
                                    : "border border-border-strong text-ink"
                                }`}
                              >
                                {isIncoming ? "入" : "出"}
                              </span>
                              <span className="truncate font-semibold text-ink">
                                {member?.currentHandle ?? tr.playerId}
                              </span>
                              {counterparty && (
                                <span className="shrink-0 font-mono text-[10px] text-ink-muted">
                                  {isIncoming
                                    ? `← ${counterparty.canonicalCode}`
                                    : `→ ${counterparty.canonicalCode}`}
                                </span>
                              )}
                            </span>
                            <span className="flex shrink-0 items-center gap-1.5 font-mono tabular-nums">
                              {tr.isTopBid && (
                                <span
                                  className="inline-block h-1.5 w-1.5 rounded-full"
                                  style={{ backgroundColor: PEL_TOKENS.color.accentMarquee }}
                                />
                              )}
                              <span>{tr.transferDate.slice(0, 7)}</span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {clubRelatedLaneCount > 1 && (
                  <button
                    type="button"
                    onClick={onToggleCollapseLanes}
                    aria-pressed={collapseToFocusedLanes}
                    className={`flex w-full cursor-pointer items-center justify-between border px-2.5 py-1.5 font-mono text-[11px] font-semibold transition-colors ${
                      collapseToFocusedLanes
                        ? "border-border-strong bg-ink text-surface"
                        : "border-border-default bg-surface text-ink-secondary hover:border-border-strong hover:text-ink"
                    }`}
                  >
                    <span>
                      {collapseToFocusedLanes
                        ? `已收拢交易对手泳道（${clubRelatedLaneCount} 队）`
                        : `收拢交易对手泳道（仅看 ${clubRelatedLaneCount} 队）`}
                    </span>
                    <span className="text-[10px] opacity-80">
                      {collapseToFocusedLanes ? "恢复" : "收拢"}
                    </span>
                  </button>
                )}

                <Link
                  href={`/teams/${focusedFranchise.id}`}
                  className="w-full bg-ink px-3 py-1.5 text-center text-xs font-semibold text-surface transition-opacity hover:opacity-90"
                >
                  查看俱乐部档案与大名单 →
                </Link>
              </>
            ) : null}
          </div>
        </div>
      </div>
    </aside>
  );
}
