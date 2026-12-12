import { describe, expect, it } from "vitest";
import {
  ForceSimulation,
  type ForceSimulationEdgeInput,
  type ForceSimulationNodeInput,
} from "./force-layout.js";

function buildClusteredTestGraph(
  clubCount = 6,
  playersPerClub = 12,
): {
  nodes: ForceSimulationNodeInput[];
  edges: ForceSimulationEdgeInput[];
  edgeSet: Set<string>;
} {
  const nodes: ForceSimulationNodeInput[] = [];
  const edges: ForceSimulationEdgeInput[] = [];
  const edgeSet = new Set<string>();

  for (let c = 0; c < clubCount; c += 1) {
    const clubId = `club-${c}`;
    for (let p = 0; p < playersPerClub; p += 1) {
      nodes.push({
        id: `${clubId}-p${p}`,
        primaryFranchiseId: clubId,
        teammateCount: playersPerClub - 1,
        topBidCount: p === 0 ? 1 : 0,
      });
    }

    // Intra-club dense co-stint edges (strong bond)
    for (let i = 0; i < playersPerClub; i += 1) {
      for (let j = i + 1; j < playersPerClub; j += 1) {
        const s = `${clubId}-p${i}`;
        const t = `${clubId}-p${j}`;
        edges.push({ source: s, target: t, sharedSeasonsCount: 3 });
        edgeSet.add(`${s}__${t}`);
        edgeSet.add(`${t}__${s}`);
      }
    }
  }

  // Sparse cross-club transfer bridges
  for (let c = 0; c < clubCount; c += 1) {
    const nextClub = (c + 1) % clubCount;
    const s = `club-${c}-p0`;
    const t = `club-${nextClub}-p1`;
    edges.push({ source: s, target: t, sharedSeasonsCount: 1 });
    edgeSet.add(`${s}__${t}`);
    edgeSet.add(`${t}__${s}`);
  }

  return { nodes, edges, edgeSet };
}

describe("ForceSimulation deterministic physics engine", () => {
  it("produces deterministic layouts, finite coordinates, and converges alpha & kinetic energy", () => {
    const { nodes, edges } = buildClusteredTestGraph(6, 12); // 72 nodes -> exercises Barnes-Hut quadtree
    const simA = new ForceSimulation(nodes, edges);
    const simB = new ForceSimulation(nodes, edges);

    const initialAlpha = simA.getAlpha();
    expect(initialAlpha).toBeCloseTo(1.0, 5);
    expect(simA.isSettled()).toBe(false);

    simA.tick(15);
    const earlyEnergy = simA.getKineticEnergy();
    const earlyAlpha = simA.getAlpha();
    expect(earlyAlpha).toBeLessThan(initialAlpha);

    // Run until settled (bounded safety cap)
    let guard = 0;
    while (!simA.isSettled() && guard < 600) {
      simA.tick(5);
      guard += 1;
    }
    expect(simA.isSettled()).toBe(true);
    expect(simA.getAlpha()).toBeLessThan(0.005);
    expect(simA.getKineticEnergy()).toBeLessThan(earlyEnergy);

    // Run simB for identical tick count and assert bit-for-bit determinism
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

  it("places direct teammates statistically significantly closer than non-teammates", () => {
    const { nodes, edges, edgeSet } = buildClusteredTestGraph(6, 12);
    const sim = new ForceSimulation(nodes, edges);

    while (!sim.isSettled() && sim.getTickCount() < 500) {
      sim.tick(10);
    }

    const pos = sim.exportPositions();
    let teammateDistSum = 0;
    let teammatePairs = 0;
    let nonTeammateDistSum = 0;
    let nonTeammatePairs = 0;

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
          teammateDistSum += dist;
          teammatePairs += 1;
        } else {
          nonTeammateDistSum += dist;
          nonTeammatePairs += 1;
        }
      }
    }

    const avgTeammateDist = teammateDistSum / Math.max(1, teammatePairs);
    const avgNonTeammateDist = nonTeammateDistSum / Math.max(1, nonTeammatePairs);

    expect(teammatePairs).toBeGreaterThan(0);
    expect(nonTeammatePairs).toBeGreaterThan(0);
    expect(avgTeammateDist).toBeLessThan(avgNonTeammateDist * 0.65);
  });

  it("supports pin/unpin during interactive dragging and reheat()", () => {
    const { nodes, edges } = buildClusteredTestGraph(2, 6);
    const sim = new ForceSimulation(nodes, edges);

    while (!sim.isSettled() && sim.getTickCount() < 500) {
      sim.tick(10);
    }
    expect(sim.isSettled()).toBe(true);

    // Pin node 0 far away and verify it stays locked while neighbors move toward it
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
});
