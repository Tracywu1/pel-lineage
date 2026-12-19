import { type CrossingEdgeInput, optimizeLaneOrder } from "./barycenter.js";
import {
  buildSpreadCurve,
  computeCubicBezierBounds,
  type EdgeHitTestOptions,
  hitTestEdge,
  splitCubicBezier,
} from "./bezier.js";
import type { CameraState, WorldBounds } from "./camera.js";
import { expandRect, Quadtree } from "./quadtree.js";
import type {
  LayoutViewportSize,
  ProjectedLaneOverlay,
  TimelineColumnLayout,
  TimelineEdgeInput,
  TimelineEdgeLayout,
  TimelineGeometryConfig,
  TimelineGraphData,
  TimelineLaneLayout,
  TimelineLayoutOptions,
  TimelineLayoutResult,
} from "./types.js";

const DEFAULT_BASE_COLUMN_WIDTH = 176;
const DEFAULT_START_PADDING_X = 64;
const DEFAULT_END_PADDING_X = 96;

let nextLayoutVersion = 1;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function normalizeGeometry(config: TimelineGeometryConfig): Required<TimelineGeometryConfig> {
  return {
    laneHeight: config.laneHeight,
    laneGap: config.laneGap,
    rulerHeight: config.rulerHeight,
    laneHeaderWidth: config.laneHeaderWidth,
    baseColumnWidth: config.baseColumnWidth ?? DEFAULT_BASE_COLUMN_WIDTH,
    startPaddingX: config.startPaddingX ?? DEFAULT_START_PADDING_X,
    endPaddingX: config.endPaddingX ?? DEFAULT_END_PADDING_X,
  };
}

/**
 * Pure framework-agnostic geometry helper for Canvas2D lane layout.
 * Computes the vertical center Y coordinate (in world pixels) of a swimlane.
 */
export function computeLaneCenterY(
  laneIndex: number,
  geometry: Pick<TimelineGeometryConfig, "laneHeight" | "laneGap" | "rulerHeight">,
  lanePitchOverride?: number,
): number {
  if (!Number.isInteger(laneIndex) || laneIndex < 0) {
    throw new RangeError("laneIndex must be a non-negative integer");
  }
  const pitch = lanePitchOverride ?? geometry.laneHeight + geometry.laneGap;
  return (
    geometry.rulerHeight +
    laneIndex * pitch +
    Math.max(geometry.laneHeight / 2, (pitch - geometry.laneGap) / 2)
  );
}

function computeAdaptiveSpacing(
  columnCount: number,
  laneCount: number,
  geom: Required<TimelineGeometryConfig>,
  viewport: LayoutViewportSize | undefined,
): { columnWidth: number; lanePitch: number } {
  const basePitch = geom.laneHeight + geom.laneGap;
  if (
    !viewport ||
    viewport.width <= geom.laneHeaderWidth + 120 ||
    viewport.height <= geom.rulerHeight + 120 ||
    columnCount <= 0 ||
    laneCount <= 0
  ) {
    return {
      columnWidth: geom.baseColumnWidth,
      lanePitch: basePitch,
    };
  }

  const usableW = Math.max(320, viewport.width - (geom.laneHeaderWidth + 20) - 40);
  const usableH = Math.max(240, viewport.height - (geom.rulerHeight + 28) - 76);

  const baseWorldW = geom.startPaddingX + columnCount * geom.baseColumnWidth + geom.endPaddingX;
  const baseWorldH = geom.rulerHeight + laneCount * basePitch + 24;
  const baseFitZoom = clamp(Math.min(usableW / baseWorldW, usableH / baseWorldH), 0.35, 1.15);

  const maxWorldWAtZoom = usableW / baseFitZoom;
  const maxColWByViewport = (maxWorldWAtZoom - geom.startPaddingX - geom.endPaddingX) / columnCount;
  const targetScreenColW = Math.min(usableW / columnCount, 420);
  const columnWidth = Math.round(
    clamp(Math.min(targetScreenColW / baseFitZoom, maxColWByViewport), geom.baseColumnWidth, 920),
  );

  const maxWorldHAtZoom = usableH / baseFitZoom;
  const maxPitchByViewport = (maxWorldHAtZoom - geom.rulerHeight - 24) / laneCount;
  const targetScreenPitch = Math.min((usableH - 24) / laneCount, 124);
  const lanePitch = Math.round(
    clamp(Math.min(targetScreenPitch / baseFitZoom, maxPitchByViewport), basePitch, 300),
  );

  return { columnWidth, lanePitch };
}

