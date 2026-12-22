import { describe, expect, it } from "vitest";
import {
  buildUndirectedAdjacency,
  extractEgoSubgraph,
  findShortestWeightedPath,
} from "./graph-topology.js";

describe("graph-topology undirected adjacency, weighted shortest-path BFS, and ego subgraph", () => {
  const nodes = [{ id: "A" }, { id: "B" }, { id: "C" }, { id: "D" }, { id: "E" }, { id: "Z" }];
  const edges = [
    { id: "e-ab", source: "A", target: "B", weight: 2 },
    { id: "e-bd", source: "B", target: "D", weight: 2 },
    { id: "e-ac", source: "A", target: "C", weight: 5 },
    { id: "e-cd", source: "C", target: "D", weight: 4 },
    { id: "e-de", source: "D", target: "E", weight: 3 },
    { id: "e-bc", source: "B", target: "C", weight: 1 },
  ];

  it("finds minimum-hop shortest path and breaks ties by maximum cumulative edge weight", () => {
    const adj = buildUndirectedAdjacency(nodes, edges);
    const res = findShortestWeightedPath(adj, "A", "D");

    expect(res.found).toBe(true);
    expect(res.hops).toBe(2);
    expect(res.nodeIds).toEqual(["A", "C", "D"]);
    expect(res.totalWeight).toBe(9);
    expect(res.edges.map((e) => e.id)).toEqual(["e-ac", "e-cd"]);
  });

  it("handles trivial self-path, unreachable targets, and missing nodes", () => {
    const selfRes = findShortestWeightedPath({ nodes, edges }, "A", "A");
    expect(selfRes.found).toBe(true);
    expect(selfRes.hops).toBe(0);
    expect(selfRes.nodeIds).toEqual(["A"]);

    const unreachable = findShortestWeightedPath({ nodes, edges }, "A", "Z");
    expect(unreachable.found).toBe(false);
    expect(unreachable.hops).toBe(-1);

    const missing = findShortestWeightedPath({ nodes, edges }, "A", "UNKNOWN");
    expect(missing.found).toBe(false);
  });

  it("extracts 1-hop ego subgraph including induced clique edges between neighbors", () => {
    const ego = extractEgoSubgraph({ nodes, edges }, "A");
    expect(new Set(ego.nodes.map((n) => n.id))).toEqual(new Set(["A", "B", "C"]));
    expect(new Set(ego.edges.map((e) => e.id))).toEqual(new Set(["e-ab", "e-ac", "e-bc"]));
  });
});
