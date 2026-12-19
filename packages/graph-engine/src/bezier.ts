import type { Point2D } from "./camera.js";
import type { Quadtree, Rect2D } from "./quadtree.js";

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

export interface BezierDistanceResult {
  distance: number;
  distanceSq: number;
  t: number;
  closestPoint: Point2D;
}

export interface SpreadTransferCurveInput {
  seasonColumnStartX: number;
  seasonColumnWidth: number;
  fromY: number;
  toY: number;
  /** Normalized position in [0, 1] from transfer date */
  dateFraction: number;
  /** Deterministic slot index within same-window bucket (0, 1, 2, ...) */
  trackSlot: number;
  /** Total concurrent edges in the same-window bucket */
  trackCount: number;
  /** Absolute lane distance |toLaneIndex - fromLaneIndex| */
  laneSpan: number;
}

export interface HitTestableEdge {
  transfer: {
    id: number;
    playerId: string;
    isTopBid: boolean;
  };
  fromFranchiseId: string | null;
  toFranchiseId: string | null;
  curve: CubicBezierCurve;
  bounds: Rect2D;
}

export type ClubFocusDirection = "all" | "in" | "out";

export interface HitTestFocusContext {
  focusedPlayerId?: string | null;
  focusedFranchiseId?: string | null;
  clubFocusDirection?: ClubFocusDirection;
  selectedTransferId?: number | null;
  hoveredTransferId?: number | null;
  /**
   * When true and a player or club is focused, ignores non-focused background edges
   * so moving the mouse never flashes unrelated trajectories or steals clicks.
   */
  lockToFocus?: boolean;
}

export interface EdgeHitTestOptions {
  /** Camera zoom used to convert screen tolerance & compute adaptive Bezier samples (default: 1) */
  zoom?: number;
  /** Screen-space curve hit tolerance in CSS px (default: 6) */
  tolerancePx?: number;
  /** Screen-space endpoint node hit radius in CSS px (default: 9) */
  nodeTolerancePx?: number;
  /** Optional world-space hit tolerance override (takes precedence over tolerancePx / zoom) */
  hitRadiusWorld?: number;
  /** Whether endpoint nodes are actively rendered / pickable (default: true) */
  enableNodeHit?: boolean;
  focus?: HitTestFocusContext;
}

export type EdgeHitPart = "start-node" | "end-node" | "curve";

export interface EdgeHitTestResult<TEdge extends HitTestableEdge = HitTestableEdge> {
  edge: TEdge;
  distance: number;
  screenDistance: number;
  hitPart: EdgeHitPart;
  t: number;
  closestPoint: Point2D;
}