interface ValidatedEdgeRecord<TEdgeMeta> {
  readonly input: TimelineEdgeInput<TEdgeMeta>;
  readonly columnIndex: number;
  readonly sortKey: string;
}

function compareRecordsForTrackOrder<TLaneMeta, TEdgeMeta>(
  a: ValidatedEdgeRecord<TEdgeMeta>,
  b: ValidatedEdgeRecord<TEdgeMeta>,
  laneById: ReadonlyMap<string, TimelineLaneLayout<TLaneMeta>>,
): number {
  const aFrom = laneById.get(a.input.fromLaneId)?.index ?? 0;
  const aTo = laneById.get(a.input.toLaneId)?.index ?? 0;
  const bFrom = laneById.get(b.input.fromLaneId)?.index ?? 0;
  const bTo = laneById.get(b.input.toLaneId)?.index ?? 0;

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

  if (a.sortKey !== b.sortKey) {
    return a.sortKey < b.sortKey ? -1 : 1;
  }
  return a.input.id < b.input.id ? -1 : a.input.id > b.input.id ? 1 : 0;
}

/**
 * Domain-agnostic spatiotemporal swimlane layout builder.
 * Computes adaptive column/lane spacing, optional Weighted Barycenter crossing minimization,
 * deterministic same-column track spreading, tight analytical + De Casteljau half-curve AABBs,
 * and a world-space Quadtree spatial index.
 */
export function buildTimelineLayout<
  TLaneMeta = unknown,
  TColumnMeta = unknown,
  TEdgeMeta = unknown,
