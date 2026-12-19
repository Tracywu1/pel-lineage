"use client";

import type { CameraState } from "@pel/graph-engine";
import { PEL_TOKENS } from "@pel/shared";
import {
  LANE_HEADER_WIDTH,
  LANE_HEIGHT,
  RULER_HEIGHT,
  type TimelineLaneLayout,
} from "@/adapters/_legacy-bridge";
import { ClubName } from "@/components/club-name";
import { TeamCrest } from "@/components/team-crest";

interface SelectedTransferEndpoints {
  fromFranchiseId: string | null;
  toFranchiseId: string | null;
  isTopBid: boolean;
}

interface TeamSwimlaneRailProps {
  lanes: readonly TimelineLaneLayout[];
  lanePitch: number;
  camera: CameraState;
  hasActiveFocus: boolean;
  relatedFranchiseIds: ReadonlySet<string>;
  selectedFilterFranchiseIds: ReadonlySet<string>;
  focusedFranchiseId: string | null;
  selectedTransferEndpoints?: SelectedTransferEndpoints | null;
  onFocusFranchise: (franchiseId: string) => void;
}

/**
 * Left fixed-width DOM swimlane rail vertically synchronized with Canvas2D camera.y & camera.zoom.
 * Chamfer surface #2: strictly double-nested 45° chamfer (.chamfer-sm + .chamfer-sm-inner).
 */
export function TeamSwimlaneRail({
  lanes,
  lanePitch,
  camera,
  hasActiveFocus,
  relatedFranchiseIds,
  selectedFilterFranchiseIds,
  focusedFranchiseId,
  selectedTransferEndpoints,
  onFocusFranchise,
}: TeamSwimlaneRailProps) {
  const scaledPitch = Math.floor(lanePitch * camera.zoom);
  const cardHeight = Math.max(20, Math.min(LANE_HEIGHT - 4, scaledPitch - 2));
  const compact = cardHeight < 34;
  const crestSize = cardHeight < 24 ? Math.max(14, cardHeight - 6) : PEL_TOKENS.geometry.crestSize;

  return (
    <aside
      aria-label="PEL 俱乐部泳道栏"
      className="pointer-events-none absolute bottom-0 left-0 z-10 overflow-hidden bg-canvas/90 backdrop-blur-[1px]"
      style={{
        top: RULER_HEIGHT,
        width: LANE_HEADER_WIDTH,
        borderRight: `1px solid ${PEL_TOKENS.color.borderSubtle}`,
      }}
    >
      <div className="relative h-full w-full">
        {lanes.map((lane) => {
          const screenCenterY = lane.centerY * camera.zoom + camera.y - RULER_HEIGHT;
          const topPx = screenCenterY - cardHeight / 2;

          // Keep DOM tidy for far offscreen cards while preserving smooth scrolling
          if (topPx < -80 || topPx > 2200) {
            return null;
          }

          const isRelated = !hasActiveFocus || relatedFranchiseIds.has(lane.franchiseId);
          const isFilterSelected = selectedFilterFranchiseIds.has(lane.franchiseId);
          const isSelectedFrom =
            selectedTransferEndpoints !== null &&
            selectedTransferEndpoints !== undefined &&
            selectedTransferEndpoints.fromFranchiseId === lane.franchiseId;
          const isSelectedTo =
            selectedTransferEndpoints !== null &&
            selectedTransferEndpoints !== undefined &&
            selectedTransferEndpoints.toFranchiseId === lane.franchiseId;
          const hasSelectedTransfer =
            selectedTransferEndpoints !== null && selectedTransferEndpoints !== undefined;
          const isStrong = hasSelectedTransfer
            ? isSelectedFrom || isSelectedTo
            : (hasActiveFocus && relatedFranchiseIds.has(lane.franchiseId)) ||
              (!hasActiveFocus && isFilterSelected);
          const isPrimaryFocus = focusedFranchiseId === lane.franchiseId;
          const endpointAccentColor = selectedTransferEndpoints?.isTopBid
            ? PEL_TOKENS.color.accentMarquee
            : PEL_TOKENS.color.inkPrimary;

          return (
            <div
              key={lane.franchiseId}
              className="pointer-events-auto absolute right-2 left-2"
              style={{
                transform: `translate3d(0, ${topPx.toFixed(1)}px, 0)`,
                height: cardHeight,
                opacity: isRelated
                  ? PEL_TOKENS.focus.relatedOpacity
                  : PEL_TOKENS.focus.dimmedOpacity,
                filter: isRelated
                  ? "grayscale(0%)"
                  : `grayscale(${Math.round(PEL_TOKENS.focus.dimmedGrayscale * 100)}%)`,
                transition: `opacity ${PEL_TOKENS.focus.transitionMs}ms ease, filter ${PEL_TOKENS.focus.transitionMs}ms ease`,
              }}
            >
              <button
                type="button"
                onClick={() => onFocusFranchise(lane.franchiseId)}
                title={`${lane.franchise.canonicalNameZh} (${lane.franchise.canonicalNameEn}) — 点击聚焦该俱乐部人员变动`}
                className={`chamfer-sm h-full w-full cursor-pointer text-left ${
                  isStrong || isPrimaryFocus ? "chamfer-focus-strong" : ""
                }`}
                style={
                  isStrong || isPrimaryFocus
                    ? {
                        ["--chamfer-bg" as string]: PEL_TOKENS.color.surfaceElevated,
                      }
                    : undefined
                }
              >
                <span className="chamfer-sm-inner flex h-full w-full items-center justify-between gap-1.5 px-2.5">
                  <span className="flex min-w-0 items-center gap-2">
                    <TeamCrest
                      src={lane.franchise.logoUrl}
                      alt={lane.franchise.canonicalNameZh}
                      size={crestSize}
                    />
                    <ClubName
                      nameZh={lane.franchise.canonicalNameZh}
                      code={lane.franchise.canonicalCode}
                      className={`truncate pr-1 font-extrabold italic tracking-tight text-ink leading-none ${
                        compact ? "text-[12px]" : "text-[13px]"
                      }`}
                    />
                  </span>
                  {isSelectedTo ? (
                    <span
                      className="shrink-0 px-1 py-0.5 font-mono text-[9px] leading-none font-bold text-white"
                      style={{ backgroundColor: endpointAccentColor }}
                    >
                      入
                    </span>
                  ) : isSelectedFrom ? (
                    <span
                      className="shrink-0 border px-1 py-0.5 font-mono text-[9px] leading-none font-bold"
                      style={{
                        borderColor: endpointAccentColor,
                        color: endpointAccentColor,
                      }}
                    >
                      出
                    </span>
                  ) : null}
                </span>
              </button>
            </div>
          );
        })}
      </div>
    </aside>
  );
}
