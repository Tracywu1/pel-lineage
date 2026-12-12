import {
  compareSeasonCodes,
  type GraphFranchise,
  type GraphPlayer,
  type GraphSeason,
  type GraphTransfer,
  PEL_TOKENS,
  type TransferGraphResponse,
} from "@pel/shared";
import type { WorldBounds } from "./camera.js";

/** Exported layout metrics synchronized with DOM swimlane header cards */
export const LANE_HEIGHT = PEL_TOKENS.geometry.laneHeight;
export const LANE_GAP = PEL_TOKENS.geometry.laneGap;
export const LANE_PITCH = LANE_HEIGHT + LANE_GAP;
export const RULER_HEIGHT = PEL_TOKENS.geometry.rulerHeight;
export const LANE_HEADER_WIDTH = PEL_TOKENS.geometry.laneHeaderWidth;
export const SEASON_COLUMN_WIDTH = 176;
export const TIMELINE_START_X = 64;
export const TIMELINE_END_PADDING_X = 96;

/**
 * Pure framework-agnostic geometry helper for Canvas2D lane layout.
 * Computes the vertical center Y coordinate (in world pixels) of a club swimlane.
 */
export function computeLaneCenterY(laneIndex: number): number {
  if (!Number.isInteger(laneIndex) || laneIndex < 0) {
    throw new RangeError("laneIndex must be a non-negative integer");
  }
  return RULER_HEIGHT + laneIndex * LANE_PITCH + LANE_HEIGHT / 2;
}

export interface TimelineLaneLayout {
  franchiseId: string;
  franchise: GraphFranchise;
  index: number;
  topY: number;
  centerY: number;
  height: number;
}

export interface TimelineSeasonLayout {
  code: string;
  label: string;
  year: number;
  index: number;
  x: number;
  columnStartX: number;
  columnEndX: number;
}

export interface CubicBezierCurve {
  x0: number;
  y0: number;
  cx1: number;
  cy1: number;
  cx2: number;
  cy2: number;
  x1: number;
  y1: number;
}

export interface TimelineTransferEdgeLayout {
  transfer: GraphTransfer;
  player: GraphPlayer | null;
  fromFranchiseId: string | null;
  toFranchiseId: string | null;
  seasonIndex: number;
  isSingleEnded: boolean;
  curve: CubicBezierCurve;
}

export interface TimelineLayoutResult {
  lanes: TimelineLaneLayout[];
  laneById: ReadonlyMap<string, TimelineLaneLayout>;
  seasons: TimelineSeasonLayout[];
  seasonByCode: ReadonlyMap<string, TimelineSeasonLayout>;
  edges: TimelineTransferEdgeLayout[];
  bounds: WorldBounds;
}

export interface LayoutFilterOptions {
  filterOnlyTopBid?: boolean;
  showStaffTransfers?: boolean;
  minYear?: number;
}

function computeIntraSeasonFraction(transferDate: string): number {
  // Extract month + day to spread transfers within the season column cleanly
  const month = Number.parseInt(transferDate.slice(5, 7), 10);
  const day = Number.parseInt(transferDate.slice(8, 10), 10);
  if (Number.isNaN(month) || Number.isNaN(day)) {
    return 0.5;
  }
  const dayInCycle = ((month - 1) % 4) * 30 + (day - 1);
  return Math.max(0.08, Math.min(0.92, dayInCycle / 120));
}

