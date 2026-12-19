import type { Point2D } from "./camera.js";
import type { Quadtree, Rect2D } from "./quadtree.js";
import type { CubicBezierCurve } from "./types.js";

export type { CubicBezierCurve };

export interface BezierDistanceResult {
  readonly distance: number;
  readonly distanceSq: number;
  readonly t: number;
  readonly closestPoint: Point2D;
}

export interface SpreadCurveInput {
  readonly columnStartX: number;
  readonly columnWidth: number;
  readonly fromY: number;
  readonly toY: number;
  /** Normalized intra-column position in [0, 1] */
  readonly intraColumnFraction: number;
  /** Deterministic slot index within same-window bucket (0, 1, 2, ...) */
  readonly trackSlot: number;
  /** Total concurrent edges in the same-window bucket */
  readonly trackCount: number;
  /** Absolute lane distance |toLaneIndex - fromLaneIndex| */
  readonly laneSpan: number;
}

export interface PickableBezierEdge {
  readonly id: string;
  readonly fromLaneId: string | null;
  readonly toLaneId: string | null;
  readonly curve: CubicBezierCurve;
  readonly bounds: Rect2D;
  readonly leftBounds?: Rect2D;
  readonly rightBounds?: Rect2D;
}

export interface EdgeHitTestOptions<TEdge extends PickableBezierEdge = PickableBezierEdge> {
  /** Camera zoom used to convert screen tolerance & compute adaptive Bezier samples (default: 1) */
  readonly zoom?: number;
  /** Screen-space curve hit tolerance in CSS px (default: 6) */
  readonly tolerancePx?: number;
  /** Screen-space endpoint node hit radius in CSS px (default: 9) */
  readonly nodeTolerancePx?: number;
  /** Optional world-space hit tolerance override (takes precedence over tolerancePx / zoom) */
  readonly hitRadiusWorld?: number;
  /** Whether endpoint nodes are actively rendered / pickable (default: true) */
  readonly enableNodeHit?: boolean;
  /** Optional focus-lock predicate: return false to ignore non-focused background edges */
  readonly isPickable?: (edge: TEdge) => boolean;
  /** Optional priority multiplier (<1 wins tie-breaks when curves overlap; default: 1) */
  readonly getPriorityMultiplier?: (edge: TEdge) => number;
}

export type EdgeHitPart = "start-node" | "end-node" | "curve";

