import type { TeammateGraphEdge, TeammateGraphNode, TeammateGraphResponse } from "@pel/shared";
import { describe, expect, it } from "vitest";
import {
  buildTeammateAdjacency,
  filterTeammateGraph,
  findShortestTeammatePath,
} from "./teammate-graph.js";

function makeNode(id: string, franchiseId: string | null = "nv"): TeammateGraphNode {
  return {
    id,
    handle: id.toUpperCase(),
    realNameZh: null,
    avatarUrl: null,
    aliases: [],
    currentFranchiseId: franchiseId,
    primaryFranchiseId: franchiseId,
    seasonCount: 3,
    teammateCount: 2,
    topBidCount: 0,
  };
}

function makeEdge(
  source: string,
  target: string,
  sharedSeasonsCount: number,
  franchiseCode = "NV",
): TeammateGraphEdge {
  const [a, b] = source < target ? [source, target] : [target, source];
  const stints = Array.from({ length: sharedSeasonsCount }, (_, i) => ({
    franchiseId: franchiseCode.toLowerCase(),
    franchiseCode,
    seasonCode: `202${1 + Math.floor(i / 2)}-S${(i % 2) + 1}`,
  }));
  return {
    id: `${a}__${b}`,
    source: a,
    target: b,
    sharedSeasonsCount,
    sharedStints: stints,
  };
}

