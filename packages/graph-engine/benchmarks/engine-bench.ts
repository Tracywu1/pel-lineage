import { readFile } from "node:fs/promises";
import os from "node:os";
import { performance } from "node:perf_hooks";
import {
  type GraphFranchise,
  type GraphPlayer,
  type GraphSeason,
  type GraphTransfer,
  type TransferGraphResponse,
  TransferGraphResponseSchema,
} from "@pel/shared";
import {
  buildTimelineLayout,
  Camera2D,
  type Canvas2DContextLike,
  evaluateCubicBezier,
  expandRect,
  hitTestEdge,
  type LabelCandidate,
  optimizeLaneOrder,
  Quadtree,
  type Rect2D,
  rectsIntersect,
  renderTimelineFrame,
  resolveLabelPlacements,
  type TimelineHighlightState,
  type TimelineLayoutResult,
  type TimelineTransferEdgeLayout,
} from "../src/index.js";

/**
 * Lightweight headless Canvas2D recorder implementing Canvas2DContextLike
 * so the exact production renderTimelineFrame() pipeline executes in Node.js.
 */
class HeadlessCanvas2DContext implements Canvas2DContextLike {
  public fillStyle: string | CanvasGradient | CanvasPattern = "#000000";
  public strokeStyle: string | CanvasGradient | CanvasPattern = "#000000";
  public lineWidth = 1;
  public lineCap: CanvasLineCap = "butt";
  public font = "11px monospace";
  public textAlign: CanvasTextAlign = "left";
  public textBaseline: CanvasTextBaseline = "alphabetic";

  public drawCalls = 0;

  public resetStats(): void {
    this.drawCalls = 0;
  }

  public save(): void {}
  public restore(): void {}
  public setTransform(): void {}
  public translate(): void {}
  public scale(): void {}
  public beginPath(): void {}
  public rect(): void {}
  public clip(): void {}
  public fillRect(): void {
    this.drawCalls += 1;
  }
  public strokeRect(): void {
    this.drawCalls += 1;
  }
  public moveTo(): void {}
  public lineTo(): void {}
  public bezierCurveTo(): void {
    this.drawCalls += 1;
  }
  public arc(): void {
    this.drawCalls += 1;
  }
  public closePath(): void {}
  public fill(): void {
    this.drawCalls += 1;
  }
  public stroke(): void {
    this.drawCalls += 1;
  }
  public setLineDash(): void {}
  public fillText(): void {
    this.drawCalls += 1;
  }
  public measureText(text: string): { width: number } {
    return { width: text.length * 6.8 };
  }
}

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

/**
 * Loads the real PEL dataset (Scenario A) from the live Hono API or an optional JSON file path.
 */
async function loadRealPelDataset(): Promise<{
  graph: TransferGraphResponse;
  source: string;
}> {
  const snapshotPath = process.env.PEL_GRAPH_SNAPSHOT;
  if (snapshotPath) {
    const rawText = await readFile(snapshotPath, "utf8");
    const parsed = TransferGraphResponseSchema.parse(JSON.parse(rawText) as unknown);
    return { graph: parsed, source: `snapshot:${snapshotPath}` };
  }

  const apiUrl = process.env.PEL_GRAPH_API_URL ?? "http://localhost:4000/api/graph/transfers";
  const res = await fetch(apiUrl);
  if (!res.ok) {
    throw new Error(
      `Failed to fetch real PEL dataset from ${apiUrl} (HTTP ${res.status}). Start apps/agent-server first or set PEL_GRAPH_SNAPSHOT.`,
    );
  }
  const raw: unknown = await res.json();
  const parsed = TransferGraphResponseSchema.parse(raw);
  return { graph: parsed, source: apiUrl };
}

/**
 * Generates a deterministic high-density synthetic dataset (Scenario B):
 * 30 club swimlanes, 16 seasons, 5,000 cross-team transfers.
 */
