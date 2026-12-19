import {
  compareSeasonCodes,
  type GraphFranchise,
  type GraphPlayer,
  type GraphSeason,
  type GraphTransfer,
  PEL_TOKENS,
  type TransferGraphResponse,
} from "@pel/shared";
import {
  type BarycenterOptimizationResult,
  type CrossingEdgeInput,
  optimizeLaneOrder,
} from "./barycenter.js";
import {
  buildSpreadTransferCurve,
  type CubicBezierCurve,
  computeCubicBezierBounds,
  distanceSquaredToCubicBezier,
  type HitTestFocusContext,
  hitTestEdge,
} from "./bezier.js";
import type { WorldBounds } from "./camera.js";
import { expandRect, Quadtree, type Rect2D } from "./quadtree.js";

export type { CubicBezierCurve, HitTestFocusContext };
export { distanceSquaredToCubicBezier };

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

export interface TimelineTransferEdgeLayout {
  transfer: GraphTransfer;
  player: GraphPlayer | null;
  fromFranchiseId: string | null;
  toFranchiseId: string | null;
  seasonIndex: number;
  isSingleEnded: boolean;
  trackSlot: number;
  trackCount: number;
  curve: CubicBezierCurve;
  bounds: Rect2D;
}

export interface TimelineLayoutResult {
  lanes: TimelineLaneLayout[];
  laneById: ReadonlyMap<string, TimelineLaneLayout>;
  seasons: TimelineSeasonLayout[];
  seasonByCode: ReadonlyMap<string, TimelineSeasonLayout>;
  edges: TimelineTransferEdgeLayout[];
  edgeQuadtree: Quadtree<TimelineTransferEdgeLayout>;
  laneOptimization: BarycenterOptimizationResult;
  isLaneOrderOptimized: boolean;
  bounds: WorldBounds;
}

export type ClubFilterMode = "involving" | "between";

export interface LayoutFilterOptions {
  filterOnlyTopBid?: boolean;
  showStaffTransfers?: boolean;
  minYear?: number;
  /** When true, orders swimlanes via Weighted Barycenter crossing minimization */
  optimizeLaneOrder?: boolean;
  /** Multi-select season codes to include (empty/undefined = all seasons >= minYear) */
  seasonCodes?: readonly string[];
  /** Multi-select franchise IDs to filter by (empty/undefined = all franchises) */
  franchiseIds?: readonly string[];
  /**
   * How `franchiseIds` filters edges and visible swimlanes:
   * - "involving" (default): retain edges touching any selected club; show selected + counterparty lanes
   * - "between": retain transfers strictly between selected clubs; show only selected lanes
   */
  clubFilterMode?: ClubFilterMode;
  /**
   * Optional explicit visible lane allow-list (e.g. player focus "收拢关联泳道").
   * When non-empty, only these lanes are rendered and edges must stay within them.
   */
  visibleFranchiseIds?: readonly string[];
}

interface FilteredTransferRecord {
  transfer: GraphTransfer;
  player: GraphPlayer | null;
  seasonLayout: TimelineSeasonLayout;
  fromFranchiseId: string | null;
  toFranchiseId: string | null;
  dateFraction: number;
}

function computeIntraSeasonFraction(transferDate: string): number {
  const month = Number.parseInt(transferDate.slice(5, 7), 10);
  const day = Number.parseInt(transferDate.slice(8, 10), 10);
  if (Number.isNaN(month) || Number.isNaN(day)) {
    return 0.5;
  }
  const dayInCycle = ((month - 1) % 4) * 30 + (day - 1);
  return Math.max(0.08, Math.min(0.92, dayInCycle / 120));
}

