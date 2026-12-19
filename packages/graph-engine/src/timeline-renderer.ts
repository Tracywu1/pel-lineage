import { evaluateCubicBezier, evaluateCubicBezierTangent, hitTestEdge } from "./bezier.js";
import { Camera2D, type CameraState, type Point2D, type WorldBounds } from "./camera.js";
import { buildCameraCacheKey, OffscreenLayerCache } from "./offscreen-layers.js";
import {
  type LabelCandidate,
  type PlacedLabel,
  type Rect2D,
  resolveLabelPlacements,
} from "./quadtree.js";
import {
  type Canvas2DContextLike,
  type LodLevel,
  resolveLodLevel,
  type TimelineColumnLayout,
  type TimelineEdgeLabelStyle,
  type TimelineEdgeLayout,
  type TimelineEdgeRenderStyle,
  type TimelineFrameMetrics,
  type TimelineLayoutResult,
  type TimelineRendererCallbacks,
  type TimelineStyleResolver,
} from "./types.js";

export interface TimelineLayeredCaches {
  readonly staticLayer: OffscreenLayerCache;
  readonly backgroundEdgesLayer: OffscreenLayerCache;
}

export interface TimelinePureRenderInput<
  TLaneMeta = unknown,
  TColumnMeta = unknown,
  TEdgeMeta = unknown,
  TInteraction = unknown,
> {
  readonly ctx: Canvas2DContextLike;
  readonly layout: TimelineLayoutResult<TLaneMeta, TColumnMeta, TEdgeMeta> | null;
  readonly camera: Camera2D;
  readonly styleResolver: TimelineStyleResolver<TLaneMeta, TColumnMeta, TEdgeMeta, TInteraction>;
  readonly interaction: TInteraction;
  readonly hoveredEdgeId?: string | null;
  readonly hoveredColumnId?: string | null;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly dpr: number;
  readonly enableOptimization: boolean;
  readonly enableOffscreenCache?: boolean;
  readonly caches?: TimelineLayeredCaches | null;
  readonly topSafeInset?: number;
}

export interface TimelineRendererOptions<
  TLaneMeta = unknown,
  TColumnMeta = unknown,
  TEdgeMeta = unknown,
  TInteraction = unknown,
> {
  readonly canvas: HTMLCanvasElement;
  readonly styleResolver: TimelineStyleResolver<TLaneMeta, TColumnMeta, TEdgeMeta, TInteraction>;
  readonly initialInteraction: TInteraction;
  readonly enableOptimization?: boolean;
  readonly enableOffscreenCache?: boolean;
  readonly callbacks?: TimelineRendererCallbacks<TColumnMeta, TEdgeMeta>;
}

const DEFAULT_LABEL_FONT =
  '600 10.5px "Inter", "JetBrains Mono", "PingFang SC", "Microsoft YaHei", ui-sans-serif, system-ui, sans-serif';
const DEFAULT_RULER_FONT =
  '600 11px "JetBrains Mono", "Cascadia Mono", ui-monospace, SFMono-Regular, monospace';
const DRAG_CLICK_THRESHOLD_PX = 5;
const BASE_HIT_TOLERANCE_PX = 6;
const NODE_HIT_TOLERANCE_PX = 9;

function estimateLabelWidth(text: string, ctx?: Canvas2DContextLike): number {
  if (ctx) {
    return Math.ceil(ctx.measureText(text).width) + 12;
  }
  let units = 0;
  for (let i = 0; i < text.length; i += 1) {
    units += text.charCodeAt(i) > 0xff ? 1.7 : 0.95;
  }
  return Math.ceil(units * 6.5) + 12;
}

/**
 * Collects visible timeline edges using Quadtree viewport culling when `enableOptimization` is true,
 * or returns the full edge list in unoptimized baseline mode.
 */
export function collectVisibleTimelineEdges<TLaneMeta, TColumnMeta, TEdgeMeta>(
  layout: TimelineLayoutResult<TLaneMeta, TColumnMeta, TEdgeMeta>,
  camera: Camera2D,
  viewportWidth: number,
  viewportHeight: number,
  enableOptimization: boolean,
): readonly TimelineEdgeLayout<TEdgeMeta>[] {
  if (!enableOptimization) {
    return layout.edges;
  }
  const cam = camera.getState();
  const paddingWorld = 48 / Math.max(0.25, cam.zoom);
  const visibleWorld = camera.getVisibleWorldBounds(viewportWidth, viewportHeight, paddingWorld);
  return layout.edgeQuadtree.query(visibleWorld);
}

