import {
  Camera2D,
  type CameraState,
  evaluateCubicBezier,
  evaluateCubicBezierTangent,
  hitTestEdge,
  type LabelCandidate,
  type PlacedLabel,
  type Point2D,
  type Rect2D,
  resolveLabelPlacements,
  type WorldBounds,
} from "@pel/graph-engine";
import { formatFeeCnyWan, formatSeasonLabel, PEL_TOKENS } from "@pel/shared";
import {
  type ClubFocusDirection,
  getPelEdgeHitPriority,
  isEdgeEligibleForPelFocusLock,
  LANE_HEADER_WIDTH,
  RULER_HEIGHT,
  type TimelineLayoutResult,
  type TimelineSeasonLayout,
  type TimelineTransferEdgeLayout,
} from "./layout";

export type LodLevel = 0 | 1 | 2;

export const LOD_MACRO_MAX_ZOOM = 0.55;
export const LOD_STANDARD_MAX_ZOOM = 1.15;
/** Keeps canvas edge labels cleanly below the top ruler + floating mode switcher bar */
export const DEFAULT_TOP_LABEL_SAFE_INSET = RULER_HEIGHT + 46;

export function resolveLodLevel(zoom: number): LodLevel {
  if (zoom < LOD_MACRO_MAX_ZOOM) {
    return 0;
  }
  if (zoom < LOD_STANDARD_MAX_ZOOM) {
    return 1;
  }
  return 2;
}

export function formatCanvasFee(feeCny: number | null | undefined): string | null {
  return formatFeeCnyWan(feeCny);
}

export interface FrameMetrics {
  totalEdges: number;
  visibleEdges: number;
  culledRatio: number;
  labelsDrawn: number;
  frameTimeMs: number;
  lodLevel: LodLevel;
  optimizationEnabled: boolean;
  timestamp: number;
}

export interface TimelineHighlightState {
  focusedPlayerId: string | null;
  focusedFranchiseId: string | null;
  clubFocusDirection?: ClubFocusDirection;
  selectedTransferId: number | null;
  hoveredTransferId: number | null;
  hoveredSeasonCode?: string | null;
  selectedSeasonCodes?: readonly string[];
}

export interface TimelineRendererOptions {
  canvas: HTMLCanvasElement;
  enableOptimization?: boolean;
  onCameraChange?: (state: CameraState) => void;
  onSelectTransfer?: (edge: TimelineTransferEdgeLayout) => void;
  onHoverTransfer?: (edge: TimelineTransferEdgeLayout | null, screenPos: Point2D | null) => void;
  onClickSeason?: (seasonCode: string) => void;
  onSelectBackground?: () => void;
  onFrameMetrics?: (metrics: FrameMetrics) => void;
}

export interface CanvasEdgeLabelMeta {
  edge: TimelineTransferEdgeLayout;
  text: string;
  isTopBid: boolean;
  isActive: boolean;
  isSelected: boolean;
  isSecondaryCareer: boolean;
}

/**
 * Minimal subset of CanvasRenderingContext2D required by the pure rendering pipeline,
 * enabling both live browser Canvas2D rendering and headless Node.js benchmark verification.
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

export interface PureRenderFrameInput {
  ctx: Canvas2DContextLike;
  layout: TimelineLayoutResult | null;
  camera: Camera2D;
  highlight: TimelineHighlightState;
  viewportWidth: number;
  viewportHeight: number;
  dpr: number;
  enableOptimization: boolean;
  topSafeInset?: number;
}

const DRAG_CLICK_THRESHOLD_PX = 5;
const BASE_HIT_TOLERANCE_PX = 6;
const NODE_HIT_TOLERANCE_PX = 9;
const LABEL_FONT =
  '600 10.5px "Inter", "JetBrains Mono", "PingFang SC", "Microsoft YaHei", ui-sans-serif, system-ui, sans-serif';
const RULER_FONT =
  '600 11px "JetBrains Mono", "Cascadia Mono", ui-monospace, SFMono-Regular, monospace';

function estimateLabelWidth(text: string, ctx?: Canvas2DContextLike): number {
  if (ctx) {
    return Math.ceil(ctx.measureText(text).width) + 12;
  }
  // Fast deterministic CJK-aware fallback width estimator for headless runs
  let units = 0;
  for (let i = 0; i < text.length; i += 1) {
    units += text.charCodeAt(i) > 0xff ? 1.7 : 0.95;
  }
  return Math.ceil(units * 6.5) + 12;
}

function buildEdgeLabelText(
  edge: TimelineTransferEdgeLayout,
  options?: { playerFocusMode?: boolean },
): string {
  const fee = formatCanvasFee(edge.transfer.feeCny);
  const sourceSuffix = edge.transfer.feeSource === "community_reported" ? " 媒报" : "";

  if (options?.playerFocusMode) {
    const seasonLabel = formatSeasonLabel(edge.transfer.seasonCode);
    if (fee) {
      return `${seasonLabel} · ${fee}${sourceSuffix}`;
    }
    return edge.transfer.isTopBid ? `${seasonLabel} · 标王` : seasonLabel;
  }

  const handle = edge.player?.currentHandle ?? edge.transfer.playerId;
  if (!fee) {
    return edge.transfer.isTopBid ? `${handle} · 标王` : handle;
  }
  return `${handle} ${fee}${sourceSuffix}`;
}

function isEdgeInClubFocus(
  edge: TimelineTransferEdgeLayout,
  franchiseId: string,
  direction: ClubFocusDirection,
): boolean {
  if (direction === "in") {
    return edge.toFranchiseId === franchiseId;
  }
  if (direction === "out") {
    return edge.fromFranchiseId === franchiseId;
  }
  return edge.fromFranchiseId === franchiseId || edge.toFranchiseId === franchiseId;
}

function isEdgeFocusedOrHovered(
  edge: TimelineTransferEdgeLayout,
  highlight: TimelineHighlightState,
  hoveredPlayerId: string | null,
): boolean {
  if (highlight.focusedPlayerId !== null) {
    return (
      edge.transfer.playerId === highlight.focusedPlayerId ||
      (highlight.selectedTransferId !== null && edge.transfer.id === highlight.selectedTransferId)
    );
  }
  if (highlight.focusedFranchiseId !== null) {
    return isEdgeInClubFocus(
      edge,
      highlight.focusedFranchiseId,
      highlight.clubFocusDirection ?? "all",
    );
  }
  if (highlight.selectedTransferId !== null && edge.transfer.id === highlight.selectedTransferId) {
    return true;
  }
  if (highlight.hoveredTransferId !== null && edge.transfer.id === highlight.hoveredTransferId) {
    return true;
  }
  if (hoveredPlayerId !== null && edge.transfer.playerId === hoveredPlayerId) {
    return true;
  }
  return false;
}

/**
 * Collects the edges to render for the current frame, using Quadtree viewport culling
 * when `enableOptimization` is true, or returning the full edge list in Baseline mode.
 */