function compareRecordsForTrackOrder(
  a: FilteredTransferRecord,
  b: FilteredTransferRecord,
  laneById: ReadonlyMap<string, TimelineLaneLayout>,
): number {
  const aFrom = a.fromFranchiseId ? (laneById.get(a.fromFranchiseId)?.index ?? 0) : 0;
  const aTo = a.toFranchiseId ? (laneById.get(a.toFranchiseId)?.index ?? 0) : 0;
  const bFrom = b.fromFranchiseId ? (laneById.get(b.fromFranchiseId)?.index ?? 0) : 0;
  const bTo = b.toFranchiseId ? (laneById.get(b.toFranchiseId)?.index ?? 0) : 0;

  // Sort by vertical span ascending (shorter curves stay inner, longer arcs bow cleanly outside)
  const spanA = Math.abs(aTo - aFrom);
  const spanB = Math.abs(bTo - bFrom);
  if (spanA !== spanB) {
    return spanA - spanB;
  }

  const minLaneA = Math.min(aFrom, aTo);
  const minLaneB = Math.min(bFrom, bTo);
  if (minLaneA !== minLaneB) {
    return minLaneA - minLaneB;
  }

  const dateCmp = a.transfer.transferDate.localeCompare(b.transfer.transferDate);
  if (dateCmp !== 0) {
    return dateCmp;
  }
  return a.transfer.id - b.transfer.id;
}

/**
 * Builds the spatiotemporal coordinate mapping for PEL transfers:
 * - X axis: chronological uniform spacing for 2021 S1 — 2026 seasons
 * - Y axis: club swimlanes (original or Barycenter-optimized order) at fixed LANE_PITCH intervals
 * - Edges: same-window track-spread cubic Bezier curves with analytical tight AABBs & Quadtree index
 */
