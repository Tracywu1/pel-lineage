import type { CameraState, Point2D, WorldBounds } from "./camera.js";
import type { Quadtree, Rect2D } from "./quadtree.js";

/** Level-of-detail tier resolved from active camera zoom */
export type LodLevel = 0 | 1 | 2;

export const LOD_MACRO_MAX_ZOOM = 0.55;
export const LOD_STANDARD_MAX_ZOOM = 1.15;

export function resolveLodLevel(zoom: number): LodLevel {
  if (zoom < LOD_MACRO_MAX_ZOOM) {
    return 0;
  }
  if (zoom < LOD_STANDARD_MAX_ZOOM) {
    return 1;
  }
  return 2;
}

/**
 * Minimal subset of CanvasRenderingContext2D required by pure rendering pipelines,
 * enabling live browser Canvas2D, OffscreenCanvas, and headless Node.js execution.
 */
export interface Canvas2DContextLike {
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  lineCap: CanvasLineCap;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  globalAlpha?: number;
  save(): void;
  restore(): void;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  translate(x: number, y: number): void;
  scale(x: number, y: number): void;
  beginPath(): void;
  rect(x: number, y: number, w: number, h: number): void;
  clip(): void;
  clearRect?(x: number, y: number, w: number, h: number): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  strokeRect(x: number, y: number, w: number, h: number): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  bezierCurveTo(cp1x: number, cp1y: number, cp2x: number, cp2y: number, x: number, y: number): void;
  arc(x: number, y: number, radius: number, startAngle: number, endAngle: number): void;
  closePath(): void;
  fill(): void;
  stroke(): void;
  setLineDash(segments: number[]): void;
  fillText(text: string, x: number, y: number): void;
  measureText(text: string): { width: number };
  drawImage?(image: CanvasImageSource, dx: number, dy: number, dw: number, dh: number): void;
}

export interface CubicBezierCurve {
  readonly x0: number;
  readonly y0: number;
  readonly cx1: number;
  readonly cy1: number;
  readonly cx2: number;
  readonly cy2: number;
  readonly x1: number;
  readonly y1: number;
}

export interface BarycenterOptimizationResult {
  readonly originalOrder: string[];
  readonly optimizedOrder: string[];
  readonly originalCrossings: number;
  readonly optimizedCrossings: number;
  readonly reductionCount: number;
  readonly reductionPercent: number;
  readonly iterations: number;
}

// ---------------------------------------------------------------------------
// Generic TimelineGraph Contracts
// ---------------------------------------------------------------------------

export interface TimelineLaneInput<TLaneMeta = unknown> {
  readonly id: string;
  readonly meta: TLaneMeta;
}

export interface TimelineColumnInput<TColumnMeta = unknown> {
  readonly id: string;
  readonly label: string;
  readonly meta: TColumnMeta;
}

export interface TimelineEdgeInput<TEdgeMeta = unknown> {
  readonly id: string;
  readonly fromLaneId: string;
  readonly toLaneId: string;
  readonly columnId: string;
  /** Normalized horizontal offset within the column in [0, 1] */
  readonly intraColumnFraction: number;
  /** Optional combinatorial crossing optimization weight (default: 1) */
  readonly crossingWeight?: number;
  /** Deterministic tie-break key for intra-bucket track ordering & rendering */
  readonly sortKey?: string;
  readonly meta: TEdgeMeta;
}

export interface TimelineGraphData<
  TLaneMeta = unknown,
  TColumnMeta = unknown,
  TEdgeMeta = unknown,
> {
  readonly lanes: readonly TimelineLaneInput<TLaneMeta>[];
  readonly columns: readonly TimelineColumnInput<TColumnMeta>[];
  readonly edges: readonly TimelineEdgeInput<TEdgeMeta>[];
}

export interface TimelineGeometryConfig {
  readonly laneHeight: number;
  readonly laneGap: number;
  readonly rulerHeight: number;
  readonly laneHeaderWidth: number;
  readonly baseColumnWidth?: number;
  readonly startPaddingX?: number;
  readonly endPaddingX?: number;
}

export interface LayoutViewportSize {
  readonly width: number;
  readonly height: number;
}

export interface TimelineLayoutOptions {
  readonly geometry: TimelineGeometryConfig;
  /** Reorder swimlanes via Weighted Barycenter crossing minimization */
  readonly optimizeLaneOrder?: boolean;
  /** Omit swimlanes that have zero incident visible edges (default: true) */
  readonly omitEmptyLanes?: boolean;
  /** Optional lane IDs retained even when they have zero incident edges */
  readonly pinnedLaneIds?: ReadonlySet<string>;
  /** Optional viewport dimensions for proportional column/pitch expansion */
  readonly viewport?: LayoutViewportSize;
}

