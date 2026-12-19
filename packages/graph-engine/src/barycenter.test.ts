import { describe, expect, it } from "vitest";
import { type CrossingEdgeInput, countEdgeCrossings, optimizeLaneOrder } from "./barycenter.js";

describe("barycenter lane optimization & crossing counter", () => {
  it("counts exact same-column crossings and ignores cross-column or shared-endpoint edges", () => {
    const lanes = ["A", "B", "C", "D"];
    const edges: CrossingEdgeInput[] = [
      { fromLaneId: "A", toLaneId: "D", columnIndex: 0 },
      { fromLaneId: "B", toLaneId: "C", columnIndex: 0 },
      { fromLaneId: "A", toLaneId: "C", columnIndex: 0 },
      { fromLaneId: "D", toLaneId: "A", columnIndex: 1 },
    ];

    expect(countEdgeCrossings(lanes, edges)).toBe(1);
  });

  it("counts reciprocal same-column swaps (u->v and v->u) as 1 crossing", () => {
    const lanes = ["A", "B"];
    const edges: CrossingEdgeInput[] = [
      { fromLaneId: "A", toLaneId: "B", columnIndex: 0 },
      { fromLaneId: "B", toLaneId: "A", columnIndex: 0 },
    ];

    expect(countEdgeCrossings(lanes, edges)).toBe(1);
  });

  it("eliminates all crossings on a twisted 4-lane bipartite-like topology (reaches 0)", () => {
    const lanes = ["A", "B", "C", "D"];
    const edges: CrossingEdgeInput[] = [
      { fromLaneId: "A", toLaneId: "C", columnIndex: 0 },
      { fromLaneId: "D", toLaneId: "B", columnIndex: 0 },
      { fromLaneId: "A", toLaneId: "C", columnIndex: 1, weight: 3 },
      { fromLaneId: "D", toLaneId: "B", columnIndex: 1 },
      { fromLaneId: "C", toLaneId: "A", columnIndex: 2 },
      { fromLaneId: "B", toLaneId: "D", columnIndex: 2 },
    ];

    const orig = countEdgeCrossings(lanes, edges);
    expect(orig).toBe(3);

    const result = optimizeLaneOrder(lanes, edges);
    expect(result.originalCrossings).toBe(3);
    expect(result.optimizedCrossings).toBe(0);
    expect(result.reductionCount).toBe(3);
    expect(result.reductionPercent).toBe(100);
    expect(new Set(result.optimizedOrder)).toEqual(new Set(lanes));
  });

  it("strictly reduces crossings on a tangled 8-lane multi-column network", () => {
    const lanes = ["T0", "T1", "T2", "T3", "T4", "T5", "T6", "T7"];
    const edges: CrossingEdgeInput[] = [
      { fromLaneId: "T0", toLaneId: "T4", columnIndex: 0 },
      { fromLaneId: "T1", toLaneId: "T5", columnIndex: 0 },
      { fromLaneId: "T2", toLaneId: "T6", columnIndex: 0 },
      { fromLaneId: "T3", toLaneId: "T7", columnIndex: 0 },
      { fromLaneId: "T4", toLaneId: "T2", columnIndex: 1, weight: 3 },
      { fromLaneId: "T5", toLaneId: "T3", columnIndex: 1 },
      { fromLaneId: "T0", toLaneId: "T4", columnIndex: 1 },
      { fromLaneId: "T1", toLaneId: "T5", columnIndex: 1 },
      { fromLaneId: "T2", toLaneId: "T6", columnIndex: 2 },
      { fromLaneId: "T3", toLaneId: "T7", columnIndex: 2, weight: 3 },
      { fromLaneId: "T4", toLaneId: "T2", columnIndex: 2 },
      { fromLaneId: "T5", toLaneId: "T3", columnIndex: 2 },
    ];

    const result = optimizeLaneOrder(lanes, edges);
    expect(result.originalCrossings).toBeGreaterThan(0);
    expect(result.optimizedCrossings).toBeLessThan(result.originalCrossings);
    expect(result.optimizedCrossings).toBe(0);
    expect(result.reductionPercent).toBe(100);
  });

  it("handles trivial or crossing-free graphs gracefully without regressing", () => {
    const lanes = ["L1", "L2", "L3"];
    const edges: CrossingEdgeInput[] = [
      { fromLaneId: "L1", toLaneId: "L2", columnIndex: 0 },
      { fromLaneId: "L2", toLaneId: "L3", columnIndex: 0 },
    ];

    const result = optimizeLaneOrder(lanes, edges);
    expect(result.originalCrossings).toBe(0);
    expect(result.optimizedCrossings).toBe(0);
    expect(result.reductionCount).toBe(0);
    expect(result.reductionPercent).toBe(0);
  });

  it("runs fast adjacent-swap refinement for > 32 lanes and ignores degenerate edges", () => {
    const lanes = Array.from({ length: 36 }, (_, i) => `L${i}`);
    const edges: CrossingEdgeInput[] = [
      { fromLaneId: null, toLaneId: "L1", columnIndex: 0 },
      { fromLaneId: "L2", toLaneId: "L2", columnIndex: 0 },
    ];
    for (let i = 0; i < 18; i += 1) {
      edges.push({
        fromLaneId: `L${i}`,
        toLaneId: `L${35 - i}`,
        columnIndex: i % 3,
        weight: 1 + (i % 3),
      });
      edges.push({
        fromLaneId: `L${i}`,
        toLaneId: `L${(i + 18) % 36}`,
        columnIndex: (i + 1) % 3,
      });
    }

    const result = optimizeLaneOrder(lanes, edges, { maxIterations: 12, enableRefinement: true });
    expect(result.originalCrossings).toBeGreaterThan(0);
    expect(result.optimizedCrossings).toBeLessThanOrEqual(result.originalCrossings);
    expect(new Set(result.optimizedOrder).size).toBe(36);
  });
});
