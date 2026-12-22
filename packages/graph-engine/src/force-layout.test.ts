import { describe, expect, it } from "vitest";
import {
  ForceSimulation,
  type ForceSimulationEdgeInput,
  type ForceSimulationNodeInput,
} from "./force-layout.js";

function buildClusteredTestGraph(
  clusterCount = 6,
  nodesPerCluster = 12,
): {
  nodes: ForceSimulationNodeInput[];
  edges: ForceSimulationEdgeInput[];
  edgeSet: Set<string>;
} {
  const nodes: ForceSimulationNodeInput[] = [];
  const edges: ForceSimulationEdgeInput[] = [];
  const edgeSet = new Set<string>();

  for (let c = 0; c < clusterCount; c += 1) {
    const clusterId = `cluster-${c}`;
    for (let n = 0; n < nodesPerCluster; n += 1) {
      nodes.push({
        id: `${clusterId}-n${n}`,
        clusterId,
        degree: nodesPerCluster - 1,
        radius: n === 0 ? 11 : 8,
      });
    }

    for (let i = 0; i < nodesPerCluster; i += 1) {
      for (let j = i + 1; j < nodesPerCluster; j += 1) {
        const s = `${clusterId}-n${i}`;
        const t = `${clusterId}-n${j}`;
        edges.push({ source: s, target: t, weight: 3 });
        edgeSet.add(`${s}__${t}`);
        edgeSet.add(`${t}__${s}`);
      }
    }
  }

  for (let c = 0; c < clusterCount; c += 1) {
    const nextCluster = (c + 1) % clusterCount;
    const s = `cluster-${c}-n0`;
    const t = `cluster-${nextCluster}-n1`;
    edges.push({ source: s, target: t, weight: 1 });
    edgeSet.add(`${s}__${t}`);
    edgeSet.add(`${t}__${s}`);
  }

  return { nodes, edges, edgeSet };
}