export function evaluateCubicBezier(curve: CubicBezierCurve, t: number): Point2D {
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

export function evaluateCubicBezierTangent(curve: CubicBezierCurve, t: number): Point2D {
  const mt = 1 - t;
  const a = 3 * mt * mt;
  const b = 6 * mt * t;
  const c = 3 * t * t;
  return {
    x: a * (curve.cx1 - curve.x0) + b * (curve.cx2 - curve.cx1) + c * (curve.x1 - curve.cx2),
    y: a * (curve.cy1 - curve.y0) + b * (curve.cy2 - curve.cy1) + c * (curve.y1 - curve.cy2),
  };
}

function solveAxisExtrema(p0: number, p1: number, p2: number, p3: number): [number, number] {
  let minVal = Math.min(p0, p3);
  let maxVal = Math.max(p0, p3);

  // Derivative B'(t) = 3 * (a*t^2 + 2*b*t + c) = 0
  const a = -p0 + 3 * p1 - 3 * p2 + p3;
  const b = 2 * (p0 - 2 * p1 + p2);
  const c = p1 - p0;

  const eval1D = (t: number): number => {
    const mt = 1 - t;
    return mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3;
  };

  if (Math.abs(a) < 1e-9) {
    if (Math.abs(b) > 1e-9) {
      const t = -c / b;
      if (t > 0 && t < 1) {
        const val = eval1D(t);
        minVal = Math.min(minVal, val);
        maxVal = Math.max(maxVal, val);
      }
    }
    return [minVal, maxVal];
  }

  const disc = b * b - 4 * a * c;
  if (disc >= 0) {
    const sqrtDisc = Math.sqrt(disc);
    const t1 = (-b - sqrtDisc) / (2 * a);
    const t2 = (-b + sqrtDisc) / (2 * a);
    if (t1 > 0 && t1 < 1) {
      const val = eval1D(t1);
      minVal = Math.min(minVal, val);
      maxVal = Math.max(maxVal, val);
    }
    if (t2 > 0 && t2 < 1) {
      const val = eval1D(t2);
      minVal = Math.min(minVal, val);
      maxVal = Math.max(maxVal, val);
    }
  }

  return [minVal, maxVal];
}

/**
 * Computes the exact tight world-space AABB of a cubic Bezier curve via analytical derivative roots.
 */
export function computeCubicBezierBounds(curve: CubicBezierCurve): Rect2D {
  const [minX, maxX] = solveAxisExtrema(curve.x0, curve.cx1, curve.cx2, curve.x1);
  const [minY, maxY] = solveAxisExtrema(curve.y0, curve.cy1, curve.cy2, curve.y1);
  return { minX, minY, maxX, maxY };
}

/**
 * Deterministic same-window track spreading for concurrent transfer curves.
 * Fans out horizontal anchors and control-point curvature smoothly by vertical lane span
 * and centered track slot, eliminating vertical stacking walls within a season column.
 */
export function buildSpreadTransferCurve(input: SpreadTransferCurveInput): CubicBezierCurve {
  const {
    seasonColumnStartX,
    seasonColumnWidth,
    fromY,
    toY,
    dateFraction,
    trackSlot,
    trackCount,
    laneSpan,
  } = input;

  // Map trackSlot (0, 1, 2, 3, ...) to centered alternating offset (0, +1, -1, +2, -2, ...)
  const signedStep =
    trackSlot === 0 ? 0 : trackSlot % 2 === 1 ? Math.ceil(trackSlot / 2) : -(trackSlot / 2);
  const maxHalfSlots = Math.max(1, Math.ceil((trackCount - 1) / 2));
  const normalizedSlot = signedStep / maxHalfSlots; // [-1, 1]

  const margin = 18;
  const usableWidth = Math.max(48, seasonColumnWidth - margin * 2);

  // Base date center blended with deterministic track slot separation inside the season column
  const colScale = Math.min(2.4, Math.max(1, seasonColumnWidth / 176));
  const dateCenterX = seasonColumnStartX + margin + dateFraction * usableWidth;
  const slotShiftX = normalizedSlot * Math.min(usableWidth * 0.36, 6.5 * colScale * maxHalfSlots);
  const centerX = Math.max(
    seasonColumnStartX + margin + 18,
    Math.min(seasonColumnStartX + seasonColumnWidth - margin - 18, dateCenterX + slotShiftX),
  );

  // Span widens smoothly with vertical lane distance, slot rank, and widened season columns
  const spanFactor = Math.min(1, laneSpan / 12);
  const absSlotRank = Math.abs(signedStep);
  const baseSpan = (36 + spanFactor * 26 + Math.min(24, absSlotRank * 5)) * colScale;
  const halfSpan = Math.min(usableWidth * 0.44, baseSpan * 0.5);

  const x0 = Math.max(seasonColumnStartX + 10, centerX - halfSpan);
  const x1 = Math.min(seasonColumnStartX + seasonColumnWidth - 10, centerX + halfSpan);

  // Smooth S-curve / ribbon bow: horizontal control arm grows with both lane span and slot index
  const directionSign = toY >= fromY ? 1 : -1;
  const bowOffset =
    (16 + spanFactor * 28 + Math.min(34, absSlotRank * 6.5)) *
    colScale *
    (signedStep >= 0 ? 1 : -1);
  const ctrlDx = Math.max(
    22,
    (x1 - x0) * 0.58 + Math.min(26 * colScale, absSlotRank * 4 * colScale),
  );
  const asymmetricBow = bowOffset * 0.32;

  // Subtle vertical tangent easing near departure/arrival prevents harsh vertical kinks
  const dy = toY - fromY;
  const verticalEase = Math.min(18, Math.abs(dy) * 0.08) * directionSign;

  return {
    x0,
    y0: fromY,
    cx1: x0 + ctrlDx + asymmetricBow,
    cy1: fromY + verticalEase,
    cx2: x1 - ctrlDx + asymmetricBow,
    cy2: toY - verticalEase,
    x1,
    y1: toY,
  };
}

/**
 * Computes an adaptive piecewise-linear sample count proportional to the curve's screen length.
 */
export function adaptiveBezierSamples(curve: CubicBezierCurve, zoom = 1): number {
  const polyLen =
    Math.hypot(curve.cx1 - curve.x0, curve.cy1 - curve.y0) +
    Math.hypot(curve.cx2 - curve.cx1, curve.cy2 - curve.cy1) +
    Math.hypot(curve.x1 - curve.cx2, curve.y1 - curve.cy2);
  const screenLen = polyLen * Math.max(0.25, zoom);
  return Math.max(12, Math.min(48, Math.ceil(screenLen / 14)));
}

function pointToSegmentClosest(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): { distSq: number; segT: number; x: number; y: number } {
  const abx = bx - ax;
  const aby = by - ay;
  const apx = px - ax;
  const apy = py - ay;
  const abLenSq = abx * abx + aby * aby;
  if (abLenSq <= 1e-9) {
    return { distSq: apx * apx + apy * apy, segT: 0, x: ax, y: ay };
  }
  const segT = Math.max(0, Math.min(1, (apx * abx + apy * aby) / abLenSq));
  const cx = ax + abx * segT;
  const cy = ay + aby * segT;
  const dx = px - cx;
  const dy = py - cy;
  return { distSq: dx * dx + dy * dy, segT, x: cx, y: cy };
}

export function distanceToCubicBezier(
  curve: CubicBezierCurve,
  worldX: number,
  worldY: number,
  samples = 18,
): BezierDistanceResult {
  const count = Math.max(4, samples);
  let minDistSq = Number.POSITIVE_INFINITY;
  let bestT = 0;
  let bestX = curve.x0;
  let bestY = curve.y0;

  let prevX = curve.x0;
  let prevY = curve.y0;
  let prevT = 0;

  for (let i = 1; i <= count; i += 1) {
    const t = i / count;
    const curr = evaluateCubicBezier(curve, t);
    const res = pointToSegmentClosest(worldX, worldY, prevX, prevY, curr.x, curr.y);
    if (res.distSq < minDistSq) {
      minDistSq = res.distSq;
      bestT = prevT + (t - prevT) * res.segT;
      bestX = res.x;
      bestY = res.y;
    }
    prevX = curr.x;
    prevY = curr.y;
    prevT = t;
  }

  return {
    distance: Math.sqrt(minDistSq),
    distanceSq: minDistSq,
    t: bestT,
    closestPoint: { x: bestX, y: bestY },
  };
}

export function distanceSquaredToCubicBezier(
  curve: CubicBezierCurve,
  worldX: number,
  worldY: number,
  samples = 16,
): number {
  return distanceToCubicBezier(curve, worldX, worldY, samples).distanceSq;
}

function isQuadtreeSource<TEdge extends HitTestableEdge>(
  source: Quadtree<TEdge> | readonly TEdge[],
): source is Quadtree<TEdge> {
  return !Array.isArray(source);
}

function isEdgeEligibleForFocusLock<TEdge extends HitTestableEdge>(
  edge: TEdge,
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
    if (dir === "in") {
      return edge.toFranchiseId === focus.focusedFranchiseId;
    }
    if (dir === "out") {
      return edge.fromFranchiseId === focus.focusedFranchiseId;
    }
    return (
      edge.fromFranchiseId === focus.focusedFranchiseId ||
      edge.toFranchiseId === focus.focusedFranchiseId
    );
  }
  return true;
}