function deterministicHashFraction(id: number): number {
  const x = Math.sin(id * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * Builds the baseline spatiotemporal coordinate mapping for PEL transfers:
 * - X axis: chronological uniform spacing for 2021 S1 — 2026 seasons
 * - Y axis: 20 club swimlanes at fixed LANE_PITCH intervals
 * - Edges: cubic Bezier curves connecting departure and arrival club anchors
 */
export function buildTimelineLayout(
  graph: TransferGraphResponse,
  options?: LayoutFilterOptions,
): TimelineLayoutResult {
  const filterOnlyTopBid = options?.filterOnlyTopBid ?? false;
  const showStaffTransfers = options?.showStaffTransfers ?? false;
  const minYear = options?.minYear ?? 2021;

  // 1. Club swimlanes along Y
  const lanes: TimelineLaneLayout[] = graph.franchises.map((franchise, index) => {
    const centerY = computeLaneCenterY(index);
    return {
      franchiseId: franchise.id,
      franchise,
      index,
      topY: centerY - LANE_HEIGHT / 2,
      centerY,
      height: LANE_HEIGHT,
    };
  });
  const laneById = new Map<string, TimelineLaneLayout>(
    lanes.map((lane) => [lane.franchiseId, lane]),
  );

  // 2. Seasons along X (2021 S1 — 2026+)
  const filteredSeasons: GraphSeason[] = [...graph.seasons]
    .filter((s) => s.year >= minYear)
    .sort((a, b) => compareSeasonCodes(a.code, b.code));

  const seasons: TimelineSeasonLayout[] = filteredSeasons.map((season, index) => {
    const columnStartX = TIMELINE_START_X + index * SEASON_COLUMN_WIDTH;
    const x = columnStartX + SEASON_COLUMN_WIDTH / 2;
    return {
      code: season.code,
      label: season.label,
      year: season.year,
      index,
      x,
      columnStartX,
      columnEndX: columnStartX + SEASON_COLUMN_WIDTH,
    };
  });
  const seasonByCode = new Map<string, TimelineSeasonLayout>(seasons.map((s) => [s.code, s]));

  // 3. Player lookup
  const playerById = new Map<string, GraphPlayer>(graph.players.map((p) => [p.id, p]));

  // 4. Filter transfers & compute cubic Bezier control points
  const edges: TimelineTransferEdgeLayout[] = [];
  for (const transfer of graph.transfers) {
    const seasonLayout = seasonByCode.get(transfer.seasonCode);
    if (!seasonLayout) {
      continue;
    }
    if (filterOnlyTopBid && !transfer.isTopBid) {
      continue;
    }

    const player = playerById.get(transfer.playerId) ?? null;

    if (!showStaffTransfers) {
      if (player && player.primaryRole !== "player") {
        continue;
      }
      if (transfer.transferType === "staff" || transfer.transferType === "status_change") {
        continue;
      }
      if (
        transfer.fromFranchiseId !== null &&
        transfer.toFranchiseId !== null &&
        transfer.fromFranchiseId === transfer.toFranchiseId
      ) {
        continue;
      }
    }

    const fromLane = transfer.fromFranchiseId ? laneById.get(transfer.fromFranchiseId) : undefined;
    const toLane = transfer.toFranchiseId ? laneById.get(transfer.toFranchiseId) : undefined;

    if (!fromLane && !toLane) {
      continue;
    }

    const dateFrac = computeIntraSeasonFraction(transfer.transferDate);
    const jitter = (deterministicHashFraction(transfer.id) - 0.5) * 20;
    const anchorCenterX =
      seasonLayout.columnStartX + 28 + dateFrac * (SEASON_COLUMN_WIDTH - 56) + jitter;

    let curve: CubicBezierCurve;
    let isSingleEnded = false;

    if (fromLane && toLane) {
      if (fromLane.franchiseId === toLane.franchiseId) {
        // Internal status/role arc (only visible when showStaffTransfers is enabled)
        const span = 44;
        const x0 = anchorCenterX - span / 2;
        const x1 = anchorCenterX + span / 2;
        const y = fromLane.centerY;
        const lift = 16;
        curve = {
          x0,
          y0: y,
          cx1: x0 + span * 0.25,
          cy1: y - lift,
          cx2: x1 - span * 0.25,
          cy2: y - lift,
          x1,
          y1: y,
        };
      } else {
        const span = 54;
        const x0 = anchorCenterX - span / 2;
        const x1 = anchorCenterX + span / 2;
        const y0 = fromLane.centerY;
        const y1 = toLane.centerY;
        const ctrlDx = Math.max(26, span * 0.62);
        curve = {
          x0,
          y0,
          cx1: x0 + ctrlDx,
          cy1: y0,
          cx2: x1 - ctrlDx,
          cy2: y1,
          x1,
          y1,
        };
      }
    } else if (toLane) {
      // Single-ended free-agent arrival anchor
      isSingleEnded = true;
      const x1 = anchorCenterX + 12;
      const x0 = x1 - 36;
      const y1 = toLane.centerY;
      const y0 = y1 - 18;
      curve = {
        x0,
        y0,
        cx1: x0 + 18,
        cy1: y0,
        cx2: x1 - 18,
        cy2: y1,
        x1,
        y1,
      };
    } else if (fromLane) {
      // Single-ended release / retirement departure anchor
      isSingleEnded = true;
      const x0 = anchorCenterX - 12;
      const x1 = x0 + 36;
      const y0 = fromLane.centerY;
      const y1 = y0 + 18;
      curve = {
        x0,
        y0,
        cx1: x0 + 18,
        cy1: y0,
        cx2: x1 - 18,
        cy2: y1,
        x1,
        y1,
      };
    } else {
      continue;
    }

    edges.push({
      transfer,
      player,
      fromFranchiseId: fromLane?.franchiseId ?? null,
      toFranchiseId: toLane?.franchiseId ?? null,
      seasonIndex: seasonLayout.index,
      isSingleEnded,
      curve,
    });
  }

  // 5. World bounding box
  const maxX =
    seasons.length > 0
      ? (seasons[seasons.length - 1]?.columnEndX ?? TIMELINE_START_X) + TIMELINE_END_PADDING_X
      : TIMELINE_START_X + SEASON_COLUMN_WIDTH * 4;
  const maxY =
    lanes.length > 0
      ? RULER_HEIGHT + lanes.length * LANE_PITCH + 24
      : RULER_HEIGHT + LANE_PITCH * 10;

  return {
    lanes,
    laneById,
    seasons,
    seasonByCode,
    edges,
    bounds: {
      minX: 0,
      minY: 0,
      maxX,
      maxY,
    },
  };
}

function evaluateCubicBezier(curve: CubicBezierCurve, t: number): { x: number; y: number } {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  const a = mt2 * mt;
  const b = 3 * mt2 * t;
  const c = 3 * mt * t2;
  const d = t2 * t;
  return {
    x: a * curve.x0 + b * curve.cx1 + c * curve.cx2 + d * curve.x1,
    y: a * curve.y0 + b * curve.cy1 + c * curve.cy2 + d * curve.y1,
  };
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const apx = px - ax;
  const apy = py - ay;
  const abLenSq = abx * abx + aby * aby;
  if (abLenSq <= 1e-9) {
    return apx * apx + apy * apy;
  }
  const t = Math.max(0, Math.min(1, (apx * abx + apy * aby) / abLenSq));
  const cx = ax + abx * t;
  const cy = ay + aby * t;
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy;
}

export function distanceSquaredToCubicBezier(
  curve: CubicBezierCurve,
  worldX: number,
  worldY: number,
  samples = 14,
): number {
  let minDistSq = Number.POSITIVE_INFINITY;
  let prev = { x: curve.x0, y: curve.y0 };
  for (let i = 1; i <= samples; i += 1) {
    const curr = evaluateCubicBezier(curve, i / samples);
    const distSq = pointToSegmentDistSq(worldX, worldY, prev.x, prev.y, curr.x, curr.y);
    if (distSq < minDistSq) {
      minDistSq = distSq;
    }
    prev = curr;
  }
  return minDistSq;
}

export interface HitTestFocusContext {
  focusedPlayerId?: string | null;
  focusedFranchiseId?: string | null;
  selectedTransferId?: number | null;
}

/**
 * Baseline linear hit-test over all layout cubic Bezier curves.
 * Prioritizes focused player/franchise edges and top-bid marquee transfers when overlapping.
 */
export function hitTestLayoutEdge(
  layout: TimelineLayoutResult,
  worldX: number,
  worldY: number,
  hitRadiusWorld: number,
  focus?: HitTestFocusContext,
): TimelineTransferEdgeLayout | null {
  const radiusSq = hitRadiusWorld * hitRadiusWorld;
  let bestEdge: TimelineTransferEdgeLayout | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const edge of layout.edges) {
    const { x0, y0, cx1, cy1, cx2, cy2, x1, y1 } = edge.curve;
    const minX = Math.min(x0, cx1, cx2, x1) - hitRadiusWorld;
    const maxX = Math.max(x0, cx1, cx2, x1) + hitRadiusWorld;
    const minY = Math.min(y0, cy1, cy2, y1) - hitRadiusWorld;
    const maxY = Math.max(y0, cy1, cy2, y1) + hitRadiusWorld;
    if (worldX < minX || worldX > maxX || worldY < minY || worldY > maxY) {
      continue;
    }

    const distSq = distanceSquaredToCubicBezier(edge.curve, worldX, worldY);
    if (distSq > radiusSq) {
      continue;
    }

    // Priority bias: selected/focused edges and top-bid edges win close ties
    let priorityMultiplier = 1;
    if (focus?.selectedTransferId === edge.transfer.id) {
      priorityMultiplier = 0.25;
    } else if (focus?.focusedPlayerId && edge.transfer.playerId === focus.focusedPlayerId) {
      priorityMultiplier = 0.35;
    } else if (
      focus?.focusedFranchiseId &&
      (edge.fromFranchiseId === focus.focusedFranchiseId ||
        edge.toFranchiseId === focus.focusedFranchiseId)
    ) {
      priorityMultiplier = 0.5;
    } else if (edge.transfer.isTopBid) {
      priorityMultiplier = 0.65;
    }

    const score = distSq * priorityMultiplier;
    if (score < bestScore) {
      bestScore = score;
      bestEdge = edge;
    }
  }

  return bestEdge;
}