export interface TimelineLaneLayout<TLaneMeta = unknown> {
  readonly id: string;
  readonly index: number;
  readonly topY: number;
  readonly centerY: number;
  readonly height: number;
  readonly meta: TLaneMeta;
}

export interface TimelineColumnLayout<TColumnMeta = unknown> {
  readonly id: string;
  readonly label: string;
  readonly index: number;
  readonly x: number;
  readonly columnStartX: number;
  readonly columnEndX: number;
  readonly meta: TColumnMeta;
}

export interface TimelineEdgeLayout<TEdgeMeta = unknown> {
  readonly id: string;
  readonly fromLaneId: string;
  readonly toLaneId: string;
  readonly columnId: string;
  readonly columnIndex: number;
  readonly trackSlot: number;
  readonly trackCount: number;
  readonly curve: CubicBezierCurve;
  /** Tight analytical AABB of the full cubic Bezier curve */
  readonly bounds: Rect2D;
  /** Tight analytical AABB of De Casteljau first half [0, 0.5] */
  readonly leftBounds: Rect2D;
  /** Tight analytical AABB of De Casteljau second half [0.5, 1] */
  readonly rightBounds: Rect2D;
  readonly sortKey: string;
  readonly meta: TEdgeMeta;
}

export interface TimelineLayoutResult<
  TLaneMeta = unknown,
  TColumnMeta = unknown,
  TEdgeMeta = unknown,
> {
  readonly geometry: Required<TimelineGeometryConfig>;
  readonly lanes: readonly TimelineLaneLayout<TLaneMeta>[];
  readonly laneById: ReadonlyMap<string, TimelineLaneLayout<TLaneMeta>>;
  readonly columns: readonly TimelineColumnLayout<TColumnMeta>[];
  readonly columnById: ReadonlyMap<string, TimelineColumnLayout<TColumnMeta>>;
  readonly edges: readonly TimelineEdgeLayout<TEdgeMeta>[];
  readonly edgeById: ReadonlyMap<string, TimelineEdgeLayout<TEdgeMeta>>;
  readonly edgeQuadtree: Quadtree<TimelineEdgeLayout<TEdgeMeta>>;
  readonly laneOptimization: BarycenterOptimizationResult;
  readonly isLaneOrderOptimized: boolean;
  readonly columnWidth: number;
  readonly lanePitch: number;
  readonly bounds: WorldBounds;
  /** Monotonic version counter driving offscreen cache invalidation */
  readonly version: number;
}

export interface ProjectedLaneOverlay<TLaneMeta = unknown> {
  readonly lane: TimelineLaneLayout<TLaneMeta>;
  readonly screenCenterY: number;
  readonly topPx: number;
  readonly height: number;
  readonly visible: boolean;
}

export type TimelineEdgeLayerTier = "background" | "accent" | "active" | "selected";

export interface TimelineEdgeLabelStyle {
  readonly text: string;
  readonly priority: number;
  readonly padding?: number;
  readonly fillColor: string;
  readonly textColor: string;
  readonly borderColor?: string;
  readonly outerBorderColor?: string;
}

export interface TimelineEdgeRenderStyle {
  readonly tier: TimelineEdgeLayerTier;
  readonly strokeColor: string;
  readonly lineWidth: number;
  readonly lineDash?: readonly number[];
  readonly cutoutColor?: string;
  readonly cutoutExtraWidth?: number;
  readonly drawStartNode: boolean;
  readonly drawEndNode: boolean;
  readonly drawArrow: boolean;
  readonly nodeRadius: number;
  readonly nodeFillColor: string;
  readonly emphasized: boolean;
  readonly label?: TimelineEdgeLabelStyle | null;
}

export interface TimelineContinuitySegment {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly strokeColor: string;
  readonly lineWidth: number;
  readonly lineDash?: readonly number[];
}

export interface TimelineTheme {
  readonly canvasBg: string;
  readonly gridColor: string;
  readonly rulerBg: string;
  readonly rulerBorder: string;
  readonly rulerHoverBg: string;
  readonly rulerTickDefault: string;
  readonly rulerTickActive: string;
  readonly rulerTextDefault: string;
  readonly rulerTextActive: string;
  readonly rulerSelectedBar: string;
  readonly columnHoverBand: string;
  readonly headerTitle: string;
  readonly headerTitleColor: string;
  readonly labelFont?: string;
  readonly rulerFont?: string;
}

export interface TimelineEdgeStyleContext<TInteraction = unknown> {
  readonly interaction: TInteraction;
  readonly lodLevel: LodLevel;
  readonly isHovered: boolean;
  readonly hoveredEdgeId: string | null;
}

export interface TimelineStyleResolver<
  TLaneMeta = unknown,
  TColumnMeta = unknown,
  TEdgeMeta = unknown,
  TInteraction = unknown,
