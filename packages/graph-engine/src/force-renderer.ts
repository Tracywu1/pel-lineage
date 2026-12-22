import { Camera2D, type CameraState, type Point2D, type WorldBounds } from "./camera.js";
import { buildCameraCacheKey, OffscreenLayerCache } from "./offscreen-layers.js";
import {
  type LabelCandidate,
  type PlacedLabel,
  Quadtree,
  type Rect2D,
  resolveLabelPlacements,
} from "./quadtree.js";
import {
  CircularSpriteCache,
  type CircularSpriteCacheOptions,
  type SpriteSurface,
} from "./sprite-cache.js";
import type {
  Canvas2DContextLike,
  ForceEdgeInput,
  ForceEdgeRenderStyle,
  ForceFrameMetrics,
  ForceGraphData,
  ForceNodeInput,
  ForceNodeLabelStyle,
  ForceNodeRenderStyle,
  ForceRendererCallbacks,
  ForceStyleResolver,
  ForceTheme,
} from "./types.js";

export interface ForceLayeredCaches {
  readonly staticLayer: OffscreenLayerCache;
  readonly backgroundGraphLayer: OffscreenLayerCache;
}

export interface ForcePureRenderInput<
  TNodeMeta = unknown,
  TEdgeMeta = unknown,
  TInteraction = unknown,
> {
  readonly ctx: Canvas2DContextLike;
  readonly graph: ForceGraphData<TNodeMeta, TEdgeMeta>;
  readonly positions: Float32Array;
  readonly positionsVersion?: number;
  readonly graphVersion?: number;
  readonly nodeQuadtree: Quadtree<number> | null;
  readonly nodeIndexById: ReadonlyMap<string, number>;
  readonly camera: Camera2D;
  readonly styleResolver: ForceStyleResolver<TNodeMeta, TEdgeMeta, TInteraction>;
  readonly interaction: TInteraction;
  readonly hoveredNodeId?: string | null;
  readonly hoveredEdgeId?: string | null;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly dpr: number;
  readonly enableOptimization?: boolean;
  readonly enableOffscreenCache?: boolean;
  readonly caches?: ForceLayeredCaches | null;
  readonly spriteCache?: CircularSpriteCache | null;
}

export interface ForceRendererOptions<
  TNodeMeta = unknown,
  TEdgeMeta = unknown,
  TInteraction = unknown,
> {
  readonly canvas: HTMLCanvasElement;
  readonly styleResolver: ForceStyleResolver<TNodeMeta, TEdgeMeta, TInteraction>;
  readonly initialInteraction: TInteraction;
  readonly spriteCacheOptions?: CircularSpriteCacheOptions;
  readonly enableOptimization?: boolean;
  readonly enableOffscreenCache?: boolean;
  readonly callbacks?: ForceRendererCallbacks<TNodeMeta, TEdgeMeta>;
}

const DEFAULT_NODE_LABEL_FONT =
  '600 11px "Inter", "JetBrains Mono", "PingFang SC", "Microsoft YaHei", ui-sans-serif, system-ui, sans-serif';
const DEFAULT_BADGE_FONT =
  '700 10px "JetBrains Mono", "Cascadia Mono", "PingFang SC", ui-monospace, monospace';
const DEFAULT_WATERMARK_FONT =
  '800 italic 18px "Inter", "JetBrains Mono", "PingFang SC", ui-sans-serif, system-ui, sans-serif';
const DRAG_THRESHOLD_PX = 4;

/**
 * Computes screen-space placement for an edge micro-badge, displacing it along the
 * edge normal whenever adjacent nodes are close enough to crowd the badge.
 */
export function computePathEdgeBadgePlacement(params: {
  readonly sx: number;
  readonly sy: number;
  readonly tx: number;
  readonly ty: number;
  readonly badgeWidth: number;
  readonly badgeHeight: number;
  readonly startNodeRadiusPx: number;
  readonly endNodeRadiusPx: number;
  readonly edgeIndex: number;
  readonly viewportCenterX: number;
  readonly viewportCenterY: number;
}): {
  readonly centerX: number;
  readonly centerY: number;
  readonly midX: number;
  readonly midY: number;
  readonly displaced: boolean;
} {
  const {
    sx,
    sy,
    tx,
    ty,
    badgeWidth,
    badgeHeight,
    startNodeRadiusPx,
    endNodeRadiusPx,
    edgeIndex,
    viewportCenterX,
    viewportCenterY,
  } = params;
  const midX = (sx + tx) * 0.5;
  const midY = (sy + ty) * 0.5;
  const dx = tx - sx;
  const dy = ty - sy;
  const segLen = Math.hypot(dx, dy);

  const requiredClearance = badgeWidth + startNodeRadiusPx + endNodeRadiusPx + 20;
  if (segLen >= requiredClearance || segLen < 1e-3) {
    return { centerX: midX, centerY: midY, midX, midY, displaced: false };
  }

  let nx = -dy / segLen;
  let ny = dx / segLen;

  const awayDot = (midX - viewportCenterX) * nx + (midY - viewportCenterY) * ny;
  if (awayDot < 0) {
    nx = -nx;
    ny = -ny;
  }
  if (edgeIndex % 2 === 1) {
    nx = -nx;
    ny = -ny;
  }

  const maxEndpointR = Math.max(startNodeRadiusPx, endNodeRadiusPx);
  const offsetDist = Math.max(24, maxEndpointR + badgeHeight * 0.5 + 10);
  return {
    centerX: midX + nx * offsetDist,
    centerY: midY + ny * offsetDist,
    midX,
    midY,
    displaced: true,
  };
}

export function computePositionsBounds(
  nodeCount: number,
  positions: Float32Array,
  padding = 60,
): WorldBounds {
  if (nodeCount === 0 || positions.length < 2) {
    return { minX: -240, minY: -240, maxX: 240, maxY: 240 };
  }
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < nodeCount; i += 1) {
    const px = positions[i * 2];
    const py = positions[i * 2 + 1];
    if (px === undefined || py === undefined || !Number.isFinite(px) || !Number.isFinite(py)) {
      continue;
    }
    if (px < minX) minX = px;
    if (py < minY) minY = py;
    if (px > maxX) maxX = px;
    if (py > maxY) maxY = py;
  }
  if (!Number.isFinite(minX)) {
    return { minX: -240, minY: -240, maxX: 240, maxY: 240 };
  }
  return {
    minX: minX - padding,
    minY: minY - padding,
    maxX: maxX + padding,
    maxY: maxY + padding,
  };
}

export function buildNodePositionQuadtree<TNodeMeta>(
  nodes: readonly ForceNodeInput<TNodeMeta>[],
  positions: Float32Array,
): Quadtree<number> {
  const bounds = computePositionsBounds(nodes.length, positions, 80);
  const tree = new Quadtree<number>(bounds, { maxObjects: 8, maxDepth: 9 });
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    const px = positions[i * 2];
    const py = positions[i * 2 + 1];
    if (
      !node ||
      px === undefined ||
      py === undefined ||
      !Number.isFinite(px) ||
      !Number.isFinite(py)
    ) {
      continue;
    }
    const r = Math.max(4, node.radius) + 4;
    tree.insert({ minX: px - r, minY: py - r, maxX: px + r, maxY: py + r }, i);
  }
  return tree;
}

