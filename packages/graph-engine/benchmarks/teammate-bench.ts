import { readFile } from "node:fs/promises";
import os from "node:os";
import { performance } from "node:perf_hooks";
import { type TeammateGraphResponse, TeammateGraphResponseSchema } from "@pel/shared";
import { buildTeammateAdjacency, ForceSimulation, findShortestTeammatePath } from "../src/index.js";

interface LatencyStats {
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
}

function computeStats(samples: readonly number[]): LatencyStats {
  if (samples.length === 0) {
    return { avgMs: 0, p50Ms: 0, p95Ms: 0, maxMs: 0 };
  }
  const sorted = [...samples].sort((a, b) => a - b);
  let sum = 0;
  for (let i = 0; i < sorted.length; i += 1) {
    sum += sorted[i] ?? 0;
  }
  const p50Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.5));
  const p95Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
  return {
    avgMs: sum / sorted.length,
    p50Ms: sorted[p50Idx] ?? 0,
    p95Ms: sorted[p95Idx] ?? 0,
    maxMs: sorted[sorted.length - 1] ?? 0,
  };
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function loadRealTeammateDataset(): Promise<{
  graph: TeammateGraphResponse;
  source: string;
}> {
  const snapshotPath = process.env.PEL_TEAMMATE_SNAPSHOT;
  if (snapshotPath) {
    const rawText = await readFile(snapshotPath, "utf8");
    const parsed = TeammateGraphResponseSchema.parse(JSON.parse(rawText) as unknown);
    return { graph: parsed, source: `snapshot:${snapshotPath}` };
  }

  const apiUrl = process.env.PEL_TEAMMATE_API_URL ?? "http://localhost:4000/api/graph/teammates";
  const res = await fetch(apiUrl);
  if (!res.ok) {
    throw new Error(
      `Failed to fetch real PEL teammate graph from ${apiUrl} (HTTP ${res.status}). Start apps/agent-server first or set PEL_TEAMMATE_SNAPSHOT.`,
    );
  }
  const raw: unknown = await res.json();
  const parsed = TeammateGraphResponseSchema.parse(raw);
  return { graph: parsed, source: apiUrl };
}

function fmt(n: number, digits = 3): string {
  return n.toFixed(digits);
}

