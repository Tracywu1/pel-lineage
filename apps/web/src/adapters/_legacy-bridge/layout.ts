import {
  type BarycenterOptimizationResult,
  buildSpreadCurve,
  type CrossingEdgeInput,
  type CubicBezierCurve,
  computeCubicBezierBounds,
  distanceSquaredToCubicBezier,
  expandRect,
  hitTestEdge,
  optimizeLaneOrder,
  type PickableBezierEdge,
  Quadtree,
  type Rect2D,
  type WorldBounds,
} from "@pel/graph-engine";
import {
  compareSeasonCodes,
  type GraphFranchise,
  type GraphPlayer,
  type GraphSeason,
  type GraphTransfer,
  PEL_TOKENS,
  type TransferGraphResponse,
} from "@pel/shared";

export type ClubFocusDirection = "all" | "in" | "out";

export interface HitTestFocusContext {
  focusedPlayerId?: string | null;
  focusedFranchiseId?: string | null;
  clubFocusDirection?: ClubFocusDirection;
  selectedTransferId?: number | null;
  hoveredTransferId?: number | null;
  lockToFocus?: boolean;
}

export type { CubicBezierCurve };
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
export function computeLaneCenterY(laneIndex: number, lanePitch = LANE_PITCH): number {
  if (!Number.isInteger(laneIndex) || laneIndex < 0) {
    throw new RangeError("laneIndex must be a non-negative integer");
  }
  return (
    RULER_HEIGHT + laneIndex * lanePitch + Math.max(LANE_HEIGHT / 2, (lanePitch - LANE_GAP) / 2)
  );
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

export interface TimelineTransferEdgeLayout extends PickableBezierEdge {
  id: string;
  fromLaneId: string | null;
  toLaneId: string | null;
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

export interface LayoutViewportSize {
  width: number;
  height: number;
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
  seasonColumnWidth: number;
  lanePitch: number;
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
  /**
   * Optional viewport CSS dimensions used to expand season column width & lane pitch
   * proportionally so filtered subsets fill the canvas instead of cramming into a strip.
   */
  viewport?: LayoutViewportSize;
}

interface FilteredTransferRecord {
  transfer: GraphTransfer;
  player: GraphPlayer | null;
  seasonCode: string;
  seasonIndex: number;
  fromFranchiseId: string;
  toFranchiseId: string;
  dateFraction: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function computeAdaptiveSpacing(
  seasonCount: number,
  laneCount: number,
  viewport: LayoutViewportSize | undefined,
): { seasonColumnWidth: number; lanePitch: number } {
  if (
    !viewport ||
    viewport.width <= LANE_HEADER_WIDTH + 120 ||
    viewport.height <= RULER_HEIGHT + 120 ||
    seasonCount <= 0 ||
    laneCount <= 0
  ) {
    return {
      seasonColumnWidth: SEASON_COLUMN_WIDTH,
      lanePitch: LANE_PITCH,
    };
  }

  // Match TimelineCanvasRenderer.fitAll padding so adaptive world dimensions fill the viewport
  const usableW = Math.max(320, viewport.width - (LANE_HEADER_WIDTH + 20) - 40);
  const usableH = Math.max(240, viewport.height - (RULER_HEIGHT + 28) - 76);

  const baseWorldW = TIMELINE_START_X + seasonCount * SEASON_COLUMN_WIDTH + TIMELINE_END_PADDING_X;
  const baseWorldH = RULER_HEIGHT + laneCount * LANE_PITCH + 24;
  const baseFitZoom = clamp(Math.min(usableW / baseWorldW, usableH / baseWorldH), 0.35, 1.15);

  // Expand the under-utilized axis up to comfortable screen-space ceilings without shrinking zoom
  const maxWorldWAtZoom = usableW / baseFitZoom;
  const maxColWByViewport =
    (maxWorldWAtZoom - TIMELINE_START_X - TIMELINE_END_PADDING_X) / seasonCount;
  const targetScreenColW = Math.min(usableW / seasonCount, 420);
  const seasonColumnWidth = Math.round(
    clamp(Math.min(targetScreenColW / baseFitZoom, maxColWByViewport), SEASON_COLUMN_WIDTH, 920),
  );

  const maxWorldHAtZoom = usableH / baseFitZoom;
  const maxPitchByViewport = (maxWorldHAtZoom - RULER_HEIGHT - 24) / laneCount;
  const targetScreenPitch = Math.min((usableH - 24) / laneCount, 124);
  const lanePitch = Math.round(
    clamp(Math.min(targetScreenPitch / baseFitZoom, maxPitchByViewport), LANE_PITCH, 300),
  );

  return { seasonColumnWidth, lanePitch };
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
  const seasonIndexByCode = new Map<string, number>(filteredSeasons.map((s, idx) => [s.code, idx]));

  // 2. Lookup maps
  const franchiseById = new Map<string, GraphFranchise>(graph.franchises.map((f) => [f.id, f]));
  const playerById = new Map<string, GraphPlayer>(graph.players.map((p) => [p.id, p]));

  // 3. Filter strictly to cross-club PEL transfers (both endpoints in PEL franchises & distinct)
  //    Single-ended join/release/retire/external stubs remain in player/team profiles, not the graph.
  const filteredRecords: FilteredTransferRecord[] = [];
  const crossingInputs: CrossingEdgeInput[] = [];
  const involvedFranchiseIds = new Set<string>();

  for (const transfer of graph.transfers) {
    const seasonIndex = seasonIndexByCode.get(transfer.seasonCode);
    if (seasonIndex === undefined) {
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
    }

    const fromFranchiseId =
      transfer.fromFranchiseId !== null && franchiseById.has(transfer.fromFranchiseId)
        ? transfer.fromFranchiseId
        : null;
    const toFranchiseId =
      transfer.toFranchiseId !== null && franchiseById.has(transfer.toFranchiseId)
        ? transfer.toFranchiseId
        : null;

    // Exclude single-ended inflows/outflows (no source or destination PEL club) and internal self-loops
    if (!fromFranchiseId || !toFranchiseId || fromFranchiseId === toFranchiseId) {
      continue;
    }

    // Club multi-select filter
    if (selectedFranchiseSet !== null) {
      const fromSelected = selectedFranchiseSet.has(fromFranchiseId);
      const toSelected = selectedFranchiseSet.has(toFranchiseId);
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
      if (
        !visibleLaneOverrideSet.has(fromFranchiseId) ||
        !visibleLaneOverrideSet.has(toFranchiseId)
      ) {
        continue;
      }
    }

    involvedFranchiseIds.add(fromFranchiseId);
    involvedFranchiseIds.add(toFranchiseId);

    filteredRecords.push({
      transfer,
      player,
      seasonCode: transfer.seasonCode,
      seasonIndex,
      fromFranchiseId,
      toFranchiseId,
      dateFraction: computeIntraSeasonFraction(transfer.transferDate),
    });

    crossingInputs.push({
      fromLaneId: fromFranchiseId,
      toLaneId: toFranchiseId,
      columnIndex: seasonIndex,
      weight: transfer.isTopBid ? 3 : 1,
    });
  }

  // 4. Determine active swimlanes (hide 0-cross-club-transfer empty lanes by default)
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
      return involvedFranchiseIds.has(id);
    });
  const laneOptimization = optimizeLaneOrder(originalLaneOrder, crossingInputs);
  const activeLaneOrder = shouldOptimizeLanes
    ? laneOptimization.optimizedOrder
    : laneOptimization.originalOrder;

  // 5. Compute viewport-adaptive season column width & lane pitch
  const { seasonColumnWidth, lanePitch } = computeAdaptiveSpacing(
    filteredSeasons.length,
    activeLaneOrder.length,
    options?.viewport,
  );

  const seasons: TimelineSeasonLayout[] = filteredSeasons.map((season, index) => {
    const columnStartX = TIMELINE_START_X + index * seasonColumnWidth;
    const x = columnStartX + seasonColumnWidth / 2;
    return {
      code: season.code,
      label: season.label,
      year: season.year,
      index,
      x,
      columnStartX,
      columnEndX: columnStartX + seasonColumnWidth,
    };
  });
  const seasonByCode = new Map<string, TimelineSeasonLayout>(seasons.map((s) => [s.code, s]));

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
    const centerY = computeLaneCenterY(lanes.length, lanePitch);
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

  // 6. Group cross-club edges by same-window bucket for deterministic anti-stacking track spreading
  const crossWindowBuckets = new Map<string, FilteredTransferRecord[]>();

  for (const record of filteredRecords) {
    const fromLane = laneById.get(record.fromFranchiseId);
    const toLane = laneById.get(record.toFranchiseId);
    if (!fromLane || !toLane || fromLane.franchiseId === toLane.franchiseId) {
      continue;
    }
    const dir = toLane.index > fromLane.index ? "down" : "up";
    const bucketKey = `${record.seasonIndex}:${dir}`;
    let bucket = crossWindowBuckets.get(bucketKey);
    if (!bucket) {
      bucket = [];
      crossWindowBuckets.set(bucketKey, bucket);
    }
    bucket.push(record);
  }

  // 7. Generate spread cubic Bezier curves & tight AABBs
  const edges: TimelineTransferEdgeLayout[] = [];

  for (const bucket of crossWindowBuckets.values()) {
    bucket.sort((a, b) => compareRecordsForTrackOrder(a, b, laneById));
    const trackCount = bucket.length;

    for (let trackSlot = 0; trackSlot < trackCount; trackSlot += 1) {
      const record = bucket[trackSlot];
      if (!record) {
        continue;
      }
      const fromLane = laneById.get(record.fromFranchiseId);
      const toLane = laneById.get(record.toFranchiseId);
      const seasonLayout = seasonByCode.get(record.seasonCode);
      if (!fromLane || !toLane || !seasonLayout) {
        continue;
      }

      const curve = buildSpreadCurve({
        columnStartX: seasonLayout.columnStartX,
        columnWidth: seasonColumnWidth,
        fromY: fromLane.centerY,
        toY: toLane.centerY,
        intraColumnFraction: record.dateFraction,
        trackSlot,
        trackCount,
        laneSpan: Math.abs(toLane.index - fromLane.index),
      });

      edges.push({
        id: String(record.transfer.id),
        fromLaneId: fromLane.franchiseId,
        toLaneId: toLane.franchiseId,
        transfer: record.transfer,
        player: record.player,
        fromFranchiseId: fromLane.franchiseId,
        toFranchiseId: toLane.franchiseId,
        seasonIndex: seasonLayout.index,
        isSingleEnded: false,
        trackSlot,
        trackCount,
        curve,
        bounds: computeCubicBezierBounds(curve),
      });
    }
  }

  // Deterministic edge ordering by transfer date + id for stable rendering
  edges.sort((a, b) => {
    const cmp = a.transfer.transferDate.localeCompare(b.transfer.transferDate);
    return cmp !== 0 ? cmp : a.transfer.id - b.transfer.id;
  });

  // 8. World bounding box & Quadtree spatial index
  const maxX =
    seasons.length > 0
      ? (seasons[seasons.length - 1]?.columnEndX ?? TIMELINE_START_X) + TIMELINE_END_PADDING_X
      : TIMELINE_START_X + seasonColumnWidth * 4;
  const maxY =
    lanes.length > 0 ? RULER_HEIGHT + lanes.length * lanePitch + 24 : RULER_HEIGHT + lanePitch * 6;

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
    seasonColumnWidth,
    lanePitch,
    bounds: worldBounds,
  };
}