/**
 * Pixel-accurate cubic Bezier curve & endpoint node hit-testing.
 * Stage 1: Coarse candidate retrieval via Quadtree + expanded AABB (when Quadtree is provided).
 * Stage 2: Endpoint node precision test + adaptive piecewise-linear distance to cubic Bezier curve.
 */
export function hitTestEdge<TEdge extends HitTestableEdge>(
  source: Quadtree<TEdge> | readonly TEdge[],
  worldX: number,
  worldY: number,
  options?: EdgeHitTestOptions,
): EdgeHitTestResult<TEdge> | null {
  const zoom = Math.max(0.05, options?.zoom ?? 1);
  const tolerancePx = options?.tolerancePx ?? 6;
  const nodeTolerancePx = options?.nodeTolerancePx ?? Math.max(tolerancePx + 3, 9);
  const curveRadiusWorld = options?.hitRadiusWorld ?? tolerancePx / zoom;
  const nodeRadiusWorld =
    options?.hitRadiusWorld !== undefined
      ? Math.max(options.hitRadiusWorld, nodeTolerancePx / zoom)
      : nodeTolerancePx / zoom;
  const enableNodeHit = options?.enableNodeHit ?? true;
  const focus = options?.focus;

  const queryRadius = enableNodeHit
    ? Math.max(curveRadiusWorld, nodeRadiusWorld)
    : curveRadiusWorld;
  const queryBox: Rect2D = {
    minX: worldX - queryRadius,
    minY: worldY - queryRadius,
    maxX: worldX + queryRadius,
    maxY: worldY + queryRadius,
  };

  const candidates: readonly TEdge[] = isQuadtreeSource(source) ? source.query(queryBox) : source;
  if (candidates.length === 0) {
    return null;
  }

  const curveRadiusSq = curveRadiusWorld * curveRadiusWorld;
  const nodeRadiusSq = nodeRadiusWorld * nodeRadiusWorld;

  let bestResult: EdgeHitTestResult<TEdge> | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (let i = 0; i < candidates.length; i += 1) {
    const edge = candidates[i];
    if (!edge) {
      continue;
    }
    if (!isEdgeEligibleForFocusLock(edge, focus)) {
      continue;
    }

    // Fast AABB reject (useful when source is a plain array)
    const b = edge.bounds;
    if (
      worldX < b.minX - queryRadius ||
      worldX > b.maxX + queryRadius ||
      worldY < b.minY - queryRadius ||
      worldY > b.maxY + queryRadius
    ) {
      continue;
    }

    let hitPart: EdgeHitPart | null = null;
    let distSq = Number.POSITIVE_INFINITY;
    let hitT = 0;
    let closestPoint: Point2D = { x: edge.curve.x0, y: edge.curve.y0 };

    // Endpoint node check (higher pickability for departure/arrival anchors)
    if (enableNodeHit) {
      if (edge.fromFranchiseId !== null) {
        const dx0 = worldX - edge.curve.x0;
        const dy0 = worldY - edge.curve.y0;
        const d0Sq = dx0 * dx0 + dy0 * dy0;
        if (d0Sq <= nodeRadiusSq && d0Sq < distSq) {
          distSq = d0Sq;
          hitPart = "start-node";
          hitT = 0;
          closestPoint = { x: edge.curve.x0, y: edge.curve.y0 };
        }
      }
      if (edge.toFranchiseId !== null) {
        const dx1 = worldX - edge.curve.x1;
        const dy1 = worldY - edge.curve.y1;
        const d1Sq = dx1 * dx1 + dy1 * dy1;
        if (d1Sq <= nodeRadiusSq && d1Sq < distSq) {
          distSq = d1Sq;
          hitPart = "end-node";
          hitT = 1;
          closestPoint = { x: edge.curve.x1, y: edge.curve.y1 };
        }
      }
    }

    // Adaptive cubic Bezier body sampling (only when pointer did not already hit an endpoint node)
    if (hitPart === null) {
      const samples = adaptiveBezierSamples(edge.curve, zoom);
      const curveRes = distanceToCubicBezier(edge.curve, worldX, worldY, samples);
      if (curveRes.distanceSq <= curveRadiusSq) {
        distSq = curveRes.distanceSq;
        hitPart = "curve";
        hitT = curveRes.t;
        closestPoint = curveRes.closestPoint;
      }
    }

    if (hitPart === null) {
      continue;
    }

    // Subtle priority bias for focused / marquee edges only when genuinely overlapping
    let priorityMultiplier = 1;
    if (focus?.selectedTransferId === edge.transfer.id) {
      priorityMultiplier = 0.25;
    } else if (focus?.hoveredTransferId === edge.transfer.id) {
      priorityMultiplier = 0.35;
    } else if (focus?.focusedPlayerId && edge.transfer.playerId === focus.focusedPlayerId) {
      priorityMultiplier = 0.4;
    } else if (
      focus?.focusedFranchiseId &&
      (edge.fromFranchiseId === focus.focusedFranchiseId ||
        edge.toFranchiseId === focus.focusedFranchiseId)
    ) {
      priorityMultiplier = 0.55;
    } else if (edge.transfer.isTopBid) {
      priorityMultiplier = 0.7;
    }

    const nodeBonus = hitPart !== "curve" ? 0.85 : 1;
    const score = distSq * priorityMultiplier * nodeBonus;

    if (score < bestScore) {
      bestScore = score;
      const distance = Math.sqrt(distSq);
      bestResult = {
        edge,
        distance,
        screenDistance: distance * zoom,
        hitPart,
        t: hitT,
        closestPoint,
      };
    }
  }

  return bestResult;
}