export function collectVisibleEdges(
  layout: TimelineLayoutResult,
  camera: Camera2D,
  viewportWidth: number,
  viewportHeight: number,
  enableOptimization: boolean,
): readonly TimelineTransferEdgeLayout[] {
  if (!enableOptimization) {
    return layout.edges;
  }
  const cam = camera.getState();
  const paddingWorld = 48 / Math.max(0.25, cam.zoom);
  const visibleWorld = camera.getVisibleWorldBounds(viewportWidth, viewportHeight, paddingWorld);
  return layout.edgeQuadtree.query(visibleWorld);
}

/**
 * Generates prioritized screen-space label candidates according to active LOD tier
 * and resolves zero-overlap placements via Quadtree collision avoidance.
 */
export function buildAndResolveEdgeLabels(
  visibleEdges: readonly TimelineTransferEdgeLayout[],
  cam: CameraState,
  lodLevel: LodLevel,
  highlight: TimelineHighlightState,
  hoveredPlayerId: string | null,
  viewportWidth: number,
  viewportHeight: number,
  ctx?: Canvas2DContextLike,
  topSafeInset = DEFAULT_TOP_LABEL_SAFE_INSET,
): PlacedLabel<CanvasEdgeLabelMeta>[] {
  const candidates: LabelCandidate<CanvasEdgeLabelMeta>[] = [];
  const labelHeight = 18;

  if (ctx) {
    ctx.font = LABEL_FONT;
  }

  const minSafeY = Math.max(RULER_HEIGHT + 6, topSafeInset);
  const viewportBounds: Rect2D = {
    minX: LANE_HEADER_WIDTH + 6,
    minY: minSafeY,
    maxX: Math.max(LANE_HEADER_WIDTH + 24, viewportWidth - 8),
    maxY: Math.max(minSafeY + 24, viewportHeight - 58),
  };

  const hasFocus =
    highlight.focusedPlayerId !== null ||
    highlight.focusedFranchiseId !== null ||
    highlight.selectedTransferId !== null;
  const hasSelectedPlayerTransfer =
    highlight.focusedPlayerId !== null && highlight.selectedTransferId !== null;

  for (let i = 0; i < visibleEdges.length; i += 1) {
    const edge = visibleEdges[i];
    if (!edge) {
      continue;
    }

    const isSelected = highlight.selectedTransferId === edge.transfer.id;
    const isFocusedPlayer =
      highlight.focusedPlayerId !== null && edge.transfer.playerId === highlight.focusedPlayerId;
    const isSecondaryCareer = hasSelectedPlayerTransfer && isFocusedPlayer && !isSelected;
    const isInFocusedClub =
      highlight.focusedFranchiseId !== null &&
      isEdgeInClubFocus(edge, highlight.focusedFranchiseId, highlight.clubFocusDirection ?? "all");
    const isHovered =
      highlight.hoveredTransferId === edge.transfer.id &&
      (!hasFocus || isFocusedPlayer || isInFocusedClub);
    const isHoveredPlayer =
      !hasFocus && hoveredPlayerId !== null && edge.transfer.playerId === hoveredPlayerId;
    const isActive = isSelected || isHovered || isFocusedPlayer || isHoveredPlayer;
    const isTopBid = edge.transfer.isTopBid;

    // When a player or club is actively focused, suppress all non-active marquee/background labels
    // so floating top-bid callouts never clutter the focused trajectory or club swimlane.
    if (hasFocus) {
      if (!isActive) {
        continue;
      }
    } else if (lodLevel === 0 || lodLevel === 1) {
      // Unfocused Macro / Standard: keep top-bid marquee fee labels & hovered player trajectory labels
      if (!isActive && !isTopBid) {
        continue;
      }
    }
    // Unfocused LOD 2 (Detail): allow all visible transfers into priority-ordered collision resolution

    const midWorld = evaluateCubicBezier(edge.curve, 0.5);
    const anchorX = midWorld.x * cam.zoom + cam.x;
    const anchorY = midWorld.y * cam.zoom + cam.y;

    if (
      anchorX < viewportBounds.minX - 60 ||
      anchorX > viewportBounds.maxX + 60 ||
      anchorY < viewportBounds.minY - 30 ||
      anchorY > viewportBounds.maxY + 30
    ) {
      continue;
    }

    const baseText = buildEdgeLabelText(edge, { playerFocusMode: isFocusedPlayer });
    const text = isSelected ? `▸ ${baseText}` : baseText;
    const width = estimateLabelWidth(text, ctx);

    // Deterministic priority: Selected > Hovered > Focused Player > Secondary Career > Top-Bid > Fee > Standard
    let priority = 100 + edge.seasonIndex * 4;
    if (isSelected) {
      priority = 1100;
    } else if (isHovered) {
      priority = 1000;
    } else if (isSecondaryCareer) {
      priority = 780 + edge.seasonIndex * 3;
    } else if (isFocusedPlayer || isHoveredPlayer) {
      priority = 820 + edge.seasonIndex * 3;
    } else if (isTopBid) {
      const feeBonus = edge.transfer.feeCny ? Math.min(80, edge.transfer.feeCny / 200_000) : 0;
      priority = 620 + feeBonus + edge.seasonIndex * 2;
    } else if (edge.transfer.feeCny && edge.transfer.feeCny > 0) {
      priority = 380 + edge.seasonIndex * 4;
    }

    candidates.push({
      id: `edge-${edge.transfer.id}`,
      anchorX,
      anchorY,
      width,
      height: labelHeight,
      priority,
      padding: lodLevel === 0 ? 6 : 4,
      meta: {
        edge,
        text,
        isTopBid,
        isActive,
        isSelected,
        isSecondaryCareer,
      },
    });
  }

  return resolveLabelPlacements(candidates, viewportBounds).placed;
}