export function isEdgeEligibleForPelFocusLock(
  edge: TimelineTransferEdgeLayout,
  focus: HitTestFocusContext | undefined,
): boolean {
  if (!focus?.lockToFocus) {
    return true;
  }
  if (focus.focusedPlayerId) {
    return edge.transfer.playerId === focus.focusedPlayerId;
  }
  if (focus.focusedFranchiseId) {
    const dir = focus.clubFocusDirection ?? "all";
    if (dir === "in") return edge.toFranchiseId === focus.focusedFranchiseId;
    if (dir === "out") return edge.fromFranchiseId === focus.focusedFranchiseId;
    return (
      edge.fromFranchiseId === focus.focusedFranchiseId ||
      edge.toFranchiseId === focus.focusedFranchiseId
    );
  }
  return true;
}

export function getPelEdgeHitPriority(
  edge: TimelineTransferEdgeLayout,
  focus: HitTestFocusContext | undefined,
): number {
  if (focus?.selectedTransferId === edge.transfer.id) return 0.25;
  if (focus?.hoveredTransferId === edge.transfer.id) return 0.35;
  if (focus?.focusedPlayerId && edge.transfer.playerId === focus.focusedPlayerId) return 0.4;
  if (
    focus?.focusedFranchiseId &&
    (edge.fromFranchiseId === focus.focusedFranchiseId ||
      edge.toFranchiseId === focus.focusedFranchiseId)
  ) {
    return 0.55;
  }
  if (edge.transfer.isTopBid) return 0.7;
  return 1;
}

export function hitTestLayoutEdge(
  layout: TimelineLayoutResult,
  worldX: number,
  worldY: number,
  hitRadiusWorld: number,
  focus?: HitTestFocusContext,
): TimelineTransferEdgeLayout | null {
  const result = hitTestEdge(layout.edgeQuadtree, worldX, worldY, {
    hitRadiusWorld,
    isPickable: (e) => isEdgeEligibleForPelFocusLock(e, focus),
    getPriorityMultiplier: (e) => getPelEdgeHitPriority(e, focus),
  });
  return result?.edge ?? null;
}