function buildSyntheticStressDataset(laneCount = 30, edgeCount = 5000): TransferGraphResponse {
  const rand = createMulberry32(20260401);

  const franchises: GraphFranchise[] = Array.from({ length: laneCount }, (_, idx) => {
    const code = `C${String(idx + 1).padStart(2, "0")}`;
    return {
      id: `syn-f-${idx + 1}`,
      canonicalCode: code,
      canonicalNameZh: `合成战队${idx + 1}`,
      canonicalNameEn: `Synthetic Club ${idx + 1}`,
      logoUrl: `/logos/${code.toLowerCase()}.png`,
      brandColor: "#1D4ED8",
      homeCity: "上海",
      isActive: true,
      liquipediaPage: `Synthetic_${idx + 1}`,
      foundedDate: "2021-01-01",
    };
  });

  const seasonDefs: Array<{ code: string; label: string; year: number }> = [];
  const splits = [
    { key: "Spring", label: "春" },
    { key: "Summer", label: "夏" },
    { key: "Fall", label: "秋" },
    { key: "Winter", label: "冬" },
  ];
  for (let year = 2021; year <= 2024; year += 1) {
    for (const split of splits) {
      seasonDefs.push({
        code: `${year}-${split.key}`,
        label: `${year} ${split.label}`,
        year,
      });
    }
  }
  const seasons: GraphSeason[] = seasonDefs.map((s, order) => ({
    ...s,
    order: order + 1,
  }));

  const playerCount = 900;
  const players: GraphPlayer[] = Array.from({ length: playerCount }, (_, idx) => ({
    id: `syn-p-${idx + 1}`,
    liquipediaSlug: `Player_${idx + 1}`,
    currentHandle: `P${idx + 1}`,
    realNameZh: null,
    realNamePinyin: null,
    nationality: "CN",
    primaryRole: "player",
    status: "active",
    currentFranchiseId: franchises[idx % laneCount]?.id ?? null,
    avatarUrl: null,
  }));

  const transfers: GraphTransfer[] = [];
  for (let i = 0; i < edgeCount; i += 1) {
    const season = seasons[Math.floor(rand() * seasons.length)] ?? seasons[0];
    if (!season) {
      continue;
    }
    const fromIdx = Math.floor(rand() * laneCount);
    // Bias 65% of trades toward nearby cluster partners to mimic realistic trading corridors
    let toIdx: number;
    if (rand() < 0.65) {
      const offset = Math.floor(rand() * 7) - 3;
      toIdx = (fromIdx + (offset === 0 ? 1 : offset) + laneCount) % laneCount;
    } else {
      toIdx = Math.floor(rand() * laneCount);
      if (toIdx === fromIdx) {
        toIdx = (fromIdx + 1) % laneCount;
      }
    }

    const fromClub = franchises[fromIdx];
    const toClub = franchises[toIdx];
    const player = players[i % playerCount];
    if (!fromClub || !toClub || !player) {
      continue;
    }

    const isTopBid = i % 42 === 0;
    const feeCny = isTopBid
      ? Math.round((4_000_000 + rand() * 8_000_000) / 10_000) * 10_000
      : rand() < 0.25
        ? Math.round((200_000 + rand() * 2_500_000) / 10_000) * 10_000
        : null;

    const month = String(Math.floor(rand() * 12) + 1).padStart(2, "0");
    const day = String(Math.floor(rand() * 27) + 1).padStart(2, "0");

    transfers.push({
      id: i + 1,
      playerId: player.id,
      fromFranchiseId: fromClub.id,
      toFranchiseId: toClub.id,
      fromExternalTeam: null,
      toExternalTeam: null,
      transferDate: `${season.year}-${month}-${day}`,
      rawDateText: `${season.year}-${month}-${day}`,
      datePrecision: "day",
      seasonCode: season.code,
      windowType: "spring",
      transferType: "permanent",
      roleFrom: "player",
      roleTo: "player",
      feeCny,
      feeSource: feeCny ? "official" : "undisclosed",
      feeSourceNote: null,
      isTopBid,
      sourceUrl: null,
      notes: null,
    });
  }

  return {
    franchises,
    teamIdentities: [],
    seasons,
    players,
    transfers,
  };
}

interface PanBenchmarkResult {
  stats: LatencyStats;
  avgVisibleEdges: number;
  culledRatioPercent: number;
  avgLabelsDrawn: number;
  avgDrawCalls: number;
}

