import {
  Camera2D,
  type CameraState,
  type Canvas2DContextLike,
  CircularSpriteCache,
  computeDegreeNodeRadius,
  type LabelCandidate,
  type PlacedLabel,
  type Point2D,
  Quadtree,
  type Rect2D,
  resolveLabelPlacements,
  type SpriteSurface,
  type WorldBounds,
} from "@pel/graph-engine";
import {
  type FranchiseSummary,
  formatSeasonLabel,
  PEL_TOKENS,
  type TeammateGraphEdge,
  type TeammateGraphNode,
  type TeammateGraphResponse,
} from "@pel/shared";
import {
  buildTeammateAdjacency,
  type TeammateAdjacencyGraph,
  type TeammateShortestPathResult,
} from "./teammate-graph";

export const FEATURED_CENTER_PLAYER_ID = "p_qzz_754a3056";

export function computeTeammateNodeRadius(teammateCount: number, topBidCount = 0): number {
  return computeDegreeNodeRadius(teammateCount, topBidCount > 0 ? 1.2 : 0);
}

export interface TeammateHighlightState {
  focusedPlayerId: string | null;
  hoveredPlayerId: string | null;
  selectedEdgeId: string | null;
  hoveredEdgeId: string | null;
  focusedFranchiseId: string | null;
  activePath: TeammateShortestPathResult | null;
}

export interface TeammateFrameMetrics {
  totalNodes: number;
  visibleNodes: number;
  totalEdges: number;
  visibleEdges: number;
  labelsDrawn: number;
  frameTimeMs: number;
  timestamp: number;
}

export interface TeammatePureRenderInput {
  ctx: Canvas2DContextLike;
  graph: TeammateGraphResponse;
  adjacency: TeammateAdjacencyGraph;
  positions: Float32Array;
  nodeQuadtree: Quadtree<number> | null;
  franchiseById: ReadonlyMap<string, FranchiseSummary>;
  nodeIndexById: ReadonlyMap<string, number>;
  camera: Camera2D;
  highlight: TeammateHighlightState;
  viewportWidth: number;
  viewportHeight: number;
  dpr: number;
  avatarCache?: CircularSpriteCache | null;
  starNodeIds?: ReadonlySet<string>;
}

export interface TeammateRendererOptions {
  canvas: HTMLCanvasElement;
  onCameraChange?: (state: CameraState) => void;
  onSelectNode?: (node: TeammateGraphNode) => void;
  onHoverNode?: (node: TeammateGraphNode | null, screenPos: Point2D | null) => void;
  onSelectEdge?: (edge: TeammateGraphEdge) => void;
  onHoverEdge?: (edge: TeammateGraphEdge | null, screenPos: Point2D | null) => void;
  onSelectBackground?: () => void;
  onDragNodeStart?: (nodeIndex: number, worldPos: Point2D) => void;
  onDragNodeMove?: (nodeIndex: number, worldPos: Point2D) => void;
  onDragNodeEnd?: (nodeIndex: number) => void;
  onFrameMetrics?: (metrics: TeammateFrameMetrics) => void;
}

interface TeammateLabelMeta {
  node: TeammateGraphNode;
  text: string;
  variant: "default" | "focused" | "neighbor" | "path";
}

const NODE_LABEL_FONT =
  '600 11px "Inter", "JetBrains Mono", "PingFang SC", "Microsoft YaHei", ui-sans-serif, system-ui, sans-serif';
const PATH_BADGE_FONT =
  '700 10px "JetBrains Mono", "Cascadia Mono", "PingFang SC", ui-monospace, monospace';
const DRAG_THRESHOLD_PX = 4;

/** Screen-space radius threshold (px) above which ALL visible nodes show circular avatars */
export const AVATAR_LOD_SCREEN_RADIUS = 12;
export const CORE_STAR_AVATAR_COUNT = 16;

/**
 * Selects the top core star nodes (by combined marquee top-bid + teammate centrality + tenure)
 * that render crisp circular avatars even in panoramic macro zoom.
 */
export function computeCoreStarPlayerIds(
  nodes: readonly TeammateGraphNode[],
  limit = CORE_STAR_AVATAR_COUNT,
): Set<string> {
  const ranked = [...nodes]
    .map((node) => ({
      id: node.id,
      score:
        node.topBidCount * 160 +
        (node.avatarUrl ? 115 : 0) +
        node.teammateCount * 6 +
        node.seasonCount * 4,
    }))
    .sort((a, b) => b.score - a.score);

  const stars = new Set<string>();
  for (let i = 0; i < Math.min(limit, ranked.length); i += 1) {
    const item = ranked[i];
    if (item) {
      stars.add(item.id);
    }
  }
  if (nodes.some((n) => n.id === FEATURED_CENTER_PLAYER_ID)) {
    stars.add(FEATURED_CENTER_PLAYER_ID);
  }
  return stars;
}

/**
 * Computes screen-space placement for a BFS path edge micro-badge, displacing it
 * along the edge normal whenever adjacent nodes are close enough to crowd the badge.
 */