export function buildEdgePositionQuadtree<TEdgeMeta>(
  edges: readonly ForceEdgeInput<TEdgeMeta>[],
  nodeIndexById: ReadonlyMap<string, number>,
  positions: Float32Array,
  worldBounds: WorldBounds,
): Quadtree<number> {
  const tree = new Quadtree<number>(worldBounds, { maxObjects: 16, maxDepth: 9 });
  for (let i = 0; i < edges.length; i += 1) {
    const edge = edges[i];
    if (!edge) continue;
    const sIdx = nodeIndexById.get(edge.source);
    const tIdx = nodeIndexById.get(edge.target);
    if (sIdx === undefined || tIdx === undefined) continue;
    const ax = positions[sIdx * 2];
    const ay = positions[sIdx * 2 + 1];
    const bx = positions[tIdx * 2];
    const by = positions[tIdx * 2 + 1];
    if (ax === undefined || ay === undefined || bx === undefined || by === undefined) continue;
    tree.insert(
      {
        minX: Math.min(ax, bx),
        minY: Math.min(ay, by),
        maxX: Math.max(ax, bx),
        maxY: Math.max(ay, by),
      },
      i,
    );
  }
  return tree;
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
  const lenSq = abx * abx + aby * aby;
  if (lenSq <= 1e-6) {
    const dx = px - ax;
    const dy = py - ay;
    return dx * dx + dy * dy;
  }
  let t = ((px - ax) * abx + (py - ay) * aby) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const cx = ax + abx * t;
  const cy = ay + aby * t;
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy;
}

function estimateTextWidth(text: string, paddingX: number, ctx?: Canvas2DContextLike): number {
  if (ctx) {
    return Math.ceil(ctx.measureText(text).width) + paddingX;
  }
  let units = 0;
  for (let i = 0; i < text.length; i += 1) {
    units += text.charCodeAt(i) > 0xff ? 1.7 : 0.95;
  }
  return Math.ceil(units * 6.4) + paddingX;
}

function drawSubtleDotGrid(
  ctx: Canvas2DContextLike,
  cam: CameraState,
  viewportWidth: number,
  viewportHeight: number,
  gridColor: string,
): void {
  const worldStep = cam.zoom < 0.55 ? 160 : cam.zoom < 1.2 ? 96 : 64;
  const screenStep = worldStep * cam.zoom;
  if (screenStep < 22) return;

  const startX = ((cam.x % screenStep) + screenStep) % screenStep;
  const startY = ((cam.y % screenStep) + screenStep) % screenStep;

  ctx.fillStyle = gridColor;
  for (let x = startX; x < viewportWidth; x += screenStep) {
    const rx = Math.round(x);
    for (let y = startY; y < viewportHeight; y += screenStep) {
      ctx.fillRect(rx, Math.round(y), 1.5, 1.5);
    }
  }
}

function drawCircularSpriteWithRing(params: {
  readonly ctx: Canvas2DContextLike;
  readonly sprite: SpriteSurface;
  readonly theme: ForceTheme;
  readonly cx: number;
  readonly cy: number;
  readonly radius: number;
  readonly ringColor: string;
  readonly ringWidth: number;
  readonly whiteHaloWidth?: number;
  readonly outerHairlineColor?: string;
  readonly outerHairlineWidth?: number;
  readonly dimmed?: boolean;
}): void {
  const {
    ctx,
    sprite,
    theme,
    cx,
    cy,
    radius,
    ringColor,
    ringWidth,
    whiteHaloWidth = 0,
    outerHairlineColor,
    outerHairlineWidth = 0,
    dimmed = false,
  } = params;

  if (whiteHaloWidth > 0) {
    ctx.beginPath();
    ctx.arc(cx, cy, radius + whiteHaloWidth, 0, Math.PI * 2);
    ctx.fillStyle = theme.surfaceElevated;
    ctx.fill();
  }

  const drawSize = radius * 2;
  if (ctx.drawImage) {
    if (dimmed) {
      const prevAlpha = ctx.globalAlpha ?? 1;
      ctx.globalAlpha = 0.28;
      ctx.drawImage(sprite, cx - radius, cy - radius, drawSize, drawSize);
      ctx.globalAlpha = prevAlpha;

      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fillStyle = theme.dimmedVeilColor;
      ctx.fill();
    } else {
      ctx.drawImage(sprite, cx - radius, cy - radius, drawSize, drawSize);
    }
  } else {
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = dimmed ? theme.surfaceMuted : theme.surfaceElevated;
    ctx.fill();
  }

  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.strokeStyle = ringColor;
  ctx.lineWidth = ringWidth;
  ctx.stroke();

  if (outerHairlineColor && outerHairlineWidth > 0) {
    ctx.beginPath();
    ctx.arc(cx, cy, radius + ringWidth * 0.5 + outerHairlineWidth * 1.4, 0, Math.PI * 2);
    ctx.strokeStyle = outerHairlineColor;
    ctx.lineWidth = outerHairlineWidth;
    ctx.stroke();
  }
}

function drawStyledForceNode(
  ctx: Canvas2DContextLike,
  px: number,
  py: number,
  style: ForceNodeRenderStyle,
  invZoom: number,
  theme: ForceTheme,
  spriteCache: CircularSpriteCache | null,
): number {
  const radius =
    style.minScreenRadius !== undefined
      ? Math.max(style.radius, style.minScreenRadius * invZoom)
      : style.radius;

  if (style.showSprite && spriteCache) {
    const { sprite } = spriteCache.getNodeSprite(
      style.spriteImageUrl,
      style.spriteFallbackLabel ?? "",
      style.spriteFallbackRingColor ?? style.ringColor,
    );
    if (sprite) {
      drawCircularSpriteWithRing({
        ctx,
        sprite,
        theme,
        cx: px,
        cy: py,
        radius,
        ringColor: style.ringColor,
        ringWidth: style.ringWidth * invZoom,
        whiteHaloWidth: (style.whiteHaloWidth ?? 0) * invZoom,
        outerHairlineColor: style.outerHairlineColor,
        outerHairlineWidth: (style.outerHairlineWidth ?? 0) * invZoom,
        dimmed: style.dimmed,
      });
      return radius;
    }
  }

  if (style.whiteHaloWidth && style.whiteHaloWidth > 0) {
    ctx.beginPath();
    ctx.arc(px, py, radius + style.whiteHaloWidth * invZoom, 0, Math.PI * 2);
    ctx.fillStyle = theme.surfaceElevated;
    ctx.fill();
  }

  ctx.beginPath();
  ctx.arc(px, py, radius, 0, Math.PI * 2);
  ctx.fillStyle = style.fillColor;
  ctx.fill();
  if (style.ringWidth > 0) {
    ctx.strokeStyle = style.ringColor;
    ctx.lineWidth = style.ringWidth * invZoom;
    ctx.stroke();
  }

  if (style.outerHairlineColor && style.outerHairlineWidth && style.outerHairlineWidth > 0) {
    ctx.beginPath();
    ctx.arc(
      px,
      py,
      radius + (style.ringWidth * 0.5 + style.outerHairlineWidth * 1.4) * invZoom,
      0,
      Math.PI * 2,
    );
    ctx.strokeStyle = style.outerHairlineColor;
    ctx.lineWidth = style.outerHairlineWidth * invZoom;
    ctx.stroke();
  }

  if (style.innerDotColor && style.innerDotRadius && style.innerDotRadius > 0) {
    ctx.beginPath();
    ctx.arc(px, py, style.innerDotRadius, 0, Math.PI * 2);
    ctx.fillStyle = style.innerDotColor;
    ctx.fill();
  }

  return radius;
}