function runHighZoomPanBenchmark(
  layout: TimelineLayoutResult,
  enableOptimization: boolean,
  frames = 120,
  zoom = 1.6,
  viewportWidth = 1440,
  viewportHeight = 900,
): PanBenchmarkResult {
  const ctx = new HeadlessCanvas2DContext();
  const camera = new Camera2D({ minZoom: 0.35, maxZoom: 3.5 });
  const highlight: TimelineHighlightState = {
    focusedPlayerId: null,
    focusedFranchiseId: null,
    selectedTransferId: null,
    hoveredTransferId: null,
  };

  const worldW = layout.bounds.maxX - layout.bounds.minX;
  const worldH = layout.bounds.maxY - layout.bounds.minY;
  const visibleWorldW = viewportWidth / zoom;
  const visibleWorldH = viewportHeight / zoom;
  const panRangeX = Math.max(100, worldW - visibleWorldW);
  const panRangeY = Math.max(100, worldH - visibleWorldH);

  // V8 JIT Warmup (20 frames)
  for (let w = 0; w < 20; w += 1) {
    const t = w / 20;
    const targetWorldX = layout.bounds.minX + t * panRangeX;
    const targetWorldY = layout.bounds.minY + (0.5 + 0.45 * Math.sin(t * Math.PI * 2)) * panRangeY;
    camera.setState({ x: -targetWorldX * zoom, y: -targetWorldY * zoom, zoom });
    renderTimelineFrame({
      ctx,
      layout,
      camera,
      highlight,
      viewportWidth,
      viewportHeight,
      dpr: 2,
      enableOptimization,
    });
  }

  const frameTimes: number[] = [];
  let visibleEdgeSum = 0;
  let labelsSum = 0;
  let drawCallsSum = 0;

  for (let f = 0; f < frames; f += 1) {
    const t = f / Math.max(1, frames - 1);
    const targetWorldX = layout.bounds.minX + t * panRangeX;
    const targetWorldY = layout.bounds.minY + (0.5 + 0.48 * Math.sin(t * Math.PI * 4)) * panRangeY;
    camera.setState({ x: -targetWorldX * zoom, y: -targetWorldY * zoom, zoom });

    ctx.resetStats();
    const metrics = renderTimelineFrame({
      ctx,
      layout,
      camera,
      highlight,
      viewportWidth,
      viewportHeight,
      dpr: 2,
      enableOptimization,
    });

    frameTimes.push(metrics.frameTimeMs);
    visibleEdgeSum += metrics.visibleEdges;
    labelsSum += metrics.labelsDrawn;
    drawCallsSum += ctx.drawCalls;
  }

  const avgVisibleEdges = visibleEdgeSum / frames;
  const culledRatioPercent =
    layout.edges.length > 0
      ? ((layout.edges.length - avgVisibleEdges) / layout.edges.length) * 100
      : 0;

  return {
    stats: computeStats(frameTimes),
    avgVisibleEdges,
    culledRatioPercent,
    avgLabelsDrawn: labelsSum / frames,
    avgDrawCalls: drawCallsSum / frames,
  };
}

function runHitTestBenchmark(
  layout: TimelineLayoutResult,
  useQuadtree: boolean,
  probeCount = 500,
  zoom = 1.6,
): { stats: LatencyStats; hitCount: number } {
  const rand = createMulberry32(991122);
  const probes: Array<{ x: number; y: number }> = [];

  for (let i = 0; i < probeCount; i += 1) {
    if (i % 2 === 0 && layout.edges.length > 0) {
      const edge = layout.edges[Math.floor(rand() * layout.edges.length)];
      if (edge) {
        const pt = evaluateCubicBezier(edge.curve, 0.15 + rand() * 0.7);
        probes.push({
          x: pt.x + (rand() - 0.5) * 4,
          y: pt.y + (rand() - 0.5) * 4,
        });
        continue;
      }
    }
    probes.push({
      x: layout.bounds.minX + rand() * (layout.bounds.maxX - layout.bounds.minX),
      y: layout.bounds.minY + rand() * (layout.bounds.maxY - layout.bounds.minY),
    });
  }

  const source = useQuadtree ? layout.edgeQuadtree : layout.edges;

  // Warmup
  for (let i = 0; i < 40; i += 1) {
    const p = probes[i % probes.length];
    if (p) {
      hitTestEdge(source, p.x, p.y, { zoom, tolerancePx: 6 });
    }
  }

  const times: number[] = [];
  let hitCount = 0;
  for (let i = 0; i < probes.length; i += 1) {
    const p = probes[i];
    if (!p) {
      continue;
    }
    const t0 = performance.now();
    const hit = hitTestEdge(source, p.x, p.y, { zoom, tolerancePx: 6 });
    const dt = performance.now() - t0;
    times.push(dt);
    if (hit) {
      hitCount += 1;
    }
  }

  return { stats: computeStats(times), hitCount };
}

