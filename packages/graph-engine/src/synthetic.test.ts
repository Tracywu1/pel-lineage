import { describe, expect, it } from "vitest";
import { buildUndirectedAdjacency, findShortestWeightedPath } from "./graph-topology.js";
import {
  createSeededRng,
  generateSyntheticForceGraph,
  generateSyntheticTimelineGraph,
} from "./synthetic.js";

describe("synthetic deterministic graph generators", () => {
  it("produces identical seeded sequences via Mulberry32", () => {
    const a = createSeededRng(12345);
    const b = createSeededRng(12345);
    for (let i = 0; i < 20; i += 1) {
      expect(a()).toBe(b());
    }
  });

  it("generates connected multi-cluster ForceGraphs at scale (1k and 10k nodes)", () => {
    const g1k = generateSyntheticForceGraph({ nodeCount: 1000, edgeCount: 3000, seed: 99 });
    expect(g1k.nodes).toHaveLength(1000);
    expect(g1k.edges).toHaveLength(3000);
    expect(g1k.nodes[0]?.isCenterAnchor).toBe(true);

    // Verify connectivity across clusters via BFS shortest path
    const adj = buildUndirectedAdjacency(g1k.nodes, g1k.edges);
    const path = findShortestWeightedPath(adj, "sn-0", "sn-999");
    expect(path.found).toBe(true);
    expect(path.hops).toBeGreaterThan(0);

    const g10k = generateSyntheticForceGraph({ nodeCount: 10_000, edgeCount: 30_000, seed: 101 });
    expect(g10k.nodes).toHaveLength(10_000);
    expect(g10k.edges).toHaveLength(30_000);
  });

  it("generates deterministic multi-column TimelineGraphs at scale", () => {
    const t = generateSyntheticTimelineGraph({
      laneCount: 30,
      columnCount: 16,
      edgeCount: 2000,
      seed: 77,
    });
    expect(t.lanes).toHaveLength(30);
    expect(t.columns).toHaveLength(16);
    expect(t.edges).toHaveLength(2000);
    expect(t.edges.every((e) => e.fromLaneId !== e.toLaneId)).toBe(true);
  });
});