export interface EdgeHitTestResult<TEdge extends PickableBezierEdge = PickableBezierEdge> {
  readonly edge: TEdge;
  readonly distance: number;
  readonly screenDistance: number;
  readonly hitPart: EdgeHitPart;
  readonly t: number;
  readonly closestPoint: Point2D;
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
 * Splits a cubic Bezier curve at parameter `t` (default 0.5) using De Casteljau's algorithm.
 */
export function splitCubicBezier(
  curve: CubicBezierCurve,
  t = 0.5,
): { readonly left: CubicBezierCurve; readonly right: CubicBezierCurve } {
  const mt = 1 - t;
  const x01 = mt * curve.x0 + t * curve.cx1;
  const y01 = mt * curve.y0 + t * curve.cy1;
  const x12 = mt * curve.cx1 + t * curve.cx2;
  const y12 = mt * curve.cy1 + t * curve.cy2;
  const x23 = mt * curve.cx2 + t * curve.x1;
  const y23 = mt * curve.cy2 + t * curve.y1;

  const x012 = mt * x01 + t * x12;
  const y012 = mt * y01 + t * y12;
  const x123 = mt * x12 + t * x23;
  const y123 = mt * y12 + t * y23;

  const midX = mt * x012 + t * x123;
  const midY = mt * y012 + t * y123;

  return {
    left: {
      x0: curve.x0,
      y0: curve.y0,
      cx1: x01,
      cy1: y01,
      cx2: x012,
      cy2: y012,
      x1: midX,
      y1: midY,
    },
    right: {
      x0: midX,
      y0: midY,
      cx1: x123,
      cy1: y123,
      cx2: x23,
      cy2: y23,
      x1: curve.x1,
      y1: curve.y1,
    },
  };
}

/**
 * Deterministic same-column track spreading for concurrent cross-lane curves.
 */
export function buildSpreadCurve(input: SpreadCurveInput): CubicBezierCurve {
  const {
    columnStartX,
    columnWidth,
    fromY,
    toY,
    intraColumnFraction,
    trackSlot,
    trackCount,
    laneSpan,
  } = input;

  const signedStep =
    trackSlot === 0 ? 0 : trackSlot % 2 === 1 ? Math.ceil(trackSlot / 2) : -(trackSlot / 2);
  const maxHalfSlots = Math.max(1, Math.ceil((trackCount - 1) / 2));
  const normalizedSlot = signedStep / maxHalfSlots;

  const margin = 18;
  const usableWidth = Math.max(48, columnWidth - margin * 2);

  const colScale = Math.min(2.4, Math.max(1, columnWidth / 176));
  const anchorCenterX = columnStartX + margin + intraColumnFraction * usableWidth;
  const slotShiftX = normalizedSlot * Math.min(usableWidth * 0.36, 6.5 * colScale * maxHalfSlots);
  const centerX = Math.max(
    columnStartX + margin + 18,
    Math.min(columnStartX + columnWidth - margin - 18, anchorCenterX + slotShiftX),
  );

  const spanFactor = Math.min(1, laneSpan / 12);
  const absSlotRank = Math.abs(signedStep);
  const baseSpan = (36 + spanFactor * 26 + Math.min(24, absSlotRank * 5)) * colScale;
  const halfSpan = Math.min(usableWidth * 0.44, baseSpan * 0.5);

  const x0 = Math.max(columnStartX + 10, centerX - halfSpan);
  const x1 = Math.min(columnStartX + columnWidth - 10, centerX + halfSpan);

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
  tStart = 0,
  tEnd = 1,
): BezierDistanceResult {
  const count = Math.max(4, samples);
  let minDistSq = Number.POSITIVE_INFINITY;
  let bestT = tStart;

  const firstPt = evaluateCubicBezier(curve, tStart);
  let bestX = firstPt.x;
  let bestY = firstPt.y;
  let prevX = firstPt.x;
  let prevY = firstPt.y;
  let prevT = tStart;
  const span = tEnd - tStart;

  for (let i = 1; i <= count; i += 1) {
    const t = tStart + (i / count) * span;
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

  // Optional 1-step Newton-Raphson refinement along curve tangent for sub-pixel accuracy
  const tan = evaluateCubicBezierTangent(curve, bestT);
  const tanLenSq = tan.x * tan.x + tan.y * tan.y;
  if (tanLenSq > 1e-6) {
    const pt = evaluateCubicBezier(curve, bestT);
    const deltaT = ((worldX - pt.x) * tan.x + (worldY - pt.y) * tan.y) / tanLenSq;
    const refinedT = Math.max(tStart, Math.min(tEnd, bestT + deltaT));
    const refinedPt = evaluateCubicBezier(curve, refinedT);
    const rdx = worldX - refinedPt.x;
    const rdy = worldY - refinedPt.y;
    const refinedDistSq = rdx * rdx + rdy * rdy;
    if (refinedDistSq < minDistSq) {
      minDistSq = refinedDistSq;
      bestT = refinedT;
      bestX = refinedPt.x;
      bestY = refinedPt.y;
    }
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

function isQuadtreeSource<TEdge extends PickableBezierEdge>(
  source: Quadtree<TEdge> | readonly TEdge[],
): source is Quadtree<TEdge> {
  return !Array.isArray(source);
}

function pointNearBounds(wx: number, wy: number, b: Rect2D, radius: number): boolean {
  return (
    wx >= b.minX - radius && wx <= b.maxX + radius && wy >= b.minY - radius && wy <= b.maxY + radius
  );
}

/**
 * Pixel-accurate cubic Bezier curve & endpoint node hit-testing with 3-stage pruning:
 * 1. Quadtree coarse retrieval via tight analytical curve AABB.
 * 2. Focus-lock predicate + optional De Casteljau half-curve AABB pruning.
 * 3. Endpoint node check + adaptive piecewise-linear sampling on hit half-interval(s).
 */
export function hitTestEdge<TEdge extends PickableBezierEdge>(
  source: Quadtree<TEdge> | readonly TEdge[],
  worldX: number,
  worldY: number,
  options?: EdgeHitTestOptions<TEdge>,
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
  const isPickable = options?.isPickable;
  const getPriorityMultiplier = options?.getPriorityMultiplier;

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
    if (isPickable && !isPickable(edge)) {
      continue;
    }
    if (!pointNearBounds(worldX, worldY, edge.bounds, queryRadius)) {
      continue;
    }

    // Stage 2: Half-curve AABB pruning when precomputed De Casteljau bounds exist
    let checkLeft = true;
    let checkRight = true;
    if (edge.leftBounds && edge.rightBounds) {
      checkLeft = pointNearBounds(worldX, worldY, edge.leftBounds, queryRadius);
      checkRight = pointNearBounds(worldX, worldY, edge.rightBounds, queryRadius);
      if (!checkLeft && !checkRight) {
        continue;
      }
    }

    let hitPart: EdgeHitPart | null = null;
    let distSq = Number.POSITIVE_INFINITY;
    let hitT = 0;
    let closestPoint: Point2D = { x: edge.curve.x0, y: edge.curve.y0 };

    if (enableNodeHit) {
      if (checkLeft && edge.fromLaneId !== null) {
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
      if (checkRight && edge.toLaneId !== null) {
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

    if (hitPart === null) {
      const fullSamples = adaptiveBezierSamples(edge.curve, zoom);
      const tStart = checkLeft ? 0 : 0.5;
      const tEnd = checkRight ? 1 : 0.5;
      const intervalSamples =
        checkLeft && checkRight ? fullSamples : Math.max(6, Math.ceil(fullSamples * 0.55));
      const curveRes = distanceToCubicBezier(
        edge.curve,
        worldX,
        worldY,
        intervalSamples,
        tStart,
        tEnd,
      );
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

    const priorityMultiplier = getPriorityMultiplier ? getPriorityMultiplier(edge) : 1;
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