function drawPlacedForceLabels(
  ctx: Canvas2DContextLike,
  placed: readonly PlacedLabel<ForceNodeLabelStyle>[],
  font: string,
): void {
  if (placed.length === 0) return;

  ctx.save();
  ctx.font = font;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineWidth = 1;

  for (let i = 0; i < placed.length; i += 1) {
    const label = placed[i];
    if (!label) continue;
    const { x, y, width, height, meta } = label;
    const rx = Math.round(x) + 0.5;
    const ry = Math.round(y) + 0.5;
    const rw = Math.round(width);
    const rh = Math.round(height);

    ctx.fillStyle = meta.fillColor;
    ctx.fillRect(rx, ry, rw, rh);
    if (meta.borderColor) {
      ctx.strokeStyle = meta.borderColor;
      ctx.strokeRect(rx, ry, rw, rh);
    }
    ctx.fillStyle = meta.textColor;
    ctx.fillText(meta.text, rx + rw * 0.5, ry + rh * 0.5 + 0.5);
  }

  ctx.restore();
}

/**
 * Pure single-frame render pipeline for generic ForceGraph datasets with 3-layer offscreen caching:
 * - Layer 0 (staticLayer): arena background, dot grid, optional cluster watermarks
 * - Layer 1 (backgroundGraphLayer): quiet background edges & dimmed/regular nodes
 * - Layer 2 (main canvas): blit L0+L1 + focus/path edges, featured/highlighted nodes, edge badges, labels
 */