> {
  readonly theme: TimelineTheme;
  /** Semantic signature for Layer 1 background cache invalidation (e.g. "idle" vs "dimmed") */
  getBackgroundCacheSignature(interaction: TInteraction, hoveredEdgeId: string | null): string;
  resolveLaneBaselineColor(lane: TimelineLaneLayout<TLaneMeta>, interaction: TInteraction): string;
  resolveEdgeStyle(
    edge: TimelineEdgeLayout<TEdgeMeta>,
    ctx: TimelineEdgeStyleContext<TInteraction>,
  ): TimelineEdgeRenderStyle;
  /** Return false to lock out non-focused background edges from hover/click picking */
  isEdgePickable?(edge: TimelineEdgeLayout<TEdgeMeta>, interaction: TInteraction): boolean;
  /** Priority bias multiplier for overlapping curve picking (<1 = higher priority, default 1) */
  getEdgePickPriority?(
    edge: TimelineEdgeLayout<TEdgeMeta>,
    interaction: TInteraction,
    hoveredEdgeId: string | null,
  ): number;
  /** Optional continuity rail segments connecting related sequential edges */
  resolveContinuityLinks?(
    layout: TimelineLayoutResult<TLaneMeta, TColumnMeta, TEdgeMeta>,
    interaction: TInteraction,
    hoveredEdgeId: string | null,
    invZoom: number,
  ): readonly TimelineContinuitySegment[];
  /** Whether a column header is currently active/selected in the top ruler */
  isColumnSelected?(column: TimelineColumnLayout<TColumnMeta>, interaction: TInteraction): boolean;
}

export interface TimelineFrameMetrics {
  readonly totalEdges: number;
  readonly visibleEdges: number;
  readonly culledRatio: number;
  readonly labelsDrawn: number;
  readonly frameTimeMs: number;
  readonly lodLevel: LodLevel;
  readonly optimizationEnabled: boolean;
  readonly offscreenCacheEnabled: boolean;
  readonly layer0CacheHit: boolean;
  readonly layer1CacheHit: boolean;
  readonly timestamp: number;
}

export interface TimelineRendererCallbacks<TColumnMeta = unknown, TEdgeMeta = unknown> {
  readonly onCameraChange?: (state: CameraState) => void;
  readonly onSelectEdge?: (edge: TimelineEdgeLayout<TEdgeMeta>) => void;
  readonly onHoverEdge?: (
    edge: TimelineEdgeLayout<TEdgeMeta> | null,
    screenPos: Point2D | null,
  ) => void;
  readonly onClickColumn?: (column: TimelineColumnLayout<TColumnMeta>) => void;
  readonly onHoverColumn?: (column: TimelineColumnLayout<TColumnMeta> | null) => void;
  readonly onSelectBackground?: () => void;
  readonly onFrameMetrics?: (metrics: TimelineFrameMetrics) => void;
}

// ---------------------------------------------------------------------------
// Generic ForceGraph Contracts
// ---------------------------------------------------------------------------

export interface ForceNodeInput<TNodeMeta = unknown> {
  readonly id: string;
  readonly clusterId?: string | null;
  readonly radius: number;
  readonly mass?: number;
  /** Optional strong-gravity center anchor at (0, 0) */
  readonly isCenterAnchor?: boolean;
  readonly meta: TNodeMeta;
}

export interface ForceEdgeInput<TEdgeMeta = unknown> {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  /** Positive numeric edge weight used for shortest-path tie-breaking & spring defaults */
  readonly weight: number;
  readonly restLength?: number;
  readonly stiffness?: number;
  readonly meta: TEdgeMeta;
}

export interface ForceGraphData<TNodeMeta = unknown, TEdgeMeta = unknown> {
  readonly nodes: readonly ForceNodeInput<TNodeMeta>[];
  readonly edges: readonly ForceEdgeInput<TEdgeMeta>[];
}

export type ForceEdgeLayerTier = "background" | "focus" | "path";
export type ForceNodeLayerTier = "dimmed" | "regular" | "featured" | "highlighted";

export interface ForceEdgeBadgeStyle {
  readonly text: string;
  readonly fillColor: string;
  readonly borderColor: string;
  readonly textColor: string;
  readonly leaderColor: string;
}

export interface ForceEdgeRenderStyle {
  readonly tier: ForceEdgeLayerTier;
  readonly strokeColor: string;
  readonly lineWidth: number;
  readonly underStrokeColor?: string;
  readonly underStrokeWidth?: number;
  readonly badge?: ForceEdgeBadgeStyle | null;
}

export interface ForceNodeLabelStyle {
  readonly text: string;
  readonly priority: number;
  readonly fillColor: string;
  readonly textColor: string;
  readonly borderColor?: string;
  readonly padding?: number;
  /** When true, label is kept even if colliding with edge badges */
  readonly bypassBadgeAvoidance?: boolean;
}

