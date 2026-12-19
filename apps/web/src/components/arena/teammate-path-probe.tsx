"use client";

import {
  type FranchiseSummary,
  formatSeasonLabel,
  PEL_TOKENS,
  type TeammateGraphEdge,
  type TeammateGraphNode,
} from "@pel/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import type { TeammateShortestPathResult } from "@/adapters/_legacy-bridge";
import { PlayerAvatar } from "@/components/player-avatar";
import { TeamCrest } from "@/components/team-crest";
import { useDraggableCard } from "./use-draggable-card";

interface TeammatePathProbeProps {
  nodes: readonly TeammateGraphNode[];
  nodeById: ReadonlyMap<string, TeammateGraphNode>;
  franchiseById: ReadonlyMap<string, FranchiseSummary>;
  sourcePlayerId: string | null;
  targetPlayerId: string | null;
  activePath: TeammateShortestPathResult | null;
  onSelectSource: (playerId: string | null) => void;
  onSelectTarget: (playerId: string | null) => void;
  onSwap: () => void;
  onClearPath: () => void;
  onFocusNode: (playerId: string) => void;
  onSelectEdge: (edge: TeammateGraphEdge) => void;
  onFocusFranchise: (franchiseId: string) => void;
}

function normalizeQuery(input: string): string {
  return input.trim().toLowerCase().replace(/\s+/g, "");
}

function scoreNodeMatch(
  node: TeammateGraphNode,
  queryNorm: string,
): {
  score: number;
  matchedAlias: string | null;
} {
  if (queryNorm.length === 0) {
    const pinnedBonus = node.id === "p_qzz_754a3056" ? 10_000 : 0;
    return {
      score: pinnedBonus + node.topBidCount * 60 + node.teammateCount * 4 + node.seasonCount * 2,
      matchedAlias: null,
    };
  }

  let best = 0;
  let matchedAlias: string | null = null;

  const check = (candidate: string | null, bonus: number, isAlias: boolean) => {
    if (!candidate) return;
    const norm = normalizeQuery(candidate);
    if (norm.length === 0) return;
    let s = 0;
    if (norm === queryNorm) s = 100 + bonus;
    else if (norm.startsWith(queryNorm)) s = 72 + bonus;
    else if (norm.includes(queryNorm)) s = 44 + bonus;

    if (s > best) {
      best = s;
      matchedAlias = isAlias ? candidate : null;
    }
  };

  check(node.handle, 16, false);
  check(node.realNameZh, 12, false);
  check(node.id, 4, false);
  for (let i = 0; i < node.aliases.length; i += 1) {
    const alias = node.aliases[i];
    if (alias) {
      check(alias, 10, true);
    }
  }

  if (best > 0) {
    best += Math.min(12, node.teammateCount * 0.25) + node.topBidCount * 4;
  }

  return { score: best, matchedAlias };
}

interface PlayerPickerInputProps {
  id: string;
  label: string;
  placeholder: string;
  selectedPlayer: TeammateGraphNode | null;
  nodes: readonly TeammateGraphNode[];
  franchiseById: ReadonlyMap<string, FranchiseSummary>;
  onSelect: (playerId: string | null) => void;
}