function runLabelCollisionStressBenchmark(
  candidateCount = 1500,
  runs = 50,
): {
  stats: LatencyStats;
  placedCount: number;
  skippedCount: number;
  overlapErrors: number;
} {
  const rand = createMulberry32(775533);
  const viewport: Rect2D = { minX: 190, minY: 46, maxX: 1432, maxY: 846 };

  const candidates: LabelCandidate<number>[] = [];
  for (let i = 0; i < candidateCount; i += 1) {
    candidates.push({
      id: `lbl-${i}`,
      anchorX: viewport.minX + rand() * (viewport.maxX - viewport.minX),
      anchorY: viewport.minY + rand() * (viewport.maxY - viewport.minY),
      width: 58 + Math.floor(rand() * 44),
      height: 18,
      priority: i < 20 ? 900 + i : 100 + Math.floor(rand() * 500),
      padding: 4,
      meta: i,
    });
  }

  // Warmup
  for (let w = 0; w < 10; w += 1) {
    resolveLabelPlacements(candidates, viewport);
  }

  const times: number[] = [];
  let placedCount = 0;
  let skippedCount = 0;
  let overlapErrors = 0;

  for (let r = 0; r < runs; r += 1) {
    const t0 = performance.now();
    const res = resolveLabelPlacements(candidates, viewport);
    const dt = performance.now() - t0;
    times.push(dt);

    if (r === 0) {
      placedCount = res.placed.length;
      skippedCount = res.skippedCount;
      // Exhaustive O(N^2) verification of zero overlaps
      for (let i = 0; i < res.placed.length; i += 1) {
        const a = res.placed[i];
        if (!a) {
          continue;
        }
        for (let j = i + 1; j < res.placed.length; j += 1) {
          const b = res.placed[j];
          if (b && rectsIntersect(a.bounds, b.bounds)) {
            overlapErrors += 1;
          }
        }
      }
    }
  }

  return { stats: computeStats(times), placedCount, skippedCount, overlapErrors };
}

function fmt(n: number, digits = 3): string {
  return n.toFixed(digits);
}

