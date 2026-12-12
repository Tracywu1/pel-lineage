import { describe, expect, it } from "vitest";
import { type CrossingEdgeInput, countEdgeCrossings, optimizeLaneOrder } from "./barycenter.js";

describe("barycenter lane optimization & crossing counter", () => {
  it("counts exact same-season crossings and ignores cross-season or shared-endpoint edges", () => {
    const lanes = ["A", "B", "C", "D"];
    const edges: CrossingEdgeInput[] = [
      // Season 0: A->D (0->3) and B->C (1->2) cross -> 1 crossing
      { fromFranchiseId: "A", toFranchiseId: "D", seasonIndex: 0 },
      { fromFranchiseId: "B", toFranchiseId: "C", seasonIndex: 0 },
      // Shared departure A->C (0->2) does not cross A->D (0->3), and does not cross B->C (1->2)
      { fromFranchiseId: "A", toFranchiseId: "C", seasonIndex: 0 },
      // Different season never crosses season 0 edges
      { fromFranchiseId: "D", toFranchiseId: "A", seasonIndex: 1 },
    ];

    expect(countEdgeCrossings(lanes, edges)).toBe(1);
  });

  it("counts reciprocal same-season swaps (u->v and v->u) as 1 crossing", () => {
    const lanes = ["A", "B"];
    const edges: CrossingEdgeInput[] = [
      { fromFranchiseId: "A", toFranchiseId: "B", seasonIndex: 0 },
      { fromFranchiseId: "B", toFranchiseId: "A", seasonIndex: 0 },
    ];

    expect(countEdgeCrossings(lanes, edges)).toBe(1);
  });

  it("eliminates all crossings on a twisted 4-lane bipartite-like topology (reaches 0)", () => {
    // Original order [A, B, C, D] has heavy crossings when A->C (0->2) crosses D->B (3->1)
    // Optimal grouping places {A, C} together and {D, B} together -> 0 crossings.
    const lanes = ["A", "B", "C", "D"];
    const edges: CrossingEdgeInput[] = [
      { fromFranchiseId: "A", toFranchiseId: "C", seasonIndex: 0 },
      { fromFranchiseId: "D", toFranchiseId: "B", seasonIndex: 0 },
      { fromFranchiseId: "A", toFranchiseId: "C", seasonIndex: 1, isTopBid: true },
      { fromFranchiseId: "D", toFranchiseId: "B", seasonIndex: 1 },
      { fromFranchiseId: "C", toFranchiseId: "A", seasonIndex: 2 },
      { fromFranchiseId: "B", toFranchiseId: "D", seasonIndex: 2 },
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

  it("strictly reduces crossings on a tangled 8-lane multi-season network", () => {
    const lanes = ["T0", "T1", "T2", "T3", "T4", "T5", "T6", "T7"];
    // True planar clusters: [T0, T4, T2, T6] and [T1, T5, T3, T7] interleaved badly
    const edges: CrossingEdgeInput[] = [
      // Season 0
      { fromFranchiseId: "T0", toFranchiseId: "T4", seasonIndex: 0 },
      { fromFranchiseId: "T1", toFranchiseId: "T5", seasonIndex: 0 },
      { fromFranchiseId: "T2", toFranchiseId: "T6", seasonIndex: 0 },
      { fromFranchiseId: "T3", toFranchiseId: "T7", seasonIndex: 0 },
      // Season 1
      { fromFranchiseId: "T4", toFranchiseId: "T2", seasonIndex: 1, isTopBid: true },
      { fromFranchiseId: "T5", toFranchiseId: "T3", seasonIndex: 1 },
      { fromFranchiseId: "T0", toFranchiseId: "T4", seasonIndex: 1 },
      { fromFranchiseId: "T1", toFranchiseId: "T5", seasonIndex: 1 },
      // Season 2
      { fromFranchiseId: "T2", toFranchiseId: "T6", seasonIndex: 2 },
      { fromFranchiseId: "T3", toFranchiseId: "T7", seasonIndex: 2, isTopBid: true },
      { fromFranchiseId: "T4", toFranchiseId: "T2", seasonIndex: 2 },
      { fromFranchiseId: "T5", toFranchiseId: "T3", seasonIndex: 2 },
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
      { fromFranchiseId: "L1", toFranchiseId: "L2", seasonIndex: 0 },
      { fromFranchiseId: "L2", toFranchiseId: "L3", seasonIndex: 0 },
    ];

    const result = optimizeLaneOrder(lanes, edges);
    expect(result.originalCrossings).toBe(0);
    expect(result.optimizedCrossings).toBe(0);
    expect(result.reductionCount).toBe(0);
    expect(result.reductionPercent).toBe(0);
  });
});
