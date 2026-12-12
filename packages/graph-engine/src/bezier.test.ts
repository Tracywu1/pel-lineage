import { describe, expect, it } from "vitest";
import {
  buildSpreadTransferCurve,
  type CubicBezierCurve,
  computeCubicBezierBounds,
  distanceToCubicBezier,
  evaluateCubicBezier,
  type HitTestableEdge,
  hitTestEdge,
} from "./bezier.js";
import { Quadtree } from "./quadtree.js";

function makeEdge(
  id: number,
  curve: CubicBezierCurve,
  isTopBid = false,
  playerId = `p-${id}`,
): HitTestableEdge {
  return {
    transfer: { id, playerId, isTopBid },
    fromFranchiseId: "f-from",
    toFranchiseId: "f-to",
    curve,
    bounds: computeCubicBezierBounds(curve),
  };
}

describe("bezier track spreading & pixel-accurate hit-testing", () => {
  it("computes tight analytical bounding box for curves whose control points overshoot", () => {
    const curve: CubicBezierCurve = {
      x0: 100,
      y0: 100,
      cx1: 260,
      cy1: 100,
      cx2: 40,
      cy2: 260,
      x1: 200,
      y1: 260,
    };

    const bounds = computeCubicBezierBounds(curve);
    // Sample densely to verify every point on the curve lies inside computed bounds
    for (let i = 0; i <= 100; i += 1) {
      const pt = evaluateCubicBezier(curve, i / 100);
      expect(pt.x).toBeGreaterThanOrEqual(bounds.minX - 1e-6);
      expect(pt.x).toBeLessThanOrEqual(bounds.maxX + 1e-6);
      expect(pt.y).toBeGreaterThanOrEqual(bounds.minY - 1e-6);
      expect(pt.y).toBeLessThanOrEqual(bounds.maxY + 1e-6);
    }
    // Tighter than control polygon [40, 260]
    expect(bounds.minX).toBeGreaterThan(40);
    expect(bounds.maxX).toBeLessThan(260);
  });

  it("spreads concurrent same-window transfer curves across distinct anchors and bow radii", () => {
    const curves = [0, 1, 2, 3, 4].map((slot) =>
      buildSpreadTransferCurve({
        seasonColumnStartX: 200,
        seasonColumnWidth: 176,
        fromY: 100,
        toY: 320,
        dateFraction: 0.5,
        trackSlot: slot,
        trackCount: 5,
        laneSpan: 4,
      }),
    );

    const midpointsX = curves.map((c) => evaluateCubicBezier(c, 0.5).x);
    const uniqueRounded = new Set(midpointsX.map((x) => Math.round(x)));
    expect(uniqueRounded.size).toBe(5);
  });

  it("hits on-curve points, within-tolerance points, and rejects outside-tolerance points", () => {
    const curve: CubicBezierCurve = {
      x0: 100,
      y0: 100,
      cx1: 180,
      cy1: 100,
      cx2: 120,
      cy2: 300,
      x1: 200,
      y1: 300,
    };
    const edge = makeEdge(1, curve);
    const tree = new Quadtree<HitTestableEdge>({ minX: 0, minY: 0, maxX: 500, maxY: 500 });
    tree.insert(edge.bounds, edge);

    const mid = evaluateCubicBezier(curve, 0.5);

    // Exact on-curve point
    const exactHit = hitTestEdge(tree, mid.x, mid.y, { zoom: 1, tolerancePx: 6 });
    expect(exactHit).not.toBeNull();
    expect(exactHit?.edge.transfer.id).toBe(1);
    expect(exactHit?.distance).toBeLessThan(0.25);
    expect(exactHit?.hitPart).toBe("curve");

    // Within tolerance (4px away at zoom 1, tolerance 6px)
    const nearHit = hitTestEdge(tree, mid.x + 4, mid.y, { zoom: 1, tolerancePx: 6 });
    expect(nearHit).not.toBeNull();
    expect(nearHit?.edge.transfer.id).toBe(1);

    // Outside tolerance (12px away at zoom 1, tolerance 6px)
    const miss = hitTestEdge(tree, mid.x + 12, mid.y, { zoom: 1, tolerancePx: 6 });
    expect(miss).toBeNull();

    // Endpoint node hit
    const startHit = hitTestEdge(tree, curve.x0 + 2, curve.y0 - 2, {
      zoom: 1,
      tolerancePx: 6,
      nodeTolerancePx: 9,
    });
    expect(startHit?.hitPart).toBe("start-node");

    const endHit = hitTestEdge(tree, curve.x1 - 1, curve.y1 + 1, {
      zoom: 1,
      tolerancePx: 6,
      nodeTolerancePx: 9,
    });
    expect(endHit?.hitPart).toBe("end-node");
  });

  it("picks the strictly nearest curve when two curves cross at an X intersection", () => {
    // Diagonal downward curve A and upward curve B intersecting around (200, 200)
    const curveA: CubicBezierCurve = {
      x0: 150,
      y0: 100,
      cx1: 185,
      cy1: 150,
      cx2: 215,
      cy2: 250,
      x1: 250,
      y1: 300,
    };
    const curveB: CubicBezierCurve = {
      x0: 150,
      y0: 300,
      cx1: 185,
      cy1: 250,
      cx2: 215,
      cy2: 150,
      x1: 250,
      y1: 100,
    };

    const edgeA = makeEdge(10, curveA);
    const edgeB = makeEdge(20, curveB);
    const tree = new Quadtree<HitTestableEdge>({ minX: 0, minY: 0, maxX: 500, maxY: 500 });
    tree.insert(edgeA.bounds, edgeA);
    tree.insert(edgeB.bounds, edgeB);

    // Probe slightly along curveA away from intersection
    const ptA = evaluateCubicBezier(curveA, 0.35);
    const hitA = hitTestEdge(tree, ptA.x + 1, ptA.y, { zoom: 1.5, tolerancePx: 6 });
    expect(hitA?.edge.transfer.id).toBe(10);

    // Probe slightly along curveB away from intersection
    const ptB = evaluateCubicBezier(curveB, 0.35);
    const hitB = hitTestEdge(tree, ptB.x - 1, ptB.y, { zoom: 1.5, tolerancePx: 6 });
    expect(hitB?.edge.transfer.id).toBe(20);

    // Verify distanceToCubicBezier accuracy
    const dist = distanceToCubicBezier(curveA, ptA.x, ptA.y, 24);
    expect(dist.distance).toBeLessThan(0.1);
  });
});