function PlayerPickerInput({
  id,
  label,
  placeholder,
  selectedPlayer,
  nodes,
  franchiseById,
  onSelect,
}: PlayerPickerInputProps) {
  const [query, setQuery] = useState(selectedPlayer?.handle ?? "");
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setQuery(selectedPlayer?.handle ?? "");
  }, [selectedPlayer]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
        setQuery(selectedPlayer?.handle ?? "");
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open, selectedPlayer]);

  const matches = useMemo(() => {
    const qNorm = normalizeQuery(query);
    const scored: Array<{ node: TeammateGraphNode; score: number; matchedAlias: string | null }> =
      [];
    for (let i = 0; i < nodes.length; i += 1) {
      const node = nodes[i];
      if (!node) continue;
      const res = scoreNodeMatch(node, qNorm);
      if (res.score > 0) {
        scored.push({ node, score: res.score, matchedAlias: res.matchedAlias });
      }
    }
    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.node.handle.localeCompare(b.node.handle);
    });
    return scored.slice(0, 8);
  }, [nodes, query]);

  const selectedClub = selectedPlayer?.primaryFranchiseId
    ? franchiseById.get(selectedPlayer.primaryFranchiseId)
    : undefined;

  return (
    <div ref={wrapRef} className="relative">
      <div className="flex items-center gap-1.5 border border-border-default bg-surface-elevated px-2 py-1 focus-within:border-border-strong">
        <span className="shrink-0 font-mono text-[10px] font-bold tracking-wider text-ink-muted uppercase">
          {label}
        </span>
        {selectedPlayer && !open && (
          <PlayerAvatar
            src={selectedPlayer.avatarUrl}
            handle={selectedPlayer.handle}
            ringColor={selectedClub?.brandColor ?? PEL_TOKENS.color.inkSecondary}
            size={18}
          />
        )}
        <input
          id={id}
          type="text"
          value={query}
          placeholder={placeholder}
          autoComplete="off"
          onFocus={() => {
            setOpen(true);
            setActiveIdx(0);
            if (selectedPlayer) {
              setQuery("");
            }
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setActiveIdx(0);
            if (e.target.value.trim().length === 0) {
              onSelect(null);
            }
          }}
          onKeyDown={(e) => {
            if (!open) return;
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActiveIdx((prev) => Math.min(matches.length - 1, prev + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActiveIdx((prev) => Math.max(0, prev - 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              const chosen = matches[activeIdx];
              if (chosen) {
                onSelect(chosen.node.id);
                setQuery(chosen.node.handle);
                setOpen(false);
              }
            } else if (e.key === "Escape") {
              setOpen(false);
              setQuery(selectedPlayer?.handle ?? "");
            }
          }}
          className="min-w-0 flex-1 bg-transparent text-xs font-medium text-ink outline-none placeholder:text-ink-subtle"
        />
        {selectedPlayer && (
          <button
            type="button"
            onClick={() => {
              onSelect(null);
              setQuery("");
              setOpen(false);
            }}
            aria-label={`清除${label}`}
            className="shrink-0 cursor-pointer font-mono text-[11px] text-ink-muted hover:text-ink"
          >
            ×
          </button>
        )}
      </div>

      {open && (
        <div className="mt-1 max-h-44 overflow-y-auto border border-border-strong bg-surface-elevated">
          {matches.length === 0 ? (
            <div className="px-2.5 py-2 font-mono text-[11px] text-ink-muted">未找到匹配选手</div>
          ) : (
            matches.map((entry, idx) => {
              const club = entry.node.primaryFranchiseId
                ? franchiseById.get(entry.node.primaryFranchiseId)
                : undefined;
              return (
                <button
                  key={entry.node.id}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onSelect(entry.node.id);
                    setQuery(entry.node.handle);
                    setOpen(false);
                  }}
                  className={`flex w-full cursor-pointer items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs transition-colors ${
                    idx === activeIdx
                      ? "bg-surface-muted text-ink"
                      : "text-ink hover:bg-surface-muted/60"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <PlayerAvatar
                      src={entry.node.avatarUrl}
                      handle={entry.node.handle}
                      ringColor={club?.brandColor ?? PEL_TOKENS.color.inkSecondary}
                      size={20}
                    />
                    <span className="truncate font-semibold">{entry.node.handle}</span>
                    {entry.node.realNameZh && (
                      <span className="truncate text-[10px] text-ink-muted">
                        {entry.node.realNameZh}
                      </span>
                    )}
                    {entry.matchedAlias && (
                      <span className="shrink-0 bg-surface-muted px-1 py-0.5 font-mono text-[9px] text-ink-secondary">
                        {entry.matchedAlias}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 font-mono text-[10px] text-ink-muted">
                    {club?.canonicalCode ?? `${entry.node.teammateCount}队友`}
                  </span>
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Top-left lightweight 45° chamfer Six-Degree Teammate Path Probe.
 * Uses double-nested .chamfer-sm container (no clip-path + native border mix).
 */
export function TeammatePathProbe({
  nodes,
  nodeById,
  franchiseById,
  sourcePlayerId,
  targetPlayerId,
  activePath,
  onSelectSource,
  onSelectTarget,
  onSwap,
  onClearPath,
  onFocusNode,
  onSelectEdge,
  onFocusFranchise,
}: TeammatePathProbeProps) {
  const [collapsed, setCollapsed] = useState(true);
  const panelRef = useRef<HTMLElement | null>(null);

  const sourceNode = sourcePlayerId ? (nodeById.get(sourcePlayerId) ?? null) : null;
  const targetNode = targetPlayerId ? (nodeById.get(targetPlayerId) ?? null) : null;
  const hasSelection = sourcePlayerId !== null || targetPlayerId !== null;

  // Auto-expand when user sets path source or target from a player detail card
  useEffect(() => {
    if (hasSelection) {
      setCollapsed(false);
    }
  }, [hasSelection]);

  const { offset, isDragging, isMoved, resetPosition } = useDraggableCard({
    cardRef: panelRef,
    enabled: !collapsed,
  });

  if (collapsed) {
    return (
      <section
        aria-label="六度队友路径探针"
        className="pointer-events-auto absolute top-14 left-4 z-20"
      >
        <div className="chamfer-sm chamfer-focus-strong">
          <button
            type="button"
            onClick={() => setCollapsed(false)}
            aria-expanded={false}
            className="chamfer-sm-inner flex cursor-pointer items-center gap-2 px-3 py-1.5 text-xs font-semibold text-ink transition-colors hover:bg-surface-muted"
          >
            <span
              className="inline-block h-2 w-2 shrink-0"
              style={{ backgroundColor: PEL_TOKENS.color.accentMarquee }}
            />
            <span>关系路径查询</span>
            <span className="font-mono text-[10px] text-ink-muted">展开 ▾</span>
          </button>
        </div>
      </section>
    );
  }

  return (
    <section
      ref={panelRef}
      aria-label="六度队友路径探针"
      style={{
        transform: `translate3d(${offset.x}px, ${offset.y}px, 0)`,
      }}
      className={`pointer-events-auto absolute top-14 left-4 z-20 w-[308px] max-w-[calc(100vw-2rem)] ${
        isDragging ? "cursor-grabbing shadow-md" : "shadow-sm"
      }`}
    >
      <div className="chamfer-sm chamfer-focus-strong w-full">
        <div className="chamfer-sm-inner flex flex-col gap-2.5 p-3">
          {/* Header (draggable handle) */}
          <div className="flex touch-none items-center justify-between gap-2 select-none">
            <button
              type="button"
              data-drag-handle="true"
              onDoubleClick={resetPosition}
              title="按住拖动移动面板，双击恢复默认位置"
              className={`flex flex-1 items-center gap-1.5 text-left focus:outline-none ${
                isDragging ? "cursor-grabbing" : "cursor-grab"
              }`}
            >
              <span
                className="inline-block h-2 w-2 shrink-0"
                style={{ backgroundColor: PEL_TOKENS.color.accentMarquee }}
              />
              <span className="font-mono text-[11px] font-bold tracking-wider text-ink uppercase">
                关系路径查询
              </span>
            </button>
            <div className="flex items-center gap-1.5">
              {isMoved && (
                <button
                  type="button"
                  onClick={resetPosition}
                  className="cursor-pointer font-mono text-[10px] text-ink-muted hover:text-ink"
                >
                  复位
                </button>
              )}
              {hasSelection && (
                <button
                  type="button"
                  onClick={onClearPath}
                  className="cursor-pointer font-mono text-[10px] text-ink-muted hover:text-ink"
                >
                  清空
                </button>
              )}
              <button
                type="button"
                onClick={() => setCollapsed(true)}
                aria-expanded={true}
                className="cursor-pointer border border-border-subtle bg-surface-elevated px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary hover:border-border-strong"
              >
                收起
              </button>
            </div>
          </div>

          {/* Source & Target Pickers */}
          <div className="flex flex-col gap-1.5">
            <PlayerPickerInput
              id="teammate-path-source"
              label="起点"
              placeholder="搜 ID / 别名（如 青稚 / Qzz）"
              selectedPlayer={sourceNode}
              nodes={nodes}
              franchiseById={franchiseById}
              onSelect={onSelectSource}
            />

            <div className="flex items-center justify-between px-0.5">
              <span className="font-mono text-[10px] text-ink-subtle">
                BFS 最少跳数 · 同跳高共事权重优先
              </span>
              <button
                type="button"
                onClick={onSwap}
                disabled={!sourcePlayerId && !targetPlayerId}
                title="互换起点与终点"
                className="cursor-pointer font-mono text-[11px] font-semibold text-ink-secondary hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
              >
                ⇅ 互换
              </button>
            </div>

            <PlayerPickerInput
              id="teammate-path-target"
              label="终点"
              placeholder="搜 ID / 别名（如 顾居居 / 领域 / 天宇）"
              selectedPlayer={targetNode}
              nodes={nodes}
              franchiseById={franchiseById}
              onSelect={onSelectTarget}
            />
          </div>

          {/* Shortest Path Result */}
          {sourceNode && targetNode && activePath && (
            <div className="flex flex-col gap-2 border-t border-border-subtle pt-2.5">
              {activePath.found ? (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="px-2 py-0.5 font-mono text-[11px] font-bold text-white"
                      style={{ backgroundColor: PEL_TOKENS.color.accentMarquee }}
                    >
                      {activePath.degrees === 0
                        ? "0 度 · 同一选手"
                        : activePath.degrees === 1
                          ? "1 度 · 直属队友"
                          : `${activePath.degrees} 度连接`}
                    </span>
                    {activePath.edges.length > 0 && (
                      <span className="font-mono text-[10px] text-ink-secondary tabular-nums">
                        累计共事 {activePath.totalSharedSeasons} 赛季
                      </span>
                    )}
                  </div>

                  {activePath.edges.length > 0 && (
                    <div className="flex max-h-48 flex-col gap-1.5 overflow-y-auto pr-0.5">
                      {activePath.edges.map((edge, stepIdx) => {
                        const fromId = activePath.nodeIds[stepIdx];
                        const toId = activePath.nodeIds[stepIdx + 1];
                        const fromPlayer = fromId ? nodeById.get(fromId) : undefined;
                        const toPlayer = toId ? nodeById.get(toId) : undefined;
                        const primaryStint =
                          edge.sharedStints[edge.sharedStints.length - 1] ?? edge.sharedStints[0];
                        const club = primaryStint
                          ? franchiseById.get(primaryStint.franchiseId)
                          : undefined;

                        return (
                          <div
                            key={edge.id}
                            className="flex flex-col gap-1 border border-border-subtle bg-surface-elevated p-2 text-xs"
                          >
                            <div className="flex items-center justify-between gap-1">
                              <div className="flex min-w-0 items-center gap-1.5 font-semibold text-ink">
                                <span className="font-mono text-[10px] text-accent-marquee">
                                  #{stepIdx + 1}
                                </span>
                                {fromPlayer && (
                                  <button
                                    type="button"
                                    onClick={() => onFocusNode(fromPlayer.id)}
                                    className="inline-flex min-w-0 cursor-pointer items-center gap-1 hover:underline"
                                  >
                                    <PlayerAvatar
                                      src={fromPlayer.avatarUrl}
                                      handle={fromPlayer.handle}
                                      ringColor={
                                        (fromPlayer.primaryFranchiseId
                                          ? franchiseById.get(fromPlayer.primaryFranchiseId)
                                              ?.brandColor
                                          : undefined) ?? PEL_TOKENS.color.accentMarquee
                                      }
                                      size={20}
                                    />
                                    <span className="truncate">{fromPlayer.handle}</span>
                                  </button>
                                )}
                                <span className="font-mono text-[10px] text-ink-subtle">↔</span>
                                {toPlayer && (
                                  <button
                                    type="button"
                                    onClick={() => onFocusNode(toPlayer.id)}
                                    className="inline-flex min-w-0 cursor-pointer items-center gap-1 hover:underline"
                                  >
                                    <PlayerAvatar
                                      src={toPlayer.avatarUrl}
                                      handle={toPlayer.handle}
                                      ringColor={
                                        (toPlayer.primaryFranchiseId
                                          ? franchiseById.get(toPlayer.primaryFranchiseId)
                                              ?.brandColor
                                          : undefined) ?? PEL_TOKENS.color.accentMarquee
                                      }
                                      size={20}
                                    />
                                    <span className="truncate">{toPlayer.handle}</span>
                                  </button>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => onSelectEdge(edge)}
                                className="shrink-0 cursor-pointer font-mono text-[10px] text-ink-muted hover:text-ink"
                              >
                                详情
                              </button>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-ink-secondary">
                              {club && primaryStint && (
                                <button
                                  type="button"
                                  onClick={() => onFocusFranchise(club.id)}
                                  className="flex cursor-pointer items-center gap-1 bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink hover:bg-border-subtle"
                                >
                                  <TeamCrest
                                    src={club.logoUrl}
                                    alt={club.canonicalCode}
                                    size={13}
                                  />
                                  <span>{primaryStint.franchiseCode}</span>
                                </button>
                              )}
                              {primaryStint && (
                                <span className="font-mono text-[10px] text-ink-muted">
                                  {formatSeasonLabel(primaryStint.seasonCode)}
                                  {edge.sharedSeasonsCount > 1
                                    ? ` 等共 ${edge.sharedSeasonsCount} 赛季`
                                    : ""}
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              ) : (
                <div className="border border-border-default bg-surface-elevated px-2.5 py-2 text-xs text-ink-secondary">
                  <span className="font-semibold text-ink">
                    {sourceNode.handle} ↔ {targetNode.handle}
                  </span>{" "}
                  在当前大名单共事网络中暂无连通路径。
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