async function main(): Promise<void> {
  const cpuModel = os.cpus()[0]?.model ?? "Unknown CPU";
  const cpuCores = os.cpus().length;
  const totalMemGb = (os.totalmem() / 1024 ** 3).toFixed(1);

  console.log("=================================================================");
  console.log(" PEL Lineage Graph Engine Benchmark (Ticket #04A)");
  console.log("=================================================================");
  console.log(
    `Environment: Node ${process.version} | ${os.platform()} ${os.arch()} | ${cpuModel} (${cpuCores} cores) | ${totalMemGb} GB RAM`,
  );
  console.log("");

  // -------------------------------------------------------------------------
  // Scenario A: Real PEL Dataset (20 lanes / ~730 default player edges)
  // -------------------------------------------------------------------------
  const { graph: realGraph, source } = await loadRealPelDataset();

  const tBary0 = performance.now();
  const realLayoutOptimized = buildTimelineLayout(realGraph, {
    optimizeLaneOrder: true,
    minYear: 2021,
  });
  const realLayoutBuildMs = performance.now() - tBary0;

  // Measure pure Barycenter algorithm time separately
  const realCrossingInputs = realLayoutOptimized.edges
    .filter((e) => e.fromFranchiseId && e.toFranchiseId && e.fromFranchiseId !== e.toFranchiseId)
    .map((e) => ({
      fromFranchiseId: e.fromFranchiseId,
      toFranchiseId: e.toFranchiseId,
      seasonIndex: e.seasonIndex,
      isTopBid: e.transfer.isTopBid,
    }));
  const originalLaneOrder = realGraph.franchises.map((f) => f.id);
  const tPureBary0 = performance.now();
  const baryResult = optimizeLaneOrder(originalLaneOrder, realCrossingInputs);
  const pureBaryMs = performance.now() - tPureBary0;

  const realBaselinePan = runHighZoomPanBenchmark(realLayoutOptimized, false, 120, 1.6);
  const realOptimizedPan = runHighZoomPanBenchmark(realLayoutOptimized, true, 120, 1.6);
  const realHitLinear = runHitTestBenchmark(realLayoutOptimized, false, 500, 1.6);
  const realHitQuadtree = runHitTestBenchmark(realLayoutOptimized, true, 500, 1.6);

  console.log(`[Scenario A] Real PEL Dataset (${source})`);
  console.log(
    `  Lanes: ${realLayoutOptimized.lanes.length} | Seasons: ${realLayoutOptimized.seasons.length} | Default Player Transfer Edges: ${realLayoutOptimized.edges.length}`,
  );
  console.log(
    `  Barycenter Crossings: ${baryResult.originalCrossings} -> ${baryResult.optimizedCrossings} (-${baryResult.reductionCount}, -${baryResult.reductionPercent.toFixed(2)}%) in ${fmt(pureBaryMs, 2)}ms (full layout: ${fmt(realLayoutBuildMs, 2)}ms)`,
  );
  console.log(
    `  Pan 120f @ zoom=1.6 Baseline : avg=${fmt(realBaselinePan.stats.avgMs)}ms, p95=${fmt(realBaselinePan.stats.p95Ms)}ms, visible=${realBaselinePan.avgVisibleEdges.toFixed(1)}/${realLayoutOptimized.edges.length}, drawCalls=${realBaselinePan.avgDrawCalls.toFixed(0)}`,
  );
  console.log(
    `  Pan 120f @ zoom=1.6 Optimized: avg=${fmt(realOptimizedPan.stats.avgMs)}ms, p95=${fmt(realOptimizedPan.stats.p95Ms)}ms, visible=${realOptimizedPan.avgVisibleEdges.toFixed(1)}/${realLayoutOptimized.edges.length} (culled ${realOptimizedPan.culledRatioPercent.toFixed(1)}%), labels=${realOptimizedPan.avgLabelsDrawn.toFixed(1)}, drawCalls=${realOptimizedPan.avgDrawCalls.toFixed(0)}`,
  );
  console.log(
    `  HitTest 500 probes  Linear   : avg=${fmt(realHitLinear.stats.avgMs, 4)}ms, p95=${fmt(realHitLinear.stats.p95Ms, 4)}ms (hits=${realHitLinear.hitCount})`,
  );
  console.log(
    `  HitTest 500 probes  Quadtree : avg=${fmt(realHitQuadtree.stats.avgMs, 4)}ms, p95=${fmt(realHitQuadtree.stats.p95Ms, 4)}ms (hits=${realHitQuadtree.hitCount})`,
  );
  console.log("");

  // -------------------------------------------------------------------------
  // Scenario B: High-Density Stress Test (30 lanes / 5,000 edges + 1,500 labels)
  // -------------------------------------------------------------------------
  const stressGraph = buildSyntheticStressDataset(30, 5000);
  const stressLayout = buildTimelineLayout(stressGraph, {
    optimizeLaneOrder: true,
    minYear: 2021,
  });

  // 1. Quadtree build benchmark (20 runs)
  const qtBuildTimes: number[] = [];
  for (let r = 0; r < 20; r += 1) {
    const t0 = performance.now();
    const tree = new Quadtree<TimelineTransferEdgeLayout>(expandRect(stressLayout.bounds, 128), {
      maxObjects: 10,
      maxDepth: 8,
    });
    for (let i = 0; i < stressLayout.edges.length; i += 1) {
      const edge = stressLayout.edges[i];
      if (edge) {
        tree.insert(edge.bounds, edge);
      }
    }
    qtBuildTimes.push(performance.now() - t0);
  }
  const qtBuildStats = computeStats(qtBuildTimes);

  // 2. Pure Quadtree viewport culling query benchmark (120 frames @ zoom=1.6)
  const qtQueryCam = new Camera2D({ minZoom: 0.35, maxZoom: 3.5 });
  const qtQueryTimes: number[] = [];
  let qtQueryVisibleSum = 0;
  const worldW = stressLayout.bounds.maxX - stressLayout.bounds.minX;
  const worldH = stressLayout.bounds.maxY - stressLayout.bounds.minY;
  const panRangeX = Math.max(100, worldW - 1440 / 1.6);
  const panRangeY = Math.max(100, worldH - 900 / 1.6);

  for (let f = 0; f < 120; f += 1) {
    const t = f / 119;
    const wx = stressLayout.bounds.minX + t * panRangeX;
    const wy = stressLayout.bounds.minY + (0.5 + 0.45 * Math.sin(t * Math.PI * 4)) * panRangeY;
    qtQueryCam.setState({ x: -wx * 1.6, y: -wy * 1.6, zoom: 1.6 });
    const visBox = qtQueryCam.getVisibleWorldBounds(1440, 900, 30);

    const t0 = performance.now();
    const found = stressLayout.edgeQuadtree.query(visBox);
    qtQueryTimes.push(performance.now() - t0);
    qtQueryVisibleSum += found.length;
  }
  const qtQueryStats = computeStats(qtQueryTimes);
  const qtQueryAvgVisible = qtQueryVisibleSum / 120;
  const qtQueryCulledPct =
    ((stressLayout.edges.length - qtQueryAvgVisible) / stressLayout.edges.length) * 100;

  // 3. Label collision avoidance stress benchmark (1,500 candidates)
  const labelBench = runLabelCollisionStressBenchmark(1500, 50);

  // 4. Bezier hit-testing benchmark on 5,000 edges (500 probes)
  const stressHitLinear = runHitTestBenchmark(stressLayout, false, 500, 1.6);
  const stressHitQuadtree = runHitTestBenchmark(stressLayout, true, 500, 1.6);

  // 5. Full frame render pipeline on 5,000 edges (Baseline vs Optimized)
  const stressBaselinePan = runHighZoomPanBenchmark(stressLayout, false, 120, 1.6);
  const stressOptimizedPan = runHighZoomPanBenchmark(stressLayout, true, 120, 1.6);

  console.log("[Scenario B] High-Density Stress Test (30 lanes / 5,000 edges / 1,500 labels)");
  console.log(
    `  Barycenter Crossings         : ${stressLayout.laneOptimization.originalCrossings} -> ${stressLayout.laneOptimization.optimizedCrossings} (-${stressLayout.laneOptimization.reductionPercent.toFixed(2)}%)`,
  );
  console.log(
    `  Quadtree Build (5,000 edges) : avg=${fmt(qtBuildStats.avgMs)}ms, p95=${fmt(qtBuildStats.p95Ms)}ms`,
  );
  console.log(
    `  Quadtree Culling Query (120f): avg=${fmt(qtQueryStats.avgMs, 4)}ms, p95=${fmt(qtQueryStats.p95Ms, 4)}ms, visible=${qtQueryAvgVisible.toFixed(1)}/5000 (culled ${qtQueryCulledPct.toFixed(1)}%)`,
  );
  console.log(
    `  Label Avoidance (1,500 cand) : avg=${fmt(labelBench.stats.avgMs)}ms, p95=${fmt(labelBench.stats.p95Ms)}ms, placed=${labelBench.placedCount}, skipped=${labelBench.skippedCount}, overlaps=${labelBench.overlapErrors}`,
  );
  console.log(
    `  HitTest 500 probes  Linear   : avg=${fmt(stressHitLinear.stats.avgMs, 4)}ms, p95=${fmt(stressHitLinear.stats.p95Ms, 4)}ms`,
  );
  console.log(
    `  HitTest 500 probes  Quadtree : avg=${fmt(stressHitQuadtree.stats.avgMs, 4)}ms, p95=${fmt(stressHitQuadtree.stats.p95Ms, 4)}ms (target P95 < 1.0ms)`,
  );
  console.log(
    `  Full Frame 120f Baseline     : avg=${fmt(stressBaselinePan.stats.avgMs)}ms, p95=${fmt(stressBaselinePan.stats.p95Ms)}ms, drawCalls=${stressBaselinePan.avgDrawCalls.toFixed(0)}`,
  );
  console.log(
    `  Full Frame 120f Optimized    : avg=${fmt(stressOptimizedPan.stats.avgMs)}ms, p95=${fmt(stressOptimizedPan.stats.p95Ms)}ms, culled=${stressOptimizedPan.culledRatioPercent.toFixed(1)}%, drawCalls=${stressOptimizedPan.avgDrawCalls.toFixed(0)}`,
  );

  if (labelBench.overlapErrors > 0) {
    throw new Error(`Label collision avoidance produced ${labelBench.overlapErrors} overlaps!`);
  }
}

main().catch((err: unknown) => {
  console.error("[engine-bench] Fatal error:", err);
  process.exit(1);
});