function drawDirectionArrowhead<TEdgeMeta>(
  ctx: Canvas2DContextLike,
  edge: TimelineEdgeLayout<TEdgeMeta>,
  color: string,
  invZoom: number,
  emphasized: boolean,
): void {
  const t = 0.54;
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

function drawStyledTimelineEdge<TEdgeMeta>(
  ctx: Canvas2DContextLike,
  edge: TimelineEdgeLayout<TEdgeMeta>,
  style: TimelineEdgeRenderStyle,
  invZoom: number,
): void {
  const { x0, y0, cx1, cy1, cx2, cy2, x1, y1 } = edge.curve;
  const lineWidth = style.lineWidth * invZoom;

  if (style.cutoutColor) {
    const extraW = (style.cutoutExtraWidth ?? 3.2) * invZoom;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.bezierCurveTo(cx1, cy1, cx2, cy2, x1, y1);
    ctx.strokeStyle = style.cutoutColor;
    ctx.lineWidth = lineWidth + extraW;
    ctx.stroke();
  }

  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.bezierCurveTo(cx1, cy1, cx2, cy2, x1, y1);
  ctx.strokeStyle = style.strokeColor;
  ctx.lineWidth = lineWidth;
  if (style.lineDash && style.lineDash.length > 0) {
    ctx.setLineDash(style.lineDash.map((d) => d * invZoom));
  }
  ctx.stroke();
  if (style.lineDash && style.lineDash.length > 0) {
    ctx.setLineDash([]);
  }

  if (style.drawArrow) {
    drawDirectionArrowhead(ctx, edge, style.strokeColor, invZoom, style.emphasized);
  }

  const radius = style.nodeRadius * invZoom;
  const isSelected = style.tier === "selected";

  if (style.drawStartNode) {
    if (isSelected && style.cutoutColor) {
      ctx.beginPath();
      ctx.arc(x0, y0, radius + 2.4 * invZoom, 0, Math.PI * 2);
      ctx.fillStyle = style.cutoutColor;
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(x0, y0, radius, 0, Math.PI * 2);
    ctx.fillStyle = style.nodeFillColor;
    ctx.fill();
    ctx.lineWidth = Math.max(1.1 * invZoom, lineWidth * 0.72);
    ctx.strokeStyle = style.strokeColor;
    ctx.stroke();
  }

  if (style.drawEndNode) {
    if (isSelected && style.cutoutColor) {
      ctx.beginPath();
      ctx.arc(x1, y1, radius + 2.4 * invZoom, 0, Math.PI * 2);
      ctx.fillStyle = style.cutoutColor;
      ctx.fill();
      ctx.lineWidth = 1.4 * invZoom;
      ctx.strokeStyle = style.strokeColor;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(x1, y1, radius, 0, Math.PI * 2);
    ctx.fillStyle = style.strokeColor;
    ctx.fill();
  }
}

function drawPlacedTimelineLabels(
  ctx: Canvas2DContextLike,
  placed: readonly PlacedLabel<TimelineEdgeLabelStyle>[],
  labelFont: string,
): void {
  if (placed.length === 0) {
    return;
  }

  ctx.save();
  ctx.font = labelFont;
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

    ctx.fillStyle = meta.fillColor;
    ctx.fillRect(rx, ry, rw, rh);

    if (meta.outerBorderColor) {
      ctx.strokeStyle = meta.outerBorderColor;
      ctx.strokeRect(rx - 0.5, ry - 0.5, rw + 1, rh + 1);
    } else if (meta.borderColor) {
      ctx.strokeStyle = meta.borderColor;
      ctx.strokeRect(rx, ry, rw, rh);
    }

    ctx.fillStyle = meta.textColor;
    ctx.fillText(meta.text, rx + rw * 0.5, ry + rh * 0.5 + 0.5);
  }

  ctx.restore();
}

function paintStaticLayer<TLaneMeta, TColumnMeta, TEdgeMeta, TInteraction>(
  ctx: Canvas2DContextLike,
  layout: TimelineLayoutResult<TLaneMeta, TColumnMeta, TEdgeMeta>,
  cam: CameraState,
  styleResolver: TimelineStyleResolver<TLaneMeta, TColumnMeta, TEdgeMeta, TInteraction>,
  viewportWidth: number,
  viewportHeight: number,
  enableOptimization: boolean,
): void {
  const { theme } = styleResolver;
  const { rulerHeight, laneHeaderWidth } = layout.geometry;

  // 1. Arena canvas background
  ctx.fillStyle = theme.canvasBg;
  ctx.fillRect(0, 0, viewportWidth, viewportHeight);

  // 2. Clipped grid area below ruler
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, rulerHeight, viewportWidth, Math.max(0, viewportHeight - rulerHeight));
  ctx.clip();

  // Horizontal swimlane base lines (default color; focus overrides paint in Layer 2)
  ctx.lineWidth = 1;
  ctx.strokeStyle = theme.gridColor;
  ctx.beginPath();
  for (let i = 0; i < layout.lanes.length; i += 1) {
    const lane = layout.lanes[i];
    if (!lane) continue;
    const screenY = lane.centerY * cam.zoom + cam.y;
    if (enableOptimization && (screenY < rulerHeight - 16 || screenY > viewportHeight + 16)) {
      continue;
    }
    const alignedY = Math.round(screenY) + 0.5;
    ctx.moveTo(laneHeaderWidth, alignedY);
    ctx.lineTo(viewportWidth, alignedY);
  }
  ctx.stroke();

  // Vertical dashed column grid lines
  ctx.save();
  ctx.strokeStyle = theme.gridColor;
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  for (let i = 0; i < layout.columns.length; i += 1) {
    const col = layout.columns[i];
    if (!col) continue;
    const screenX = Math.round(col.x * cam.zoom + cam.x) + 0.5;
    if (screenX < laneHeaderWidth - 4 || screenX > viewportWidth + 4) {
      continue;
    }
    ctx.moveTo(screenX, rulerHeight);
    ctx.lineTo(screenX, viewportHeight);
  }
  ctx.stroke();
  ctx.restore();

  ctx.restore();
}

function paintRulerOverlay<TLaneMeta, TColumnMeta, TEdgeMeta, TInteraction>(
  ctx: Canvas2DContextLike,
  layout: TimelineLayoutResult<TLaneMeta, TColumnMeta, TEdgeMeta>,
  cam: CameraState,
  styleResolver: TimelineStyleResolver<TLaneMeta, TColumnMeta, TEdgeMeta, TInteraction>,
  interaction: TInteraction,
  hoveredColumnId: string | null,
  viewportWidth: number,
): void {
  const { theme } = styleResolver;
  const { rulerHeight, laneHeaderWidth } = layout.geometry;

  ctx.fillStyle = theme.rulerBg;
  ctx.fillRect(0, 0, viewportWidth, rulerHeight);

  ctx.beginPath();
  ctx.strokeStyle = theme.rulerBorder;
  ctx.lineWidth = 1;
  ctx.moveTo(0, rulerHeight - 0.5);
  ctx.lineTo(viewportWidth, rulerHeight - 0.5);
  ctx.stroke();

  ctx.font = theme.rulerFont ?? DEFAULT_RULER_FONT;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  let lastLabelRight = laneHeaderWidth - 8;
  for (let i = 0; i < layout.columns.length; i += 1) {
    const col = layout.columns[i];
    if (!col) continue;
    const screenX = col.x * cam.zoom + cam.x;
    if (screenX < laneHeaderWidth + 12 || screenX > viewportWidth - 16) {
      continue;
    }

    const isHoveredCol = hoveredColumnId === col.id;
    const isSelectedCol = styleResolver.isColumnSelected?.(col, interaction) ?? false;

    if (isHoveredCol) {
      const colLeft = Math.max(laneHeaderWidth, col.columnStartX * cam.zoom + cam.x);
      const colRight = Math.min(viewportWidth, col.columnEndX * cam.zoom + cam.x);
      if (colRight > colLeft) {
        ctx.fillStyle = theme.rulerHoverBg;
        ctx.fillRect(colLeft, 0, colRight - colLeft, rulerHeight - 1);
      }
    }

    if (isSelectedCol) {
      const colLeft = Math.max(laneHeaderWidth, col.columnStartX * cam.zoom + cam.x);
      const colRight = Math.min(viewportWidth, col.columnEndX * cam.zoom + cam.x);
      if (colRight > colLeft) {
        ctx.fillStyle = theme.rulerSelectedBar;
        ctx.fillRect(colLeft, rulerHeight - 2.5, colRight - colLeft, 2.5);
      }
    }

    ctx.beginPath();
    ctx.strokeStyle =
      isHoveredCol || isSelectedCol ? theme.rulerTickActive : theme.rulerTickDefault;
    ctx.lineWidth = 1;
    const alignedX = Math.round(screenX) + 0.5;
    ctx.moveTo(alignedX, rulerHeight - 7);
    ctx.lineTo(alignedX, rulerHeight);
    ctx.stroke();

    const labelWidth = ctx.measureText(col.label).width;
    const labelLeft = screenX - labelWidth / 2;
    if (labelLeft > lastLabelRight + 10 || isHoveredCol || isSelectedCol) {
      ctx.fillStyle =
        isHoveredCol || isSelectedCol ? theme.rulerTextActive : theme.rulerTextDefault;
      ctx.fillText(col.label, screenX, rulerHeight - 18);
      lastLabelRight = Math.max(lastLabelRight, screenX + labelWidth / 2);
    }
  }

  ctx.fillStyle = theme.rulerBg;
  ctx.fillRect(0, 0, laneHeaderWidth, rulerHeight - 1);
  ctx.fillStyle = theme.headerTitleColor;
  ctx.textAlign = "left";
  ctx.fillText(theme.headerTitle, 14, rulerHeight - 18);
}

/**
 * Pure single-frame render pipeline supporting 3-layer offscreen Canvas2D caching:
 * - Layer 0 (staticLayer): arena background, swimlane grid lines, vertical column grid
 * - Layer 1 (backgroundEdgesLayer): quiet background & accent curves
 * - Layer 2 (main canvas): blit L0+L1 + interactive hover/focus/selected curves, continuity rails,
 *   Quadtree collision-free labels, and sticky interactive top ruler
 */
export function renderTimelineFrame<TLaneMeta, TColumnMeta, TEdgeMeta, TInteraction>(
  input: TimelinePureRenderInput<TLaneMeta, TColumnMeta, TEdgeMeta, TInteraction>,
): TimelineFrameMetrics {
  const start = performance.now();
  const {
    ctx,
    layout,
    camera,
    styleResolver,
    interaction,
    hoveredEdgeId = null,
    hoveredColumnId = null,
    viewportWidth,
    viewportHeight,
    dpr,
    enableOptimization,
    enableOffscreenCache = true,
    caches = null,
  } = input;

  const cam = camera.getState();
  const lodLevel: LodLevel = enableOptimization ? resolveLodLevel(cam.zoom) : 2;
  const labelFont = styleResolver.theme.labelFont ?? DEFAULT_LABEL_FONT;
  const canBlit = Boolean(enableOffscreenCache && caches && ctx.drawImage);

  let totalEdges = 0;
  let visibleEdgeCount = 0;
  let labelsDrawn = 0;
  let layer0CacheHit = false;
  let layer1CacheHit = false;

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  if (!layout) {
    ctx.fillStyle = styleResolver.theme.canvasBg;
    ctx.fillRect(0, 0, viewportWidth, viewportHeight);
    ctx.restore();
    return {
      totalEdges: 0,
      visibleEdges: 0,
      culledRatio: 0,
      labelsDrawn: 0,
      frameTimeMs: performance.now() - start,
      lodLevel,
      optimizationEnabled: enableOptimization,
      offscreenCacheEnabled: canBlit,
      layer0CacheHit: false,
      layer1CacheHit: false,
      timestamp: performance.now(),
    };
  }

  totalEdges = layout.edges.length;
  const { rulerHeight, laneHeaderWidth } = layout.geometry;
  const invZoom = 1 / Math.max(0.45, cam.zoom);
  const camKey = buildCameraCacheKey(cam.x, cam.y, cam.zoom);
  const layer0Key = `L0:${layout.version}:${camKey}:${viewportWidth}x${viewportHeight}@${dpr}:${enableOptimization ? 1 : 0}`;
  const bgSignature = styleResolver.getBackgroundCacheSignature(interaction, hoveredEdgeId);
  const layer1Key = `L1:${layer0Key}:${bgSignature}:${lodLevel}`;

  // 1. Layer 0: Static Backdrop & Swimlane/Column Grid
  if (canBlit && caches && ctx.drawImage) {
    const l0 = caches.staticLayer.ensureRendered(
      layer0Key,
      viewportWidth,
      viewportHeight,
      dpr,
      (offCtx) =>
        paintStaticLayer(
          offCtx,
          layout,
          cam,
          styleResolver,
          viewportWidth,
          viewportHeight,
          enableOptimization,
        ),
    );
    if (l0) {
      layer0CacheHit = l0.hit;
      ctx.drawImage(l0.surface, 0, 0, viewportWidth, viewportHeight);
    } else {
      paintStaticLayer(
        ctx,
        layout,
        cam,
        styleResolver,
        viewportWidth,
        viewportHeight,
        enableOptimization,
      );
    }
  } else {
    paintStaticLayer(
      ctx,
      layout,
      cam,
      styleResolver,
      viewportWidth,
      viewportHeight,
      enableOptimization,
    );
  }

  // 2. Collect visible edges & classify into tiers via StyleResolver
  const visibleEdges = collectVisibleTimelineEdges(
    layout,
    camera,
    viewportWidth,
    viewportHeight,
    enableOptimization,
  );
  visibleEdgeCount = visibleEdges.length;

  const backgroundItems: Array<{
    edge: TimelineEdgeLayout<TEdgeMeta>;
    style: TimelineEdgeRenderStyle;
  }> = [];
  const accentItems: Array<{
    edge: TimelineEdgeLayout<TEdgeMeta>;
    style: TimelineEdgeRenderStyle;
  }> = [];
  const activeItems: Array<{
    edge: TimelineEdgeLayout<TEdgeMeta>;
    style: TimelineEdgeRenderStyle;
  }> = [];
  const selectedItems: Array<{
    edge: TimelineEdgeLayout<TEdgeMeta>;
    style: TimelineEdgeRenderStyle;
  }> = [];

  for (let i = 0; i < visibleEdges.length; i += 1) {
    const edge = visibleEdges[i];
    if (!edge) continue;
    const style = styleResolver.resolveEdgeStyle(edge, {
      interaction,
      lodLevel,
      isHovered: hoveredEdgeId === edge.id,
      hoveredEdgeId,
    });
    if (style.tier === "selected") {
      selectedItems.push({ edge, style });
    } else if (style.tier === "active") {
      activeItems.push({ edge, style });
    } else if (style.tier === "accent") {
      accentItems.push({ edge, style });
    } else {
      backgroundItems.push({ edge, style });
    }
  }

  // Clip main graph viewport below top ruler
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, rulerHeight, viewportWidth, Math.max(0, viewportHeight - rulerHeight));
  ctx.clip();

  // Optional hovered column band
  if (hoveredColumnId) {
    const hoveredCol = layout.columnById.get(hoveredColumnId);
    if (hoveredCol) {
      const colLeft = Math.max(laneHeaderWidth, hoveredCol.columnStartX * cam.zoom + cam.x);
      const colRight = Math.min(viewportWidth, hoveredCol.columnEndX * cam.zoom + cam.x);
      if (colRight > colLeft) {
        ctx.fillStyle = styleResolver.theme.columnHoverBand;
        ctx.fillRect(colLeft, rulerHeight, colRight - colLeft, viewportHeight - rulerHeight);
      }
    }
  }

  // Dynamic lane baseline color overrides (e.g. focused or dimmed lane lines)
  const defaultGridColor = styleResolver.theme.gridColor;
  ctx.lineWidth = 1;
  for (let i = 0; i < layout.lanes.length; i += 1) {
    const lane = layout.lanes[i];
    if (!lane) continue;
    const screenY = lane.centerY * cam.zoom + cam.y;
    if (enableOptimization && (screenY < rulerHeight - 16 || screenY > viewportHeight + 16)) {
      continue;
    }
    const resolvedColor = styleResolver.resolveLaneBaselineColor(lane, interaction);
    if (resolvedColor !== defaultGridColor) {
      const alignedY = Math.round(screenY) + 0.5;
      ctx.beginPath();
      ctx.strokeStyle = resolvedColor;
      ctx.moveTo(laneHeaderWidth, alignedY);
      ctx.lineTo(viewportWidth, alignedY);
      ctx.stroke();
    }
  }

  const paintBackgroundCurves = (targetCtx: Canvas2DContextLike): void => {
    targetCtx.save();
    targetCtx.beginPath();
    targetCtx.rect(0, rulerHeight, viewportWidth, Math.max(0, viewportHeight - rulerHeight));
    targetCtx.clip();
    targetCtx.translate(cam.x, cam.y);
    targetCtx.scale(cam.zoom, cam.zoom);
    targetCtx.lineCap = "round";

    for (let i = 0; i < backgroundItems.length; i += 1) {
      const item = backgroundItems[i];
      if (item) {
        drawStyledTimelineEdge(targetCtx, item.edge, item.style, invZoom);
      }
    }
    for (let i = 0; i < accentItems.length; i += 1) {
      const item = accentItems[i];
      if (item) {
        drawStyledTimelineEdge(targetCtx, item.edge, item.style, invZoom);
      }
    }
    targetCtx.restore();
  };

  // 3. Layer 1: Background & Accent Trajectories (cached offscreen when enabled)
  if (canBlit && caches && ctx.drawImage) {
    const l1 = caches.backgroundEdgesLayer.ensureRendered(
      layer1Key,
      viewportWidth,
      viewportHeight,
      dpr,
      paintBackgroundCurves,
    );
    if (l1) {
      layer1CacheHit = l1.hit;
      ctx.drawImage(l1.surface, 0, 0, viewportWidth, viewportHeight);
    } else {
      paintBackgroundCurves(ctx);
    }
  } else {
    paintBackgroundCurves(ctx);
  }

  // 4. Layer 2: Interactive Continuity Rails + Active + Selected Curves
  ctx.save();
  ctx.translate(cam.x, cam.y);
  ctx.scale(cam.zoom, cam.zoom);
  ctx.lineCap = "round";

  if (styleResolver.resolveContinuityLinks) {
    const links = styleResolver.resolveContinuityLinks(layout, interaction, hoveredEdgeId, invZoom);
    for (let i = 0; i < links.length; i += 1) {
      const link = links[i];
      if (!link) continue;
      ctx.save();
      ctx.strokeStyle = link.strokeColor;
      ctx.lineWidth = link.lineWidth;
      if (link.lineDash && link.lineDash.length > 0) {
        ctx.setLineDash([...link.lineDash]);
      }
      ctx.beginPath();
      ctx.moveTo(link.x0, link.y0);
      ctx.lineTo(link.x1, link.y1);
      ctx.stroke();
      ctx.restore();
    }
  }

  for (let i = 0; i < activeItems.length; i += 1) {
    const item = activeItems[i];
    if (item) {
      drawStyledTimelineEdge(ctx, item.edge, item.style, invZoom);
    }
  }

  for (let i = 0; i < selectedItems.length; i += 1) {
    const item = selectedItems[i];
    if (item) {
      drawStyledTimelineEdge(ctx, item.edge, item.style, invZoom);
    }
  }
  ctx.restore();

  // 5. Screen-space labels (Quadtree zero-overlap avoidance when optimized, naive when baseline)
  const minSafeY = Math.max(rulerHeight + 6, input.topSafeInset ?? rulerHeight + 46);
  const labelViewport: Rect2D = {
    minX: laneHeaderWidth + 6,
    minY: minSafeY,
    maxX: Math.max(laneHeaderWidth + 24, viewportWidth - 8),
    maxY: Math.max(minSafeY + 24, viewportHeight - 58),
  };

  const allItems = [...selectedItems, ...activeItems, ...accentItems, ...backgroundItems];
  if (enableOptimization) {
    ctx.font = labelFont;
    const candidates: LabelCandidate<TimelineEdgeLabelStyle>[] = [];
    for (let i = 0; i < allItems.length; i += 1) {
      const item = allItems[i];
      const lbl = item?.style.label;
      if (!item || !lbl) continue;
      const midWorld = evaluateCubicBezier(item.edge.curve, 0.5);
      const anchorX = midWorld.x * cam.zoom + cam.x;
      const anchorY = midWorld.y * cam.zoom + cam.y;
      if (
        anchorX < labelViewport.minX - 60 ||
        anchorX > labelViewport.maxX + 60 ||
        anchorY < labelViewport.minY - 30 ||
        anchorY > labelViewport.maxY + 30
      ) {
        continue;
      }
      candidates.push({
        id: `edge-${item.edge.id}`,
        anchorX,
        anchorY,
        width: estimateLabelWidth(lbl.text, ctx),
        height: 18,
        priority: lbl.priority,
        padding: lbl.padding ?? (lodLevel === 0 ? 6 : 4),
        meta: lbl,
      });
    }
    const placed = resolveLabelPlacements(candidates, labelViewport).placed;
    drawPlacedTimelineLabels(ctx, placed, labelFont);
    labelsDrawn = placed.length;
  } else {
    ctx.save();
    ctx.font = labelFont;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (let i = 0; i < allItems.length; i += 1) {
      const item = allItems[i];
      const lbl = item?.style.label;
      if (!item || !lbl) continue;
      const mid = evaluateCubicBezier(item.edge.curve, 0.5);
      ctx.fillStyle = lbl.textColor;
      ctx.fillText(lbl.text, mid.x * cam.zoom + cam.x, mid.y * cam.zoom + cam.y);
      labelsDrawn += 1;
    }
    ctx.restore();
  }

  ctx.restore();

  // 6. Sticky Top Column Ruler Overlay
  paintRulerOverlay(ctx, layout, cam, styleResolver, interaction, hoveredColumnId, viewportWidth);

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
    offscreenCacheEnabled: canBlit,
    layer0CacheHit,
    layer1CacheHit,
    timestamp: performance.now(),
  };
}