export function computePathEdgeBadgePlacement(params: {
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  badgeWidth: number;
  badgeHeight: number;
  startNodeRadiusPx: number;
  endNodeRadiusPx: number;
  edgeIndex: number;
  viewportCenterX: number;
  viewportCenterY: number;
}): {
  centerX: number;
  centerY: number;
  midX: number;
  midY: number;
  displaced: boolean;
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

  // Unit normal perpendicular to edge segment
  let nx = -dy / segLen;
  let ny = dx / segLen;

  // Prefer pushing away from viewport center, alternating side on multi-hop chains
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

function drawCircularSpriteWithRing(params: {
  ctx: Canvas2DContextLike;
  sprite: SpriteSurface;
  cx: number;
  cy: number;
  radius: number;
  ringColor: string;
  ringWidth: number;
  whiteHaloWidth?: number;
  outerHairlineColor?: string;
  outerHairlineWidth?: number;
  dimmed?: boolean;
}): void {
  const {
    ctx,
    sprite,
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
    ctx.fillStyle = PEL_TOKENS.color.surfaceElevated;
    ctx.fill();
  }

  const drawSize = radius * 2;
  if (ctx.drawImage) {
    if (dimmed) {
      const prevAlpha = ctx.globalAlpha ?? 1;
      ctx.globalAlpha = 0.28;
      ctx.drawImage(sprite, cx - radius, cy - radius, drawSize, drawSize);
      ctx.globalAlpha = prevAlpha;

      // Subtle light cool-gray desaturating veil in dimmed state
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(242, 243, 245, 0.52)";
      ctx.fill();
    } else {
      ctx.drawImage(sprite, cx - radius, cy - radius, drawSize, drawSize);
    }
  } else {
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = dimmed ? PEL_TOKENS.color.surfaceMuted : PEL_TOKENS.color.surfaceElevated;
    ctx.fill();
  }

  // Crisp perimeter border ring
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

/**
 * Formats a concise co-stint micro-badge label for shortest-path edges, e.g.:
 *   "NV · 2021 S3" or "NV · 2021 S3 (+2)"
 */
export function formatCoStintEdgeBadge(edge: TeammateGraphEdge): string {
  const first = edge.sharedStints[0];
  if (!first) {
    return `${edge.sharedSeasonsCount} 赛季`;
  }
  const latest = edge.sharedStints[edge.sharedStints.length - 1] ?? first;
  const seasonText = formatSeasonLabel(latest.seasonCode);
  if (edge.sharedSeasonsCount <= 1) {
    return `${latest.franchiseCode} · ${seasonText}`;
  }
  return `${latest.franchiseCode} · ${seasonText} (+${edge.sharedSeasonsCount - 1})`;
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

export function computePositionsBounds(
  nodes: readonly TeammateGraphNode[],
  positions: Float32Array,
  padding = 60,
): WorldBounds {
  if (nodes.length === 0 || positions.length < 2) {
    return { minX: -240, minY: -240, maxX: 240, maxY: 240 };
  }
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < nodes.length; i += 1) {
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

export function buildNodePositionQuadtree(
  nodes: readonly TeammateGraphNode[],
  positions: Float32Array,
): Quadtree<number> {
  const bounds = computePositionsBounds(nodes, positions, 80);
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
    const r = computeTeammateNodeRadius(node.teammateCount, node.topBidCount) + 4;
    tree.insert({ minX: px - r, minY: py - r, maxX: px + r, maxY: py + r }, i);
  }
  return tree;
}

function drawSubtleArenaGrid(
  ctx: Canvas2DContextLike,
  cam: CameraState,
  viewportWidth: number,
  viewportHeight: number,
): void {
  const worldStep = cam.zoom < 0.55 ? 160 : cam.zoom < 1.2 ? 96 : 64;
  const screenStep = worldStep * cam.zoom;
  if (screenStep < 22) {
    return;
  }

  const startX = ((cam.x % screenStep) + screenStep) % screenStep;
  const startY = ((cam.y % screenStep) + screenStep) % screenStep;

  ctx.fillStyle = PEL_TOKENS.color.canvasGrid;
  for (let x = startX; x < viewportWidth; x += screenStep) {
    const rx = Math.round(x);
    for (let y = startY; y < viewportHeight; y += screenStep) {
      ctx.fillRect(rx, Math.round(y), 1.5, 1.5);
    }
  }
}

function drawPlacedNodeLabels(
  ctx: Canvas2DContextLike,
  placed: readonly PlacedLabel<TeammateLabelMeta>[],
): void {
  if (placed.length === 0) {
    return;
  }

  ctx.save();
  ctx.font = NODE_LABEL_FONT;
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

    if (meta.variant === "path") {
      ctx.fillStyle = PEL_TOKENS.color.accentMarquee;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.fillStyle = PEL_TOKENS.color.surfaceElevated;
    } else if (meta.variant === "focused") {
      ctx.fillStyle = PEL_TOKENS.color.inkPrimary;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.fillStyle = PEL_TOKENS.color.surfaceElevated;
    } else if (meta.variant === "neighbor") {
      ctx.fillStyle = PEL_TOKENS.color.surfaceElevated;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeStyle = PEL_TOKENS.color.inkPrimary;
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.fillStyle = PEL_TOKENS.color.inkPrimary;
    } else {
      ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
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
 * Pure single-frame render pipeline for the V2 Light Cool-Gray Teammate Relationship Canvas.
 */
export function renderTeammateFrame(input: TeammatePureRenderInput): TeammateFrameMetrics {
  const start = performance.now();
  const {
    ctx,
    graph,
    adjacency,
    positions,
    nodeQuadtree,
    franchiseById,
    nodeIndexById,
    camera,
    highlight,
    viewportWidth,
    viewportHeight,
    dpr,
    avatarCache = null,
    starNodeIds: providedStarIds,
  } = input;

  const cam = camera.getState();
  const invZoom = 1 / Math.max(0.25, cam.zoom);
  const starNodeIds = providedStarIds ?? computeCoreStarPlayerIds(graph.nodes);

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // 1. Light cool-gray PEN arena background (#F2F3F5) + subtle dot matrix
  ctx.fillStyle = PEL_TOKENS.color.canvasBg;
  ctx.fillRect(0, 0, viewportWidth, viewportHeight);
  drawSubtleArenaGrid(ctx, cam, viewportWidth, viewportHeight);

  const totalNodes = graph.nodes.length;
  const totalEdges = graph.edges.length;
  let visibleNodesCount = 0;
  let visibleEdgesCount = 0;
  let labelsDrawn = 0;

  if (totalNodes > 0 && positions.length >= totalNodes * 2) {
    // Derive active highlight sets
    const activePath =
      highlight.activePath?.found && highlight.activePath.nodeIds.length > 0
        ? highlight.activePath
        : null;
    const pathNodeSet = new Set<string>(activePath ? activePath.nodeIds : []);
    const pathEdgeSet = new Set<string>(activePath ? activePath.edges.map((e) => e.id) : []);

    const activePlayerId = highlight.focusedPlayerId ?? highlight.hoveredPlayerId;
    const oneHopNodeSet = new Set<string>();
    const oneHopEdgeSet = new Set<string>();
    if (activePlayerId) {
      oneHopNodeSet.add(activePlayerId);
      const neighbors = adjacency.adjacency.get(activePlayerId);
      if (neighbors) {
        for (let i = 0; i < neighbors.length; i += 1) {
          const entry = neighbors[i];
          if (entry) {
            oneHopNodeSet.add(entry.neighborId);
            oneHopEdgeSet.add(entry.edge.id);
          }
        }
      }
    }

    const activeEdgeId = highlight.hoveredEdgeId ?? highlight.selectedEdgeId;
    const activeEdge = activeEdgeId ? (adjacency.edgeById.get(activeEdgeId) ?? null) : null;
    if (activeEdge) {
      oneHopNodeSet.add(activeEdge.source);
      oneHopNodeSet.add(activeEdge.target);
      oneHopEdgeSet.add(activeEdge.id);
    }

    const franchiseNodeSet = new Set<string>();
    if (highlight.focusedFranchiseId) {
      for (let i = 0; i < graph.nodes.length; i += 1) {
        const node = graph.nodes[i];
        if (
          node &&
          (node.primaryFranchiseId === highlight.focusedFranchiseId ||
            node.currentFranchiseId === highlight.focusedFranchiseId)
        ) {
          franchiseNodeSet.add(node.id);
        }
      }
    }

    const hasPathMode = activePath !== null;
    const hasPlayerOrEdgeFocus = activePlayerId !== null || activeEdge !== null;
    const hasFranchiseFocus = highlight.focusedFranchiseId !== null && franchiseNodeSet.size > 0;
    const hasAnyDimming = hasPathMode || hasPlayerOrEdgeFocus || hasFranchiseFocus;

    // 1b. Subtle club constellation watermark labels in unfocused panorama so dynasties are readable
    if (!hasAnyDimming && cam.zoom <= 1.45 && totalNodes >= 12) {
      const clubBuckets = new Map<string, { sumX: number; sumY: number; count: number }>();
      for (let i = 0; i < totalNodes; i += 1) {
        const node = graph.nodes[i];
        const clubId = node?.primaryFranchiseId;
        if (!clubId) {
          continue;
        }
        const px = positions[i * 2];
        const py = positions[i * 2 + 1];
        if (px === undefined || py === undefined || !Number.isFinite(px) || !Number.isFinite(py)) {
          continue;
        }
        const bucket = clubBuckets.get(clubId) ?? { sumX: 0, sumY: 0, count: 0 };
        bucket.sumX += px;
        bucket.sumY += py;
        bucket.count += 1;
        clubBuckets.set(clubId, bucket);
      }

      ctx.save();
      ctx.font =
        '800 italic 18px "Inter", "JetBrains Mono", "PingFang SC", ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "rgba(15, 23, 42, 0.13)";

      for (const [clubId, bucket] of clubBuckets.entries()) {
        if (bucket.count < 4) {
          continue;
        }
        const club = franchiseById.get(clubId);
        if (!club) {
          continue;
        }
        const sx = (bucket.sumX / bucket.count) * cam.zoom + cam.x;
        const sy = (bucket.sumY / bucket.count) * cam.zoom + cam.y;
        if (sx < 40 || sx > viewportWidth - 40 || sy < 72 || sy > viewportHeight - 64) {
          continue;
        }
        ctx.fillText(club.canonicalCode, sx, sy);
      }
      ctx.restore();
    }

    // Viewport culling via node Quadtree
    const padWorld = 64 * invZoom;
    const visibleWorld = camera.getVisibleWorldBounds(viewportWidth, viewportHeight, padWorld);
    const visibleNodeIndices = nodeQuadtree
      ? nodeQuadtree.query(visibleWorld)
      : Array.from({ length: totalNodes }, (_, idx) => idx);
    visibleNodesCount = visibleNodeIndices.length;

    // Bucket edges into background / focus / path
    const quietEdges: TeammateGraphEdge[] = [];
    const focusEdges: TeammateGraphEdge[] = [];
    const pathEdges: TeammateGraphEdge[] = [];

    for (let i = 0; i < totalEdges; i += 1) {
      const edge = graph.edges[i];
      if (!edge) {
        continue;
      }
      const sIdx = nodeIndexById.get(edge.source);
      const tIdx = nodeIndexById.get(edge.target);
      if (sIdx === undefined || tIdx === undefined) {
        continue;
      }
      const sx = positions[sIdx * 2] ?? 0;
      const sy = positions[sIdx * 2 + 1] ?? 0;
      const tx = positions[tIdx * 2] ?? 0;
      const ty = positions[tIdx * 2 + 1] ?? 0;

      // Fast AABB viewport cull for segment
      const eMinX = Math.min(sx, tx);
      const eMaxX = Math.max(sx, tx);
      const eMinY = Math.min(sy, ty);
      const eMaxY = Math.max(sy, ty);
      if (
        eMaxX < visibleWorld.minX ||
        eMinX > visibleWorld.maxX ||
        eMaxY < visibleWorld.minY ||
        eMinY > visibleWorld.maxY
      ) {
        continue;
      }
      visibleEdgesCount += 1;

      if (pathEdgeSet.has(edge.id)) {
        pathEdges.push(edge);
      } else if (
        oneHopEdgeSet.has(edge.id) ||
        (hasFranchiseFocus &&
          franchiseNodeSet.has(edge.source) &&
          franchiseNodeSet.has(edge.target))
      ) {
        focusEdges.push(edge);
      } else {
        quietEdges.push(edge);
      }
    }

    // 2. Render world-space edges & nodes
    ctx.save();
    ctx.translate(cam.x, cam.y);
    ctx.scale(cam.zoom, cam.zoom);
    ctx.lineCap = "round";

    // Pass 2a: Quiet background edges graded by sharedSeasonsCount so core dynasties stand out cleanly
    for (let i = 0; i < quietEdges.length; i += 1) {
      const edge = quietEdges[i];
      if (!edge) {
        continue;
      }
      const sIdx = nodeIndexById.get(edge.source);
      const tIdx = nodeIndexById.get(edge.target);
      if (sIdx === undefined || tIdx === undefined) {
        continue;
      }
      const shared = edge.sharedSeasonsCount;
      const baseW = hasAnyDimming ? 0.58 : shared >= 4 ? 1.75 : shared >= 2 ? 1.15 : 0.65;
      ctx.beginPath();
      ctx.moveTo(positions[sIdx * 2] ?? 0, positions[sIdx * 2 + 1] ?? 0);
      ctx.lineTo(positions[tIdx * 2] ?? 0, positions[tIdx * 2 + 1] ?? 0);
      ctx.strokeStyle = hasAnyDimming
        ? PEL_TOKENS.color.edgeMuted
        : shared >= 4
          ? "rgba(71, 85, 105, 0.68)"
          : shared >= 2
            ? "rgba(148, 163, 184, 0.58)"
            : "rgba(188, 195, 206, 0.36)";
      ctx.lineWidth = baseW * invZoom;
      ctx.stroke();
    }

    // Pass 2b: 1-hop focused / club-focused edges graded by shared seasons (selected/hovered edge highlighted)
    for (let i = 0; i < focusEdges.length; i += 1) {
      const edge = focusEdges[i];
      if (!edge) {
        continue;
      }
      const sIdx = nodeIndexById.get(edge.source);
      const tIdx = nodeIndexById.get(edge.target);
      if (sIdx === undefined || tIdx === undefined) {
        continue;
      }
      const isSelectedEdge = activeEdgeId === edge.id;
      const shared = edge.sharedSeasonsCount;
      const baseW = isSelectedEdge ? 3.0 : shared >= 4 ? 2.4 : shared >= 2 ? 1.75 : 1.15;
      ctx.beginPath();
      ctx.moveTo(positions[sIdx * 2] ?? 0, positions[sIdx * 2 + 1] ?? 0);
      ctx.lineTo(positions[tIdx * 2] ?? 0, positions[tIdx * 2 + 1] ?? 0);
      ctx.strokeStyle = isSelectedEdge
        ? PEL_TOKENS.color.accentMarquee
        : shared >= 4
          ? PEL_TOKENS.color.inkPrimary
          : shared >= 2
            ? PEL_TOKENS.color.inkSecondary
            : PEL_TOKENS.color.inkSubtle;
      ctx.lineWidth = baseW * invZoom;
      ctx.stroke();
    }

    // Pass 2c: Six-degree shortest path edges (#FF451A bold)
    for (let i = 0; i < pathEdges.length; i += 1) {
      const edge = pathEdges[i];
      if (!edge) {
        continue;
      }
      const sIdx = nodeIndexById.get(edge.source);
      const tIdx = nodeIndexById.get(edge.target);
      if (sIdx === undefined || tIdx === undefined) {
        continue;
      }
      const sx = positions[sIdx * 2] ?? 0;
      const sy = positions[sIdx * 2 + 1] ?? 0;
      const tx = positions[tIdx * 2] ?? 0;
      const ty = positions[tIdx * 2 + 1] ?? 0;

      // Crisp white under-stroke for separation over dense crossings
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(tx, ty);
      ctx.strokeStyle = PEL_TOKENS.color.surfaceElevated;
      ctx.lineWidth = 5.6 * invZoom;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(tx, ty);
      ctx.strokeStyle = PEL_TOKENS.color.accentMarquee;
      ctx.lineWidth = 3.2 * invZoom;
      ctx.stroke();
    }

    // Pass 2d: Nodes (dimmed first, then regular dots, then star avatars, then path/focused avatars on top)
    const dimmedNodeIndices: number[] = [];
    const regularNodeIndices: number[] = [];
    const starNodeIndices: number[] = [];
    const highlightedNodeIndices: number[] = [];
    const renderedScreenRadiusById = new Map<string, number>();

    for (let i = 0; i < visibleNodeIndices.length; i += 1) {
      const idx = visibleNodeIndices[i];
      if (idx === undefined) {
        continue;
      }
      const node = graph.nodes[idx];
      if (!node) {
        continue;
      }
      const inPath = pathNodeSet.has(node.id);
      const inFocus =
        oneHopNodeSet.has(node.id) || (hasFranchiseFocus && franchiseNodeSet.has(node.id));
      if (inPath || inFocus) {
        highlightedNodeIndices.push(idx);
      } else if (hasAnyDimming) {
        dimmedNodeIndices.push(idx);
      } else if (starNodeIds.has(node.id)) {
        starNodeIndices.push(idx);
      } else {
        regularNodeIndices.push(idx);
      }
    }

    // Draw dimmed nodes (LOD: zoomed-in nodes keep dimmed circular sprites; panoramic nodes stay quiet dots)
    for (let i = 0; i < dimmedNodeIndices.length; i += 1) {
      const idx = dimmedNodeIndices[i];
      if (idx === undefined) continue;
      const node = graph.nodes[idx];
      if (!node) continue;
      const px = positions[idx * 2] ?? 0;
      const py = positions[idx * 2 + 1] ?? 0;
      const baseR = computeTeammateNodeRadius(node.teammateCount, node.topBidCount);
      const screenR = baseR * cam.zoom;
      renderedScreenRadiusById.set(node.id, screenR);

      if (screenR >= AVATAR_LOD_SCREEN_RADIUS && avatarCache) {
        const club = node.primaryFranchiseId
          ? franchiseById.get(node.primaryFranchiseId)
          : undefined;
        const ringColor = club?.brandColor ?? PEL_TOKENS.color.edgeDefault;
        const { sprite } = avatarCache.getNodeSprite(node.avatarUrl, node.handle, ringColor);
        if (sprite) {
          drawCircularSpriteWithRing({
            ctx,
            sprite,
            cx: px,
            cy: py,
            radius: baseR,
            ringColor: PEL_TOKENS.color.edgeDefault,
            ringWidth: 1.3 * invZoom,
            dimmed: true,
          });
          continue;
        }
      }

      const r = baseR * 0.92;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fillStyle = PEL_TOKENS.color.surfaceMuted;
      ctx.fill();
      ctx.strokeStyle = PEL_TOKENS.color.edgeDefault;
      ctx.lineWidth = 1.1 * invZoom;
      ctx.stroke();
    }

    // Draw regular nodes (LOD: screenRadius >= 12px renders circular avatar/monogram; < 12px keeps restrained V2 club-ring dots)
    for (let i = 0; i < regularNodeIndices.length; i += 1) {
      const idx = regularNodeIndices[i];
      if (idx === undefined) continue;
      const node = graph.nodes[idx];
      if (!node) continue;
      const px = positions[idx * 2] ?? 0;
      const py = positions[idx * 2 + 1] ?? 0;
      const baseR = computeTeammateNodeRadius(node.teammateCount, node.topBidCount);
      const screenR = baseR * cam.zoom;
      const club = node.primaryFranchiseId ? franchiseById.get(node.primaryFranchiseId) : undefined;
      const ringColor = club?.brandColor ?? PEL_TOKENS.color.inkSecondary;

      if (screenR >= AVATAR_LOD_SCREEN_RADIUS && avatarCache) {
        const { sprite } = avatarCache.getNodeSprite(node.avatarUrl, node.handle, ringColor);
        if (sprite) {
          renderedScreenRadiusById.set(node.id, screenR);
          drawCircularSpriteWithRing({
            ctx,
            sprite,
            cx: px,
            cy: py,
            radius: baseR,
            ringColor,
            ringWidth: (node.topBidCount > 0 ? 2.2 : 1.7) * invZoom,
          });
          continue;
        }
      }

      renderedScreenRadiusById.set(node.id, screenR);
      ctx.beginPath();
      ctx.arc(px, py, baseR, 0, Math.PI * 2);
      ctx.fillStyle = PEL_TOKENS.color.surfaceElevated;
      ctx.fill();
      ctx.strokeStyle = ringColor;
      ctx.lineWidth = (node.topBidCount > 0 ? 2.4 : 1.8) * invZoom;
      ctx.stroke();

      if (node.topBidCount > 0 || node.teammateCount >= 18) {
        ctx.beginPath();
        ctx.arc(px, py, Math.max(2.1, baseR * 0.34), 0, Math.PI * 2);
        ctx.fillStyle = PEL_TOKENS.color.inkPrimary;
        ctx.fill();
      }
    }

    // Draw Top 16 core star nodes (ALWAYS show crisp circular avatars / monogram badges even in panorama)
    // Ensure featured C-position node renders last so it sits cleanly on top of neighboring stars
    starNodeIndices.sort((a, b) => {
      const aFeatured = graph.nodes[a]?.id === FEATURED_CENTER_PLAYER_ID ? 1 : 0;
      const bFeatured = graph.nodes[b]?.id === FEATURED_CENTER_PLAYER_ID ? 1 : 0;
      return aFeatured - bFeatured;
    });

    for (let i = 0; i < starNodeIndices.length; i += 1) {
      const idx = starNodeIndices[i];
      if (idx === undefined) continue;
      const node = graph.nodes[idx];
      if (!node) continue;
      const px = positions[idx * 2] ?? 0;
      const py = positions[idx * 2 + 1] ?? 0;
      const isFeaturedCenter = node.id === FEATURED_CENTER_PLAYER_ID;
      const baseR = computeTeammateNodeRadius(node.teammateCount, node.topBidCount);
      const starMinWorldR = (isFeaturedCenter ? 30 : node.topBidCount > 0 ? 15 : 13.5) * invZoom;
      const r = isFeaturedCenter
        ? Math.max(baseR * 2.15, starMinWorldR)
        : Math.max(baseR, starMinWorldR);
      renderedScreenRadiusById.set(node.id, r * cam.zoom);

      const club = node.primaryFranchiseId ? franchiseById.get(node.primaryFranchiseId) : undefined;
      const ringColor = club?.brandColor ?? PEL_TOKENS.color.inkPrimary;
      const spriteRes = avatarCache
        ? avatarCache.getNodeSprite(node.avatarUrl, node.handle, ringColor)
        : { sprite: null, isImage: false };

      if (spriteRes.sprite) {
        drawCircularSpriteWithRing({
          ctx,
          sprite: spriteRes.sprite,
          cx: px,
          cy: py,
          radius: r,
          ringColor: isFeaturedCenter
            ? PEL_TOKENS.color.inkPrimary
            : node.topBidCount > 0
              ? PEL_TOKENS.color.accentMarquee
              : ringColor,
          ringWidth: (isFeaturedCenter ? 3.2 : node.topBidCount > 0 ? 2.3 : 2.0) * invZoom,
          whiteHaloWidth: (isFeaturedCenter ? 3.4 : 1.8) * invZoom,
          outerHairlineColor: isFeaturedCenter
            ? PEL_TOKENS.color.accentMarquee
            : PEL_TOKENS.color.inkPrimary,
          outerHairlineWidth: (isFeaturedCenter ? 1.6 : 0.75) * invZoom,
        });
      } else {
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fillStyle = PEL_TOKENS.color.surfaceElevated;
        ctx.fill();
        ctx.strokeStyle = isFeaturedCenter ? PEL_TOKENS.color.inkPrimary : ringColor;
        ctx.lineWidth = (isFeaturedCenter ? 3.2 : 2.4) * invZoom;
        ctx.stroke();
      }
    }

    // Draw highlighted / path nodes on top (ALWAYS render crisp circular avatars / monogram badges)
    const pathStartId = activePath?.nodeIds[0] ?? null;
    const pathEndId = activePath?.nodeIds[activePath.nodeIds.length - 1] ?? null;

    for (let i = 0; i < highlightedNodeIndices.length; i += 1) {
      const idx = highlightedNodeIndices[i];
      if (idx === undefined) continue;
      const node = graph.nodes[idx];
      if (!node) continue;
      const px = positions[idx * 2] ?? 0;
      const py = positions[idx * 2 + 1] ?? 0;
      const baseR = computeTeammateNodeRadius(node.teammateCount, node.topBidCount);
      const inPath = pathNodeSet.has(node.id);
      const isEndpoint = node.id === pathStartId || node.id === pathEndId;
      const isFeaturedCenter = node.id === FEATURED_CENTER_PLAYER_ID;
      const isPrimaryFocus =
        node.id === highlight.focusedPlayerId || node.id === highlight.hoveredPlayerId;
      const club = node.primaryFranchiseId ? franchiseById.get(node.primaryFranchiseId) : undefined;
      const clubRingColor = club?.brandColor ?? PEL_TOKENS.color.inkPrimary;

      if (inPath) {
        const minScreenR = isFeaturedCenter ? 30 : isEndpoint ? 18 : 15;
        const r = Math.max(
          isFeaturedCenter ? baseR * 2.15 : baseR + (isEndpoint ? 2.2 : 1.2),
          minScreenR * invZoom,
        );
        renderedScreenRadiusById.set(node.id, r * cam.zoom);

        const spriteRes = avatarCache
          ? avatarCache.getNodeSprite(node.avatarUrl, node.handle, PEL_TOKENS.color.accentMarquee)
          : { sprite: null, isImage: false };

        if (spriteRes.sprite) {
          drawCircularSpriteWithRing({
            ctx,
            sprite: spriteRes.sprite,
            cx: px,
            cy: py,
            radius: r,
            ringColor: PEL_TOKENS.color.accentMarquee,
            ringWidth: (isEndpoint ? 3.0 : 2.5) * invZoom,
            whiteHaloWidth: 2.8 * invZoom,
          });
        } else {
          ctx.beginPath();
          ctx.arc(px, py, r + 2.6 * invZoom, 0, Math.PI * 2);
          ctx.fillStyle = PEL_TOKENS.color.surfaceElevated;
          ctx.fill();

          ctx.beginPath();
          ctx.arc(px, py, r, 0, Math.PI * 2);
          ctx.fillStyle = isEndpoint
            ? PEL_TOKENS.color.accentMarquee
            : PEL_TOKENS.color.surfaceElevated;
          ctx.fill();
          ctx.strokeStyle = PEL_TOKENS.color.accentMarquee;
          ctx.lineWidth = 2.6 * invZoom;
          ctx.stroke();
        }
      } else if (isPrimaryFocus) {
        const r = isFeaturedCenter
          ? Math.max(baseR * 2.2, 32 * invZoom)
          : Math.max(baseR + 2, 17.5 * invZoom);
        renderedScreenRadiusById.set(node.id, r * cam.zoom);

        const spriteRes = avatarCache
          ? avatarCache.getNodeSprite(node.avatarUrl, node.handle, clubRingColor)
          : { sprite: null, isImage: false };

        if (spriteRes.sprite) {
          drawCircularSpriteWithRing({
            ctx,
            sprite: spriteRes.sprite,
            cx: px,
            cy: py,
            radius: r,
            ringColor: PEL_TOKENS.color.inkPrimary,
            ringWidth: (isFeaturedCenter ? 3.2 : 2.6) * invZoom,
            whiteHaloWidth: (isFeaturedCenter ? 3.4 : 2.4) * invZoom,
            outerHairlineColor: isFeaturedCenter
              ? PEL_TOKENS.color.accentMarquee
              : PEL_TOKENS.color.inkPrimary,
            outerHairlineWidth: (isFeaturedCenter ? 1.6 : 1.0) * invZoom,
          });
        } else {
          ctx.beginPath();
          ctx.arc(px, py, r + 2.5 * invZoom, 0, Math.PI * 2);
          ctx.strokeStyle = PEL_TOKENS.color.inkPrimary;
          ctx.lineWidth = 1.3 * invZoom;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(px, py, r, 0, Math.PI * 2);
          ctx.fillStyle = PEL_TOKENS.color.inkPrimary;
          ctx.fill();
        }
      } else {
        // 1-hop neighbor or club-focused node: show avatar when zoomed in OR if core star
        const showAvatar = baseR * cam.zoom >= AVATAR_LOD_SCREEN_RADIUS || starNodeIds.has(node.id);
        const r = isFeaturedCenter
          ? Math.max(baseR * 2.0, 26 * invZoom)
          : showAvatar
            ? Math.max(baseR + 0.8, (starNodeIds.has(node.id) ? 13 : 12) * invZoom)
            : baseR + 0.6;
        renderedScreenRadiusById.set(node.id, r * cam.zoom);

        const spriteRes =
          showAvatar && avatarCache
            ? avatarCache.getNodeSprite(node.avatarUrl, node.handle, clubRingColor)
            : { sprite: null, isImage: false };

        if (spriteRes.sprite) {
          drawCircularSpriteWithRing({
            ctx,
            sprite: spriteRes.sprite,
            cx: px,
            cy: py,
            radius: r,
            ringColor: PEL_TOKENS.color.inkPrimary,
            ringWidth: 2.0 * invZoom,
            whiteHaloWidth: 1.4 * invZoom,
          });
        } else {
          ctx.beginPath();
          ctx.arc(px, py, r, 0, Math.PI * 2);
          ctx.fillStyle = PEL_TOKENS.color.surfaceElevated;
          ctx.fill();
          ctx.strokeStyle = PEL_TOKENS.color.inkPrimary;
          ctx.lineWidth = 2.1 * invZoom;
          ctx.stroke();

          if (club) {
            ctx.beginPath();
            ctx.arc(px, py, Math.max(2, r * 0.38), 0, Math.PI * 2);
            ctx.fillStyle = club.brandColor;
            ctx.fill();
          }
        }
      }
    }

    ctx.restore();

    // 3. Screen-space co-stint micro-badges along shortest path edges (with normal offset when nodes are close)
    const occupiedBadgeRects: Rect2D[] = [];
    if (activePath && activePath.edges.length > 0) {
      ctx.save();
      ctx.font = PATH_BADGE_FONT;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      for (let i = 0; i < activePath.edges.length; i += 1) {
        const edge = activePath.edges[i];
        if (!edge) continue;
        const sIdx = nodeIndexById.get(edge.source);
        const tIdx = nodeIndexById.get(edge.target);
        if (sIdx === undefined || tIdx === undefined) continue;

        const sx = (positions[sIdx * 2] ?? 0) * cam.zoom + cam.x;
        const sy = (positions[sIdx * 2 + 1] ?? 0) * cam.zoom + cam.y;
        const tx = (positions[tIdx * 2] ?? 0) * cam.zoom + cam.x;
        const ty = (positions[tIdx * 2 + 1] ?? 0) * cam.zoom + cam.y;

        const badgeText = formatCoStintEdgeBadge(edge);
        const bw = estimateTextWidth(badgeText, 12, ctx);
        const bh = 18;
        const startR = renderedScreenRadiusById.get(edge.source) ?? 16;
        const endR = renderedScreenRadiusById.get(edge.target) ?? 16;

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

        // Subtle leader line connecting displaced micro-badge back to its edge midpoint
        if (placement.displaced) {
          ctx.beginPath();
          ctx.moveTo(placement.midX, placement.midY);
          ctx.lineTo(placement.centerX, placement.centerY);
          ctx.strokeStyle = PEL_TOKENS.color.accentMarquee;
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }

        const rx = Math.round(placement.centerX - bw * 0.5) + 0.5;
        const ry = Math.round(placement.centerY - bh * 0.5) + 0.5;

        ctx.fillStyle = PEL_TOKENS.color.surfaceElevated;
        ctx.fillRect(rx, ry, bw, bh);
        ctx.strokeStyle = PEL_TOKENS.color.accentMarquee;
        ctx.lineWidth = 1.4;
        ctx.strokeRect(rx, ry, bw, bh);
        ctx.fillStyle = PEL_TOKENS.color.inkPrimary;
        ctx.fillText(badgeText, rx + bw * 0.5, ry + bh * 0.5 + 0.5);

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

    // 4. Screen-space player labels with Quadtree collision avoidance (zero overlap)
    ctx.font = NODE_LABEL_FONT;
    const labelCandidates: LabelCandidate<TeammateLabelMeta>[] = [];
    const labelViewport: Rect2D = {
      minX: 12,
      minY: 64,
      maxX: Math.max(40, viewportWidth - 12),
      maxY: Math.max(88, viewportHeight - 64),
    };

    for (let i = 0; i < visibleNodeIndices.length; i += 1) {
      const idx = visibleNodeIndices[i];
      if (idx === undefined) continue;
      const node = graph.nodes[idx];
      if (!node) continue;

      const inPath = pathNodeSet.has(node.id);
      const isFocused =
        node.id === highlight.focusedPlayerId || node.id === highlight.hoveredPlayerId;
      const isNeighbor = oneHopNodeSet.has(node.id);
      const isClubHit = hasFranchiseFocus && franchiseNodeSet.has(node.id);

      // In path or focus mode, skip unrelated background labels to keep the spotlight clean
      if (hasAnyDimming && !inPath && !isFocused && !isNeighbor && !isClubHit) {
        continue;
      }

      const sx = (positions[idx * 2] ?? 0) * cam.zoom + cam.x;
      const sy = (positions[idx * 2 + 1] ?? 0) * cam.zoom + cam.y;
      if (
        sx < labelViewport.minX - 40 ||
        sx > labelViewport.maxX + 40 ||
        sy < labelViewport.minY - 24 ||
        sy > labelViewport.maxY + 24
      ) {
        continue;
      }

      const rScreen =
        renderedScreenRadiusById.get(node.id) ??
        computeTeammateNodeRadius(node.teammateCount, node.topBidCount) * cam.zoom;
      const text = node.handle;
      const width = estimateTextWidth(text, 10, ctx);
      const height = 18;

      const isFeaturedCenter = node.id === FEATURED_CENTER_PLAYER_ID;
      let priority =
        node.teammateCount * 10 +
        node.topBidCount * 70 +
        node.seasonCount * 4 +
        (starNodeIds.has(node.id) ? 180 : 0);
      let variant: TeammateLabelMeta["variant"] = "default";

      if (inPath) {
        priority = 1200 + (node.id === pathStartId || node.id === pathEndId ? 50 : 0);
        variant = "path";
      } else if (isFocused) {
        priority = 1100;
        variant = "focused";
      } else if (isFeaturedCenter && !hasAnyDimming) {
        priority = 980;
        variant = "focused";
      } else if (isNeighbor) {
        priority = 760 + node.teammateCount * 4 + node.topBidCount * 20;
        variant = "neighbor";
      } else if (isClubHit) {
        priority = 680 + node.teammateCount * 6 + node.topBidCount * 30;
        variant = "neighbor";
      }

      const yOffset = Math.max(15, rScreen + 12);
      labelCandidates.push({
        id: `node-${node.id}`,
        anchorX: sx,
        anchorY: sy,
        width,
        height,
        priority,
        padding: inPath ? 3 : 5,
        offsets: [
          { dx: 0, dy: yOffset },
          { dx: 0, dy: -yOffset },
          { dx: width * 0.5 + rScreen + 8, dy: 0 },
          { dx: -(width * 0.5 + rScreen + 8), dy: 0 },
          { dx: 0, dy: yOffset + 20 },
          { dx: 0, dy: -(yOffset + 20) },
        ],
        meta: { node, text, variant },
      });
    }

    const resolved = resolveLabelPlacements(labelCandidates, labelViewport);
    // Avoid overlapping path edge micro-badges
    const filteredLabels =
      occupiedBadgeRects.length === 0
        ? resolved.placed
        : resolved.placed.filter((lbl) => {
            if (lbl.meta.variant === "path") {
              return true;
            }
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

    drawPlacedNodeLabels(ctx, filteredLabels);
    labelsDrawn += filteredLabels.length;
  }

  ctx.restore();

  return {
    totalNodes,
    visibleNodes: visibleNodesCount,
    totalEdges,
    visibleEdges: visibleEdgesCount,
    labelsDrawn,
    frameTimeMs: performance.now() - start,
    timestamp: performance.now(),
  };
}

/**
 * Interactive browser Canvas2D controller for the Teammate Relationship Graph.
 * Supports pan, cursor-anchored wheel zoom, node/edge hit-testing, smooth camera flights,
 * and live node dragging coupled to the background ForceSimulation Web Worker.
 */
export class TeammateCanvasRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly camera: Camera2D;
  private readonly options: TeammateRendererOptions;
  private readonly avatarCache: CircularSpriteCache;

  private graph: TeammateGraphResponse | null = null;
  private adjacency: TeammateAdjacencyGraph | null = null;
  private franchiseById = new Map<string, FranchiseSummary>();
  private nodeIndexById = new Map<string, number>();
  private starNodeIds = new Set<string>();
  private positions: Float32Array = new Float32Array(0);
  private nodeQuadtree: Quadtree<number> | null = null;

  private highlight: TeammateHighlightState = {
    focusedPlayerId: null,
    hoveredPlayerId: null,
    selectedEdgeId: null,
    hoveredEdgeId: null,
    focusedFranchiseId: null,
    activePath: null,
  };

  private viewportWidth = 1280;
  private viewportHeight = 720;
  private dpr = 1;

  private rafId: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private destroyed = false;
  private wasAnimating = false;

  // Pointer interaction state
  private pointerDown = false;
  private pointerStartX = 0;
  private pointerStartY = 0;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private didDrag = false;
  private draggingNodeIndex: number | null = null;
  private draggingNodeActive = false;

  constructor(options: TeammateRendererOptions) {
    this.options = options;
    this.canvas = options.canvas;
    const context = this.canvas.getContext("2d");
    if (!context) {
      throw new Error("Unable to acquire 2D canvas context for TeammateCanvasRenderer");
    }
    this.ctx = context;
    this.camera = new Camera2D({ minZoom: 0.25, maxZoom: 4.5 });
    this.avatarCache = new CircularSpriteCache({
      spriteSize: 160,
      portraitVerticalBias: 0.2,
      monogramOverrides: { paraboy: "PB" },
      palette: {
        surfaceColor: PEL_TOKENS.color.surfaceElevated,
        mutedBgColor: PEL_TOKENS.color.surfaceMuted,
        inkColor: PEL_TOKENS.color.inkPrimary,
        defaultRingColor: PEL_TOKENS.color.inkSecondary,
      },
      onSpriteReady: () => {
        this.scheduleRender();
      },
    });

    this.resizeToContainer();
    this.bindEvents();
  }

  public setGraph(graph: TeammateGraphResponse): void {
    this.graph = graph;
    this.adjacency = buildTeammateAdjacency(graph.nodes, graph.edges);
    this.franchiseById = new Map(graph.franchises.map((f) => [f.id, f]));
    this.starNodeIds = computeCoreStarPlayerIds(graph.nodes);
    this.nodeIndexById = new Map();
    for (let i = 0; i < graph.nodes.length; i += 1) {
      const node = graph.nodes[i];
      if (node) {
        this.nodeIndexById.set(node.id, i);
        // Pre-warm top core star avatars so panorama renders immediately once loaded
        if (this.starNodeIds.has(node.id) && node.avatarUrl) {
          this.avatarCache.getImageSprite(node.avatarUrl);
        }
      }
    }
    this.scheduleRender();
  }

  public updatePositions(positions: Float32Array, autoFit = false): void {
    this.positions = positions;
    if (this.graph) {
      this.nodeQuadtree = buildNodePositionQuadtree(this.graph.nodes, positions);
    }
    if (autoFit) {
      this.fitAll(false);
    } else {
      this.scheduleRender();
    }
  }

  public setHighlight(next: Partial<TeammateHighlightState>): void {
    this.highlight = {
      ...this.highlight,
      ...next,
    };
    this.scheduleRender();
  }

  public getCameraState(): CameraState {
    return this.camera.getState();
  }

  public getViewportSize(): { width: number; height: number } {
    return { width: this.viewportWidth, height: this.viewportHeight };
  }

  public zoomBy(factor: number): void {
    const cx = this.viewportWidth * 0.5;
    const cy = this.viewportHeight * 0.5;
    const next = this.camera.zoomAt(cx, cy, factor);
    this.options.onCameraChange?.(next);
    this.scheduleRender();
  }

  public fitAll(animated = true): void {
    if (!this.graph || this.positions.length < 2) {
      return;
    }
    const bounds = computePositionsBounds(this.graph.nodes, this.positions, 72);
    const target = this.camera.computeFitBoundsState(
      bounds,
      this.viewportWidth,
      this.viewportHeight,
      {
        top: 76,
        right: 48,
        bottom: 84,
        left: 48,
      },
    );
    if (animated) {
      this.camera.animateTo(target, { durationMs: 360 });
    } else {
      const state = this.camera.setState(target);
      this.options.onCameraChange?.(state);
    }
    this.scheduleRender();
  }

  public focusPlayer(playerId: string, animated = true): void {
    const idx = this.nodeIndexById.get(playerId);
    if (idx === undefined || idx * 2 + 1 >= this.positions.length) {
      return;
    }
    const wx = this.positions[idx * 2] ?? 0;
    const wy = this.positions[idx * 2 + 1] ?? 0;
    const targetZoom = Math.max(1.25, Math.min(1.9, this.camera.getState().zoom));
    // Shift center slightly left so default top-right detail card doesn't cover the focused node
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
      this.options.onCameraChange?.(state);
    }
    this.scheduleRender();
  }

  /**
   * Smoothly frames a focused player together with their 1-hop teammates while leaving room
   * for the top-right detail card.
   */
  public focusPlayerNeighborhood(playerId: string, animated = true): void {
    if (!this.adjacency) {
      this.focusPlayer(playerId, animated);
      return;
    }
    const neighbors = this.adjacency.adjacency.get(playerId) ?? [];
    if (neighbors.length === 0) {
      this.focusPlayer(playerId, animated);
      return;
    }
    const nodeIds = [playerId, ...neighbors.slice(0, 24).map((n) => n.neighborId)];
    this.focusNodes(nodeIds, animated);
  }

  public focusNodes(nodeIds: readonly string[], animated = true): void {
    if (nodeIds.length === 0 || this.positions.length < 2) {
      return;
    }
    if (nodeIds.length === 1 && nodeIds[0]) {
      this.focusPlayer(nodeIds[0], animated);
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

    if (count === 0) {
      return;
    }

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
      {
        top: 96,
        right: 372,
        bottom: 96,
        left: 64,
      },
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
      this.options.onCameraChange?.(state);
    }
    this.scheduleRender();
  }

  public destroy(): void {
    this.destroyed = true;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.avatarCache.destroy();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.unbindEvents();
  }

  private scheduleRender(): void {
    if (this.destroyed || this.rafId !== null) {
      return;
    }
    this.rafId = window.requestAnimationFrame(this.renderFrame);
  }

  private readonly renderFrame = (nowMs: number): void => {
    this.rafId = null;
    if (this.destroyed) {
      return;
    }

    const animStep = this.camera.stepAnimation(nowMs);
    if (animStep.active) {
      this.options.onCameraChange?.(animStep.state);
    }

    if (this.graph && this.adjacency) {
      const metrics = renderTeammateFrame({
        ctx: this.ctx,
        graph: this.graph,
        adjacency: this.adjacency,
        positions: this.positions,
        nodeQuadtree: this.nodeQuadtree,
        franchiseById: this.franchiseById,
        nodeIndexById: this.nodeIndexById,
        camera: this.camera,
        highlight: this.highlight,
        viewportWidth: this.viewportWidth,
        viewportHeight: this.viewportHeight,
        dpr: this.dpr,
        avatarCache: this.avatarCache,
        starNodeIds: this.starNodeIds,
      });
      this.options.onFrameMetrics?.(metrics);
    } else {
      this.ctx.save();
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.ctx.fillStyle = PEL_TOKENS.color.canvasBg;
      this.ctx.fillRect(0, 0, this.viewportWidth, this.viewportHeight);
      this.ctx.restore();
    }

    if (animStep.active) {
      this.wasAnimating = true;
      this.scheduleRender();
    } else if (this.wasAnimating) {
      this.wasAnimating = false;
      this.options.onCameraChange?.(this.camera.getState());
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

  /**
   * Computes allowed interactive node/edge sets when focus or path mode is active,
   * so moving the mouse over dimmed background nodes never steals spotlight or hijacks clicks.
   */
  private getInteractiveFocusSets(): {
    locked: boolean;
    allowedNodes: Set<string>;
    allowedEdges: Set<string>;
  } {
    const allowedNodes = new Set<string>();
    const allowedEdges = new Set<string>();
    const activePath =
      this.highlight.activePath?.found && this.highlight.activePath.nodeIds.length > 0
        ? this.highlight.activePath
        : null;

    if (activePath) {
      for (const id of activePath.nodeIds) {
        allowedNodes.add(id);
      }
      for (const edge of activePath.edges) {
        allowedEdges.add(edge.id);
      }
      return { locked: true, allowedNodes, allowedEdges };
    }

    if (this.highlight.focusedPlayerId && this.adjacency) {
      allowedNodes.add(this.highlight.focusedPlayerId);
      const neighbors = this.adjacency.adjacency.get(this.highlight.focusedPlayerId) ?? [];
      for (const entry of neighbors) {
        allowedNodes.add(entry.neighborId);
        allowedEdges.add(entry.edge.id);
      }
      return { locked: true, allowedNodes, allowedEdges };
    }

    if (this.highlight.selectedEdgeId && this.adjacency) {
      const edge = this.adjacency.edgeById.get(this.highlight.selectedEdgeId);
      if (edge) {
        allowedNodes.add(edge.source);
        allowedNodes.add(edge.target);
        allowedEdges.add(edge.id);
        return { locked: true, allowedNodes, allowedEdges };
      }
    }

    if (this.highlight.focusedFranchiseId && this.graph) {
      for (const node of this.graph.nodes) {
        if (
          node.primaryFranchiseId === this.highlight.focusedFranchiseId ||
          node.currentFranchiseId === this.highlight.focusedFranchiseId
        ) {
          allowedNodes.add(node.id);
        }
      }
      for (const edge of this.graph.edges) {
        if (allowedNodes.has(edge.source) && allowedNodes.has(edge.target)) {
          allowedEdges.add(edge.id);
        }
      }
      return { locked: true, allowedNodes, allowedEdges };
    }

    return { locked: false, allowedNodes, allowedEdges };
  }

  private hitTestNode(screenX: number, screenY: number): number | null {
    if (!this.graph || !this.nodeQuadtree || this.positions.length < 2) {
      return null;
    }
    const { locked, allowedNodes } = this.getInteractiveFocusSets();
    const cam = this.camera.getState();
    const world = this.camera.screenToWorld(screenX, screenY);
    const invZoom = 1 / Math.max(0.25, cam.zoom);
    const searchPad = 24 * invZoom;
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
      if (locked && !allowedNodes.has(node.id)) {
        continue;
      }
      const px = this.positions[idx * 2] ?? 0;
      const py = this.positions[idx * 2 + 1] ?? 0;
      const baseR = computeTeammateNodeRadius(node.teammateCount, node.topBidCount);
      const effectiveR =
        node.id === FEATURED_CENTER_PLAYER_ID
          ? Math.max(baseR * 2.15, 30 * invZoom)
          : this.starNodeIds.has(node.id)
            ? Math.max(baseR, 14 * invZoom)
            : baseR;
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

  private hitTestEdge(screenX: number, screenY: number): TeammateGraphEdge | null {
    if (!this.graph || this.positions.length < 2) {
      return null;
    }
    const { locked, allowedEdges } = this.getInteractiveFocusSets();
    const cam = this.camera.getState();
    const world = this.camera.screenToWorld(screenX, screenY);
    const tolWorld = 6 / Math.max(0.35, cam.zoom);
    const tolSq = tolWorld * tolWorld;

    let bestEdge: TeammateGraphEdge | null = null;
    let bestDistSq = tolSq;

    // Prefer path edges first when in path mode
    const pathEdges = this.highlight.activePath?.found ? this.highlight.activePath.edges : null;
    const searchLists = pathEdges ? [pathEdges, this.graph.edges] : [this.graph.edges];

    for (let l = 0; l < searchLists.length; l += 1) {
      const list = searchLists[l];
      if (!list) continue;
      for (let i = 0; i < list.length; i += 1) {
        const edge = list[i];
        if (!edge) continue;
        if (locked && !allowedEdges.has(edge.id)) {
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
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestEdge = edge;
        }
      }
      if (bestEdge && l === 0 && pathEdges) {
        return bestEdge;
      }
    }

    return bestEdge;
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) {
      return;
    }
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

      const totalDist = Math.hypot(pos.x - this.pointerStartX, pos.y - this.pointerStartY);
      if (totalDist > DRAG_THRESHOLD_PX) {
        this.didDrag = true;
      }

      if (this.draggingNodeIndex !== null && this.didDrag) {
        const world = this.camera.screenToWorld(pos.x, pos.y);
        if (!this.draggingNodeActive) {
          this.draggingNodeActive = true;
          this.options.onDragNodeStart?.(this.draggingNodeIndex, world);
        }
        // Optimistically update local position for 0ms drag feel while Worker simulates neighbors
        if (this.draggingNodeIndex * 2 + 1 < this.positions.length) {
          this.positions[this.draggingNodeIndex * 2] = world.x;
          this.positions[this.draggingNodeIndex * 2 + 1] = world.y;
        }
        this.options.onDragNodeMove?.(this.draggingNodeIndex, world);
        this.scheduleRender();
        return;
      }

      if (this.draggingNodeIndex === null) {
        const nextCam = this.camera.pan(dx, dy);
        this.options.onCameraChange?.(nextCam);
        this.scheduleRender();
      }
      return;
    }

    // Hover hit-test (node takes priority over edge)
    const hitIdx = this.hitTestNode(pos.x, pos.y);
    const hoveredNode = hitIdx !== null && this.graph ? (this.graph.nodes[hitIdx] ?? null) : null;

    if (hoveredNode) {
      this.canvas.style.cursor = "grab";
      if (
        this.highlight.hoveredPlayerId !== hoveredNode.id ||
        this.highlight.hoveredEdgeId !== null
      ) {
        this.highlight = {
          ...this.highlight,
          hoveredPlayerId: hoveredNode.id,
          hoveredEdgeId: null,
        };
        this.options.onHoverNode?.(hoveredNode, pos);
        this.options.onHoverEdge?.(null, null);
        this.scheduleRender();
      }
      return;
    }

    const hoveredEdge = this.hitTestEdge(pos.x, pos.y);
    this.canvas.style.cursor = hoveredEdge ? "pointer" : "default";
    const nextEdgeId = hoveredEdge?.id ?? null;
    if (this.highlight.hoveredPlayerId !== null || this.highlight.hoveredEdgeId !== nextEdgeId) {
      this.highlight = {
        ...this.highlight,
        hoveredPlayerId: null,
        hoveredEdgeId: nextEdgeId,
      };
      this.options.onHoverNode?.(null, null);
      this.options.onHoverEdge?.(hoveredEdge, hoveredEdge ? pos : null);
      this.scheduleRender();
    }
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (!this.pointerDown) {
      return;
    }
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
      this.options.onDragNodeEnd?.(draggedNodeIdx);
      return;
    }

    if (!wasDrag) {
      const hitIdx = this.hitTestNode(pos.x, pos.y);
      if (hitIdx !== null && this.graph) {
        const node = this.graph.nodes[hitIdx];
        if (node) {
          this.options.onSelectNode?.(node);
          return;
        }
      }
      const hitEdge = this.hitTestEdge(pos.x, pos.y);
      if (hitEdge) {
        this.options.onSelectEdge?.(hitEdge);
        return;
      }
      this.options.onSelectBackground?.();
    }
  };

  private readonly onPointerLeave = (): void => {
    if (this.pointerDown) {
      return;
    }
    if (this.highlight.hoveredPlayerId !== null || this.highlight.hoveredEdgeId !== null) {
      this.highlight = {
        ...this.highlight,
        hoveredPlayerId: null,
        hoveredEdgeId: null,
      };
      this.options.onHoverNode?.(null, null);
      this.options.onHoverEdge?.(null, null);
      this.scheduleRender();
    }
  };

  private readonly onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    const pos = this.getCanvasLocalPos(event);
    const factor = Math.exp(-event.deltaY * 0.0014);
    const next = this.camera.zoomAt(pos.x, pos.y, factor);
    this.options.onCameraChange?.(next);
    this.scheduleRender();
  };

  private readonly onDoubleClick = (event: MouseEvent): void => {
    const rect = this.canvas.getBoundingClientRect();
    const sx = event.clientX - rect.left;
    const sy = event.clientY - rect.top;
    if (this.hitTestNode(sx, sy) !== null || this.hitTestEdge(sx, sy) !== null) {
      return;
    }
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