function drawDirectionArrowhead(
  ctx: Canvas2DContextLike,
  edge: TimelineTransferEdgeLayout,
  color: string,
  invZoom: number,
  emphasized: boolean,
): void {
  const t = edge.isSingleEnded ? 0.58 : 0.54;
  const pt = evaluateCubicBezier(edge.curve, t);
  const tan = evaluateCubicBezierTangent(edge.curve, t);
  const mag = Math.hypot(tan.x, tan.y);
  if (mag < 1e-4) {
    return;
  }

  const ux = tan.x / mag;
  const uy = tan.y / mag;
  const px = -uy;
  const py = ux;

  const arrowLen = (emphasized ? 7.5 : 5.8) * invZoom;
  const arrowHalfW = (emphasized ? 3.8 : 2.9) * invZoom;

  const tipX = pt.x + ux * (arrowLen * 0.5);
  const tipY = pt.y + uy * (arrowLen * 0.5);
  const baseX = tipX - ux * arrowLen;
  const baseY = tipY - uy * arrowLen;

  ctx.beginPath();
  ctx.moveTo(tipX, tipY);
  ctx.lineTo(baseX + px * arrowHalfW, baseY + py * arrowHalfW);
  ctx.lineTo(baseX - px * arrowHalfW, baseY - py * arrowHalfW);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function strokeBezierEdge(
  ctx: Canvas2DContextLike,
  edge: TimelineTransferEdgeLayout,
  color: string,
  lineWidth: number,
  drawDots: boolean,
  drawArrow: boolean,
  invZoom: number,
  emphasized: boolean,
  lineDash?: number[],
  selectedStyle = false,
): void {
  const { x0, y0, cx1, cy1, cx2, cy2, x1, y1 } = edge.curve;

  // Sharp solid white cutout backing for the single selected transfer (schematic contrast, no blur/glow)
  if (selectedStyle) {
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.bezierCurveTo(cx1, cy1, cx2, cy2, x1, y1);
    ctx.strokeStyle = PEL_TOKENS.color.surfaceElevated;
    ctx.lineWidth = lineWidth + 3.2 * invZoom;
    ctx.stroke();
  }

  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.bezierCurveTo(cx1, cy1, cx2, cy2, x1, y1);
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  if (lineDash && lineDash.length > 0) {
    ctx.setLineDash(lineDash);
  }
  ctx.stroke();
  if (lineDash && lineDash.length > 0) {
    ctx.setLineDash([]);
  }

  if (drawArrow) {
    drawDirectionArrowhead(ctx, edge, color, invZoom, emphasized || selectedStyle);
  }

  if (!drawDots) {
    return;
  }

  const radius =
    (selectedStyle
      ? PEL_TOKENS.geometry.nodeRadiusActive * 0.96
      : emphasized
        ? PEL_TOKENS.geometry.nodeRadiusActive * 0.72
        : PEL_TOKENS.geometry.nodeRadius * 0.58) * invZoom;

  // Departure anchor: hollow ring (double high-contrast ring when selected)
  if (edge.fromFranchiseId !== null) {
    if (selectedStyle) {
      ctx.beginPath();
      ctx.arc(x0, y0, radius + 2.4 * invZoom, 0, Math.PI * 2);
      ctx.fillStyle = PEL_TOKENS.color.surfaceElevated;
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(x0, y0, radius, 0, Math.PI * 2);
    ctx.fillStyle = PEL_TOKENS.color.surfaceElevated;
    ctx.fill();
    ctx.lineWidth = Math.max(1.1 * invZoom, lineWidth * 0.72);
    ctx.strokeStyle = color;
    ctx.stroke();
  }

  // Arrival anchor: solid dot (crisp white outer collar + primary dot when selected)
  if (edge.toFranchiseId !== null) {
    if (selectedStyle) {
      ctx.beginPath();
      ctx.arc(x1, y1, radius + 2.4 * invZoom, 0, Math.PI * 2);
      ctx.fillStyle = PEL_TOKENS.color.surfaceElevated;
      ctx.fill();
      ctx.lineWidth = 1.4 * invZoom;
      ctx.strokeStyle = color;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(x1, y1, radius, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }
}

function drawPlayerStintLinks(
  ctx: Canvas2DContextLike,
  layout: TimelineLayoutResult,
  playerId: string,
  invZoom: number,
  muted = false,
): void {
  const playerEdges = layout.edges
    .filter((e) => e.transfer.playerId === playerId)
    .sort((a, b) => {
      const cmp = a.transfer.transferDate.localeCompare(b.transfer.transferDate);
      return cmp !== 0 ? cmp : a.transfer.id - b.transfer.id;
    });

  if (playerEdges.length < 2) {
    return;
  }

  ctx.save();
  ctx.strokeStyle = muted ? PEL_TOKENS.color.borderDefault : PEL_TOKENS.color.inkSecondary;
  ctx.lineWidth = (muted ? 1.2 : 1.5) * invZoom;
  ctx.setLineDash([5 * invZoom, 4 * invZoom]);

  for (let i = 0; i < playerEdges.length - 1; i += 1) {
    const curr = playerEdges[i];
    const next = playerEdges[i + 1];
    if (!curr || !next) {
      continue;
    }
    if (curr.toFranchiseId && curr.toFranchiseId === next.fromFranchiseId) {
      ctx.beginPath();
      ctx.moveTo(curr.curve.x1, curr.curve.y1);
      ctx.lineTo(next.curve.x0, next.curve.y0);
      ctx.stroke();
    }
  }

  ctx.restore();
}

function drawPlacedLabels(
  ctx: Canvas2DContextLike,
  placed: readonly PlacedLabel<CanvasEdgeLabelMeta>[],
): void {
  if (placed.length === 0) {
    return;
  }

  ctx.save();
  ctx.font = LABEL_FONT;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineWidth = 1;

  for (let i = 0; i < placed.length; i += 1) {
    const label = placed[i];
    if (!label) {
      continue;
    }

    const { x, y, width, height, meta } = label;
    const rx = Math.round(x) + 0.5;
    const ry = Math.round(y) + 0.5;
    const rw = Math.round(width);
    const rh = Math.round(height);

    if (meta.isSelected) {
      ctx.fillStyle = meta.isTopBid ? PEL_TOKENS.color.accentMarquee : PEL_TOKENS.color.inkPrimary;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeStyle = PEL_TOKENS.color.surfaceElevated;
      ctx.strokeRect(rx - 0.5, ry - 0.5, rw + 1, rh + 1);
      ctx.fillStyle = PEL_TOKENS.color.surfaceElevated;
    } else if (meta.isSecondaryCareer) {
      ctx.fillStyle = PEL_TOKENS.color.surfaceElevated;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeStyle = meta.isTopBid ? "rgba(255, 69, 26, 0.45)" : PEL_TOKENS.color.borderDefault;
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.fillStyle = PEL_TOKENS.color.inkMuted;
    } else if (meta.isActive && meta.isTopBid) {
      ctx.fillStyle = PEL_TOKENS.color.accentMarquee;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.fillStyle = PEL_TOKENS.color.surfaceElevated;
    } else if (meta.isActive) {
      ctx.fillStyle = PEL_TOKENS.color.inkPrimary;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.fillStyle = PEL_TOKENS.color.surfaceElevated;
    } else if (meta.isTopBid) {
      ctx.fillStyle = PEL_TOKENS.color.surfaceElevated;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeStyle = PEL_TOKENS.color.accentMarquee;
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.fillStyle = PEL_TOKENS.color.accentMarquee;
    } else {
      ctx.fillStyle = PEL_TOKENS.color.surfaceElevated;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeStyle = PEL_TOKENS.color.borderDefault;
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.fillStyle = PEL_TOKENS.color.inkPrimary;
    }

    ctx.fillText(meta.text, rx + rw * 0.5, ry + rh * 0.5 + 0.5);
  }

  ctx.restore();
}

/**
 * Pure single-frame render pipeline shared by TimelineCanvasRenderer and headless benchmarks.
 */
export function renderTimelineFrame(input: PureRenderFrameInput): FrameMetrics {
  const start = performance.now();
  const { ctx, layout, camera, highlight, viewportWidth, viewportHeight, dpr, enableOptimization } =
    input;
  const cam = camera.getState();
  const lodLevel: LodLevel = enableOptimization ? resolveLodLevel(cam.zoom) : 2;

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // 1. Light cool-gray arena canvas background (#F2F3F5)
  ctx.fillStyle = PEL_TOKENS.color.canvasBg;
  ctx.fillRect(0, 0, viewportWidth, viewportHeight);

  let totalEdges = 0;
  let visibleEdgeCount = 0;
  let labelsDrawn = 0;

  if (layout) {
    totalEdges = layout.edges.length;

    // Resolve hovered player ID for full-career hover highlighting (only when unfocused)
    const hasFocus =
      highlight.focusedPlayerId !== null ||
      highlight.focusedFranchiseId !== null ||
      highlight.selectedTransferId !== null;
    let hoveredPlayerId: string | null = null;
    if (!hasFocus && highlight.hoveredTransferId !== null) {
      const hoveredEdge = layout.edges.find((e) => e.transfer.id === highlight.hoveredTransferId);
      hoveredPlayerId = hoveredEdge?.transfer.playerId ?? null;
    }
    const hasVisualHighlight = hasFocus || hoveredPlayerId !== null;

    // Clip main graph viewport below top ruler
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, RULER_HEIGHT, viewportWidth, Math.max(0, viewportHeight - RULER_HEIGHT));
    ctx.clip();

    // 1b. Subtle cool-gray vertical highlight band when hovering a season column in the top ruler
    if (highlight.hoveredSeasonCode) {
      const hoveredSeason = layout.seasonByCode.get(highlight.hoveredSeasonCode);
      if (hoveredSeason) {
        const colLeft = Math.max(LANE_HEADER_WIDTH, hoveredSeason.columnStartX * cam.zoom + cam.x);
        const colRight = Math.min(viewportWidth, hoveredSeason.columnEndX * cam.zoom + cam.x);
        if (colRight > colLeft) {
          ctx.fillStyle = "rgba(214, 218, 224, 0.34)";
          ctx.fillRect(colLeft, RULER_HEIGHT, colRight - colLeft, viewportHeight - RULER_HEIGHT);
        }
      }
    }

    // 2. Horizontal swimlane baselines (only those intersecting viewport Y when optimized)
    ctx.lineWidth = 1;
    for (let i = 0; i < layout.lanes.length; i += 1) {
      const lane = layout.lanes[i];
      if (!lane) {
        continue;
      }
      const screenY = lane.centerY * cam.zoom + cam.y;
      if (enableOptimization && (screenY < RULER_HEIGHT - 16 || screenY > viewportHeight + 16)) {
        continue;
      }
      const isFocusedFranchise = highlight.focusedFranchiseId === lane.franchiseId;

      ctx.beginPath();
      ctx.strokeStyle = isFocusedFranchise
        ? PEL_TOKENS.color.borderDefault
        : hasFocus
          ? PEL_TOKENS.color.edgeMuted
          : PEL_TOKENS.color.canvasGrid;
      const alignedY = Math.round(screenY) + 0.5;
      ctx.moveTo(LANE_HEADER_WIDTH, alignedY);
      ctx.lineTo(viewportWidth, alignedY);
      ctx.stroke();
    }

    // 3. Vertical season grid lines
    ctx.save();
    ctx.strokeStyle = PEL_TOKENS.color.canvasGrid;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    for (let i = 0; i < layout.seasons.length; i += 1) {
      const season = layout.seasons[i];
      if (!season) {
        continue;
      }
      const screenX = Math.round(season.x * cam.zoom + cam.x) + 0.5;
      if (screenX < LANE_HEADER_WIDTH - 4 || screenX > viewportWidth + 4) {
        continue;
      }
      ctx.beginPath();
      ctx.moveTo(screenX, RULER_HEIGHT);
      ctx.lineTo(screenX, viewportHeight);
      ctx.stroke();
    }
    ctx.restore();

    // 4. Viewport Culling (Quadtree when enabled, full scan when Baseline)
    const visibleEdges = collectVisibleEdges(
      layout,
      camera,
      viewportWidth,
      viewportHeight,
      enableOptimization,
    );
    visibleEdgeCount = visibleEdges.length;

    const backgroundEdges: TimelineTransferEdgeLayout[] = [];
    const marqueeEdges: TimelineTransferEdgeLayout[] = [];
    const activeEdges: TimelineTransferEdgeLayout[] = [];

    for (let i = 0; i < visibleEdges.length; i += 1) {
      const edge = visibleEdges[i];
      if (!edge) {
        continue;
      }
      if (isEdgeFocusedOrHovered(edge, highlight, hoveredPlayerId)) {
        activeEdges.push(edge);
      } else if (edge.transfer.isTopBid && !hasFocus) {
        marqueeEdges.push(edge);
      } else {
        backgroundEdges.push(edge);
      }
    }

    // 5. Render transfer curves in world space according to active LOD
    ctx.save();
    ctx.translate(cam.x, cam.y);
    ctx.scale(cam.zoom, cam.zoom);
    ctx.lineCap = "round";

    const invZoom = 1 / Math.max(0.45, cam.zoom);
    const drawNormalDots = !enableOptimization || (lodLevel >= 1 && !hasVisualHighlight);
    const drawMarqueeDots = !enableOptimization || lodLevel >= 1;
    const drawNormalArrows = lodLevel === 2 && !hasVisualHighlight;
    const drawActiveArrows = lodLevel >= 1;

    // Pass 1: Quiet background edges
    for (let i = 0; i < backgroundEdges.length; i += 1) {
      const edge = backgroundEdges[i];
      if (!edge) {
        continue;
      }
      const strokeColor = hasVisualHighlight
        ? PEL_TOKENS.color.edgeMuted
        : PEL_TOKENS.color.edgeDefault;
      const lodWidthFactor = lodLevel === 0 ? 0.78 : edge.isSingleEnded ? 0.85 : 1;
      const lineWidth = PEL_TOKENS.geometry.edgeWidthDefault * lodWidthFactor * invZoom;
      strokeBezierEdge(
        ctx,
        edge,
        strokeColor,
        lineWidth,
        drawNormalDots,
        drawNormalArrows,
        invZoom,
        false,
      );
    }

    // Pass 2: Unfocused top-bid marquee edges
    for (let i = 0; i < marqueeEdges.length; i += 1) {
      const edge = marqueeEdges[i];
      if (!edge) {
        continue;
      }
      const lineWidth =
        (lodLevel === 0
          ? PEL_TOKENS.geometry.edgeWidthTopBid * 0.9
          : PEL_TOKENS.geometry.edgeWidthTopBid) * invZoom;
      strokeBezierEdge(
        ctx,
        edge,
        PEL_TOKENS.color.accentMarquee,
        lineWidth,
        drawMarqueeDots,
        lodLevel === 2,
        invZoom,
        true,
      );
    }

    // Pass 3: Career continuity rails for focused or hovered player
    const hasSelectedPlayerTransfer =
      highlight.focusedPlayerId !== null && highlight.selectedTransferId !== null;
    const activeTrailPlayerId = highlight.focusedPlayerId ?? hoveredPlayerId;
    if (activeTrailPlayerId) {
      drawPlayerStintLinks(ctx, layout, activeTrailPlayerId, invZoom, hasSelectedPlayerTransfer);
    }

    // Pass 4: Active / focused / hovered edges on top (with selected transfer always drawn topmost)
    const isClubFocusMode =
      highlight.focusedFranchiseId !== null && highlight.focusedPlayerId === null;
    let selectedActiveEdge: TimelineTransferEdgeLayout | null = null;

    for (let i = 0; i < activeEdges.length; i += 1) {
      const edge = activeEdges[i];
      if (!edge) {
        continue;
      }
      if (highlight.selectedTransferId === edge.transfer.id) {
        selectedActiveEdge = edge;
        continue;
      }
      const isHovered = highlight.hoveredTransferId === edge.transfer.id;
      const isSecondaryCareerEdge =
        hasSelectedPlayerTransfer && edge.transfer.playerId === highlight.focusedPlayerId;
      const isClubOutgoingOnly =
        isClubFocusMode &&
        edge.fromFranchiseId === highlight.focusedFranchiseId &&
        edge.toFranchiseId !== highlight.focusedFranchiseId;
      const color = isSecondaryCareerEdge
        ? edge.transfer.isTopBid
          ? "rgba(255, 69, 26, 0.30)"
          : isHovered
            ? PEL_TOKENS.color.inkMuted
            : PEL_TOKENS.color.inkSubtle
        : edge.transfer.isTopBid
          ? PEL_TOKENS.color.accentMarquee
          : isClubOutgoingOnly
            ? PEL_TOKENS.color.inkMuted
            : PEL_TOKENS.color.edgeActive;
      const lineDash = isClubOutgoingOnly ? [6 * invZoom, 4 * invZoom] : undefined;
      const baseWidth = isSecondaryCareerEdge
        ? isHovered
          ? 2.1
          : 1.45
        : isHovered
          ? PEL_TOKENS.geometry.edgeWidthActive + 0.55
          : edge.transfer.isTopBid
            ? PEL_TOKENS.geometry.edgeWidthActive + 0.25
            : isClubOutgoingOnly
              ? PEL_TOKENS.geometry.edgeWidthActive - 0.15
              : PEL_TOKENS.geometry.edgeWidthActive;
      strokeBezierEdge(
        ctx,
        edge,
        color,
        baseWidth * invZoom,
        true,
        drawActiveArrows,
        invZoom,
        !isSecondaryCareerEdge,
        lineDash,
        false,
      );
    }

    if (selectedActiveEdge) {
      const selectedColor = selectedActiveEdge.transfer.isTopBid
        ? PEL_TOKENS.color.accentMarquee
        : PEL_TOKENS.color.inkPrimary;
      const selectedWidth = (PEL_TOKENS.geometry.edgeWidthActive + 1.45) * invZoom;
      strokeBezierEdge(
        ctx,
        selectedActiveEdge,
        selectedColor,
        selectedWidth,
        true,
        true,
        invZoom,
        true,
        undefined,
        true,
      );
    }

    ctx.restore();

    // 6. Screen-space labels (Quadtree collision avoidance when optimized, naive unculled labels in Baseline)
    if (enableOptimization) {
      const placedLabels = buildAndResolveEdgeLabels(
        visibleEdges,
        cam,
        lodLevel,
        highlight,
        hoveredPlayerId,
        viewportWidth,
        viewportHeight,
        ctx,
        input.topSafeInset ?? DEFAULT_TOP_LABEL_SAFE_INSET,
      );
      drawPlacedLabels(ctx, placedLabels);
      labelsDrawn = placedLabels.length;
    } else {
      // Baseline mode: draw all edge labels naively without Quadtree culling or collision avoidance
      ctx.save();
      ctx.font = LABEL_FONT;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = PEL_TOKENS.color.inkPrimary;
      for (let i = 0; i < visibleEdges.length; i += 1) {
        const edge = visibleEdges[i];
        if (!edge) {
          continue;
        }
        const mid = evaluateCubicBezier(edge.curve, 0.5);
        const sx = mid.x * cam.zoom + cam.x;
        const sy = mid.y * cam.zoom + cam.y;
        const text = buildEdgeLabelText(edge);
        ctx.fillText(text, sx, sy);
        labelsDrawn += 1;
      }
      ctx.restore();
    }

    ctx.restore();

    // 7. Sticky top season ruler synced with camera.x & zoom
    ctx.fillStyle = PEL_TOKENS.color.canvasBg;
    ctx.fillRect(0, 0, viewportWidth, RULER_HEIGHT);

    ctx.beginPath();
    ctx.strokeStyle = PEL_TOKENS.color.borderSubtle;
    ctx.lineWidth = 1;
    ctx.moveTo(0, RULER_HEIGHT - 0.5);
    ctx.lineTo(viewportWidth, RULER_HEIGHT - 0.5);
    ctx.stroke();

    ctx.font = RULER_FONT;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    const selectedSeasonSet = new Set(highlight.selectedSeasonCodes ?? []);
    let lastLabelRight = LANE_HEADER_WIDTH - 8;
    for (let i = 0; i < layout.seasons.length; i += 1) {
      const season = layout.seasons[i];
      if (!season) {
        continue;
      }
      const screenX = season.x * cam.zoom + cam.x;
      if (screenX < LANE_HEADER_WIDTH + 12 || screenX > viewportWidth - 16) {
        continue;
      }

      const isHoveredSeason = highlight.hoveredSeasonCode === season.code;
      const isSelectedSeason = selectedSeasonSet.has(season.code);

      if (isHoveredSeason) {
        const colLeft = Math.max(LANE_HEADER_WIDTH, season.columnStartX * cam.zoom + cam.x);
        const colRight = Math.min(viewportWidth, season.columnEndX * cam.zoom + cam.x);
        if (colRight > colLeft) {
          ctx.fillStyle = PEL_TOKENS.color.surfaceMuted;
          ctx.fillRect(colLeft, 0, colRight - colLeft, RULER_HEIGHT - 1);
        }
      }

      if (isSelectedSeason) {
        const colLeft = Math.max(LANE_HEADER_WIDTH, season.columnStartX * cam.zoom + cam.x);
        const colRight = Math.min(viewportWidth, season.columnEndX * cam.zoom + cam.x);
        if (colRight > colLeft) {
          ctx.fillStyle = PEL_TOKENS.color.inkPrimary;
          ctx.fillRect(colLeft, RULER_HEIGHT - 2.5, colRight - colLeft, 2.5);
        }
      }

      ctx.beginPath();
      ctx.strokeStyle =
        isHoveredSeason || isSelectedSeason
          ? PEL_TOKENS.color.inkPrimary
          : PEL_TOKENS.color.borderDefault;
      ctx.lineWidth = 1;
      const alignedX = Math.round(screenX) + 0.5;
      ctx.moveTo(alignedX, RULER_HEIGHT - 7);
      ctx.lineTo(alignedX, RULER_HEIGHT);
      ctx.stroke();

      const labelWidth = ctx.measureText(season.label).width;
      const labelLeft = screenX - labelWidth / 2;
      if (labelLeft > lastLabelRight + 10 || isHoveredSeason || isSelectedSeason) {
        ctx.fillStyle =
          isHoveredSeason || isSelectedSeason
            ? PEL_TOKENS.color.inkPrimary
            : PEL_TOKENS.color.inkSecondary;
        ctx.fillText(season.label, screenX, RULER_HEIGHT - 18);
        lastLabelRight = Math.max(lastLabelRight, screenX + labelWidth / 2);
      }
    }

    ctx.fillStyle = PEL_TOKENS.color.canvasBg;
    ctx.fillRect(0, 0, LANE_HEADER_WIDTH, RULER_HEIGHT - 1);
    ctx.fillStyle = PEL_TOKENS.color.inkMuted;
    ctx.textAlign = "left";
    ctx.fillText("CLUB FRANCHISE", 14, RULER_HEIGHT - 18);
  }

  ctx.restore();

  const elapsed = performance.now() - start;
  const culledRatio =
    totalEdges > 0 ? Math.max(0, (totalEdges - visibleEdgeCount) / totalEdges) : 0;

  return {
    totalEdges,
    visibleEdges: visibleEdgeCount,
    culledRatio,
    labelsDrawn,
    frameTimeMs: elapsed,
    lodLevel,
    optimizationEnabled: enableOptimization,
    timestamp: performance.now(),
  };
}

/**
 * High-performance Canvas2D renderer for the PEL Transfer Lineage Timeline.
 * Integrates Quadtree viewport culling, 3-tier LOD, Quadtree label collision avoidance,
 * RAF-throttled pixel-accurate Bezier hit-testing, and smooth easeOutCubic camera flights.
 */
export class TimelineCanvasRenderer {
  public readonly camera: Camera2D;

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly onCameraChange?: (state: CameraState) => void;
  private readonly onSelectTransfer?: (edge: TimelineTransferEdgeLayout) => void;
  private readonly onHoverTransfer?: (
    edge: TimelineTransferEdgeLayout | null,
    screenPos: Point2D | null,
  ) => void;
  private readonly onClickSeason?: (seasonCode: string) => void;
  private readonly onSelectBackground?: () => void;
  private readonly onFrameMetrics?: (metrics: FrameMetrics) => void;

  private enableOptimization: boolean;
  private layout: TimelineLayoutResult | null = null;
  private highlight: TimelineHighlightState = {
    focusedPlayerId: null,
    focusedFranchiseId: null,
    clubFocusDirection: "all",
    selectedTransferId: null,
    hoveredTransferId: null,
    hoveredSeasonCode: null,
    selectedSeasonCodes: [],
  };

  private viewportWidth = 1;
  private viewportHeight = 1;
  private dpr = 1;
  private rafId: number | null = null;
  private hoverRafId: number | null = null;
  private pendingHoverPos: Point2D | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private lastMetrics: FrameMetrics = {
    totalEdges: 0,
    visibleEdges: 0,
    culledRatio: 0,
    labelsDrawn: 0,
    frameTimeMs: 0,
    lodLevel: 1,
    optimizationEnabled: true,
    timestamp: 0,
  };

  // Pointer drag state
  private isPointerDown = false;
  private activePointerId: number | null = null;
  private pointerStartX = 0;
  private pointerStartY = 0;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private didDrag = false;

  constructor(options: TimelineRendererOptions) {
    const ctx = options.canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Failed to acquire 2D rendering context for TimelineCanvasRenderer");
    }

    this.canvas = options.canvas;
    this.ctx = ctx;
    this.enableOptimization = options.enableOptimization ?? true;
    this.onCameraChange = options.onCameraChange;
    this.onSelectTransfer = options.onSelectTransfer;
    this.onHoverTransfer = options.onHoverTransfer;
    this.onClickSeason = options.onClickSeason;
    this.onSelectBackground = options.onSelectBackground;
    this.onFrameMetrics = options.onFrameMetrics;
    this.camera = new Camera2D({ minZoom: 0.35, maxZoom: 3.5 });

    this.syncCanvasSize();
    this.bindEvents();
  }

  public getLastFrameMetrics(): FrameMetrics {
    return this.lastMetrics;
  }

  public getViewportSize(): { width: number; height: number } {
    return { width: this.viewportWidth, height: this.viewportHeight };
  }

  public isOptimizationEnabled(): boolean {
    return this.enableOptimization;
  }

  public setEnableOptimization(enabled: boolean): void {
    if (this.enableOptimization === enabled) {
      return;
    }
    this.enableOptimization = enabled;
    this.requestRender();
  }

  public setLayout(layout: TimelineLayoutResult, autoFit = false): void {
    this.layout = layout;
    if (autoFit) {
      this.fitAll(false);
    } else {
      this.requestRender();
    }
  }

  public setHighlight(next: Partial<TimelineHighlightState>): void {
    const prev = this.highlight;
    const nextFocusedPlayerId =
      next.focusedPlayerId !== undefined ? next.focusedPlayerId : prev.focusedPlayerId;
    const nextFocusedFranchiseId =
      next.focusedFranchiseId !== undefined ? next.focusedFranchiseId : prev.focusedFranchiseId;
    const focusChanged =
      nextFocusedPlayerId !== prev.focusedPlayerId ||
      nextFocusedFranchiseId !== prev.focusedFranchiseId;
    this.highlight = {
      focusedPlayerId: nextFocusedPlayerId,
      focusedFranchiseId: nextFocusedFranchiseId,
      clubFocusDirection:
        next.clubFocusDirection !== undefined
          ? next.clubFocusDirection
          : (prev.clubFocusDirection ?? "all"),
      selectedTransferId:
        next.selectedTransferId !== undefined ? next.selectedTransferId : prev.selectedTransferId,
      hoveredTransferId:
        next.hoveredTransferId !== undefined
          ? next.hoveredTransferId
          : focusChanged
            ? null
            : prev.hoveredTransferId,
      hoveredSeasonCode:
        next.hoveredSeasonCode !== undefined ? next.hoveredSeasonCode : prev.hoveredSeasonCode,
      selectedSeasonCodes:
        next.selectedSeasonCodes !== undefined
          ? next.selectedSeasonCodes
          : prev.selectedSeasonCodes,
    };
    this.requestRender();
  }

  public panToCameraState(target: Partial<CameraState>, animated = false): CameraState {
    if (animated) {
      this.camera.animateTo(target, { durationMs: 280 });
    } else {
      this.camera.setState(target);
      this.emitCameraChange();
    }
    this.requestRender();
    return this.camera.getState();
  }

  public fitAll(animated = true): CameraState {
    if (this.layout) {
      const target = this.camera.computeFitBoundsState(
        this.layout.bounds,
        this.viewportWidth,
        this.viewportHeight,
        {
          left: LANE_HEADER_WIDTH + 20,
          right: 40,
          top: RULER_HEIGHT + 28,
          bottom: 76,
        },
      );
      if (animated) {
        this.camera.animateTo(target, { durationMs: 360 });
      } else {
        this.camera.setState(target);
        this.emitCameraChange();
      }
      this.requestRender();
    }
    return this.camera.getState();
  }

  public focusBounds(bounds: WorldBounds, animated = true, rightInset = 372): CameraState {
    const target = this.camera.computeFitBoundsState(
      bounds,
      this.viewportWidth,
      this.viewportHeight,
      {
        left: LANE_HEADER_WIDTH + 48,
        right: Math.max(96, Math.min(rightInset, Math.floor(this.viewportWidth * 0.34))),
        top: RULER_HEIGHT + 64,
        bottom: 96,
      },
    );
    if (animated) {
      this.camera.animateTo(target, { durationMs: 380 });
    } else {
      this.camera.setState(target);
      this.emitCameraChange();
    }
    this.requestRender();
    return this.camera.getState();
  }

  public focusPlayer(playerId: string, animated = true): boolean {
    if (!this.layout) {
      return false;
    }
    const playerEdges = this.layout.edges.filter((edge) => edge.transfer.playerId === playerId);
    if (playerEdges.length === 0) {
      return false;
    }
    const bounds = this.computeEdgesBounds(playerEdges);
    this.focusBounds(bounds, animated, 372);
    return true;
  }

  /**
   * Smoothly pans the camera to center a specific transfer curve if it is outside the safe open canvas.
   */
  public focusTransfer(transferId: number, animated = true): boolean {
    if (!this.layout) {
      return false;
    }
    const edge = this.layout.edges.find((e) => e.transfer.id === transferId);
    if (!edge) {
      return false;
    }
    const mid = evaluateCubicBezier(edge.curve, 0.5);
    const cam = this.camera.getState();
    const sx = mid.x * cam.zoom + cam.x;
    const sy = mid.y * cam.zoom + cam.y;
    const safeLeft = LANE_HEADER_WIDTH + 48;
    const safeRight = Math.max(safeLeft + 180, this.viewportWidth - 372);
    const safeTop = RULER_HEIGHT + 64;
    const safeBottom = Math.max(safeTop + 120, this.viewportHeight - 96);

    if (sx >= safeLeft && sx <= safeRight && sy >= safeTop && sy <= safeBottom) {
      return true;
    }

    const targetCenterX = (safeLeft + safeRight) * 0.5;
    const targetCenterY = (safeTop + safeBottom) * 0.5;
    this.panToCameraState(
      {
        x: targetCenterX - mid.x * cam.zoom,
        y: targetCenterY - mid.y * cam.zoom,
      },
      animated,
    );
    return true;
  }

  public focusFranchise(franchiseId: string, animated = true): boolean {
    if (!this.layout) {
      return false;
    }
    const lane = this.layout.laneById.get(franchiseId);
    if (!lane) {
      return false;
    }
    const verticalHalfSpan = Math.max(140, this.layout.lanePitch * 2.4);
    const bounds: WorldBounds = {
      minX: this.layout.bounds.minX,
      maxX: this.layout.bounds.maxX,
      minY: Math.max(0, lane.centerY - verticalHalfSpan),
      maxY: lane.centerY + verticalHalfSpan,
    };
    this.focusBounds(bounds, animated);
    return true;
  }

  public zoomBy(factor: number): CameraState {
    const centerX = LANE_HEADER_WIDTH + Math.max(1, this.viewportWidth - LANE_HEADER_WIDTH) / 2;
    const centerY = RULER_HEIGHT + Math.max(1, this.viewportHeight - RULER_HEIGHT) / 2;
    this.camera.zoomAt(centerX, centerY, factor);
    this.emitCameraChange();
    this.requestRender();
    return this.camera.getState();
  }

  public requestRender(): void {
    if (this.rafId !== null) {
      return;
    }
    this.rafId = window.requestAnimationFrame(() => {
      this.rafId = null;
      this.renderFrame();
    });
  }

  /**
   * Synchronous single-frame render with high-resolution performance timing hook
   * and smooth camera animation stepping.
   */
  public renderFrame(): FrameMetrics {
    let keepAnimating = false;
    if (this.camera.isAnimating()) {
      const step = this.camera.stepAnimation(performance.now());
      keepAnimating = step.active;
      this.emitCameraChange();
    }

    this.lastMetrics = renderTimelineFrame({
      ctx: this.ctx,
      layout: this.layout,
      camera: this.camera,
      highlight: this.highlight,
      viewportWidth: this.viewportWidth,
      viewportHeight: this.viewportHeight,
      dpr: this.dpr,
      enableOptimization: this.enableOptimization,
    });
    this.onFrameMetrics?.(this.lastMetrics);

    if (keepAnimating) {
      this.requestRender();
    }
    return this.lastMetrics;
  }

  public destroy(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.hoverRafId !== null) {
      window.cancelAnimationFrame(this.hoverRafId);
      this.hoverRafId = null;
    }
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    this.unbindEvents();
  }

  private computeEdgesBounds(edges: readonly TimelineTransferEdgeLayout[]): WorldBounds {
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;

    for (const edge of edges) {
      minX = Math.min(minX, edge.bounds.minX);
      maxX = Math.max(maxX, edge.bounds.maxX);
      minY = Math.min(minY, edge.bounds.minY);
      maxY = Math.max(maxY, edge.bounds.maxY);
    }

    const padX = Math.max(120, (maxX - minX) * 0.15);
    const padY = Math.max(96, (maxY - minY) * 0.15);
    return {
      minX: minX - padX,
      maxX: maxX + padX,
      minY: Math.max(0, minY - padY),
      maxY: maxY + padY,
    };
  }

  private hitTestRulerSeason(sx: number, sy: number): TimelineSeasonLayout | null {
    if (!this.layout || sy < 0 || sy >= RULER_HEIGHT || sx < LANE_HEADER_WIDTH) {
      return null;
    }
    const worldX = this.camera.screenToWorld(sx, sy).x;
    for (let i = 0; i < this.layout.seasons.length; i += 1) {
      const season = this.layout.seasons[i];
      if (!season) {
        continue;
      }
      if (worldX >= season.columnStartX && worldX <= season.columnEndX) {
        return season;
      }
    }
    return null;
  }

  private performHitTest(
    sx: number,
    sy: number,
    tolerancePx: number,
  ): TimelineTransferEdgeLayout | null {
    if (!this.layout) {
      return null;
    }
    const cam = this.camera.getState();
    const world = this.camera.screenToWorld(sx, sy);
    const source = this.enableOptimization ? this.layout.edgeQuadtree : this.layout.edges;
    const focusCtx = {
      focusedPlayerId: this.highlight.focusedPlayerId,
      focusedFranchiseId: this.highlight.focusedFranchiseId,
      clubFocusDirection: this.highlight.clubFocusDirection,
      selectedTransferId: this.highlight.selectedTransferId,
      hoveredTransferId: this.highlight.hoveredTransferId,
      lockToFocus: true,
    };
    const hit = hitTestEdge(source, world.x, world.y, {
      zoom: cam.zoom,
      tolerancePx,
      nodeTolerancePx: NODE_HIT_TOLERANCE_PX,
      enableNodeHit: resolveLodLevel(cam.zoom) >= 1,
      isPickable: (e) => isEdgeEligibleForPelFocusLock(e, focusCtx),
      getPriorityMultiplier: (e) => getPelEdgeHitPriority(e, focusCtx),
    });
    return hit?.edge ?? null;
  }

  private flushPendingHover(): void {
    const pos = this.pendingHoverPos;
    this.pendingHoverPos = null;
    if (!pos || !this.layout || this.isPointerDown) {
      return;
    }

    if (pos.y < RULER_HEIGHT) {
      const season = this.hitTestRulerSeason(pos.x, pos.y);
      const nextSeasonCode = season?.code ?? null;
      const needsHoverClear = this.highlight.hoveredTransferId !== null;
      if (needsHoverClear || nextSeasonCode !== (this.highlight.hoveredSeasonCode ?? null)) {
        this.setHighlight({ hoveredTransferId: null, hoveredSeasonCode: nextSeasonCode });
      }
      if (needsHoverClear) {
        this.onHoverTransfer?.(null, null);
      }
      this.canvas.style.cursor = season ? "pointer" : "default";
      return;
    }

    if (pos.x < LANE_HEADER_WIDTH) {
      if (
        this.highlight.hoveredTransferId !== null ||
        (this.highlight.hoveredSeasonCode ?? null) !== null
      ) {
        this.setHighlight({ hoveredTransferId: null, hoveredSeasonCode: null });
        this.onHoverTransfer?.(null, null);
      }
      this.canvas.style.cursor = "grab";
      return;
    }

    const hit = this.performHitTest(pos.x, pos.y, BASE_HIT_TOLERANCE_PX);
    const hitId = hit?.transfer.id ?? null;

    if (
      hitId !== this.highlight.hoveredTransferId ||
      (this.highlight.hoveredSeasonCode ?? null) !== null
    ) {
      this.setHighlight({ hoveredTransferId: hitId, hoveredSeasonCode: null });
    }
    this.onHoverTransfer?.(hit, hit ? pos : null);
    this.canvas.style.cursor = hit ? "pointer" : "grab";
  }

  private syncCanvasSize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const nextWidth = Math.max(1, Math.floor(rect.width));
    const nextHeight = Math.max(1, Math.floor(rect.height));
    const nextDpr = Math.min(window.devicePixelRatio || 1, 2);

    if (
      nextWidth === this.viewportWidth &&
      nextHeight === this.viewportHeight &&
      nextDpr === this.dpr
    ) {
      return;
    }

    this.viewportWidth = nextWidth;
    this.viewportHeight = nextHeight;
    this.dpr = nextDpr;
    this.canvas.width = Math.round(nextWidth * nextDpr);
    this.canvas.height = Math.round(nextHeight * nextDpr);
    this.requestRender();
  }

  private emitCameraChange(): void {
    this.onCameraChange?.(this.camera.getState());
  }

  private readonly handlePointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) {
      return;
    }
    this.camera.cancelAnimation();
    this.isPointerDown = true;
    this.activePointerId = event.pointerId;
    this.didDrag = false;
    this.pointerStartX = event.clientX;
    this.pointerStartY = event.clientY;
    this.lastPointerX = event.clientX;
    this.lastPointerY = event.clientY;
    this.canvas.setPointerCapture(event.pointerId);
    this.canvas.style.cursor = "grabbing";
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    if (this.isPointerDown && event.pointerId === this.activePointerId) {
      const dx = event.clientX - this.lastPointerX;
      const dy = event.clientY - this.lastPointerY;
      this.lastPointerX = event.clientX;
      this.lastPointerY = event.clientY;

      if (
        !this.didDrag &&
        Math.hypot(event.clientX - this.pointerStartX, event.clientY - this.pointerStartY) >=
          DRAG_CLICK_THRESHOLD_PX
      ) {
        this.didDrag = true;
        if (this.highlight.hoveredTransferId !== null) {
          this.setHighlight({ hoveredTransferId: null });
          this.onHoverTransfer?.(null, null);
        }
      }

      if (this.didDrag) {
        this.camera.pan(dx, dy);
        this.emitCameraChange();
        this.requestRender();
      }
      return;
    }

    if (!this.layout) {
      return;
    }

    const rect = this.canvas.getBoundingClientRect();
    this.pendingHoverPos = {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    };

    // RAF-throttled hover hit-testing (at most 1 Quadtree + Bezier query per frame)
    if (this.hoverRafId === null) {
      this.hoverRafId = window.requestAnimationFrame(() => {
        this.hoverRafId = null;
        this.flushPendingHover();
      });
    }
  };

  private readonly handlePointerLeave = (): void => {
    this.pendingHoverPos = null;
    if (
      this.highlight.hoveredTransferId !== null ||
      (this.highlight.hoveredSeasonCode ?? null) !== null
    ) {
      this.setHighlight({ hoveredTransferId: null, hoveredSeasonCode: null });
    }
    this.onHoverTransfer?.(null, null);
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    if (!this.isPointerDown || event.pointerId !== this.activePointerId) {
      return;
    }
    this.isPointerDown = false;
    this.activePointerId = null;
    if (this.canvas.hasPointerCapture(event.pointerId)) {
      this.canvas.releasePointerCapture(event.pointerId);
    }
    this.canvas.style.cursor = "grab";

    if (this.didDrag || !this.layout) {
      return;
    }

    const rect = this.canvas.getBoundingClientRect();
    const sx = event.clientX - rect.left;
    const sy = event.clientY - rect.top;

    if (sy >= 0 && sy < RULER_HEIGHT && sx >= LANE_HEADER_WIDTH) {
      const season = this.hitTestRulerSeason(sx, sy);
      if (season) {
        this.onClickSeason?.(season.code);
      }
      return;
    }

    if (sy < RULER_HEIGHT || sx < LANE_HEADER_WIDTH) {
      return;
    }

    const hit = this.performHitTest(sx, sy, BASE_HIT_TOLERANCE_PX + 2);
    if (hit) {
      this.onSelectTransfer?.(hit);
    } else {
      this.onSelectBackground?.();
    }
  };

  private readonly handleWheel = (event: WheelEvent): void => {
    event.preventDefault();
    const rect = this.canvas.getBoundingClientRect();
    const sx = event.clientX - rect.left;
    const sy = event.clientY - rect.top;
    const zoomFactor = Math.exp(-event.deltaY * 0.0014);
    this.camera.zoomAt(sx, sy, zoomFactor);
    this.emitCameraChange();
    this.requestRender();
  };

  private readonly handleDoubleClick = (event: MouseEvent): void => {
    if (!this.layout) {
      return;
    }
    const rect = this.canvas.getBoundingClientRect();
    const sx = event.clientX - rect.left;
    const sy = event.clientY - rect.top;
    if (sy < RULER_HEIGHT || sx < LANE_HEADER_WIDTH) {
      return;
    }
    const hit = this.performHitTest(sx, sy, BASE_HIT_TOLERANCE_PX + 2);
    if (!hit) {
      this.fitAll(true);
    }
  };

  private bindEvents(): void {
    this.canvas.style.cursor = "grab";
    this.canvas.addEventListener("pointerdown", this.handlePointerDown);
    this.canvas.addEventListener("pointermove", this.handlePointerMove);
    this.canvas.addEventListener("pointerleave", this.handlePointerLeave);
    this.canvas.addEventListener("pointerup", this.handlePointerUp);
    this.canvas.addEventListener("pointercancel", this.handlePointerUp);
    this.canvas.addEventListener("wheel", this.handleWheel, { passive: false });
    this.canvas.addEventListener("dblclick", this.handleDoubleClick);

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => {
        this.syncCanvasSize();
      });
      this.resizeObserver.observe(this.canvas);
    }
  }

  private unbindEvents(): void {
    this.canvas.removeEventListener("pointerdown", this.handlePointerDown);
    this.canvas.removeEventListener("pointermove", this.handlePointerMove);
    this.canvas.removeEventListener("pointerleave", this.handlePointerLeave);
    this.canvas.removeEventListener("pointerup", this.handlePointerUp);
    this.canvas.removeEventListener("pointercancel", this.handlePointerUp);
    this.canvas.removeEventListener("wheel", this.handleWheel);
    this.canvas.removeEventListener("dblclick", this.handleDoubleClick);
  }
}
