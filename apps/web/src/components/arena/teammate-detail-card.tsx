"use client";

import {
  type FranchiseSummary,
  formatSeasonLabel,
  PEL_TOKENS,
  type TeammateGraphEdge,
  type TeammateGraphNode,
} from "@pel/shared";
import Link from "next/link";
import { useRef } from "react";
import type { TeammateAdjacencyNeighbor } from "@/adapters/_legacy-bridge";
import { ClubName } from "@/components/club-name";
import { PlayerAvatar } from "@/components/player-avatar";
import { TeamCrest } from "@/components/team-crest";
import { useDraggableCard } from "./use-draggable-card";

interface TeammateDetailCardProps {
  focusedPlayer: TeammateGraphNode | null;
  focusedPlayerNeighbors: readonly TeammateAdjacencyNeighbor[];
  selectedEdge: TeammateGraphEdge | null;
  focusedFranchise: FranchiseSummary | null;
  focusedFranchisePlayerCount: number;
  egoMode: boolean;
  onToggleEgoMode: () => void;
  onHoverNeighborEdge: (edgeId: string | null) => void;
  nodeById: ReadonlyMap<string, TeammateGraphNode>;
  franchiseById: ReadonlyMap<string, FranchiseSummary>;
  onFocusPlayer: (playerId: string) => void;
  onSetPathSource: (playerId: string) => void;
  onSetPathTarget: (playerId: string) => void;
  onSwitchToTimelineFocusPlayer: (playerId: string) => void;
  onClearFocus: () => void;
}

/**
 * Chamfer surface #3 (Teammate View): Draggable on-demand 45° chamfer detail card.
 * Displays focused player's primary crest, ego-network toggle, top teammates (with live edge hover),
 * and jump actions, or full co-stint club/season breakdown when clicking a co-stint edge.
 */
