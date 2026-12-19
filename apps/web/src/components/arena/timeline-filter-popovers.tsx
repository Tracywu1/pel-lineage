"use client";

import type { FranchiseSummary, GraphSeason } from "@pel/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ClubFilterMode } from "@/adapters/pel-graph-adapter";
import { ClubName } from "@/components/club-name";
import { TeamCrest } from "@/components/team-crest";

interface TimelineFilterPopoversProps {
  seasons: readonly GraphSeason[];
  franchises: readonly FranchiseSummary[];
  selectedSeasonCodes: readonly string[];
  selectedFranchiseIds: readonly string[];
  clubFilterMode?: ClubFilterMode;
  showBetweenModeToggle?: boolean;
  showRulerHint?: boolean;
  hasExtraFilters?: boolean;
  onToggleSeason: (seasonCode: string) => void;
  onClearSeasons: () => void;
  onToggleFranchise: (franchiseId: string) => void;
  onSetClubFilterMode?: (mode: ClubFilterMode) => void;
  onClearFranchises: () => void;
  onResetAll: () => void;
}

type OpenPopover = "seasons" | "clubs" | null;

/**
 * Lightweight 1px-bordered multi-select popovers for seasons & clubs (NO 45° chamfer).
 * Strictly follows V2 light cool-gray PEN arena styling with no preset quick-select buttons.
 */