>(
  data: TimelineGraphData<TLaneMeta, TColumnMeta, TEdgeMeta>,
  options: TimelineLayoutOptions,
): TimelineLayoutResult<TLaneMeta, TColumnMeta, TEdgeMeta> {
  const geom = normalizeGeometry(options.geometry);
  const shouldOptimizeLanes = options.optimizeLaneOrder ?? false;
  const omitEmptyLanes = options.omitEmptyLanes ?? true;
  const pinnedLaneIds = options.pinnedLaneIds;

  const columnIndexById = new Map<string, number>();
  for (let i = 0; i < data.columns.length; i += 1) {
    const col = data.columns[i];
    if (col) {
      columnIndexById.set(col.id, i);
    }
  }

  const laneInputById = new Map<string, { id: string; meta: TLaneMeta }>();
  for (let i = 0; i < data.lanes.length; i += 1) {
    const lane = data.lanes[i];
    if (lane) {
      laneInputById.set(lane.id, lane);
    }
  }

  const validRecords: ValidatedEdgeRecord<TEdgeMeta>[] = [];
  const crossingInputs: CrossingEdgeInput[] = [];
  const involvedLaneIds = new Set<string>();

  for (let i = 0; i < data.edges.length; i += 1) {
    const edge = data.edges[i];
    if (!edge) {
      continue;
    }
    const columnIndex = columnIndexById.get(edge.columnId);
    if (columnIndex === undefined) {
      continue;
    }
    if (
      !laneInputById.has(edge.fromLaneId) ||
      !laneInputById.has(edge.toLaneId) ||
      edge.fromLaneId === edge.toLaneId
    ) {
      continue;
    }

    involvedLaneIds.add(edge.fromLaneId);
    involvedLaneIds.add(edge.toLaneId);

    validRecords.push({
      input: edge,
      columnIndex,
      sortKey: edge.sortKey ?? edge.id,
    });

    crossingInputs.push({
      fromLaneId: edge.fromLaneId,
      toLaneId: edge.toLaneId,
      columnIndex,
      weight: edge.crossingWeight ?? 1,
    });
  }

  const originalLaneOrder: string[] = [];
  for (let i = 0; i < data.lanes.length; i += 1) {
    const lane = data.lanes[i];
    if (!lane) {
      continue;
    }
    if (!omitEmptyLanes || involvedLaneIds.has(lane.id) || pinnedLaneIds?.has(lane.id)) {
      originalLaneOrder.push(lane.id);
    }
  }

  const laneOptimization = optimizeLaneOrder(originalLaneOrder, crossingInputs);
  const activeLaneOrder = shouldOptimizeLanes
    ? laneOptimization.optimizedOrder
    : laneOptimization.originalOrder;

  const { columnWidth, lanePitch } = computeAdaptiveSpacing(
    data.columns.length,
    activeLaneOrder.length,
    geom,
    options.viewport,
  );

  const columns: TimelineColumnLayout<TColumnMeta>[] = [];
  const columnById = new Map<string, TimelineColumnLayout<TColumnMeta>>();
  for (let index = 0; index < data.columns.length; index += 1) {
    const col = data.columns[index];
    if (!col) {
      continue;
    }
    const columnStartX = geom.startPaddingX + index * columnWidth;
    const layoutCol: TimelineColumnLayout<TColumnMeta> = {
      id: col.id,
      label: col.label,
      index,
      x: columnStartX + columnWidth * 0.5,
      columnStartX,
      columnEndX: columnStartX + columnWidth,
      meta: col.meta,
    };
    columns.push(layoutCol);
    columnById.set(col.id, layoutCol);
  }

  const lanes: TimelineLaneLayout<TLaneMeta>[] = [];
  const laneById = new Map<string, TimelineLaneLayout<TLaneMeta>>();
  for (let i = 0; i < activeLaneOrder.length; i += 1) {
    const laneId = activeLaneOrder[i];
    if (!laneId) {
      continue;
    }
    const laneInput = laneInputById.get(laneId);
    if (!laneInput) {
      continue;
    }
    const index = lanes.length;
    const centerY = computeLaneCenterY(index, geom, lanePitch);
    const layoutLane: TimelineLaneLayout<TLaneMeta> = {
      id: laneInput.id,
      index,
      topY: centerY - geom.laneHeight * 0.5,
      centerY,
      height: geom.laneHeight,
      meta: laneInput.meta,
    };
    lanes.push(layoutLane);
    laneById.set(laneInput.id, layoutLane);
  }

  const buckets = new Map<string, ValidatedEdgeRecord<TEdgeMeta>[]>();
  for (let i = 0; i < validRecords.length; i += 1) {
    const record = validRecords[i];
    if (!record) {
      continue;
    }
    const fromLane = laneById.get(record.input.fromLaneId);
    const toLane = laneById.get(record.input.toLaneId);
    if (!fromLane || !toLane || fromLane.id === toLane.id) {
      continue;
    }
    const dir = toLane.index > fromLane.index ? "d" : "u";
    const key = `${record.columnIndex}:${dir}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = [];
      buckets.set(key, bucket);
    }
    bucket.push(record);
  }

  const edges: TimelineEdgeLayout<TEdgeMeta>[] = [];
  const edgeById = new Map<string, TimelineEdgeLayout<TEdgeMeta>>();

  for (const bucket of buckets.values()) {
    bucket.sort((a, b) => compareRecordsForTrackOrder(a, b, laneById));
    const trackCount = bucket.length;

    for (let trackSlot = 0; trackSlot < trackCount; trackSlot += 1) {
      const record = bucket[trackSlot];
      if (!record) {
        continue;
      }
      const fromLane = laneById.get(record.input.fromLaneId);
      const toLane = laneById.get(record.input.toLaneId);
      const colLayout = columnById.get(record.input.columnId);
      if (!fromLane || !toLane || !colLayout) {
        continue;
      }

      const curve = buildSpreadCurve({
        columnStartX: colLayout.columnStartX,
        columnWidth,
        fromY: fromLane.centerY,
        toY: toLane.centerY,
        intraColumnFraction: clamp(record.input.intraColumnFraction, 0.05, 0.95),
        trackSlot,
        trackCount,
        laneSpan: Math.abs(toLane.index - fromLane.index),
      });

      const { left, right } = splitCubicBezier(curve, 0.5);
      const edgeLayout: TimelineEdgeLayout<TEdgeMeta> = {
        id: record.input.id,
        fromLaneId: fromLane.id,
        toLaneId: toLane.id,
        columnId: colLayout.id,
        columnIndex: colLayout.index,
        trackSlot,
        trackCount,
        curve,
        bounds: computeCubicBezierBounds(curve),
        leftBounds: computeCubicBezierBounds(left),
        rightBounds: computeCubicBezierBounds(right),
        sortKey: record.sortKey,
        meta: record.input.meta,
      };
      edges.push(edgeLayout);
      edgeById.set(edgeLayout.id, edgeLayout);
    }
  }

  edges.sort((a, b) => {
    if (a.sortKey !== b.sortKey) {
      return a.sortKey < b.sortKey ? -1 : 1;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const lastCol = columns[columns.length - 1];
  const maxX = lastCol
    ? lastCol.columnEndX + geom.endPaddingX
    : geom.startPaddingX + columnWidth * 4;
  const maxY =
    lanes.length > 0
      ? geom.rulerHeight + lanes.length * lanePitch + 24
      : geom.rulerHeight + lanePitch * 6;

  const worldBounds: WorldBounds = {
    minX: 0,
    minY: 0,
    maxX,
    maxY,
  };

  const edgeQuadtree = new Quadtree<TimelineEdgeLayout<TEdgeMeta>>(expandRect(worldBounds, 128), {
    maxObjects: 10,
    maxDepth: 9,
  });
  for (let i = 0; i < edges.length; i += 1) {
    const edge = edges[i];
    if (edge) {
      edgeQuadtree.insert(edge.bounds, edge);
    }
  }

  const version = nextLayoutVersion;
  nextLayoutVersion += 1;

  return {
    geometry: geom,
    lanes,
    laneById,
    columns,
    columnById,
    edges,
    edgeById,
    edgeQuadtree,
    laneOptimization,
    isLaneOrderOptimized: shouldOptimizeLanes,
    columnWidth,
    lanePitch,
    bounds: worldBounds,
    version,
  };
}

/**
 * Quadtree-accelerated edge hit-test convenience wrapper operating on a TimelineLayoutResult.
 */
export function hitTestTimelineEdge<TLaneMeta, TColumnMeta, TEdgeMeta>(
  layout: TimelineLayoutResult<TLaneMeta, TColumnMeta, TEdgeMeta>,
  worldX: number,
  worldY: number,
  options?: EdgeHitTestOptions<TimelineEdgeLayout<TEdgeMeta>>,
): TimelineEdgeLayout<TEdgeMeta> | null {
  const result = hitTestEdge(layout.edgeQuadtree, worldX, worldY, options);
  return result?.edge ?? null;
}

/**
 * Projects swimlane world positions into screen-space overlay slots (below the top ruler)
 * so DOM lane headers stay strictly synchronized with Canvas2D pan/zoom.
 */
export function projectLaneOverlays<TLaneMeta, TColumnMeta, TEdgeMeta>(
  layout: TimelineLayoutResult<TLaneMeta, TColumnMeta, TEdgeMeta>,
  camera: CameraState,
  viewportHeight: number,
  overscanPx = 80,
): ProjectedLaneOverlay<TLaneMeta>[] {
  const scaledPitch = Math.floor(layout.lanePitch * camera.zoom);
  const cardHeight = Math.max(20, Math.min(layout.geometry.laneHeight - 4, scaledPitch - 2));
  const rulerHeight = layout.geometry.rulerHeight;
  const maxVisibleY = Math.max(viewportHeight, 1200) + overscanPx;
  const overlays: ProjectedLaneOverlay<TLaneMeta>[] = [];

  for (let i = 0; i < layout.lanes.length; i += 1) {
    const lane = layout.lanes[i];
    if (!lane) {
      continue;
    }
    const screenCenterY = lane.centerY * camera.zoom + camera.y - rulerHeight;
    const topPx = screenCenterY - cardHeight * 0.5;
    const visible = topPx >= -overscanPx && topPx <= maxVisibleY;
    overlays.push({
      lane,
      screenCenterY,
      topPx,
      height: cardHeight,
      visible,
    });
  }

  return overlays;
}