/**
 * Interactive browser Canvas2D controller for generic TimelineGraph datasets.
 * Integrates 3-layer offscreen caching, Quadtree viewport culling, 3-stage Bezier picking,
 * and smooth easeOutCubic camera flights with zero domain coupling.
 */
export class TimelineCanvasRenderer<
  TLaneMeta = unknown,
  TColumnMeta = unknown,
  TEdgeMeta = unknown,
  TInteraction = unknown,
> {
  public readonly camera: Camera2D;

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly caches: TimelineLayeredCaches;
  private readonly callbacks: TimelineRendererCallbacks<TColumnMeta, TEdgeMeta>;

  private styleResolver: TimelineStyleResolver<TLaneMeta, TColumnMeta, TEdgeMeta, TInteraction>;
  private interaction: TInteraction;
  private enableOptimization: boolean;
  private enableOffscreenCache: boolean;
  private layout: TimelineLayoutResult<TLaneMeta, TColumnMeta, TEdgeMeta> | null = null;
  private hoveredEdgeId: string | null = null;
  private hoveredColumnId: string | null = null;

  private viewportWidth = 1;
  private viewportHeight = 1;
  private dpr = 1;
  private rafId: number | null = null;
  private hoverRafId: number | null = null;
  private pendingHoverPos: Point2D | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private lastMetrics: TimelineFrameMetrics = {
    totalEdges: 0,
    visibleEdges: 0,
    culledRatio: 0,
    labelsDrawn: 0,
    frameTimeMs: 0,
    lodLevel: 1,
    optimizationEnabled: true,
    offscreenCacheEnabled: true,
    layer0CacheHit: false,
    layer1CacheHit: false,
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

  constructor(options: TimelineRendererOptions<TLaneMeta, TColumnMeta, TEdgeMeta, TInteraction>) {
    const ctx = options.canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Failed to acquire 2D rendering context for TimelineCanvasRenderer");
    }

    this.canvas = options.canvas;
    this.ctx = ctx;
    this.styleResolver = options.styleResolver;
    this.interaction = options.initialInteraction;
    this.enableOptimization = options.enableOptimization ?? true;
    this.enableOffscreenCache = options.enableOffscreenCache ?? true;
    this.callbacks = options.callbacks ?? {};
    this.camera = new Camera2D({ minZoom: 0.35, maxZoom: 3.5 });
    this.caches = {
      staticLayer: new OffscreenLayerCache(),
      backgroundEdgesLayer: new OffscreenLayerCache(),
    };

    this.syncCanvasSize();
    this.bindEvents();
  }

  public getLastFrameMetrics(): TimelineFrameMetrics {
    return this.lastMetrics;
  }

  public getViewportSize(): { width: number; height: number } {
    return { width: this.viewportWidth, height: this.viewportHeight };
  }

  public setStyleResolver(
    resolver: TimelineStyleResolver<TLaneMeta, TColumnMeta, TEdgeMeta, TInteraction>,
  ): void {
    this.styleResolver = resolver;
    this.caches.staticLayer.invalidate();
    this.caches.backgroundEdgesLayer.invalidate();
    this.requestRender();
  }

  public setEnableOptimization(enabled: boolean): void {
    if (this.enableOptimization === enabled) return;
    this.enableOptimization = enabled;
    this.caches.staticLayer.invalidate();
    this.caches.backgroundEdgesLayer.invalidate();
    this.requestRender();
  }

  public setEnableOffscreenCache(enabled: boolean): void {
    if (this.enableOffscreenCache === enabled) return;
    this.enableOffscreenCache = enabled;
    this.caches.staticLayer.invalidate();
    this.caches.backgroundEdgesLayer.invalidate();
    this.requestRender();
  }

  public setLayout(
    layout: TimelineLayoutResult<TLaneMeta, TColumnMeta, TEdgeMeta>,
    autoFit = false,
  ): void {
    this.layout = layout;
    this.caches.staticLayer.invalidate();
    this.caches.backgroundEdgesLayer.invalidate();
    if (autoFit) {
      this.fitAll(false);
    } else {
      this.requestRender();
    }
  }

  public setInteraction(next: TInteraction, clearHover = false): void {
    this.interaction = next;
    if (clearHover) {
      this.hoveredEdgeId = null;
    }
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
      const { laneHeaderWidth, rulerHeight } = this.layout.geometry;
      const target = this.camera.computeFitBoundsState(
        this.layout.bounds,
        this.viewportWidth,
        this.viewportHeight,
        {
          left: laneHeaderWidth + 20,
          right: 40,
          top: rulerHeight + 28,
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
    const laneHeaderWidth = this.layout?.geometry.laneHeaderWidth ?? 0;
    const rulerHeight = this.layout?.geometry.rulerHeight ?? 0;
    const target = this.camera.computeFitBoundsState(
      bounds,
      this.viewportWidth,
      this.viewportHeight,
      {
        left: laneHeaderWidth + 48,
        right: Math.max(96, Math.min(rightInset, Math.floor(this.viewportWidth * 0.34))),
        top: rulerHeight + 64,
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

  public focusEdges(
    edges: readonly TimelineEdgeLayout<TEdgeMeta>[],
    animated = true,
    rightInset = 372,
  ): boolean {
    if (edges.length === 0) {
      return false;
    }
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;

    for (let i = 0; i < edges.length; i += 1) {
      const edge = edges[i];
      if (!edge) continue;
      if (edge.bounds.minX < minX) minX = edge.bounds.minX;
      if (edge.bounds.maxX > maxX) maxX = edge.bounds.maxX;
      if (edge.bounds.minY < minY) minY = edge.bounds.minY;
      if (edge.bounds.maxY > maxY) maxY = edge.bounds.maxY;
    }

    const padX = Math.max(120, (maxX - minX) * 0.15);
    const padY = Math.max(96, (maxY - minY) * 0.15);
    this.focusBounds(
      {
        minX: minX - padX,
        maxX: maxX + padX,
        minY: Math.max(0, minY - padY),
        maxY: maxY + padY,
      },
      animated,
      rightInset,
    );
    return true;
  }

  public focusEdge(edgeId: string, animated = true): boolean {
    if (!this.layout) return false;
    const edge = this.layout.edgeById.get(edgeId);
    if (!edge) return false;

    const { laneHeaderWidth, rulerHeight } = this.layout.geometry;
    const mid = evaluateCubicBezier(edge.curve, 0.5);
    const cam = this.camera.getState();
    const sx = mid.x * cam.zoom + cam.x;
    const sy = mid.y * cam.zoom + cam.y;
    const safeLeft = laneHeaderWidth + 48;
    const safeRight = Math.max(safeLeft + 180, this.viewportWidth - 372);
    const safeTop = rulerHeight + 64;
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

  public focusLane(laneId: string, animated = true): boolean {
    if (!this.layout) return false;
    const lane = this.layout.laneById.get(laneId);
    if (!lane) return false;
    const verticalHalfSpan = Math.max(140, this.layout.lanePitch * 2.4);
    this.focusBounds(
      {
        minX: this.layout.bounds.minX,
        maxX: this.layout.bounds.maxX,
        minY: Math.max(0, lane.centerY - verticalHalfSpan),
        maxY: lane.centerY + verticalHalfSpan,
      },
      animated,
    );
    return true;
  }

  public zoomBy(factor: number): CameraState {
    const laneHeaderWidth = this.layout?.geometry.laneHeaderWidth ?? 0;
    const rulerHeight = this.layout?.geometry.rulerHeight ?? 0;
    const centerX = laneHeaderWidth + Math.max(1, this.viewportWidth - laneHeaderWidth) / 2;
    const centerY = rulerHeight + Math.max(1, this.viewportHeight - rulerHeight) / 2;
    this.camera.zoomAt(centerX, centerY, factor);
    this.emitCameraChange();
    this.requestRender();
    return this.camera.getState();
  }

  public requestRender(): void {
    if (this.rafId !== null) return;
    this.rafId = window.requestAnimationFrame(() => {
      this.rafId = null;
      this.renderFrame();
    });
  }

  public renderFrame(): TimelineFrameMetrics {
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
      styleResolver: this.styleResolver,
      interaction: this.interaction,
      hoveredEdgeId: this.hoveredEdgeId,
      hoveredColumnId: this.hoveredColumnId,
      viewportWidth: this.viewportWidth,
      viewportHeight: this.viewportHeight,
      dpr: this.dpr,
      enableOptimization: this.enableOptimization,
      enableOffscreenCache: this.enableOffscreenCache,
      caches: this.caches,
    });
    this.callbacks.onFrameMetrics?.(this.lastMetrics);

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
    this.caches.staticLayer.destroy();
    this.caches.backgroundEdgesLayer.destroy();
    this.unbindEvents();
  }

  private hitTestRulerColumn(sx: number, sy: number): TimelineColumnLayout<TColumnMeta> | null {
    if (!this.layout) return null;
    const { rulerHeight, laneHeaderWidth } = this.layout.geometry;
    if (sy < 0 || sy >= rulerHeight || sx < laneHeaderWidth) {
      return null;
    }
    const worldX = this.camera.screenToWorld(sx, sy).x;
    for (let i = 0; i < this.layout.columns.length; i += 1) {
      const col = this.layout.columns[i];
      if (!col) continue;
      if (worldX >= col.columnStartX && worldX <= col.columnEndX) {
        return col;
      }
    }
    return null;
  }

  private performHitTest(
    sx: number,
    sy: number,
    tolerancePx: number,
  ): TimelineEdgeLayout<TEdgeMeta> | null {
    if (!this.layout) return null;
    const cam = this.camera.getState();
    const world = this.camera.screenToWorld(sx, sy);
    const source = this.enableOptimization ? this.layout.edgeQuadtree : this.layout.edges;
    const resolver = this.styleResolver;
    const interaction = this.interaction;
    const hoveredEdgeId = this.hoveredEdgeId;

    const hit = hitTestEdge(source, world.x, world.y, {
      zoom: cam.zoom,
      tolerancePx,
      nodeTolerancePx: NODE_HIT_TOLERANCE_PX,
      enableNodeHit: resolveLodLevel(cam.zoom) >= 1,
      isPickable: resolver.isEdgePickable
        ? (edge) => resolver.isEdgePickable?.(edge, interaction) ?? true
        : undefined,
      getPriorityMultiplier: resolver.getEdgePickPriority
        ? (edge) => resolver.getEdgePickPriority?.(edge, interaction, hoveredEdgeId) ?? 1
        : undefined,
    });
    return hit?.edge ?? null;
  }

  private flushPendingHover(): void {
    const pos = this.pendingHoverPos;
    this.pendingHoverPos = null;
    if (!pos || !this.layout || this.isPointerDown) return;

    const { rulerHeight, laneHeaderWidth } = this.layout.geometry;
    if (pos.y < rulerHeight) {
      const col = this.hitTestRulerColumn(pos.x, pos.y);
      const nextColId = col?.id ?? null;
      const needsEdgeClear = this.hoveredEdgeId !== null;
      if (needsEdgeClear || nextColId !== this.hoveredColumnId) {
        this.hoveredEdgeId = null;
        this.hoveredColumnId = nextColId;
        this.callbacks.onHoverColumn?.(col);
        this.requestRender();
      }
      if (needsEdgeClear) {
        this.callbacks.onHoverEdge?.(null, null);
      }
      this.canvas.style.cursor = col ? "pointer" : "default";
      return;
    }

    if (pos.x < laneHeaderWidth) {
      if (this.hoveredEdgeId !== null || this.hoveredColumnId !== null) {
        this.hoveredEdgeId = null;
        this.hoveredColumnId = null;
        this.callbacks.onHoverEdge?.(null, null);
        this.callbacks.onHoverColumn?.(null);
        this.requestRender();
      }
      this.canvas.style.cursor = "grab";
      return;
    }

    const hit = this.performHitTest(pos.x, pos.y, BASE_HIT_TOLERANCE_PX);
    const hitId = hit?.id ?? null;

    if (hitId !== this.hoveredEdgeId || this.hoveredColumnId !== null) {
      this.hoveredEdgeId = hitId;
      if (this.hoveredColumnId !== null) {
        this.hoveredColumnId = null;
        this.callbacks.onHoverColumn?.(null);
      }
      this.requestRender();
    }
    this.callbacks.onHoverEdge?.(hit, hit ? pos : null);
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
    this.callbacks.onCameraChange?.(this.camera.getState());
  }

  private readonly handlePointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) return;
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
        if (this.hoveredEdgeId !== null) {
          this.hoveredEdgeId = null;
          this.callbacks.onHoverEdge?.(null, null);
        }
      }

      if (this.didDrag) {
        this.camera.pan(dx, dy);
        this.emitCameraChange();
        this.requestRender();
      }
      return;
    }

    if (!this.layout) return;
    const rect = this.canvas.getBoundingClientRect();
    this.pendingHoverPos = {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    };

    if (this.hoverRafId === null) {
      this.hoverRafId = window.requestAnimationFrame(() => {
        this.hoverRafId = null;
        this.flushPendingHover();
      });
    }
  };

  private readonly handlePointerLeave = (): void => {
    this.pendingHoverPos = null;
    if (this.hoveredEdgeId !== null || this.hoveredColumnId !== null) {
      this.hoveredEdgeId = null;
      this.hoveredColumnId = null;
      this.callbacks.onHoverColumn?.(null);
      this.requestRender();
    }
    this.callbacks.onHoverEdge?.(null, null);
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    if (!this.isPointerDown || event.pointerId !== this.activePointerId) return;
    this.isPointerDown = false;
    this.activePointerId = null;
    if (this.canvas.hasPointerCapture(event.pointerId)) {
      this.canvas.releasePointerCapture(event.pointerId);
    }
    this.canvas.style.cursor = "grab";

    if (this.didDrag || !this.layout) return;

    const rect = this.canvas.getBoundingClientRect();
    const sx = event.clientX - rect.left;
    const sy = event.clientY - rect.top;
    const { rulerHeight, laneHeaderWidth } = this.layout.geometry;

    if (sy >= 0 && sy < rulerHeight && sx >= laneHeaderWidth) {
      const col = this.hitTestRulerColumn(sx, sy);
      if (col) {
        this.callbacks.onClickColumn?.(col);
      }
      return;
    }

    if (sy < rulerHeight || sx < laneHeaderWidth) return;

    const hit = this.performHitTest(sx, sy, BASE_HIT_TOLERANCE_PX + 2);
    if (hit) {
      this.callbacks.onSelectEdge?.(hit);
    } else {
      this.callbacks.onSelectBackground?.();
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
    const rect = this.canvas.getBoundingClientRect();
    const sx = event.clientX - rect.left;
    const sy = event.clientY - rect.top;
    if (this.layout && sy < this.layout.geometry.rulerHeight) {
      return;
    }
    if (this.performHitTest(sx, sy, BASE_HIT_TOLERANCE_PX + 2) !== null) {
      return;
    }
    this.fitAll(true);
  };

  private bindEvents(): void {
    this.canvas.style.cursor = "grab";
    this.canvas.addEventListener("pointerdown", this.handlePointerDown);
    this.canvas.addEventListener("pointermove", this.handlePointerMove);
    this.canvas.addEventListener("pointerup", this.handlePointerUp);
    this.canvas.addEventListener("pointercancel", this.handlePointerUp);
    this.canvas.addEventListener("pointerleave", this.handlePointerLeave);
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
    this.canvas.removeEventListener("pointerup", this.handlePointerUp);
    this.canvas.removeEventListener("pointercancel", this.handlePointerUp);
    this.canvas.removeEventListener("pointerleave", this.handlePointerLeave);
    this.canvas.removeEventListener("wheel", this.handleWheel);
    this.canvas.removeEventListener("dblclick", this.handleDoubleClick);
  }
}