export function TimelineFilterPopovers({
  seasons,
  franchises,
  selectedSeasonCodes,
  selectedFranchiseIds,
  clubFilterMode = "involving",
  showBetweenModeToggle = true,
  showRulerHint = true,
  hasExtraFilters = false,
  onToggleSeason,
  onClearSeasons,
  onToggleFranchise,
  onSetClubFilterMode,
  onClearFranchises,
  onResetAll,
}: TimelineFilterPopoversProps) {
  const [openPopover, setOpenPopover] = useState<OpenPopover>(null);
  const [clubQuery, setClubQuery] = useState("");
  const containerRef = useRef<HTMLDivElement | null>(null);

  const selectedSeasonSet = useMemo(() => new Set(selectedSeasonCodes), [selectedSeasonCodes]);
  const selectedFranchiseSet = useMemo(() => new Set(selectedFranchiseIds), [selectedFranchiseIds]);

  const filteredFranchises = useMemo(() => {
    const q = clubQuery.trim().toLowerCase();
    if (!q) {
      return franchises;
    }
    return franchises.filter(
      (f) =>
        f.canonicalCode.toLowerCase().includes(q) ||
        f.canonicalNameZh.toLowerCase().includes(q) ||
        f.canonicalNameEn.toLowerCase().includes(q),
    );
  }, [franchises, clubQuery]);

  useEffect(() => {
    if (!openPopover) {
      return;
    }
    const handlePointerDown = (event: PointerEvent) => {
      if (
        containerRef.current &&
        event.target instanceof Node &&
        !containerRef.current.contains(event.target)
      ) {
        setOpenPopover(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopImmediatePropagation();
        setOpenPopover(null);
      }
    };
    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [openPopover]);

  const seasonButtonLabel = useMemo(() => {
    if (selectedSeasonCodes.length === 0) {
      return "赛季";
    }
    if (selectedSeasonCodes.length === 1) {
      const only = seasons.find((s) => s.code === selectedSeasonCodes[0]);
      return `赛季：${only?.label ?? selectedSeasonCodes[0]}`;
    }
    return `赛季 (${selectedSeasonCodes.length})`;
  }, [selectedSeasonCodes, seasons]);

  const clubButtonLabel = useMemo(() => {
    if (selectedFranchiseIds.length === 0) {
      return "俱乐部";
    }
    if (selectedFranchiseIds.length === 1) {
      const only = franchises.find((f) => f.id === selectedFranchiseIds[0]);
      return `俱乐部：${only?.canonicalCode ?? selectedFranchiseIds[0]}`;
    }
    return `俱乐部 (${selectedFranchiseIds.length})`;
  }, [selectedFranchiseIds, franchises]);

  const hasAnyFilter =
    selectedSeasonCodes.length > 0 || selectedFranchiseIds.length > 0 || hasExtraFilters;
  const canToggleBetweenMode = selectedFranchiseIds.length >= 2;

  return (
    <div ref={containerRef} className="relative flex items-center gap-1.5">
      {/* Season Multi-Select Trigger */}
      <button
        type="button"
        onClick={() => setOpenPopover((prev) => (prev === "seasons" ? null : "seasons"))}
        aria-expanded={openPopover === "seasons"}
        aria-haspopup="dialog"
        className={`flex cursor-pointer items-center gap-1.5 border px-2.5 py-1 text-xs font-semibold transition-colors tabular-nums ${
          selectedSeasonCodes.length > 0
            ? "border-border-strong bg-ink text-surface"
            : openPopover === "seasons"
              ? "border-border-strong bg-surface-elevated text-ink"
              : "border-border-default bg-surface/90 text-ink-secondary hover:border-border-strong hover:text-ink"
        }`}
      >
        <span>{seasonButtonLabel}</span>
        <span className="font-mono text-[10px] opacity-70">▾</span>
      </button>

      {/* Club Multi-Select Trigger */}
      <button
        type="button"
        onClick={() => setOpenPopover((prev) => (prev === "clubs" ? null : "clubs"))}
        aria-expanded={openPopover === "clubs"}
        aria-haspopup="dialog"
        className={`flex cursor-pointer items-center gap-1.5 border px-2.5 py-1 text-xs font-semibold transition-colors tabular-nums ${
          selectedFranchiseIds.length > 0
            ? "border-border-strong bg-ink text-surface"
            : openPopover === "clubs"
              ? "border-border-strong bg-surface-elevated text-ink"
              : "border-border-default bg-surface/90 text-ink-secondary hover:border-border-strong hover:text-ink"
        }`}
      >
        <span>{clubButtonLabel}</span>
        <span className="font-mono text-[10px] opacity-70">▾</span>
      </button>

      {/* Reset All Active Scope Filters */}
      {hasAnyFilter && (
        <button
          type="button"
          onClick={() => {
            onResetAll();
            setOpenPopover(null);
          }}
          className="cursor-pointer border border-border-default bg-surface-elevated px-2 py-1 font-mono text-[11px] font-semibold text-ink-secondary transition-colors hover:border-border-strong hover:text-ink"
        >
          重置筛选
        </button>
      )}

      {/* Season Multi-Select Popover */}
      {openPopover === "seasons" && (
        <div
          role="dialog"
          aria-label="筛选赛季"
          className="absolute top-full left-0 z-30 mt-2 w-[304px] border border-border-strong bg-surface-elevated p-3 shadow-md"
        >
          <div className="mb-2 flex items-center justify-between gap-2 border-b border-border-subtle pb-2">
            <span className="font-mono text-[11px] font-bold tracking-wider text-ink uppercase">
              筛选赛季（已选 {selectedSeasonCodes.length}/{seasons.length}）
            </span>
            {selectedSeasonCodes.length > 0 && (
              <button
                type="button"
                onClick={onClearSeasons}
                className="cursor-pointer font-mono text-[11px] text-ink-muted hover:text-ink"
              >
                清空
              </button>
            )}
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {seasons.map((season) => {
              const selected = selectedSeasonSet.has(season.code);
              return (
                <button
                  key={season.code}
                  type="button"
                  onClick={() => onToggleSeason(season.code)}
                  aria-pressed={selected}
                  className={`cursor-pointer border px-2 py-1.5 text-center font-mono text-[11px] font-semibold transition-colors tabular-nums ${
                    selected
                      ? "border-border-strong bg-ink text-surface"
                      : "border-border-subtle bg-surface text-ink-secondary hover:border-border-strong hover:text-ink"
                  }`}
                >
                  {season.label}
                </button>
              );
            })}
          </div>

          {showRulerHint && (
            <p className="mt-2 font-mono text-[10px] text-ink-muted">
              提示：也可直接点击画布顶部时间标尺的赛季名快速单选聚焦
            </p>
          )}
        </div>
      )}

      {/* Club Multi-Select Popover */}
      {openPopover === "clubs" && (
        <div
          role="dialog"
          aria-label="筛选俱乐部"
          className="absolute top-full left-0 z-30 mt-2 w-[372px] border border-border-strong bg-surface-elevated p-3 shadow-md"
        >
          <div className="mb-2 flex items-center justify-between gap-2 border-b border-border-subtle pb-2">
            <span className="font-mono text-[11px] font-bold tracking-wider text-ink uppercase">
              筛选俱乐部（已选 {selectedFranchiseIds.length}/{franchises.length}）
            </span>
            {selectedFranchiseIds.length > 0 && (
              <button
                type="button"
                onClick={onClearFranchises}
                className="cursor-pointer font-mono text-[11px] text-ink-muted hover:text-ink"
              >
                清空
              </button>
            )}
          </div>

          <input
            type="text"
            value={clubQuery}
            onChange={(e) => setClubQuery(e.target.value)}
            placeholder="输入俱乐部简称或名称过滤（如 Tianba / 天霸）..."
            className="mb-2 w-full border border-border-default bg-surface px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-subtle focus:border-border-strong focus:outline-none"
          />

          <div className="grid max-h-60 grid-cols-2 gap-1.5 overflow-y-auto pr-0.5">
            {filteredFranchises.map((club) => {
              const selected = selectedFranchiseSet.has(club.id);
              return (
                <button
                  key={club.id}
                  type="button"
                  onClick={() => onToggleFranchise(club.id)}
                  aria-pressed={selected}
                  className={`flex cursor-pointer items-center gap-2 border px-2 py-1.5 text-left transition-colors ${
                    selected
                      ? "border-border-strong bg-ink text-surface"
                      : "border-border-subtle bg-surface text-ink hover:border-border-strong"
                  }`}
                >
                  <TeamCrest src={club.logoUrl} alt={club.canonicalNameZh} size={16} />
                  <ClubName
                    nameZh={club.canonicalNameZh}
                    code={club.canonicalCode}
                    className={`truncate pr-1 text-xs font-extrabold italic tracking-tight ${
                      selected ? "text-surface" : "text-ink"
                    }`}
                  />
                </button>
              );
            })}
            {filteredFranchises.length === 0 && (
              <div className="col-span-2 py-4 text-center font-mono text-xs text-ink-muted">
                无匹配俱乐部
              </div>
            )}
          </div>

          {/* Scope Mode Toggle (Default: 涉及所选; Optional: 仅看所选俱乐部之间) */}
          {showBetweenModeToggle && onSetClubFilterMode && (
            <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-border-subtle pt-2">
              <label
                className={`flex items-center gap-1.5 text-[11px] font-medium ${
                  canToggleBetweenMode
                    ? "cursor-pointer text-ink"
                    : "cursor-not-allowed text-ink-muted"
                }`}
              >
                <input
                  type="checkbox"
                  checked={clubFilterMode === "between" && canToggleBetweenMode}
                  disabled={!canToggleBetweenMode}
                  onChange={(e) => onSetClubFilterMode(e.target.checked ? "between" : "involving")}
                  className="h-3.5 w-3.5 accent-ink"
                />
                <span>仅看所选俱乐部之间互转</span>
              </label>
              <span className="font-mono text-[10px] text-ink-muted">
                {canToggleBetweenMode
                  ? clubFilterMode === "between"
                    ? "严格互转"
                    : "默认：涉及所选"
                  : "选 ≥2 队可切换"}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