export function TeammateDetailCard({
  focusedPlayer,
  focusedPlayerNeighbors,
  selectedEdge,
  focusedFranchise,
  focusedFranchisePlayerCount,
  egoMode,
  onToggleEgoMode,
  onHoverNeighborEdge,
  nodeById,
  franchiseById,
  onFocusPlayer,
  onSetPathSource,
  onSetPathTarget,
  onSwitchToTimelineFocusPlayer,
  onClearFocus,
}: TeammateDetailCardProps) {
  const cardRef = useRef<HTMLElement | null>(null);
  const isVisible = Boolean(focusedPlayer || selectedEdge || focusedFranchise);
  const { offset, isDragging, isMoved, resetPosition } = useDraggableCard({
    cardRef,
    enabled: isVisible,
  });

  if (!isVisible) {
    return null;
  }

  const primaryClub = focusedPlayer?.primaryFranchiseId
    ? (franchiseById.get(focusedPlayer.primaryFranchiseId) ?? null)
    : null;
  const currentClub = focusedPlayer?.currentFranchiseId
    ? (franchiseById.get(focusedPlayer.currentFranchiseId) ?? null)
    : null;
  const displayClub = primaryClub ?? currentClub;

  const edgeSource = selectedEdge ? (nodeById.get(selectedEdge.source) ?? null) : null;
  const edgeTarget = selectedEdge ? (nodeById.get(selectedEdge.target) ?? null) : null;

  return (
    <aside
      ref={cardRef}
      aria-label="队友图谱详情浮卡"
      style={{
        transform: `translate3d(${offset.x}px, ${offset.y}px, 0)`,
      }}
      className={`pointer-events-auto absolute top-14 right-4 z-20 w-[336px] max-w-[calc(100vw-2rem)] ${
        isDragging ? "cursor-grabbing shadow-md" : "shadow-sm"
      }`}
    >
      <div className="chamfer-md chamfer-focus-strong">
        <div className="chamfer-md-inner flex flex-col">
          {/* Draggable top strip */}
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
                {focusedPlayer
                  ? "TEAMMATE · 拖动浮卡"
                  : selectedEdge
                    ? "CO-STINT · 拖动浮卡"
                    : "CLUB · 拖动浮卡"}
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
                aria-label="关闭详情浮卡"
                className="shrink-0 cursor-pointer px-1.5 py-0.5 font-mono text-[11px] text-ink-muted hover:bg-surface-muted hover:text-ink"
              >
                ESC ×
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-3 p-4">
            {focusedPlayer ? (
              <>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="relative shrink-0">
                      <PlayerAvatar
                        src={focusedPlayer.avatarUrl}
                        handle={focusedPlayer.handle}
                        subtitle={focusedPlayer.realNameZh}
                        ringColor={displayClub?.brandColor ?? PEL_TOKENS.color.inkPrimary}
                        size={44}
                        zoomable
                      />
                      {displayClub && (
                        <span className="absolute -right-1 -bottom-1 flex h-[18px] w-[18px] items-center justify-center rounded-full border border-border-subtle bg-surface-elevated p-0.5">
                          <TeamCrest
                            src={displayClub.logoUrl}
                            alt={displayClub.canonicalCode}
                            size={13}
                          />
                        </span>
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-[10px] font-semibold tracking-[0.12em] text-ink-muted uppercase">
                          TEAMMATE HUB
                        </span>
                        {focusedPlayer.topBidCount > 0 && (
                          <span
                            className="px-1.5 py-0.5 font-mono text-[9px] font-bold text-white"
                            style={{ backgroundColor: PEL_TOKENS.color.accentMarquee }}
                          >
                            标王 ×{focusedPlayer.topBidCount}
                          </span>
                        )}
                      </div>
                      <h2 className="mt-0.5 truncate text-lg font-extrabold tracking-tight text-ink">
                        {focusedPlayer.handle}
                      </h2>
                      {(focusedPlayer.realNameZh || displayClub) && (
                        <p className="truncate text-xs text-ink-muted">
                          {[focusedPlayer.realNameZh, displayClub?.canonicalNameZh]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 border-y border-border-subtle py-2.5 font-mono">
                  <div>
                    <div className="text-[10px] text-ink-muted">共事队友</div>
                    <div className="text-sm font-bold text-ink tabular-nums">
                      {focusedPlayer.teammateCount}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-ink-muted">效力赛季</div>
                    <div className="text-sm font-bold text-ink tabular-nums">
                      {focusedPlayer.seasonCount}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-ink-muted">主属俱乐部</div>
                    <div className="truncate pr-1 text-sm font-bold italic text-ink">
                      {displayClub?.canonicalCode ?? "—"}
                    </div>
                  </div>
                </div>

                {/* Ego-network isolation toggle */}
                <button
                  type="button"
                  onClick={onToggleEgoMode}
                  aria-pressed={egoMode}
                  className={`flex w-full cursor-pointer items-center justify-between border px-2.5 py-1.5 font-mono text-[11px] font-semibold transition-colors ${
                    egoMode
                      ? "border-border-strong bg-ink text-surface"
                      : "border-border-default bg-surface text-ink-secondary hover:border-border-strong hover:text-ink"
                  }`}
                >
                  <span>
                    {egoMode
                      ? `已展开 ${focusedPlayer.handle} 专属队友圈`
                      : `仅看 ${focusedPlayer.handle} 的队友圈（局部星图）`}
                  </span>
                  <span className="text-[10px] opacity-80">{egoMode ? "恢复全景" : "展开"}</span>
                </button>

                {/* Quick six-degree probe actions */}
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => onSetPathSource(focusedPlayer.id)}
                    className="cursor-pointer border border-border-default bg-surface px-2 py-1 text-[11px] font-semibold text-ink-secondary transition-colors hover:border-border-strong hover:text-ink"
                  >
                    设为路径起点
                  </button>
                  <button
                    type="button"
                    onClick={() => onSetPathTarget(focusedPlayer.id)}
                    className="cursor-pointer border border-border-default bg-surface px-2 py-1 text-[11px] font-semibold text-ink-secondary transition-colors hover:border-border-strong hover:text-ink"
                  >
                    设为路径终点
                  </button>
                </div>

                {/* Top teammates list */}
                {focusedPlayerNeighbors.length > 0 && (
                  <div className="flex flex-col gap-1">
                    <div className="font-mono text-[10px] tracking-wider text-ink-muted uppercase">
                      高频共事队友 TOP {Math.min(8, focusedPlayerNeighbors.length)}
                    </div>
                    <div
                      data-no-drag="true"
                      className="flex max-h-36 flex-col gap-1 overflow-y-auto pr-0.5"
                    >
                      {focusedPlayerNeighbors.slice(0, 8).map((entry) => {
                        const mate = nodeById.get(entry.neighborId);
                        if (!mate) return null;
                        const latestStint =
                          entry.edge.sharedStints[entry.edge.sharedStints.length - 1];
                        const stintClub = latestStint
                          ? franchiseById.get(latestStint.franchiseId)
                          : undefined;

                        return (
                          <button
                            key={entry.edge.id}
                            type="button"
                            onMouseEnter={() => onHoverNeighborEdge(entry.edge.id)}
                            onMouseLeave={() => onHoverNeighborEdge(null)}
                            onClick={() => {
                              onHoverNeighborEdge(null);
                              onFocusPlayer(mate.id);
                            }}
                            className="flex cursor-pointer items-center justify-between gap-2 bg-surface px-2 py-1.5 text-left text-xs transition-colors hover:bg-surface-muted"
                          >
                            <span className="flex min-w-0 items-center gap-1.5">
                              <PlayerAvatar
                                src={mate.avatarUrl}
                                handle={mate.handle}
                                ringColor={
                                  stintClub?.brandColor ??
                                  (mate.primaryFranchiseId
                                    ? franchiseById.get(mate.primaryFranchiseId)?.brandColor
                                    : undefined) ??
                                  PEL_TOKENS.color.inkSecondary
                                }
                                size={20}
                              />
                              <span className="truncate font-semibold text-ink">{mate.handle}</span>
                              {mate.realNameZh && (
                                <span className="truncate text-[10px] text-ink-muted">
                                  {mate.realNameZh}
                                </span>
                              )}
                            </span>
                            <span className="shrink-0 font-mono text-[10px] font-semibold text-ink-secondary tabular-nums">
                              {entry.edge.sharedSeasonsCount} 赛季
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Primary CTA actions */}
                <div className="flex flex-col gap-1.5 pt-0.5">
                  <button
                    type="button"
                    onClick={() => onSwitchToTimelineFocusPlayer(focusedPlayer.id)}
                    className="w-full cursor-pointer bg-ink px-3 py-1.5 text-center text-xs font-semibold text-surface transition-opacity hover:opacity-90"
                  >
                    切回转会流动图谱聚焦此人 →
                  </button>
                  <Link
                    href={`/players/${focusedPlayer.id}`}
                    className="w-full border border-border-default bg-surface px-3 py-1.5 text-center text-xs font-semibold text-ink transition-colors hover:border-border-strong"
                  >
                    查看选手完整档案 ↗
                  </Link>
                </div>
              </>
            ) : selectedEdge && edgeSource && edgeTarget ? (
              <>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono text-[10px] font-semibold tracking-[0.12em] text-accent-marquee uppercase">
                      CO-STINT RELATION · 共事 {selectedEdge.sharedSeasonsCount} 赛季
                    </div>
                    <h2 className="mt-1 flex flex-wrap items-center gap-1.5 text-base font-extrabold tracking-tight text-ink">
                      <button
                        type="button"
                        onClick={() => onFocusPlayer(edgeSource.id)}
                        className="inline-flex cursor-pointer items-center gap-1.5 hover:underline"
                      >
                        <PlayerAvatar
                          src={edgeSource.avatarUrl}
                          handle={edgeSource.handle}
                          ringColor={
                            (edgeSource.primaryFranchiseId
                              ? franchiseById.get(edgeSource.primaryFranchiseId)?.brandColor
                              : undefined) ?? PEL_TOKENS.color.inkSecondary
                          }
                          size={22}
                        />
                        <span>{edgeSource.handle}</span>
                      </button>
                      <span className="font-mono text-xs text-ink-subtle">↔</span>
                      <button
                        type="button"
                        onClick={() => onFocusPlayer(edgeTarget.id)}
                        className="inline-flex cursor-pointer items-center gap-1.5 hover:underline"
                      >
                        <PlayerAvatar
                          src={edgeTarget.avatarUrl}
                          handle={edgeTarget.handle}
                          ringColor={
                            (edgeTarget.primaryFranchiseId
                              ? franchiseById.get(edgeTarget.primaryFranchiseId)?.brandColor
                              : undefined) ?? PEL_TOKENS.color.inkSecondary
                          }
                          size={22}
                        />
                        <span>{edgeTarget.handle}</span>
                      </button>
                    </h2>
                  </div>
                </div>

                <div className="flex flex-col gap-1.5 border-y border-border-subtle py-2.5">
                  <div className="font-mono text-[10px] tracking-wider text-ink-muted uppercase">
                    共同效力俱乐部与赛季清单
                  </div>
                  <div
                    className="flex max-h-48 flex-col gap-1.5 overflow-y-auto pr-0.5"
                    data-no-drag="true"
                  >
                    {selectedEdge.sharedStints.map((stint) => {
                      const club = franchiseById.get(stint.franchiseId);
                      return (
                        <div
                          key={`${stint.franchiseId}-${stint.seasonCode}`}
                          className="flex items-center justify-between gap-2 bg-surface px-2.5 py-1.5 text-xs"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            {club && (
                              <TeamCrest src={club.logoUrl} alt={club.canonicalNameZh} size={18} />
                            )}
                            <ClubName
                              nameZh={club?.canonicalNameZh ?? stint.franchiseCode}
                              code={club?.canonicalCode ?? stint.franchiseCode}
                              className="truncate pr-1 font-extrabold italic text-ink"
                            />
                          </div>
                          <span className="shrink-0 font-mono text-[11px] font-semibold text-ink-secondary">
                            {formatSeasonLabel(stint.seasonCode)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => onFocusPlayer(edgeSource.id)}
                    className="cursor-pointer border border-border-default bg-surface px-2.5 py-1.5 text-xs font-semibold text-ink hover:border-border-strong"
                  >
                    聚焦 {edgeSource.handle}
                  </button>
                  <button
                    type="button"
                    onClick={() => onFocusPlayer(edgeTarget.id)}
                    className="cursor-pointer border border-border-default bg-surface px-2.5 py-1.5 text-xs font-semibold text-ink hover:border-border-strong"
                  >
                    聚焦 {edgeTarget.handle}
                  </button>
                </div>
              </>
            ) : focusedFranchise ? (
              <>
                <div className="flex items-start justify-between gap-2">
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

                <div className="border-y border-border-subtle py-2.5 font-mono text-xs text-ink-secondary">
                  关系网主属 / 现役关联选手：{" "}
                  <span className="font-bold text-ink tabular-nums">
                    {focusedFranchisePlayerCount}
                  </span>{" "}
                  名
                </div>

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