describe("ForceSimulation deterministic physics engine", () => {
  it("produces deterministic layouts, finite coordinates, and converges alpha & kinetic energy", () => {
    const { nodes, edges } = buildClusteredTestGraph(6, 12);
    const simA = new ForceSimulation(nodes, edges);
    const simB = new ForceSimulation(nodes, edges);

    const initialAlpha = simA.getAlpha();
    expect(initialAlpha).toBeCloseTo(1.0, 5);
    expect(simA.isSettled()).toBe(false);

    simA.tick(15);
    const earlyEnergy = simA.getKineticEnergy();
    const earlyAlpha = simA.getAlpha();
    expect(earlyAlpha).toBeLessThan(initialAlpha);

    let guard = 0;
    while (!simA.isSettled() && guard < 600) {
      simA.tick(5);
      guard += 1;
    }
    expect(simA.isSettled()).toBe(true);
    expect(simA.getAlpha()).toBeLessThan(0.005);
    expect(simA.getKineticEnergy()).toBeLessThan(earlyEnergy);

    simB.tick(simA.getTickCount());
    const posA = simA.exportPositions();
    const posB = simB.exportPositions();
    expect(posA.length).toBe(nodes.length * 2);
    for (let i = 0; i < posA.length; i += 1) {
      const a = posA[i] ?? Number.NaN;
      const b = posB[i] ?? Number.NaN;
      expect(Number.isFinite(a)).toBe(true);
      expect(a).toBeCloseTo(b, 5);
    }
  });

  it("places directly linked neighbors significantly closer than unlinked nodes", () => {
    const { nodes, edges, edgeSet } = buildClusteredTestGraph(6, 12);
    const sim = new ForceSimulation(nodes, edges);

    while (!sim.isSettled() && sim.getTickCount() < 500) {
      sim.tick(10);
    }

    const pos = sim.exportPositions();
    let linkedDistSum = 0;
    let linkedPairs = 0;
    let unlinkedDistSum = 0;
    let unlinkedPairs = 0;

    for (let i = 0; i < nodes.length; i += 1) {
      const ni = nodes[i];
      if (!ni) continue;
      const xi = pos[i * 2] ?? 0;
      const yi = pos[i * 2 + 1] ?? 0;
      for (let j = i + 1; j < nodes.length; j += 1) {
        const nj = nodes[j];
        if (!nj) continue;
        const xj = pos[j * 2] ?? 0;
        const yj = pos[j * 2 + 1] ?? 0;
        const dist = Math.hypot(xj - xi, yj - yi);
        if (edgeSet.has(`${ni.id}__${nj.id}`)) {
          linkedDistSum += dist;
          linkedPairs += 1;
        } else {
          unlinkedDistSum += dist;
          unlinkedPairs += 1;
        }
      }
    }

    const avgLinkedDist = linkedDistSum / Math.max(1, linkedPairs);
    const avgUnlinkedDist = unlinkedDistSum / Math.max(1, unlinkedPairs);

    expect(linkedPairs).toBeGreaterThan(0);
    expect(unlinkedPairs).toBeGreaterThan(0);
    expect(avgLinkedDist).toBeLessThan(avgUnlinkedDist * 0.65);
  });

  it("supports pin/unpin during interactive dragging and reheat()", () => {
    const { nodes, edges } = buildClusteredTestGraph(2, 6);
    const sim = new ForceSimulation(nodes, edges);

    while (!sim.isSettled() && sim.getTickCount() < 500) {
      sim.tick(10);
    }
    expect(sim.isSettled()).toBe(true);

    const neighborBefore = sim.getNodePosition(1);
    sim.pin(0, 400, -250);
    expect(sim.isSettled()).toBe(false);
    sim.tick(30);

    const pinnedPos = sim.getNodePosition(0);
    const neighborAfter = sim.getNodePosition(1);
    expect(pinnedPos?.x).toBeCloseTo(400, 4);
    expect(pinnedPos?.y).toBeCloseTo(-250, 4);
    expect(neighborBefore).not.toBeNull();
    expect(neighborAfter).not.toBeNull();
    if (neighborBefore && neighborAfter) {
      const distBefore = Math.hypot(400 - neighborBefore.x, -250 - neighborBefore.y);
      const distAfter = Math.hypot(400 - neighborAfter.x, -250 - neighborAfter.y);
      expect(distAfter).toBeLessThan(distBefore);
    }

    sim.unpin(0);
    while (!sim.isSettled() && sim.getTickCount() < 1200) {
      sim.tick(10);
    }
    expect(sim.isSettled()).toBe(true);

    sim.reheat(0.5);
    expect(sim.isSettled()).toBe(false);
    expect(sim.getAlpha()).toBeGreaterThanOrEqual(0.5);
  });

  it("supports packed buffer construction, center anchor, bounds, and small-graph pairwise path", () => {
    const nodes: ForceSimulationNodeInput[] = [
      { id: "hub", clusterId: "c0", degree: 10, isCenterAnchor: true },
      { id: "a", clusterId: "c0", degree: 2 },
      { id: "b", clusterId: null, degree: 1 },
      { id: "c", clusterId: "c1", degree: 3 },
    ];
    const edges: ForceSimulationEdgeInput[] = [
      { source: "hub", target: "a", weight: 4 },
      { source: "hub", target: "b", weight: 1 },
      { source: "a", target: "c", weight: 2 },
    ];

    const sim = new ForceSimulation(nodes, edges, { centerNodeId: "hub" });
    expect(sim.getNodeIndex("hub")).toBe(0);
    expect(sim.getNodeIndex("missing")).toBe(-1);
    expect(sim.getNodeRadius(0)).toBeGreaterThanOrEqual(28);
    expect(sim.getNodeRadius(-1)).toBe(6);
    expect(sim.getNodePosition(-1)).toBeNull();

    sim.tick(40);
    const hubPos = sim.getNodePosition(0);
    expect(hubPos).not.toBeNull();
    if (hubPos) {
      expect(Math.hypot(hubPos.x, hubPos.y)).toBeLessThan(80);
    }

    const bounds = sim.getBounds(20);
    expect(bounds.maxX).toBeGreaterThan(bounds.minX);
    expect(bounds.maxY).toBeGreaterThan(bounds.minY);

    // Empty / single-node trivial simulation
    const emptySim = new ForceSimulation([], []);
    expect(emptySim.isSettled()).toBe(true);
    expect(emptySim.tick(5)).toBe(0);
    expect(emptySim.getBounds()).toEqual({ minX: -200, minY: -200, maxX: 200, maxY: 200 });
  });
});
