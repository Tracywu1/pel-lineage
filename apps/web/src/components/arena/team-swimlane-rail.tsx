"use client";

import {
  type CameraState,
  LANE_HEADER_WIDTH,
  LANE_HEIGHT,
  LANE_PITCH,
  RULER_HEIGHT,
  type TimelineLaneLayout,
} from "@pel/graph-engine";
import { PEL_TOKENS } from "@pel/shared";
import { TeamCrest } from "@/components/team-crest";

interface TeamSwimlaneRailProps {
  lanes: readonly TimelineLaneLayout[];
  camera: CameraState;
  hasActiveFocus: boolean;
  relatedFranchiseIds: ReadonlySet<string>;
  focusedFranchiseId: string | null;
  onFocusFranchise: (franchiseId: string) => void;
}

/**
 * Left fixed-width DOM swimlane rail vertically synchronized with Canvas2D camera.y & camera.zoom.
 * Chamfer surface #2: strictly double-nested 45° chamfer (.chamfer-sm + .chamfer-sm-inner).
 */
export function TeamSwimlaneRail({
  lanes,
  camera,
  hasActiveFocus,
  relatedFranchiseIds,
  focusedFranchiseId,
  onFocusFranchise,
}: TeamSwimlaneRailProps) {
  const scaledPitch = Math.floor(LANE_PITCH * camera.zoom);
  const cardHeight = Math.max(20, Math.min(LANE_HEIGHT - 6, scaledPitch - 2));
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
          const isStrong = hasActiveFocus && relatedFranchiseIds.has(lane.franchiseId);
          const isPrimaryFocus = focusedFranchiseId === lane.franchiseId;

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
                title={`${lane.franchise.canonicalNameZh} (${lane.franchise.canonicalNameEn}) — 点击聚焦该俱乐部转会`}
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
                <span className="chamfer-sm-inner flex h-full w-full items-center justify-between gap-2 px-2.5">
                  <span className="flex min-w-0 items-center gap-2">
                    <TeamCrest
                      src={lane.franchise.logoUrl}
                      alt={lane.franchise.canonicalNameZh}
                      size={crestSize}
                    />
                    <span className="flex min-w-0 flex-col leading-none">
                      <span className="truncate text-[13px] font-extrabold italic tracking-tight text-ink">
                        {lane.franchise.canonicalCode}
                      </span>
                      {!compact && (
                        <span className="mt-0.5 truncate text-[10px] font-medium text-ink-muted">
                          {lane.franchise.canonicalNameZh}
                        </span>
                      )}
                    </span>
                  </span>
                  {lane.franchise.homeCity && !compact && (
                    <span className="shrink-0 font-mono text-[10px] text-ink-subtle">
                      {lane.franchise.homeCity}
                    </span>
                  )}
                </span>
              </button>
            </div>
          );
        })}
      </div>
    </aside>
  );
}