export function buildTimelineLayout(
  graph: TransferGraphResponse,
  options?: LayoutFilterOptions,
): TimelineLayoutResult {
  const filterOnlyTopBid = options?.filterOnlyTopBid ?? false;
  const showStaffTransfers = options?.showStaffTransfers ?? false;
  const minYear = options?.minYear ?? 2021;
  const shouldOptimizeLanes = options?.optimizeLaneOrder ?? false;
  const seasonFilterSet =
    options?.seasonCodes && options.seasonCodes.length > 0 ? new Set(options.seasonCodes) : null;
  const selectedFranchiseSet =
    options?.franchiseIds && options.franchiseIds.length > 0 ? new Set(options.franchiseIds) : null;
  const clubFilterMode: ClubFilterMode = options?.clubFilterMode ?? "involving";
  const visibleLaneOverrideSet =
    options?.visibleFranchiseIds && options.visibleFranchiseIds.length > 0
      ? new Set(options.visibleFranchiseIds)
      : null;

  // 1. Seasons along X (2021 S1 — 2026+, optionally filtered to selected seasonCodes)
  const filteredSeasons: GraphSeason[] = [...graph.seasons]
    .filter((s) => s.year >= minYear && (seasonFilterSet === null || seasonFilterSet.has(s.code)))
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

  // 2. Lookup maps
  const franchiseById = new Map<string, GraphFranchise>(graph.franchises.map((f) => [f.id, f]));
  const playerById = new Map<string, GraphPlayer>(graph.players.map((p) => [p.id, p]));

  // 3. Filter transfers first so Barycenter optimization reflects the active dataset
  const filteredRecords: FilteredTransferRecord[] = [];
  const crossingInputs: CrossingEdgeInput[] = [];
  const involvedFranchiseIds = new Set<string>();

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

    const hasFrom =
      transfer.fromFranchiseId !== null && franchiseById.has(transfer.fromFranchiseId);
    const hasTo = transfer.toFranchiseId !== null && franchiseById.has(transfer.toFranchiseId);
    if (!hasFrom && !hasTo) {
      continue;
    }

    const fromFranchiseId = hasFrom ? transfer.fromFranchiseId : null;
    const toFranchiseId = hasTo ? transfer.toFranchiseId : null;

    // Club multi-select filter
    if (selectedFranchiseSet !== null) {
      const fromSelected = fromFranchiseId !== null && selectedFranchiseSet.has(fromFranchiseId);
      const toSelected = toFranchiseId !== null && selectedFranchiseSet.has(toFranchiseId);
      if (clubFilterMode === "between" && selectedFranchiseSet.size >= 2) {
        if (!fromSelected || !toSelected) {
          continue;
        }
      } else if (!fromSelected && !toSelected) {
        continue;
      }
    }

    // Optional collapsed-lane filter (e.g. player focus "收拢关联泳道")
    if (visibleLaneOverrideSet !== null) {
      const fromAllowed = fromFranchiseId === null || visibleLaneOverrideSet.has(fromFranchiseId);
      const toAllowed = toFranchiseId === null || visibleLaneOverrideSet.has(toFranchiseId);
      const touchesVisible =
        (fromFranchiseId !== null && visibleLaneOverrideSet.has(fromFranchiseId)) ||
        (toFranchiseId !== null && visibleLaneOverrideSet.has(toFranchiseId));
      if (!fromAllowed || !toAllowed || !touchesVisible) {
        continue;
      }
    }

    if (fromFranchiseId) {
      involvedFranchiseIds.add(fromFranchiseId);
    }
    if (toFranchiseId) {
      involvedFranchiseIds.add(toFranchiseId);
    }

    filteredRecords.push({
      transfer,
      player,
      seasonLayout,
      fromFranchiseId,
      toFranchiseId,
      dateFraction: computeIntraSeasonFraction(transfer.transferDate),
    });

    if (fromFranchiseId && toFranchiseId && fromFranchiseId !== toFranchiseId) {
      crossingInputs.push({
        fromFranchiseId,
        toFranchiseId,
        seasonIndex: seasonLayout.index,
        isTopBid: transfer.isTopBid,
      });
    }
  }

  // 4. Determine active swimlanes & compute Barycenter lane optimization metrics
  const originalLaneOrder = graph.franchises
    .map((f) => f.id)
    .filter((id) => {
      if (visibleLaneOverrideSet !== null) {
        return visibleLaneOverrideSet.has(id);
      }
      if (selectedFranchiseSet !== null) {
        if (clubFilterMode === "between" && selectedFranchiseSet.size >= 2) {
          return selectedFranchiseSet.has(id);
        }
        return selectedFranchiseSet.has(id) || involvedFranchiseIds.has(id);
      }
      return true;
    });
  const laneOptimization = optimizeLaneOrder(originalLaneOrder, crossingInputs);
  const activeLaneOrder = shouldOptimizeLanes
    ? laneOptimization.optimizedOrder
    : laneOptimization.originalOrder;

  const lanes: TimelineLaneLayout[] = [];
  for (let index = 0; index < activeLaneOrder.length; index += 1) {
    const franchiseId = activeLaneOrder[index];
    if (!franchiseId) {
      continue;
    }
    const franchise = franchiseById.get(franchiseId);
    if (!franchise) {
      continue;
    }
    const centerY = computeLaneCenterY(lanes.length);
    lanes.push({
      franchiseId: franchise.id,
      franchise,
      index: lanes.length,
      topY: centerY - LANE_HEIGHT / 2,
      centerY,
      height: LANE_HEIGHT,
    });
  }

  const laneById = new Map<string, TimelineLaneLayout>(
    lanes.map((lane) => [lane.franchiseId, lane]),
  );

  // 5. Group edges by same-window bucket for deterministic anti-stacking track spreading
  const crossWindowBuckets = new Map<string, FilteredTransferRecord[]>();
  const singleEndedBuckets = new Map<string, FilteredTransferRecord[]>();
  const internalRecords: FilteredTransferRecord[] = [];

  for (const record of filteredRecords) {
    const fromLane = record.fromFranchiseId ? laneById.get(record.fromFranchiseId) : undefined;
    const toLane = record.toFranchiseId ? laneById.get(record.toFranchiseId) : undefined;

    if (fromLane && toLane) {
      if (fromLane.franchiseId === toLane.franchiseId) {
        internalRecords.push(record);
      } else {
        const dir = toLane.index > fromLane.index ? "down" : "up";
        const bucketKey = `${record.seasonLayout.index}:${dir}`;
        let bucket = crossWindowBuckets.get(bucketKey);
        if (!bucket) {
          bucket = [];
          crossWindowBuckets.set(bucketKey, bucket);
        }
        bucket.push(record);
      }
    } else if (toLane) {
      const bucketKey = `${record.seasonLayout.index}:in:${toLane.franchiseId}`;
      let bucket = singleEndedBuckets.get(bucketKey);
      if (!bucket) {
        bucket = [];
        singleEndedBuckets.set(bucketKey, bucket);
      }
      bucket.push(record);
    } else if (fromLane) {
      const bucketKey = `${record.seasonLayout.index}:out:${fromLane.franchiseId}`;
      let bucket = singleEndedBuckets.get(bucketKey);
      if (!bucket) {
        bucket = [];
        singleEndedBuckets.set(bucketKey, bucket);
      }
      bucket.push(record);
    }
  }

  // 6. Generate spread cubic Bezier curves & tight AABBs
  const edges: TimelineTransferEdgeLayout[] = [];

  // 6a. Cross-club transfer edges with deterministic same-window track spreading
  for (const bucket of crossWindowBuckets.values()) {
    bucket.sort((a, b) => compareRecordsForTrackOrder(a, b, laneById));
    const trackCount = bucket.length;

    for (let trackSlot = 0; trackSlot < trackCount; trackSlot += 1) {
      const record = bucket[trackSlot];
      if (!record?.fromFranchiseId || !record.toFranchiseId) {
        continue;
      }
      const fromLane = laneById.get(record.fromFranchiseId);
      const toLane = laneById.get(record.toFranchiseId);
      if (!fromLane || !toLane) {
        continue;
      }

      const curve = buildSpreadTransferCurve({
        seasonColumnStartX: record.seasonLayout.columnStartX,
        seasonColumnWidth: SEASON_COLUMN_WIDTH,
        fromY: fromLane.centerY,
        toY: toLane.centerY,
        dateFraction: record.dateFraction,
        trackSlot,
        trackCount,
        laneSpan: Math.abs(toLane.index - fromLane.index),
      });

      edges.push({
        transfer: record.transfer,
        player: record.player,
        fromFranchiseId: fromLane.franchiseId,
        toFranchiseId: toLane.franchiseId,
        seasonIndex: record.seasonLayout.index,
        isSingleEnded: false,
        trackSlot,
        trackCount,
        curve,
        bounds: computeCubicBezierBounds(curve),
      });
    }
  }

  // 6b. Single-ended free-agent arrivals & releases (staggered cleanly per lane & season)
  for (const bucket of singleEndedBuckets.values()) {
    bucket.sort((a, b) => {
      const cmp = a.transfer.transferDate.localeCompare(b.transfer.transferDate);
      return cmp !== 0 ? cmp : a.transfer.id - b.transfer.id;
    });
    const trackCount = bucket.length;

    for (let trackSlot = 0; trackSlot < trackCount; trackSlot += 1) {
      const record = bucket[trackSlot];
      if (!record) {
        continue;
      }
      const fromLane = record.fromFranchiseId ? laneById.get(record.fromFranchiseId) : undefined;
      const toLane = record.toFranchiseId ? laneById.get(record.toFranchiseId) : undefined;

      const slotOffset =
        trackCount <= 1 ? 0 : (trackSlot / (trackCount - 1) - 0.5) * Math.min(84, trackCount * 16);
      const baseAnchorX =
        record.seasonLayout.columnStartX +
        28 +
        record.dateFraction * (SEASON_COLUMN_WIDTH - 56) +
        slotOffset;
      const clampedAnchorX = Math.max(
        record.seasonLayout.columnStartX + 26,
        Math.min(record.seasonLayout.columnEndX - 26, baseAnchorX),
      );

      let curve: CubicBezierCurve;
      if (toLane) {
        const x1 = clampedAnchorX + 12;
        const x0 = x1 - 34;
        const y1 = toLane.centerY;
        const y0 = y1 - (15 + (trackSlot % 3) * 4);
        curve = {
          x0,
          y0,
          cx1: x0 + 17,
          cy1: y0,
          cx2: x1 - 17,
          cy2: y1,
          x1,
          y1,
        };
      } else if (fromLane) {
        const x0 = clampedAnchorX - 12;
        const x1 = x0 + 34;
        const y0 = fromLane.centerY;
        const y1 = y0 + (15 + (trackSlot % 3) * 4);
        curve = {
          x0,
          y0,
          cx1: x0 + 17,
          cy1: y0,
          cx2: x1 - 17,
          cy2: y1,
          x1,
          y1,
        };
      } else {
        continue;
      }

      edges.push({
        transfer: record.transfer,
        player: record.player,
        fromFranchiseId: fromLane?.franchiseId ?? null,
        toFranchiseId: toLane?.franchiseId ?? null,
        seasonIndex: record.seasonLayout.index,
        isSingleEnded: true,
        trackSlot,
        trackCount,
        curve,
        bounds: computeCubicBezierBounds(curve),
      });
    }
  }

  // 6c. Internal club status/role arcs (visible only when showStaffTransfers is enabled)
  for (let i = 0; i < internalRecords.length; i += 1) {
    const record = internalRecords[i];
    if (!record?.fromFranchiseId) {
      continue;
    }
    const lane = laneById.get(record.fromFranchiseId);
    if (!lane) {
      continue;
    }
    const anchorCenterX =
      record.seasonLayout.columnStartX + 28 + record.dateFraction * (SEASON_COLUMN_WIDTH - 56);
    const span = 42;
    const x0 = anchorCenterX - span / 2;
    const x1 = anchorCenterX + span / 2;
    const y = lane.centerY;
    const lift = 15 + (i % 2) * 5;
    const curve: CubicBezierCurve = {
      x0,
      y0: y,
      cx1: x0 + span * 0.25,
      cy1: y - lift,
      cx2: x1 - span * 0.25,
      cy2: y - lift,
      x1,
      y1: y,
    };

    edges.push({
      transfer: record.transfer,
      player: record.player,
      fromFranchiseId: lane.franchiseId,
      toFranchiseId: lane.franchiseId,
      seasonIndex: record.seasonLayout.index,
      isSingleEnded: false,
      trackSlot: 0,
      trackCount: 1,
      curve,
      bounds: computeCubicBezierBounds(curve),
    });
  }

  // Deterministic edge ordering by transfer date + id for stable rendering
  edges.sort((a, b) => {
    const cmp = a.transfer.transferDate.localeCompare(b.transfer.transferDate);
    return cmp !== 0 ? cmp : a.transfer.id - b.transfer.id;
  });

  // 7. World bounding box & Quadtree spatial index
  const maxX =
    seasons.length > 0
      ? (seasons[seasons.length - 1]?.columnEndX ?? TIMELINE_START_X) + TIMELINE_END_PADDING_X
      : TIMELINE_START_X + SEASON_COLUMN_WIDTH * 4;
  const maxY =
    lanes.length > 0
      ? RULER_HEIGHT + lanes.length * LANE_PITCH + 24
      : RULER_HEIGHT + LANE_PITCH * 10;

  const worldBounds: WorldBounds = {
    minX: 0,
    minY: 0,
    maxX,
    maxY,
  };

  const edgeQuadtree = new Quadtree<TimelineTransferEdgeLayout>(expandRect(worldBounds, 128), {
    maxObjects: 10,
    maxDepth: 8,
  });
  for (let i = 0; i < edges.length; i += 1) {
    const edge = edges[i];
    if (edge) {
      edgeQuadtree.insert(edge.bounds, edge);
    }
  }

  return {
    lanes,
    laneById,
    seasons,
    seasonByCode,
    edges,
    edgeQuadtree,
    laneOptimization,
    isLaneOrderOptimized: shouldOptimizeLanes,
    bounds: worldBounds,
  };
}

/**
 * Quadtree-accelerated edge hit-test convenience wrapper (back-compatible with baseline signature).
 */
export function hitTestLayoutEdge(
  layout: TimelineLayoutResult,
  worldX: number,
  worldY: number,
  hitRadiusWorld: number,
  focus?: HitTestFocusContext,
): TimelineTransferEdgeLayout | null {
  const result = hitTestEdge(layout.edgeQuadtree, worldX, worldY, {
    hitRadiusWorld,
    focus,
  });
  return result?.edge ?? null;
}