async function main(): Promise<void> {
  const cpuModel = os.cpus()[0]?.model ?? "Unknown CPU";
  const cpuCores = os.cpus().length;
  const totalMemGb = (os.totalmem() / 1024 ** 3).toFixed(1);

  console.log("=================================================================");
  console.log(" PEL Lineage Teammate Graph Benchmark (Ticket #04B)");
  console.log("=================================================================");
  console.log(
    `Environment: Node ${process.version} | ${os.platform()} ${os.arch()} | ${cpuModel} (${cpuCores} cores) | ${totalMemGb} GB RAM`,
  );
  console.log("");

  const { graph, source } = await loadRealTeammateDataset();
  const nodeCount = graph.nodes.length;
  const edgeCount = graph.edges.length;

  // -------------------------------------------------------------------------
  // 1. ForceSimulation Convergence & Single-Tick Latency
  // -------------------------------------------------------------------------
  // Warmup V8 JIT with a short run
  const warmupSim = new ForceSimulation(graph.nodes, graph.edges);
  warmupSim.tick(40);

  const sim = new ForceSimulation(graph.nodes, graph.edges);
  const tickTimes: number[] = [];
  const totalStart = performance.now();
  while (!sim.isSettled() && sim.getTickCount() < 1000) {
    const t0 = performance.now();
    sim.tick(1);
    tickTimes.push(performance.now() - t0);
  }
  const totalSettleMs = performance.now() - totalStart;
  const tickStats = computeStats(tickTimes);

  // Verify finite output coordinates
  const pos = sim.exportPositions();
  let nonFiniteCount = 0;
  for (let i = 0; i < pos.length; i += 1) {
    if (!Number.isFinite(pos[i])) {
      nonFiniteCount += 1;
    }
  }
  if (nonFiniteCount > 0) {
    throw new Error(`ForceSimulation produced ${nonFiniteCount} non-finite coordinates!`);
  }

  // -------------------------------------------------------------------------
  // 2. 1,000 Random Player Pairs BFS Six-Degree Shortest Path Query
  // -------------------------------------------------------------------------
  const tAdj0 = performance.now();
  const adjacency = buildTeammateAdjacency(graph.nodes, graph.edges);
  const adjBuildMs = performance.now() - tAdj0;

  const rand = createMulberry32(20260402);
  const pairCount = 1000;
  const pairs: Array<[string, string]> = [];
  for (let i = 0; i < pairCount; i += 1) {
    const aIdx = Math.floor(rand() * nodeCount);
    let bIdx = Math.floor(rand() * nodeCount);
    if (bIdx === aIdx && nodeCount > 1) {
      bIdx = (aIdx + 1) % nodeCount;
    }
    const a = graph.nodes[aIdx];
    const b = graph.nodes[bIdx];
    if (a && b) {
      pairs.push([a.id, b.id]);
    }
  }

  // Warmup BFS
  for (let w = 0; w < 50; w += 1) {
    const pair = pairs[w % pairs.length];
    if (pair) {
      findShortestTeammatePath(adjacency, pair[0], pair[1]);
    }
  }

  const bfsTimes: number[] = [];
  let reachableCount = 0;
  let degreeSum = 0;
  let maxDegree = 0;

  for (let i = 0; i < pairs.length; i += 1) {
    const pair = pairs[i];
    if (!pair) continue;
    const t0 = performance.now();
    const res = findShortestTeammatePath(adjacency, pair[0], pair[1]);
    const dt = performance.now() - t0;
    bfsTimes.push(dt);
    if (res.found) {
      reachableCount += 1;
      degreeSum += res.degrees;
      if (res.degrees > maxDegree) {
        maxDegree = res.degrees;
      }
    }
  }
  const bfsStats = computeStats(bfsTimes);
  const avgDegrees = reachableCount > 0 ? degreeSum / reachableCount : 0;

  console.log(`[Real PEL Teammate Graph] (${source})`);
  console.log(
    `  Scale                  : ${nodeCount} players | ${edgeCount} undirected co-stint edges`,
  );
  console.log(
    `  Force Single Tick      : avg=${fmt(tickStats.avgMs, 3)} ms | p50=${fmt(tickStats.p50Ms, 3)} ms | p95=${fmt(tickStats.p95Ms, 3)} ms | max=${fmt(tickStats.maxMs, 3)} ms`,
  );
  console.log(
    `  Force Converge Settled : ${sim.getTickCount()} ticks | total=${fmt(totalSettleMs, 2)} ms | finalAlpha=${sim.getAlpha().toFixed(5)} | kineticEnergy=${sim.getKineticEnergy().toFixed(5)}`,
  );
  console.log(`  Adjacency Build Time   : ${fmt(adjBuildMs, 3)} ms`);
  console.log(
    `  BFS 1,000 Random Pairs : avg=${fmt(bfsStats.avgMs, 4)} ms (${fmt(bfsStats.avgMs * 1000, 1)} µs) | p95=${fmt(bfsStats.p95Ms, 4)} ms (${fmt(bfsStats.p95Ms * 1000, 1)} µs) | max=${fmt(bfsStats.maxMs, 4)} ms`,
  );
  console.log(
    `  BFS Reachability       : ${reachableCount}/${pairs.length} (${((reachableCount / Math.max(1, pairs.length)) * 100).toFixed(1)}%) | avgDegrees=${avgDegrees.toFixed(2)} | maxDegrees=${maxDegree}`,
  );
}

main().catch((err: unknown) => {
  console.error("[teammate-bench] Fatal error:", err);
  process.exit(1);
});