export interface ForceNodeRenderStyle {
  readonly tier: ForceNodeLayerTier;
  readonly radius: number;
  readonly minScreenRadius?: number;
  readonly zPriority?: number;
  readonly showSprite: boolean;
  readonly spriteImageUrl?: string | null;
  readonly spriteFallbackLabel?: string;
  readonly spriteFallbackRingColor?: string;
  readonly fillColor: string;
  readonly ringColor: string;
  readonly ringWidth: number;
  readonly whiteHaloWidth?: number;
  readonly outerHairlineColor?: string;
  readonly outerHairlineWidth?: number;
  readonly innerDotColor?: string;
  readonly innerDotRadius?: number;
  readonly dimmed?: boolean;
  readonly label?: ForceNodeLabelStyle | null;
}

export interface ForceClusterWatermarkStyle {
  readonly text: string;
  readonly color: string;
  readonly font?: string;
}

export interface ForceTheme {
  readonly canvasBg: string;
  readonly gridColor: string;
  readonly surfaceElevated: string;
  readonly surfaceMuted: string;
  readonly dimmedVeilColor: string;
  readonly nodeLabelFont?: string;
  readonly badgeFont?: string;
  readonly watermarkFont?: string;
}

export interface ForceStyleContext<TInteraction = unknown> {
  readonly interaction: TInteraction;
  readonly zoom: number;
  readonly invZoom: number;
  readonly hoveredNodeId: string | null;
  readonly hoveredEdgeId: string | null;
}

export interface ForceStyleResolver<
  TNodeMeta = unknown,
  TEdgeMeta = unknown,
  TInteraction = unknown,
> {
  readonly theme: ForceTheme;
  /** Semantic signature for Layer 1 background cache invalidation */
  getBackgroundCacheSignature(
    interaction: TInteraction,
    hoveredNodeId: string | null,
    hoveredEdgeId: string | null,
  ): string;
  resolveEdgeStyle(
    edge: ForceEdgeInput<TEdgeMeta>,
    ctx: ForceStyleContext<TInteraction>,
  ): ForceEdgeRenderStyle;
  resolveNodeStyle(
    node: ForceNodeInput<TNodeMeta>,
    ctx: ForceStyleContext<TInteraction>,
  ): ForceNodeRenderStyle;
  resolveClusterWatermark?(
    clusterId: string,
    nodeCount: number,
    ctx: ForceStyleContext<TInteraction>,
  ): ForceClusterWatermarkStyle | null;
  /** Optional focus-lock predicates */
  isNodePickable?(node: ForceNodeInput<TNodeMeta>, interaction: TInteraction): boolean;
  isEdgePickable?(edge: ForceEdgeInput<TEdgeMeta>, interaction: TInteraction): boolean;
  /** Optional pick radius override for enlarged featured nodes */
  getNodePickRadius?(node: ForceNodeInput<TNodeMeta>, invZoom: number): number;
  /** Optional priority edge IDs evaluated before regular edges during picking */
  getPriorityEdgeIds?(interaction: TInteraction): ReadonlySet<string> | null;
}

export interface ForceFrameMetrics {
  readonly totalNodes: number;
  readonly visibleNodes: number;
  readonly totalEdges: number;
  readonly visibleEdges: number;
  readonly labelsDrawn: number;
  readonly frameTimeMs: number;
  readonly optimizationEnabled: boolean;
  readonly offscreenCacheEnabled: boolean;
  readonly layer0CacheHit: boolean;
  readonly layer1CacheHit: boolean;
  readonly timestamp: number;
}

export interface ForceRendererCallbacks<TNodeMeta = unknown, TEdgeMeta = unknown> {
  readonly onCameraChange?: (state: CameraState) => void;
  readonly onSelectNode?: (node: ForceNodeInput<TNodeMeta>) => void;
  readonly onHoverNode?: (
    node: ForceNodeInput<TNodeMeta> | null,
    screenPos: Point2D | null,
  ) => void;
  readonly onSelectEdge?: (edge: ForceEdgeInput<TEdgeMeta>) => void;
  readonly onHoverEdge?: (
    edge: ForceEdgeInput<TEdgeMeta> | null,
    screenPos: Point2D | null,
  ) => void;
  readonly onSelectBackground?: () => void;
  readonly onDragNodeStart?: (nodeIndex: number, worldPos: Point2D) => void;
  readonly onDragNodeMove?: (nodeIndex: number, worldPos: Point2D) => void;
  readonly onDragNodeEnd?: (nodeIndex: number) => void;
  readonly onFrameMetrics?: (metrics: ForceFrameMetrics) => void;
}