export function renderForceFrame<TNodeMeta, TEdgeMeta, TInteraction>(
  input: ForcePureRenderInput<TNodeMeta, TEdgeMeta, TInteraction>,
): ForceFrameMetrics {
  const start = performance.now();
  const {
    ctx,
    graph,
    positions,
    positionsVersion = 0,
    graphVersion = 0,
    nodeQuadtree,
    nodeIndexById,
    camera,
    styleResolver,
    interaction,
    hoveredNodeId = null,
    hoveredEdgeId = null,
    viewportWidth,
    viewportHeight,
    dpr,
    enableOptimization = true,
    enableOffscreenCache = true,
    caches = null,
    spriteCache = null,
  } = input;

  const cam = camera.getState();
  const invZoom = 1 / Math.max(0.25, cam.zoom);
  const { theme } = styleResolver;
  const canBlit = Boolean(enableOffscreenCache && caches && ctx.drawImage);

  const totalNodes = graph.nodes.length;
  const totalEdges = graph.edges.length;
  let visibleNodesCount = 0;
  let visibleEdgesCount = 0;
  let labelsDrawn = 0;
  let layer0CacheHit = false;
  let layer1CacheHit = false;

  const styleCtx = {
    interaction,
    zoom: cam.zoom,
    invZoom,
    hoveredNodeId,
    hoveredEdgeId,
  };

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const camKey = buildCameraCacheKey(cam.x, cam.y, cam.zoom);
  const bgSignature = styleResolver.getBackgroundCacheSignature(
    interaction,
    hoveredNodeId,
    hoveredEdgeId,
  );
  const layer0Key = `FL0:${graphVersion}:${positionsVersion}:${camKey}:${viewportWidth}x${viewportHeight}@${dpr}:${bgSignature}`;
  const layer1Key = `FL1:${layer0Key}:${enableOptimization ? 1 : 0}`;

  const paintLayer0 = (targetCtx: Canvas2DContextLike): void => {
    targetCtx.fillStyle = theme.canvasBg;
    targetCtx.fillRect(0, 0, viewportWidth, viewportHeight);
    drawSubtleDotGrid(targetCtx, cam, viewportWidth, viewportHeight, theme.gridColor);

    if (
      styleResolver.resolveClusterWatermark &&
      totalNodes >= 12 &&
      positions.length >= totalNodes * 2
    ) {
      const clusterBuckets = new Map<string, { sumX: number; sumY: number; count: number }>();
      for (let i = 0; i < totalNodes; i += 1) {
        const node = graph.nodes[i];
        const clusterId = node?.clusterId;
        if (!clusterId) continue;
        const px = positions[i * 2];
        const py = positions[i * 2 + 1];
        if (px === undefined || py === undefined || !Number.isFinite(px) || !Number.isFinite(py)) {
          continue;
        }
        const bucket = clusterBuckets.get(clusterId) ?? { sumX: 0, sumY: 0, count: 0 };
        bucket.sumX += px;
        bucket.sumY += py;
        bucket.count += 1;
        clusterBuckets.set(clusterId, bucket);
      }

      targetCtx.save();
      targetCtx.textAlign = "center";
      targetCtx.textBaseline = "middle";
      for (const [clusterId, bucket] of clusterBuckets.entries()) {
        const wm = styleResolver.resolveClusterWatermark(clusterId, bucket.count, styleCtx);
        if (!wm) continue;
        const sx = (bucket.sumX / bucket.count) * cam.zoom + cam.x;
        const sy = (bucket.sumY / bucket.count) * cam.zoom + cam.y;
        if (sx < 40 || sx > viewportWidth - 40 || sy < 72 || sy > viewportHeight - 64) {
          continue;
        }
        targetCtx.font = wm.font ?? theme.watermarkFont ?? DEFAULT_WATERMARK_FONT;
        targetCtx.fillStyle = wm.color;
        targetCtx.fillText(wm.text, sx, sy);
      }
      targetCtx.restore();
    }
  };

  // 1. Layer 0: Arena background + dot matrix + cluster watermarks
  if (canBlit && caches && ctx.drawImage) {
    const l0 = caches.staticLayer.ensureRendered(
      layer0Key,
      viewportWidth,
      viewportHeight,
      dpr,
      paintLayer0,
    );
    if (l0) {
      layer0CacheHit = l0.hit;
      ctx.drawImage(l0.surface, 0, 0, viewportWidth, viewportHeight);
    } else {
      paintLayer0(ctx);
    }
  } else {
    paintLayer0(ctx);
  }

  if (totalNodes > 0 && positions.length >= totalNodes * 2) {
    const padWorld = 64 * invZoom;
    const visibleWorld = camera.getVisibleWorldBounds(viewportWidth, viewportHeight, padWorld);

    const visibleNodeIndices =
      enableOptimization && nodeQuadtree
        ? nodeQuadtree.query(visibleWorld)
        : Array.from({ length: totalNodes }, (_, idx) => idx);
    visibleNodesCount = visibleNodeIndices.length;

    // Classify edges into background / focus / path
    const quietEdges: Array<{
      sIdx: number;
      tIdx: number;
      style: ForceEdgeRenderStyle;
    }> = [];
    const focusEdges: Array<{
      sIdx: number;
      tIdx: number;
      edge: ForceEdgeInput<TEdgeMeta>;
      style: ForceEdgeRenderStyle;
    }> = [];
    const pathEdges: Array<{
      sIdx: number;
      tIdx: number;
      edge: ForceEdgeInput<TEdgeMeta>;
      style: ForceEdgeRenderStyle;
    }> = [];

    for (let i = 0; i < totalEdges; i += 1) {
      const edge = graph.edges[i];
      if (!edge) continue;
      const sIdx = nodeIndexById.get(edge.source);
      const tIdx = nodeIndexById.get(edge.target);
      if (sIdx === undefined || tIdx === undefined) continue;
      const sx = positions[sIdx * 2] ?? 0;
      const sy = positions[sIdx * 2 + 1] ?? 0;
      const tx = positions[tIdx * 2] ?? 0;
      const ty = positions[tIdx * 2 + 1] ?? 0;

      if (enableOptimization) {
        if (
          Math.max(sx, tx) < visibleWorld.minX ||
          Math.min(sx, tx) > visibleWorld.maxX ||
          Math.max(sy, ty) < visibleWorld.minY ||
          Math.min(sy, ty) > visibleWorld.maxY
        ) {
          continue;
        }
      }
      visibleEdgesCount += 1;

      const style = styleResolver.resolveEdgeStyle(edge, styleCtx);
      if (style.tier === "path") {
        pathEdges.push({ sIdx, tIdx, edge, style });
      } else if (style.tier === "focus") {
        focusEdges.push({ sIdx, tIdx, edge, style });
      } else {
        quietEdges.push({ sIdx, tIdx, style });
      }
    }

    // Classify visible nodes into tiers
    const dimmedNodes: Array<{
      idx: number;
      node: ForceNodeInput<TNodeMeta>;
      style: ForceNodeRenderStyle;
    }> = [];
    const regularNodes: Array<{
      idx: number;
      node: ForceNodeInput<TNodeMeta>;
      style: ForceNodeRenderStyle;
    }> = [];
    const featuredNodes: Array<{
      idx: number;
      node: ForceNodeInput<TNodeMeta>;
      style: ForceNodeRenderStyle;
    }> = [];
    const highlightedNodes: Array<{
      idx: number;
      node: ForceNodeInput<TNodeMeta>;
      style: ForceNodeRenderStyle;
    }> = [];

    for (let i = 0; i < visibleNodeIndices.length; i += 1) {
      const idx = visibleNodeIndices[i];
      if (idx === undefined) continue;
      const node = graph.nodes[idx];
      if (!node) continue;
      const style = styleResolver.resolveNodeStyle(node, styleCtx);
      if (style.tier === "highlighted") {
        highlightedNodes.push({ idx, node, style });
      } else if (style.tier === "featured") {
        featuredNodes.push({ idx, node, style });
      } else if (style.tier === "dimmed") {
        dimmedNodes.push({ idx, node, style });
      } else {
        regularNodes.push({ idx, node, style });
      }
    }

    const renderedScreenRadiusById = new Map<string, number>();

    const paintLayer1Background = (targetCtx: Canvas2DContextLike): void => {
      targetCtx.save();
      targetCtx.translate(cam.x, cam.y);
      targetCtx.scale(cam.zoom, cam.zoom);
      targetCtx.lineCap = "round";

      for (let i = 0; i < quietEdges.length; i += 1) {
        const item = quietEdges[i];
        if (!item) continue;
        targetCtx.beginPath();
        targetCtx.moveTo(positions[item.sIdx * 2] ?? 0, positions[item.sIdx * 2 + 1] ?? 0);
        targetCtx.lineTo(positions[item.tIdx * 2] ?? 0, positions[item.tIdx * 2 + 1] ?? 0);
        targetCtx.strokeStyle = item.style.strokeColor;
        targetCtx.lineWidth = item.style.lineWidth * invZoom;
        targetCtx.stroke();
      }

      for (let i = 0; i < dimmedNodes.length; i += 1) {
        const item = dimmedNodes[i];
        if (!item) continue;
        const r = drawStyledForceNode(
          targetCtx,
          positions[item.idx * 2] ?? 0,
          positions[item.idx * 2 + 1] ?? 0,
          item.style,
          invZoom,
          theme,
          spriteCache,
        );
        renderedScreenRadiusById.set(item.node.id, r * cam.zoom);
      }

      for (let i = 0; i < regularNodes.length; i += 1) {
        const item = regularNodes[i];
        if (!item) continue;
        const r = drawStyledForceNode(
          targetCtx,
          positions[item.idx * 2] ?? 0,
          positions[item.idx * 2 + 1] ?? 0,
          item.style,
          invZoom,
          theme,
          spriteCache,
        );
        renderedScreenRadiusById.set(item.node.id, r * cam.zoom);
      }

      targetCtx.restore();
    };

    // 2. Layer 1: Quiet background edges & dimmed/regular nodes
    if (canBlit && caches && ctx.drawImage) {
      const l1 = caches.backgroundGraphLayer.ensureRendered(
        layer1Key,
        viewportWidth,
        viewportHeight,
        dpr,
        paintLayer1Background,
      );
      if (l1) {
        layer1CacheHit = l1.hit;
        ctx.drawImage(l1.surface, 0, 0, viewportWidth, viewportHeight);
      } else {
        paintLayer1Background(ctx);
      }
    } else {
      paintLayer1Background(ctx);
    }

    // Populate screen radii for cached Layer 1 nodes if hit
    if (layer1CacheHit) {
      for (let i = 0; i < dimmedNodes.length; i += 1) {
        const item = dimmedNodes[i];
        if (!item) continue;
        const r =
          item.style.minScreenRadius !== undefined
            ? Math.max(item.style.radius, item.style.minScreenRadius * invZoom)
            : item.style.radius;
        renderedScreenRadiusById.set(item.node.id, r * cam.zoom);
      }
      for (let i = 0; i < regularNodes.length; i += 1) {
        const item = regularNodes[i];
        if (!item) continue;
        const r =
          item.style.minScreenRadius !== undefined
            ? Math.max(item.style.radius, item.style.minScreenRadius * invZoom)
            : item.style.radius;
        renderedScreenRadiusById.set(item.node.id, r * cam.zoom);
      }
    }

    // 3. Layer 2: Interactive focus/path edges + featured & highlighted nodes
    ctx.save();
    ctx.translate(cam.x, cam.y);
    ctx.scale(cam.zoom, cam.zoom);
    ctx.lineCap = "round";

    for (let i = 0; i < focusEdges.length; i += 1) {
      const item = focusEdges[i];
      if (!item) continue;
      ctx.beginPath();
      ctx.moveTo(positions[item.sIdx * 2] ?? 0, positions[item.sIdx * 2 + 1] ?? 0);
      ctx.lineTo(positions[item.tIdx * 2] ?? 0, positions[item.tIdx * 2 + 1] ?? 0);
      ctx.strokeStyle = item.style.strokeColor;
      ctx.lineWidth = item.style.lineWidth * invZoom;
      ctx.stroke();
    }

    for (let i = 0; i < pathEdges.length; i += 1) {
      const item = pathEdges[i];
      if (!item) continue;
      const sx = positions[item.sIdx * 2] ?? 0;
      const sy = positions[item.sIdx * 2 + 1] ?? 0;
      const tx = positions[item.tIdx * 2] ?? 0;
      const ty = positions[item.tIdx * 2 + 1] ?? 0;
      if (item.style.underStrokeColor && item.style.underStrokeWidth) {
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(tx, ty);
        ctx.strokeStyle = item.style.underStrokeColor;
        ctx.lineWidth = item.style.underStrokeWidth * invZoom;
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(tx, ty);
      ctx.strokeStyle = item.style.strokeColor;
      ctx.lineWidth = item.style.lineWidth * invZoom;
      ctx.stroke();
    }

    featuredNodes.sort((a, b) => (a.style.zPriority ?? 0) - (b.style.zPriority ?? 0));
    for (let i = 0; i < featuredNodes.length; i += 1) {
      const item = featuredNodes[i];
      if (!item) continue;
      const r = drawStyledForceNode(
        ctx,
        positions[item.idx * 2] ?? 0,
        positions[item.idx * 2 + 1] ?? 0,
        item.style,
        invZoom,
        theme,
        spriteCache,
      );
      renderedScreenRadiusById.set(item.node.id, r * cam.zoom);
    }

    highlightedNodes.sort((a, b) => (a.style.zPriority ?? 0) - (b.style.zPriority ?? 0));
    for (let i = 0; i < highlightedNodes.length; i += 1) {
      const item = highlightedNodes[i];
      if (!item) continue;
      const r = drawStyledForceNode(
        ctx,
        positions[item.idx * 2] ?? 0,
        positions[item.idx * 2 + 1] ?? 0,
        item.style,
        invZoom,
        theme,
        spriteCache,
      );
      renderedScreenRadiusById.set(item.node.id, r * cam.zoom);
    }
    ctx.restore();

    // 4. Screen-space micro-badges along path edges
    const occupiedBadgeRects: Rect2D[] = [];
    const badgedEdges = pathEdges.filter((p) => p.style.badge);
    if (badgedEdges.length > 0) {
      ctx.save();
      ctx.font = theme.badgeFont ?? DEFAULT_BADGE_FONT;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      for (let i = 0; i < badgedEdges.length; i += 1) {
        const item = badgedEdges[i];
        const badge = item?.style.badge;
        if (!item || !badge) continue;
        const sx = (positions[item.sIdx * 2] ?? 0) * cam.zoom + cam.x;
        const sy = (positions[item.sIdx * 2 + 1] ?? 0) * cam.zoom + cam.y;
        const tx = (positions[item.tIdx * 2] ?? 0) * cam.zoom + cam.x;
        const ty = (positions[item.tIdx * 2 + 1] ?? 0) * cam.zoom + cam.y;

        const bw = estimateTextWidth(badge.text, 12, ctx);
        const bh = 18;
        const startR = renderedScreenRadiusById.get(item.edge.source) ?? 16;
        const endR = renderedScreenRadiusById.get(item.edge.target) ?? 16;

        const placement = computePathEdgeBadgePlacement({
          sx,
          sy,
          tx,
          ty,
          badgeWidth: bw,
          badgeHeight: bh,
          startNodeRadiusPx: startR,
          endNodeRadiusPx: endR,
          edgeIndex: i,
          viewportCenterX: viewportWidth * 0.5,
          viewportCenterY: viewportHeight * 0.5,
        });

        if (placement.displaced) {
          ctx.beginPath();
          ctx.moveTo(placement.midX, placement.midY);
          ctx.lineTo(placement.centerX, placement.centerY);
          ctx.strokeStyle = badge.leaderColor;
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }

        const rx = Math.round(placement.centerX - bw * 0.5) + 0.5;
        const ry = Math.round(placement.centerY - bh * 0.5) + 0.5;
        ctx.fillStyle = badge.fillColor;
        ctx.fillRect(rx, ry, bw, bh);
        ctx.strokeStyle = badge.borderColor;
        ctx.lineWidth = 1.4;
        ctx.strokeRect(rx, ry, bw, bh);
        ctx.fillStyle = badge.textColor;
        ctx.fillText(badge.text, rx + bw * 0.5, ry + bh * 0.5 + 0.5);

        occupiedBadgeRects.push({
          minX: rx - 4,
          minY: ry - 4,
          maxX: rx + bw + 4,
          maxY: ry + bh + 4,
        });
        labelsDrawn += 1;
      }

      ctx.restore();
    }

    // 5. Screen-space node labels with Quadtree zero-overlap collision avoidance
    const labelFont = theme.nodeLabelFont ?? DEFAULT_NODE_LABEL_FONT;
    ctx.font = labelFont;
    const labelCandidates: LabelCandidate<ForceNodeLabelStyle>[] = [];
    const labelViewport: Rect2D = {
      minX: 12,
      minY: 64,
      maxX: Math.max(40, viewportWidth - 12),
      maxY: Math.max(88, viewportHeight - 64),
    };

    const allStyledNodes = [...highlightedNodes, ...featuredNodes, ...regularNodes, ...dimmedNodes];
    for (let i = 0; i < allStyledNodes.length; i += 1) {
      const item = allStyledNodes[i];
      const lbl = item?.style.label;
      if (!item || !lbl) continue;
      const sx = (positions[item.idx * 2] ?? 0) * cam.zoom + cam.x;
      const sy = (positions[item.idx * 2 + 1] ?? 0) * cam.zoom + cam.y;
      if (
        sx < labelViewport.minX - 40 ||
        sx > labelViewport.maxX + 40 ||
        sy < labelViewport.minY - 24 ||
        sy > labelViewport.maxY + 24
      ) {
        continue;
      }

      const rScreen = renderedScreenRadiusById.get(item.node.id) ?? item.style.radius * cam.zoom;
      const width = estimateTextWidth(lbl.text, 10, ctx);
      const height = 18;
      const yOffset = Math.max(15, rScreen + 12);

      labelCandidates.push({
        id: `node-${item.node.id}`,
        anchorX: sx,
        anchorY: sy,
        width,
        height,
        priority: lbl.priority,
        padding: lbl.padding ?? 5,
        offsets: [
          { dx: 0, dy: yOffset },
          { dx: 0, dy: -yOffset },
          { dx: width * 0.5 + rScreen + 8, dy: 0 },
          { dx: -(width * 0.5 + rScreen + 8), dy: 0 },
          { dx: 0, dy: yOffset + 20 },
          { dx: 0, dy: -(yOffset + 20) },
        ],
        meta: lbl,
      });
    }

    if (enableOptimization) {
      const resolved = resolveLabelPlacements(labelCandidates, labelViewport);
      const filtered =
        occupiedBadgeRects.length === 0
          ? resolved.placed
          : resolved.placed.filter((lbl) => {
              if (lbl.meta.bypassBadgeAvoidance) return true;
              for (let b = 0; b < occupiedBadgeRects.length; b += 1) {
                const badge = occupiedBadgeRects[b];
                if (
                  badge &&
                  !(
                    lbl.bounds.maxX < badge.minX ||
                    lbl.bounds.minX > badge.maxX ||
                    lbl.bounds.maxY < badge.minY ||
                    lbl.bounds.minY > badge.maxY
                  )
                ) {
                  return false;
                }
              }
              return true;
            });
      drawPlacedForceLabels(ctx, filtered, labelFont);
      labelsDrawn += filtered.length;
    } else {
      ctx.save();
      ctx.font = labelFont;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const cap = Math.min(labelCandidates.length, 600);
      for (let i = 0; i < cap; i += 1) {
        const c = labelCandidates[i];
        if (!c) continue;
        ctx.fillStyle = c.meta.textColor;
        ctx.fillText(c.meta.text, c.anchorX, c.anchorY + 14);
        labelsDrawn += 1;
      }
      ctx.restore();
    }
  }

  ctx.restore();

  return {
    totalNodes,
    visibleNodes: visibleNodesCount,
    totalEdges,
    visibleEdges: visibleEdgesCount,
    labelsDrawn,
    frameTimeMs: performance.now() - start,
    optimizationEnabled: enableOptimization,
    offscreenCacheEnabled: canBlit,
    layer0CacheHit,
    layer1CacheHit,
    timestamp: performance.now(),
  };
}

/**
 * Interactive browser Canvas2D controller for generic ForceGraph datasets.
 * Supports 3-layer offscreen caching, Quadtree node & edge picking, pan/zoom,
 * smooth camera flights, circular sprite caching, and live node dragging.
 */
export class ForceCanvasRenderer<TNodeMeta = unknown, TEdgeMeta = unknown, TInteraction = unknown> {
  public readonly camera: Camera2D;

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly spriteCache: CircularSpriteCache;
  private readonly caches: ForceLayeredCaches;
  private readonly callbacks: ForceRendererCallbacks<TNodeMeta, TEdgeMeta>;

  private styleResolver: ForceStyleResolver<TNodeMeta, TEdgeMeta, TInteraction>;
  private interaction: TInteraction;
  private enableOptimization: boolean;
  private enableOffscreenCache: boolean;

  private graph: ForceGraphData<TNodeMeta, TEdgeMeta> | null = null;
  private graphVersion = 0;
  private positionsVersion = 0;
  private nodeIndexById = new Map<string, number>();
  private positions: Float32Array = new Float32Array(0);
  private nodeQuadtree: Quadtree<number> | null = null;
  private edgeQuadtree: Quadtree<number> | null = null;

  private hoveredNodeId: string | null = null;
  private hoveredEdgeId: string | null = null;

  private viewportWidth = 1280;
  private viewportHeight = 720;
  private dpr = 1;
  private rafId: number | null = null;
  private hoverRafId: number | null = null;
  private pendingHoverPos: Point2D | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private destroyed = false;
  private wasAnimating = false;

  // Pointer drag state
  private pointerDown = false;
  private pointerStartX = 0;
  private pointerStartY = 0;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private didDrag = false;
  private draggingNodeIndex: number | null = null;
  private draggingNodeActive = false;

  constructor(options: ForceRendererOptions<TNodeMeta, TEdgeMeta, TInteraction>) {
    this.canvas = options.canvas;
    const context = this.canvas.getContext("2d");
    if (!context) {
      throw new Error("Unable to acquire 2D canvas context for ForceCanvasRenderer");
    }
    this.ctx = context;
    this.styleResolver = options.styleResolver;
    this.interaction = options.initialInteraction;
    this.enableOptimization = options.enableOptimization ?? true;
    this.enableOffscreenCache = options.enableOffscreenCache ?? true;
    this.callbacks = options.callbacks ?? {};
    this.camera = new Camera2D({ minZoom: 0.15, maxZoom: 4.5 });
    this.caches = {
      staticLayer: new OffscreenLayerCache(),
      backgroundGraphLayer: new OffscreenLayerCache(),
    };
    this.spriteCache = new CircularSpriteCache({
      spriteSize: 160,
      portraitVerticalBias: 0.2,
      ...options.spriteCacheOptions,
      onSpriteReady: () => {
        this.caches.backgroundGraphLayer.invalidate();
        this.scheduleRender();
      },
    });

    this.resizeToContainer();
    this.bindEvents();
  }

  public setStyleResolver(resolver: ForceStyleResolver<TNodeMeta, TEdgeMeta, TInteraction>): void {
    this.styleResolver = resolver;
    this.caches.staticLayer.invalidate();
    this.caches.backgroundGraphLayer.invalidate();
    this.scheduleRender();
  }

  public setEnableOptimization(enabled: boolean): void {
    if (this.enableOptimization === enabled) return;
    this.enableOptimization = enabled;
    this.caches.backgroundGraphLayer.invalidate();
    this.scheduleRender();
  }

  public setEnableOffscreenCache(enabled: boolean): void {
    if (this.enableOffscreenCache === enabled) return;
    this.enableOffscreenCache = enabled;
    this.caches.staticLayer.invalidate();
    this.caches.backgroundGraphLayer.invalidate();
    this.scheduleRender();
  }

  public setGraph(
    graph: ForceGraphData<TNodeMeta, TEdgeMeta>,
    prewarmImageUrls?: readonly string[],
  ): void {
    this.graph = graph;
    this.graphVersion += 1;
    this.nodeIndexById = new Map();
    for (let i = 0; i < graph.nodes.length; i += 1) {
      const node = graph.nodes[i];
      if (node) {
        this.nodeIndexById.set(node.id, i);
      }
    }
    if (prewarmImageUrls) {
      for (let i = 0; i < prewarmImageUrls.length; i += 1) {
        this.spriteCache.getImageSprite(prewarmImageUrls[i]);
      }
    }
    this.nodeQuadtree = null;
    this.edgeQuadtree = null;
    this.caches.staticLayer.invalidate();
    this.caches.backgroundGraphLayer.invalidate();
    this.scheduleRender();
  }

  public updatePositions(
    positions: Float32Array,
    autoFit = false,
    rebuildEdgeQuadtree = false,
  ): void {
    this.positions = positions;
    this.positionsVersion += 1;
    if (this.graph) {
      this.nodeQuadtree = buildNodePositionQuadtree(this.graph.nodes, positions);
      if (rebuildEdgeQuadtree || this.graph.edges.length <= 4000) {
        const bounds = computePositionsBounds(this.graph.nodes.length, positions, 80);
        this.edgeQuadtree = buildEdgePositionQuadtree(
          this.graph.edges,
          this.nodeIndexById,
          positions,
          bounds,
        );
      } else {
        this.edgeQuadtree = null;
      }
    }
    if (autoFit) {
      this.fitAll(false);
    } else {
      this.scheduleRender();
    }
  }

  public setInteraction(next: TInteraction, clearHover = false): void {
    this.interaction = next;
    if (clearHover) {
      this.hoveredNodeId = null;
      this.hoveredEdgeId = null;
    }
    this.scheduleRender();
  }

  public getCameraState(): CameraState {
    return this.camera.getState();
  }

  public getViewportSize(): { width: number; height: number } {
    return { width: this.viewportWidth, height: this.viewportHeight };
  }

  public zoomBy(factor: number): void {
    const next = this.camera.zoomAt(this.viewportWidth * 0.5, this.viewportHeight * 0.5, factor);
    this.callbacks.onCameraChange?.(next);
    this.scheduleRender();
  }

  public fitAll(animated = true): void {
    if (!this.graph || this.positions.length < 2) return;
    const bounds = computePositionsBounds(this.graph.nodes.length, this.positions, 72);
    const target = this.camera.computeFitBoundsState(
      bounds,
      this.viewportWidth,
      this.viewportHeight,
      { top: 76, right: 48, bottom: 84, left: 48 },
    );
    if (animated) {
      this.camera.animateTo(target, { durationMs: 360 });
    } else {
      const state = this.camera.setState(target);
      this.callbacks.onCameraChange?.(state);
    }
    this.scheduleRender();
  }

  public focusNode(nodeId: string, animated = true): void {
    const idx = this.nodeIndexById.get(nodeId);
    if (idx === undefined || idx * 2 + 1 >= this.positions.length) return;
    const wx = this.positions[idx * 2] ?? 0;
    const wy = this.positions[idx * 2 + 1] ?? 0;
    const targetZoom = Math.max(1.25, Math.min(1.9, this.camera.getState().zoom));
    const usableCenterX = Math.max(200, (this.viewportWidth - 340) * 0.5);
    const target: CameraState = {
      zoom: targetZoom,
      x: usableCenterX - wx * targetZoom,
      y: this.viewportHeight * 0.5 - wy * targetZoom,
    };
    if (animated) {
      this.camera.animateTo(target, { durationMs: 380 });
    } else {
      const state = this.camera.setState(target);
      this.callbacks.onCameraChange?.(state);
    }
    this.scheduleRender();
  }

  public focusNodes(nodeIds: readonly string[], animated = true): void {
    if (nodeIds.length === 0 || this.positions.length < 2) return;
    if (nodeIds.length === 1 && nodeIds[0]) {
      this.focusNode(nodeIds[0], animated);
      return;
    }

    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    let count = 0;

    for (let i = 0; i < nodeIds.length; i += 1) {
      const id = nodeIds[i];
      if (!id) continue;
      const idx = this.nodeIndexById.get(id);
      if (idx === undefined) continue;
      const px = this.positions[idx * 2];
      const py = this.positions[idx * 2 + 1];
      if (px === undefined || py === undefined || !Number.isFinite(px) || !Number.isFinite(py)) {
        continue;
      }
      if (px < minX) minX = px;
      if (py < minY) minY = py;
      if (px > maxX) maxX = px;
      if (py > maxY) maxY = py;
      count += 1;
    }

    if (count === 0) return;

    const bounds: WorldBounds = {
      minX: minX - 64,
      minY: minY - 64,
      maxX: maxX + 64,
      maxY: maxY + 64,
    };
    const target = this.camera.computeFitBoundsState(
      bounds,
      this.viewportWidth,
      this.viewportHeight,
      { top: 96, right: 372, bottom: 96, left: 64 },
    );
    const clampedZoom = Math.min(target.zoom, 2.0);
    const cx = (bounds.minX + bounds.maxX) * 0.5;
    const cy = (bounds.minY + bounds.maxY) * 0.5;
    const safeCenterX = 64 + Math.max(200, this.viewportWidth - 64 - 372) * 0.5;
    const finalTarget: CameraState = {
      zoom: clampedZoom,
      x: safeCenterX - cx * clampedZoom,
      y: this.viewportHeight * 0.5 - cy * clampedZoom,
    };

    if (animated) {
      this.camera.animateTo(finalTarget, { durationMs: 420 });
    } else {
      const state = this.camera.setState(finalTarget);
      this.callbacks.onCameraChange?.(state);
    }
    this.scheduleRender();
  }

  public requestRender(): void {
    this.scheduleRender();
  }

  public destroy(): void {
    this.destroyed = true;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.hoverRafId !== null) {
      window.cancelAnimationFrame(this.hoverRafId);
      this.hoverRafId = null;
    }
    this.spriteCache.destroy();
    this.caches.staticLayer.destroy();
    this.caches.backgroundGraphLayer.destroy();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.unbindEvents();
  }

  private scheduleRender(): void {
    if (this.destroyed || this.rafId !== null) return;
    this.rafId = window.requestAnimationFrame(this.renderFrame);
  }

  private readonly renderFrame = (nowMs: number): void => {
    this.rafId = null;
    if (this.destroyed) return;

    const animStep = this.camera.stepAnimation(nowMs);
    if (animStep.active) {
      this.callbacks.onCameraChange?.(animStep.state);
    }

    if (this.graph) {
      const metrics = renderForceFrame({
        ctx: this.ctx,
        graph: this.graph,
        positions: this.positions,
        positionsVersion: this.positionsVersion,
        graphVersion: this.graphVersion,
        nodeQuadtree: this.nodeQuadtree,
        nodeIndexById: this.nodeIndexById,
        camera: this.camera,
        styleResolver: this.styleResolver,
        interaction: this.interaction,
        hoveredNodeId: this.hoveredNodeId,
        hoveredEdgeId: this.hoveredEdgeId,
        viewportWidth: this.viewportWidth,
        viewportHeight: this.viewportHeight,
        dpr: this.dpr,
        enableOptimization: this.enableOptimization,
        enableOffscreenCache: this.enableOffscreenCache,
        caches: this.caches,
        spriteCache: this.spriteCache,
      });
      this.callbacks.onFrameMetrics?.(metrics);
    } else {
      this.ctx.save();
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.ctx.fillStyle = this.styleResolver.theme.canvasBg;
      this.ctx.fillRect(0, 0, this.viewportWidth, this.viewportHeight);
      this.ctx.restore();
    }

    if (animStep.active) {
      this.wasAnimating = true;
      this.scheduleRender();
    } else if (this.wasAnimating) {
      this.wasAnimating = false;
      this.callbacks.onCameraChange?.(this.camera.getState());
    }
  };

  private resizeToContainer(): void {
    const rect = this.canvas.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width || window.innerWidth));
    const height = Math.max(1, Math.round(rect.height || window.innerHeight));
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    this.viewportWidth = width;
    this.viewportHeight = height;
    this.dpr = dpr;

    const targetW = Math.round(width * dpr);
    const targetH = Math.round(height * dpr);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }
    this.scheduleRender();
  }

  private getCanvasLocalPos(event: PointerEvent | WheelEvent): Point2D {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    };
  }

  private hitTestNode(screenX: number, screenY: number): number | null {
    if (!this.graph || !this.nodeQuadtree || this.positions.length < 2) return null;
    const cam = this.camera.getState();
    const world = this.camera.screenToWorld(screenX, screenY);
    const invZoom = 1 / Math.max(0.25, cam.zoom);
    const searchPad = 32 * invZoom;
    const candidates = this.nodeQuadtree.query({
      minX: world.x - searchPad,
      minY: world.y - searchPad,
      maxX: world.x + searchPad,
      maxY: world.y + searchPad,
    });

    let bestIndex: number | null = null;
    let bestDistSq = Number.POSITIVE_INFINITY;
    const hitToleranceWorld = 5 * invZoom;

    for (let i = 0; i < candidates.length; i += 1) {
      const idx = candidates[i];
      if (idx === undefined) continue;
      const node = this.graph.nodes[idx];
      if (!node) continue;
      if (
        this.styleResolver.isNodePickable &&
        !this.styleResolver.isNodePickable(node, this.interaction)
      ) {
        continue;
      }
      const px = this.positions[idx * 2] ?? 0;
      const py = this.positions[idx * 2 + 1] ?? 0;
      const effectiveR = this.styleResolver.getNodePickRadius
        ? this.styleResolver.getNodePickRadius(node, invZoom)
        : node.radius;
      const r = effectiveR + hitToleranceWorld;
      const dx = world.x - px;
      const dy = world.y - py;
      const distSq = dx * dx + dy * dy;
      if (distSq <= r * r && distSq < bestDistSq) {
        bestDistSq = distSq;
        bestIndex = idx;
      }
    }

    return bestIndex;
  }

  private hitTestEdge(screenX: number, screenY: number): ForceEdgeInput<TEdgeMeta> | null {
    if (!this.graph || this.positions.length < 2) return null;
    const cam = this.camera.getState();
    const world = this.camera.screenToWorld(screenX, screenY);
    const tolWorld = 6 / Math.max(0.35, cam.zoom);
    const tolSq = tolWorld * tolWorld;

    const queryBox: Rect2D = {
      minX: world.x - tolWorld,
      minY: world.y - tolWorld,
      maxX: world.x + tolWorld,
      maxY: world.y + tolWorld,
    };

    const candidateIndices = this.edgeQuadtree ? this.edgeQuadtree.query(queryBox) : null;
    const priorityIds = this.styleResolver.getPriorityEdgeIds?.(this.interaction) ?? null;

    let bestPriorityEdge: ForceEdgeInput<TEdgeMeta> | null = null;
    let bestPriorityDistSq = tolSq;
    let bestEdge: ForceEdgeInput<TEdgeMeta> | null = null;
    let bestDistSq = tolSq;

    const count = candidateIndices ? candidateIndices.length : this.graph.edges.length;
    for (let i = 0; i < count; i += 1) {
      const edgeIdx = candidateIndices ? candidateIndices[i] : i;
      if (edgeIdx === undefined) continue;
      const edge = this.graph.edges[edgeIdx];
      if (!edge) continue;
      if (
        this.styleResolver.isEdgePickable &&
        !this.styleResolver.isEdgePickable(edge, this.interaction)
      ) {
        continue;
      }
      const sIdx = this.nodeIndexById.get(edge.source);
      const tIdx = this.nodeIndexById.get(edge.target);
      if (sIdx === undefined || tIdx === undefined) continue;
      const ax = this.positions[sIdx * 2] ?? 0;
      const ay = this.positions[sIdx * 2 + 1] ?? 0;
      const bx = this.positions[tIdx * 2] ?? 0;
      const by = this.positions[tIdx * 2 + 1] ?? 0;
      if (
        world.x < Math.min(ax, bx) - tolWorld ||
        world.x > Math.max(ax, bx) + tolWorld ||
        world.y < Math.min(ay, by) - tolWorld ||
        world.y > Math.max(ay, by) + tolWorld
      ) {
        continue;
      }
      const dSq = pointToSegmentDistSq(world.x, world.y, ax, ay, bx, by);
      if (priorityIds?.has(edge.id)) {
        if (dSq < bestPriorityDistSq) {
          bestPriorityDistSq = dSq;
          bestPriorityEdge = edge;
        }
      } else if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestEdge = edge;
      }
    }

    return bestPriorityEdge ?? bestEdge;
  }

  private flushPendingHover(): void {
    const pos = this.pendingHoverPos;
    this.pendingHoverPos = null;
    if (!pos || !this.graph || this.pointerDown) return;

    const hitIdx = this.hitTestNode(pos.x, pos.y);
    const hoveredNode = hitIdx !== null ? (this.graph.nodes[hitIdx] ?? null) : null;

    if (hoveredNode) {
      this.canvas.style.cursor = "grab";
      if (this.hoveredNodeId !== hoveredNode.id || this.hoveredEdgeId !== null) {
        this.hoveredNodeId = hoveredNode.id;
        this.hoveredEdgeId = null;
        this.callbacks.onHoverNode?.(hoveredNode, pos);
        this.callbacks.onHoverEdge?.(null, null);
        this.scheduleRender();
      }
      return;
    }

    const hoveredEdge = this.hitTestEdge(pos.x, pos.y);
    this.canvas.style.cursor = hoveredEdge ? "pointer" : "default";
    const nextEdgeId = hoveredEdge?.id ?? null;
    if (this.hoveredNodeId !== null || this.hoveredEdgeId !== nextEdgeId) {
      this.hoveredNodeId = null;
      this.hoveredEdgeId = nextEdgeId;
      this.callbacks.onHoverNode?.(null, null);
      this.callbacks.onHoverEdge?.(hoveredEdge, hoveredEdge ? pos : null);
      this.scheduleRender();
    }
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    const pos = this.getCanvasLocalPos(event);
    this.pointerDown = true;
    this.pointerStartX = pos.x;
    this.pointerStartY = pos.y;
    this.lastPointerX = pos.x;
    this.lastPointerY = pos.y;
    this.didDrag = false;

    const hitIdx = this.hitTestNode(pos.x, pos.y);
    this.draggingNodeIndex = hitIdx;
    this.draggingNodeActive = false;

    this.canvas.setPointerCapture(event.pointerId);
    this.canvas.style.cursor = "grabbing";
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    const pos = this.getCanvasLocalPos(event);

    if (this.pointerDown) {
      const dx = pos.x - this.lastPointerX;
      const dy = pos.y - this.lastPointerY;
      this.lastPointerX = pos.x;
      this.lastPointerY = pos.y;

      if (Math.hypot(pos.x - this.pointerStartX, pos.y - this.pointerStartY) > DRAG_THRESHOLD_PX) {
        this.didDrag = true;
      }

      if (this.draggingNodeIndex !== null && this.didDrag) {
        const world = this.camera.screenToWorld(pos.x, pos.y);
        if (!this.draggingNodeActive) {
          this.draggingNodeActive = true;
          this.callbacks.onDragNodeStart?.(this.draggingNodeIndex, world);
        }
        if (this.draggingNodeIndex * 2 + 1 < this.positions.length) {
          this.positions[this.draggingNodeIndex * 2] = world.x;
          this.positions[this.draggingNodeIndex * 2 + 1] = world.y;
          this.positionsVersion += 1;
        }
        this.callbacks.onDragNodeMove?.(this.draggingNodeIndex, world);
        this.scheduleRender();
        return;
      }

      if (this.draggingNodeIndex === null) {
        const nextCam = this.camera.pan(dx, dy);
        this.callbacks.onCameraChange?.(nextCam);
        this.scheduleRender();
      }
      return;
    }

    this.pendingHoverPos = pos;
    if (this.hoverRafId === null) {
      this.hoverRafId = window.requestAnimationFrame(() => {
        this.hoverRafId = null;
        this.flushPendingHover();
      });
    }
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (!this.pointerDown) return;
    const pos = this.getCanvasLocalPos(event);
    const draggedNodeIdx = this.draggingNodeIndex;
    const wasDraggingNode = this.draggingNodeActive;
    const wasDrag = this.didDrag;

    this.pointerDown = false;
    this.draggingNodeIndex = null;
    this.draggingNodeActive = false;
    this.didDrag = false;

    if (this.canvas.hasPointerCapture(event.pointerId)) {
      this.canvas.releasePointerCapture(event.pointerId);
    }
    this.canvas.style.cursor = "default";

    if (wasDraggingNode && draggedNodeIdx !== null) {
      this.callbacks.onDragNodeEnd?.(draggedNodeIdx);
      return;
    }

    if (!wasDrag) {
      const hitIdx = this.hitTestNode(pos.x, pos.y);
      if (hitIdx !== null && this.graph) {
        const node = this.graph.nodes[hitIdx];
        if (node) {
          this.callbacks.onSelectNode?.(node);
          return;
        }
      }
      const hitEdge = this.hitTestEdge(pos.x, pos.y);
      if (hitEdge) {
        this.callbacks.onSelectEdge?.(hitEdge);
        return;
      }
      this.callbacks.onSelectBackground?.();
    }
  };

  private readonly onPointerLeave = (): void => {
    this.pendingHoverPos = null;
    if (this.pointerDown) return;
    if (this.hoveredNodeId !== null || this.hoveredEdgeId !== null) {
      this.hoveredNodeId = null;
      this.hoveredEdgeId = null;
      this.callbacks.onHoverNode?.(null, null);
      this.callbacks.onHoverEdge?.(null, null);
      this.scheduleRender();
    }
  };

  private readonly onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    const pos = this.getCanvasLocalPos(event);
    const factor = Math.exp(-event.deltaY * 0.0014);
    const next = this.camera.zoomAt(pos.x, pos.y, factor);
    this.callbacks.onCameraChange?.(next);
    this.scheduleRender();
  };

  private readonly onDoubleClick = (event: MouseEvent): void => {
    const rect = this.canvas.getBoundingClientRect();
    const sx = event.clientX - rect.left;
    const sy = event.clientY - rect.top;
    if (this.hitTestNode(sx, sy) !== null || this.hitTestEdge(sx, sy) !== null) return;
    this.fitAll(true);
  };

  private bindEvents(): void {
    this.canvas.addEventListener("pointerdown", this.onPointerDown);
    this.canvas.addEventListener("pointermove", this.onPointerMove);
    this.canvas.addEventListener("pointerup", this.onPointerUp);
    this.canvas.addEventListener("pointercancel", this.onPointerUp);
    this.canvas.addEventListener("pointerleave", this.onPointerLeave);
    this.canvas.addEventListener("wheel", this.onWheel, { passive: false });
    this.canvas.addEventListener("dblclick", this.onDoubleClick);

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => {
        this.resizeToContainer();
      });
      this.resizeObserver.observe(this.canvas);
    }
  }

  private unbindEvents(): void {
    this.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.canvas.removeEventListener("pointerup", this.onPointerUp);
    this.canvas.removeEventListener("pointercancel", this.onPointerUp);
    this.canvas.removeEventListener("pointerleave", this.onPointerLeave);
    this.canvas.removeEventListener("wheel", this.onWheel);
    this.canvas.removeEventListener("dblclick", this.onDoubleClick);
  }
}