describe("teammate-graph BFS six-degree shortest path", () => {
  it("returns 0 degrees when source === target", () => {
    const nodes = [makeNode("paraboy"), makeNode("order")];
    const edges = [makeEdge("paraboy", "order", 6, "NV")];

    const res = findShortestTeammatePath({ nodes, edges }, "paraboy", "paraboy");
    expect(res.found).toBe(true);
    expect(res.degrees).toBe(0);
    expect(res.totalSharedSeasons).toBe(0);
    expect(res.nodeIds).toEqual(["paraboy"]);
    expect(res.edges).toEqual([]);
  });

  it("finds 1-hop direct teammates cleanly", () => {
    const nodes = [makeNode("paraboy"), makeNode("order"), makeNode("jimmy")];
    const edges = [makeEdge("paraboy", "order", 7, "NV"), makeEdge("order", "jimmy", 5, "NV")];
    const adj = buildTeammateAdjacency(nodes, edges);

    const res = findShortestTeammatePath(adj, "paraboy", "order");
    expect(res.found).toBe(true);
    expect(res.degrees).toBe(1);
    expect(res.totalSharedSeasons).toBe(7);
    expect(res.nodeIds).toEqual(["paraboy", "order"]);
    expect(res.edges).toHaveLength(1);
    expect(res.edges[0]?.sharedSeasonsCount).toBe(7);
  });

  it("finds 3+ hop multi-degree shortest paths", () => {
    const nodes = [makeNode("p1"), makeNode("p2"), makeNode("p3"), makeNode("p4"), makeNode("p5")];
    const edges = [
      makeEdge("p1", "p2", 2),
      makeEdge("p2", "p3", 3),
      makeEdge("p3", "p4", 1),
      makeEdge("p4", "p5", 4),
    ];

    const res = findShortestTeammatePath({ nodes, edges }, "p1", "p5");
    expect(res.found).toBe(true);
    expect(res.degrees).toBe(4);
    expect(res.totalSharedSeasons).toBe(10);
    expect(res.nodeIds).toEqual(["p1", "p2", "p3", "p4", "p5"]);
    expect(res.edges).toHaveLength(4);
  });

  it("prefers higher cumulative sharedSeasonsCount among equal-hop shortest paths", () => {
    // Two 3-hop paths from A to E:
    //   Path 1 (weak):   A --(1)--> B1 --(1)--> C --(1)--> E   (total = 3)
    //   Path 2 (strong): A --(4)--> B2 --(5)--> C --(1)--> E   (total = 10)
    //   Path 3 (medium): A --(2)--> B3 --(3)--> D --(2)--> E   (total = 7)
    // Plus a longer 4-hop path with huge weight (must NOT beat 3-hop paths!):
    //   Path 4 (4-hop):  A --(10)--> X1 --(10)--> X2 --(10)--> X3 --(10)--> E
    const nodes = [
      makeNode("a"),
      makeNode("b1"),
      makeNode("b2"),
      makeNode("b3"),
      makeNode("c"),
      makeNode("d"),
      makeNode("e"),
      makeNode("x1"),
      makeNode("x2"),
      makeNode("x3"),
    ];
    const edges = [
      makeEdge("a", "b1", 1),
      makeEdge("b1", "c", 1),
      makeEdge("a", "b2", 4),
      makeEdge("b2", "c", 5),
      makeEdge("c", "e", 1),
      makeEdge("a", "b3", 2),
      makeEdge("b3", "d", 3),
      makeEdge("d", "e", 2),
      makeEdge("a", "x1", 10),
      makeEdge("x1", "x2", 10),
      makeEdge("x2", "x3", 10),
      makeEdge("x3", "e", 10),
    ];

    const res = findShortestTeammatePath({ nodes, edges }, "a", "e");
    expect(res.found).toBe(true);
    expect(res.degrees).toBe(3);
    expect(res.nodeIds).toEqual(["a", "b2", "c", "e"]);
    expect(res.totalSharedSeasons).toBe(10);
  });

  it("returns found: false on disconnected graphs or unknown player IDs", () => {
    const nodes = [makeNode("p1"), makeNode("p2"), makeNode("p3"), makeNode("p4")];
    const edges = [makeEdge("p1", "p2", 2), makeEdge("p3", "p4", 3)];
    const adj = buildTeammateAdjacency(nodes, edges);

    const disconnected = findShortestTeammatePath(adj, "p1", "p4");
    expect(disconnected.found).toBe(false);
    expect(disconnected.degrees).toBe(-1);
    expect(disconnected.nodeIds).toEqual([]);
    expect(disconnected.edges).toEqual([]);

    const unknown = findShortestTeammatePath(adj, "p1", "nonexistent");
    expect(unknown.found).toBe(false);
    expect(unknown.degrees).toBe(-1);
  });

  it("filters teammate graph by strength, seasons, clubs, ego-network while preserving active paths", () => {
    const graph: TeammateGraphResponse = {
      franchises: [],
      nodes: [
        makeNode("p1", "nv"),
        makeNode("p2", "nv"),
        makeNode("p3", "wbg"),
        makeNode("p4", "jdg"),
      ],
      edges: [
        makeEdge("p1", "p2", 3, "NV"),
        makeEdge("p2", "p3", 1, "WBG"),
        makeEdge("p3", "p4", 2, "JDG"),
      ],
    };

    // Strength >= 2 drops 1-season bridge p2-p3
    const strongOnly = filterTeammateGraph(graph, { minSharedSeasons: 2 });
    expect(strongOnly.edges.map((e) => e.id)).toEqual(["p1__p2", "p3__p4"]);

    // Preserving active BFS path retains the 1-season bridge edge even under minSharedSeasons >= 2
    const preserved = filterTeammateGraph(graph, {
      minSharedSeasons: 2,
      preservePathNodeIds: ["p1", "p2", "p3"],
      preservePathEdgeIds: ["p1__p2", "p2__p3"],
    });
    expect(preserved.edges.some((e) => e.id === "p2__p3")).toBe(true);

    // Ego-network isolates p2 + 1-hop neighbors (p1, p3), excluding 2-hop p4
    const ego = filterTeammateGraph(graph, { egoPlayerId: "p2" });
    expect(ego.nodes.map((n) => n.id).sort()).toEqual(["p1", "p2", "p3"]);
    expect(ego.edges.map((e) => e.id).sort()).toEqual(["p1__p2", "p2__p3"]);

    // Club filter retains only edges/nodes touching JDG
    const jdgOnly = filterTeammateGraph(graph, { franchiseIds: ["jdg"] });
    expect(jdgOnly.edges.map((e) => e.id)).toEqual(["p3__p4"]);
  });
});
