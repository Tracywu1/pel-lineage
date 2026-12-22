"use client";

import {
  buildDoubleBufferedInitPayload,
  buildTimelineLayout,
  buildUndirectedAdjacency,
  DoubleBufferSwapper,
  ForceCanvasRenderer,
  type ForceFrameMetrics,
  ForceSimulation,
  type ForceStyleResolver,
  type ForceWorkerInMessage,
  type ForceWorkerOutMessage,
  findShortestWeightedPath,
  generateSyntheticForceGraph,
  generateSyntheticTimelineGraph,
  type SyntheticForceEdgeMeta,
  type SyntheticForceNodeMeta,
  type SyntheticTimelineColumnMeta,
  type SyntheticTimelineEdgeMeta,
  type SyntheticTimelineLaneMeta,
  TimelineCanvasRenderer,
  type TimelineFrameMetrics,
  type TimelineStyleResolver,
} from "@pel/graph-engine";
import { PEL_TOKENS } from "@pel/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type BenchMode = "force" | "timeline";
type ForceScaleKey = "1k" | "5k" | "10k";
type TimelineScaleKey = "1k" | "5k" | "30k";

const FORCE_SCALES: Record<ForceScaleKey, { nodes: number; edges: number; label: string }> = {
  "1k": { nodes: 1_000, edges: 3_000, label: "1,000N / 3,000E" },
  "5k": { nodes: 5_000, edges: 15_000, label: "5,000N / 15,000E" },
  "10k": { nodes: 10_000, edges: 30_000, label: "10,000N / 30,000E" },
};

const TIMELINE_SCALES: Record<
  TimelineScaleKey,
  { lanes: number; cols: number; edges: number; label: string }
> = {
  "1k": { lanes: 20, cols: 16, edges: 1_000, label: "20L / 1,000E" },
  "5k": { lanes: 36, cols: 20, edges: 5_000, label: "36L / 5,000E" },
  "30k": { lanes: 60, cols: 24, edges: 30_000, label: "60L / 30,000E" },
};

const CLUSTER_RING_PALETTE = [
  "#1D4ED8",
  "#0F766E",
  "#B45309",
  "#7C3AED",
  "#BE123C",
  "#0369A1",
  "#15803D",
  "#4338CA",
];

interface ForceBenchInteraction {
  readonly focusedNodeId: string | null;
  readonly pathNodeIds: ReadonlySet<string>;
  readonly pathEdgeIds: ReadonlySet<string>;
}

interface TimelineBenchInteraction {
  readonly selectedEdgeId: string | null;
  readonly focusedEntityId: string | null;
  readonly selectedColumnId: string | null;
}

interface TelemetrySnapshot {
  readonly fps: number;
  readonly rafDeltaAvgMs: number;
  readonly renderAvgMs: number;
  readonly renderP95Ms: number;
  readonly renderMaxMs: number;
  readonly longTaskCount: number;
  readonly longTaskMaxMs: number;
  readonly heapUsedMb: number | null;
  readonly heapTotalMb: number | null;
  readonly visibleNodes: number;
  readonly totalNodes: number;
  readonly visibleEdges: number;
  readonly totalEdges: number;
  readonly layer0HitRate: number;
  readonly layer1HitRate: number;
  readonly workerFrames: number;
  readonly workerRecycled: number;
  readonly workerModeLabel: string;
  readonly isSimulating: boolean;
}

interface MemoryPerformance extends Performance {
  readonly memory?: {
    readonly usedJSHeapSize: number;
    readonly totalJSHeapSize: number;
  };
}

function createSyntheticForceStyleResolver(): ForceStyleResolver<
  SyntheticForceNodeMeta,
  SyntheticForceEdgeMeta,
  ForceBenchInteraction
> {
  return {
    theme: {
      canvasBg: PEL_TOKENS.color.canvasBg,
      gridColor: PEL_TOKENS.color.canvasGrid,
      surfaceElevated: PEL_TOKENS.color.surfaceElevated,
      surfaceMuted: PEL_TOKENS.color.surfaceMuted,
      dimmedVeilColor: "rgba(242, 243, 245, 0.52)",
    },
    getBackgroundCacheSignature: (inter) =>
      inter.focusedNodeId !== null || inter.pathNodeIds.size > 0 ? "dimmed" : "idle",
    resolveEdgeStyle: (edge, ctx) => {
      if (ctx.interaction.pathEdgeIds.has(edge.id)) {
        return {
          tier: "path",
          strokeColor: PEL_TOKENS.color.accentMarquee,
          lineWidth: 3.0,
          underStrokeColor: PEL_TOKENS.color.surfaceElevated,
          underStrokeWidth: 5.2,
          badge: {
            text: `W${edge.weight}`,
            fillColor: PEL_TOKENS.color.surfaceElevated,
            borderColor: PEL_TOKENS.color.accentMarquee,
            textColor: PEL_TOKENS.color.inkPrimary,
            leaderColor: PEL_TOKENS.color.accentMarquee,
          },
        };
      }
      const focused = ctx.interaction.focusedNodeId ?? ctx.hoveredNodeId;
      if (focused && (edge.source === focused || edge.target === focused)) {
        return { tier: "focus", strokeColor: PEL_TOKENS.color.inkPrimary, lineWidth: 1.8 };
      }
      const hasDim = ctx.interaction.focusedNodeId !== null || ctx.interaction.pathNodeIds.size > 0;
      return {
        tier: "background",
        strokeColor: hasDim
          ? PEL_TOKENS.color.edgeMuted
          : edge.meta.isCrossCluster
            ? "rgba(148, 163, 184, 0.22)"
            : "rgba(148, 163, 184, 0.36)",
        lineWidth: hasDim ? 0.45 : 0.75,
      };
    },
    resolveNodeStyle: (node, ctx) => {
      const inPath = ctx.interaction.pathNodeIds.has(node.id);
      const isFocused = node.id === ctx.interaction.focusedNodeId || node.id === ctx.hoveredNodeId;
      const hasDim = ctx.interaction.focusedNodeId !== null || ctx.interaction.pathNodeIds.size > 0;
      const ringColor =
        CLUSTER_RING_PALETTE[node.meta.clusterIndex % CLUSTER_RING_PALETTE.length] ??
        PEL_TOKENS.color.inkSecondary;

      if (inPath || isFocused) {
        return {
          tier: "highlighted",
          radius: node.radius + 2.2,
          minScreenRadius: inPath ? 10 : 9,
          showSprite: false,
          fillColor: inPath ? PEL_TOKENS.color.accentMarquee : PEL_TOKENS.color.inkPrimary,
          ringColor: inPath ? PEL_TOKENS.color.accentMarquee : PEL_TOKENS.color.inkPrimary,
          ringWidth: 2.2,
          whiteHaloWidth: 2.2,
          label: {
            text: node.meta.label,
            priority: inPath ? 1200 : 1100,
            fillColor: inPath ? PEL_TOKENS.color.accentMarquee : PEL_TOKENS.color.inkPrimary,
            textColor: PEL_TOKENS.color.surfaceElevated,
            bypassBadgeAvoidance: inPath,
          },
        };
      }
      if (hasDim) {
        return {
          tier: "dimmed",
          radius: Math.max(2.5, node.radius * 0.75),
          showSprite: false,
          fillColor: PEL_TOKENS.color.surfaceMuted,
          ringColor: PEL_TOKENS.color.edgeDefault,
          ringWidth: 0.8,
        };
      }
      if (node.meta.isHub) {
        return {
          tier: "featured",
          radius: node.radius,
          showSprite: false,
          fillColor: PEL_TOKENS.color.surfaceElevated,
          ringColor,
          ringWidth: 2.0,
          innerDotColor: PEL_TOKENS.color.inkPrimary,
          innerDotRadius: 2.0,
          label:
            ctx.zoom >= 0.45
              ? {
                  text: node.meta.label,
                  priority: 800 + node.meta.degree,
                  fillColor: PEL_TOKENS.color.surfaceElevated,
                  borderColor: PEL_TOKENS.color.borderDefault,
                  textColor: PEL_TOKENS.color.inkPrimary,
                }
              : null,
        };
      }
      return {
        tier: "regular",
        radius: Math.max(2.6, node.radius * 0.7),
        showSprite: false,
        fillColor: PEL_TOKENS.color.surfaceElevated,
        ringColor,
        ringWidth: 1.2,
        label:
          ctx.zoom >= 1.35
            ? {
                text: node.meta.label,
                priority: 100 + node.meta.degree,
                fillColor: "rgba(255,255,255,0.92)",
                borderColor: PEL_TOKENS.color.borderDefault,
                textColor: PEL_TOKENS.color.inkPrimary,
              }
            : null,
      };
    },
  };
}

function createSyntheticTimelineStyleResolver(): TimelineStyleResolver<
  SyntheticTimelineLaneMeta,
  SyntheticTimelineColumnMeta,
  SyntheticTimelineEdgeMeta,
  TimelineBenchInteraction
> {
  return {
    theme: {
      canvasBg: PEL_TOKENS.color.canvasBg,
      gridColor: PEL_TOKENS.color.canvasGrid,
      rulerBg: PEL_TOKENS.color.canvasBg,
      rulerBorder: PEL_TOKENS.color.borderSubtle,
      rulerHoverBg: PEL_TOKENS.color.surfaceMuted,
      rulerTickDefault: PEL_TOKENS.color.borderDefault,
      rulerTickActive: PEL_TOKENS.color.inkPrimary,
      rulerTextDefault: PEL_TOKENS.color.inkSecondary,
      rulerTextActive: PEL_TOKENS.color.inkPrimary,
      rulerSelectedBar: PEL_TOKENS.color.inkPrimary,
      columnHoverBand: "rgba(214, 218, 224, 0.34)",
      headerTitle: "SYNTHETIC LANES",
      headerTitleColor: PEL_TOKENS.color.inkMuted,
    },
    getBackgroundCacheSignature: (inter) =>
      inter.selectedEdgeId || inter.focusedEntityId ? "dimmed" : "idle",
    resolveLaneBaselineColor: () => PEL_TOKENS.color.canvasGrid,
    isColumnSelected: (col, inter) => inter.selectedColumnId === col.id,
    isEdgePickable: (edge, inter) =>
      inter.focusedEntityId ? edge.meta.entityId === inter.focusedEntityId : true,
    resolveEdgeStyle: (edge, { interaction, lodLevel, isHovered }) => {
      const isSelected = interaction.selectedEdgeId === edge.id;
      const isFocused =
        interaction.focusedEntityId !== null && edge.meta.entityId === interaction.focusedEntityId;
      const hasDim = interaction.selectedEdgeId !== null || interaction.focusedEntityId !== null;

      if (isSelected) {
        return {
          tier: "selected",
          strokeColor: edge.meta.isHighlighted
            ? PEL_TOKENS.color.accentMarquee
            : PEL_TOKENS.color.inkPrimary,
          lineWidth: 4.0,
          cutoutColor: PEL_TOKENS.color.surfaceElevated,
          drawStartNode: true,
          drawEndNode: true,
          drawArrow: true,
          nodeRadius: 5.5,
          nodeFillColor: PEL_TOKENS.color.surfaceElevated,
          emphasized: true,
          label: {
            text: `▸ ${edge.meta.label}`,
            priority: 1100,
            fillColor: PEL_TOKENS.color.inkPrimary,
            textColor: PEL_TOKENS.color.surfaceElevated,
            outerBorderColor: PEL_TOKENS.color.surfaceElevated,
          },
        };
      }
      if (isFocused || isHovered) {
        return {
          tier: "active",
          strokeColor: isHovered ? PEL_TOKENS.color.inkPrimary : PEL_TOKENS.color.inkSubtle,
          lineWidth: isHovered ? 2.6 : 1.5,
          drawStartNode: true,
          drawEndNode: true,
          drawArrow: lodLevel >= 1,
          nodeRadius: 4.0,
          nodeFillColor: PEL_TOKENS.color.surfaceElevated,
          emphasized: isHovered,
          label: {
            text: edge.meta.label,
            priority: isHovered ? 1000 : 800,
            fillColor: PEL_TOKENS.color.inkPrimary,
            textColor: PEL_TOKENS.color.surfaceElevated,
          },
        };
      }
      if (edge.meta.isHighlighted && !hasDim) {
        return {
          tier: "accent",
          strokeColor: PEL_TOKENS.color.accentMarquee,
          lineWidth: 2.0,
          drawStartNode: lodLevel >= 2,
          drawEndNode: lodLevel >= 2,
          drawArrow: false,
          nodeRadius: 3.5,
          nodeFillColor: PEL_TOKENS.color.surfaceElevated,
          emphasized: true,
          label:
            lodLevel >= 1
              ? {
                  text: edge.meta.label,
                  priority: 620,
                  fillColor: PEL_TOKENS.color.surfaceElevated,
                  borderColor: PEL_TOKENS.color.accentMarquee,
                  textColor: PEL_TOKENS.color.accentMarquee,
                }
              : null,
        };
      }
      return {
        tier: "background",
        strokeColor: hasDim ? PEL_TOKENS.color.edgeMuted : PEL_TOKENS.color.edgeDefault,
        lineWidth: lodLevel === 0 ? 0.9 : 1.15,
        drawStartNode: false,
        drawEndNode: false,
        drawArrow: false,
        nodeRadius: 2.2,
        nodeFillColor: PEL_TOKENS.color.surfaceElevated,
        emphasized: false,
        label: null,
      };
    },
  };
}

export function SyntheticBenchmarkClient() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const forceRendererRef = useRef<ForceCanvasRenderer<
    SyntheticForceNodeMeta,
    SyntheticForceEdgeMeta,
    ForceBenchInteraction
  > | null>(null);
  const timelineRendererRef = useRef<TimelineCanvasRenderer<
    SyntheticTimelineLaneMeta,
    SyntheticTimelineColumnMeta,
    SyntheticTimelineEdgeMeta,
    TimelineBenchInteraction
  > | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const swapperRef = useRef(new DoubleBufferSwapper());
  const genRef = useRef(0);

  // Rolling metric accumulators (mutated inside RAF, flushed to React state at 4Hz)
  const metricsRef = useRef({
    renderSamples: [] as number[],
    rafDeltas: [] as number[],
    lastRafMs: 0,
    framesInSecond: 0,
    fpsWindowStart: 0,
    currentFps: 0,
    longTaskCount: 0,
    longTaskMaxMs: 0,
    visibleNodes: 0,
    totalNodes: 0,
    visibleEdges: 0,
    totalEdges: 0,
    l0Hits: 0,
    l0Total: 0,
    l1Hits: 0,
    l1Total: 0,
    isSimulating: false,
  });

  const [mode, setMode] = useState<BenchMode>("force");
  const [forceScale, setForceScale] = useState<ForceScaleKey>("10k");
  const [timelineScale, setTimelineScale] = useState<TimelineScaleKey>("30k");
  const [enableOptimization, setEnableOptimization] = useState(true);
  const [enableOffscreenCache, setEnableOffscreenCache] = useState(true);
  const [enableZeroCopyWorker, setEnableZeroCopyWorker] = useState(true);
  const [isAutoSweeping, setIsAutoSweeping] = useState(false);
  const [pathSummary, setPathSummary] = useState<string | null>(null);
  const [runNonce, setRunNonce] = useState(0);
  const optFlagsRef = useRef({ enableOptimization: true, enableOffscreenCache: true });
  optFlagsRef.current = { enableOptimization, enableOffscreenCache };

  const [telemetry, setTelemetry] = useState<TelemetrySnapshot>({
    fps: 0,
    rafDeltaAvgMs: 0,
    renderAvgMs: 0,
    renderP95Ms: 0,
    renderMaxMs: 0,
    longTaskCount: 0,
    longTaskMaxMs: 0,
    heapUsedMb: null,
    heapTotalMb: null,
    visibleNodes: 0,
    totalNodes: 0,
    visibleEdges: 0,
    totalEdges: 0,
    layer0HitRate: 0,
    layer1HitRate: 0,
    workerFrames: 0,
    workerRecycled: 0,
    workerModeLabel: "Double-Buffer Worker",
    isSimulating: false,
  });

  const resetMetrics = useCallback(() => {
    const m = metricsRef.current;
    m.renderSamples = [];
    m.rafDeltas = [];
    m.lastRafMs = 0;
    m.framesInSecond = 0;
    m.fpsWindowStart = performance.now();
    m.currentFps = 0;
    m.longTaskCount = 0;
    m.longTaskMaxMs = 0;
    m.l0Hits = 0;
    m.l0Total = 0;
    m.l1Hits = 0;
    m.l1Total = 0;
  }, []);

  // Synthetic datasets (100% deterministic, zero backend/PEL calls)
  const forceGraph = useMemo(() => {
    const cfg = FORCE_SCALES[forceScale];
    return generateSyntheticForceGraph({
      nodeCount: cfg.nodes,
      edgeCount: cfg.edges,
      seed: 20260401 + runNonce,
    });
  }, [forceScale, runNonce]);

  const timelineLayout = useMemo(() => {
    if (mode !== "timeline") return null;
    const cfg = TIMELINE_SCALES[timelineScale];
    const data = generateSyntheticTimelineGraph({
      laneCount: cfg.lanes,
      columnCount: cfg.cols,
      edgeCount: cfg.edges,
      seed: 20260402 + runNonce,
    });
    return buildTimelineLayout(data, {
      geometry: {
        laneHeight: PEL_TOKENS.geometry.laneHeight,
        laneGap: PEL_TOKENS.geometry.laneGap,
        rulerHeight: PEL_TOKENS.geometry.rulerHeight,
        laneHeaderWidth: 160,
      },
      optimizeLaneOrder: false,
      omitEmptyLanes: false,
    });
  }, [mode, timelineScale, runNonce]);

  // 1. Long Task PerformanceObserver + RAF FPS sampler + 4Hz HUD flush
  useEffect(() => {
    let observer: PerformanceObserver | null = null;
    if (typeof PerformanceObserver !== "undefined") {
      try {
        observer = new PerformanceObserver((list) => {
          const m = metricsRef.current;
          for (const entry of list.getEntries()) {
            m.longTaskCount += 1;
            if (entry.duration > m.longTaskMaxMs) {
              m.longTaskMaxMs = entry.duration;
            }
          }
        });
        observer.observe({ entryTypes: ["longtask"] });
      } catch {
        observer = null;
      }
    }

    let rafId = 0;
    const sampleRaf = (now: number) => {
      const m = metricsRef.current;
      if (m.lastRafMs > 0) {
        const dt = now - m.lastRafMs;
        m.rafDeltas.push(dt);
        if (m.rafDeltas.length > 90) m.rafDeltas.shift();
      }
      m.lastRafMs = now;
      m.framesInSecond += 1;
      if (m.fpsWindowStart === 0) {
        m.fpsWindowStart = now;
      } else if (now - m.fpsWindowStart >= 500) {
        m.currentFps = Math.round((m.framesInSecond * 1000) / (now - m.fpsWindowStart));
        m.framesInSecond = 0;
        m.fpsWindowStart = now;
      }
      rafId = window.requestAnimationFrame(sampleRaf);
    };
    rafId = window.requestAnimationFrame(sampleRaf);

    const flushId = window.setInterval(() => {
      const m = metricsRef.current;
      const samples = [...m.renderSamples].sort((a, b) => a - b);
      const avg = samples.length > 0 ? samples.reduce((acc, v) => acc + v, 0) / samples.length : 0;
      const p95 = samples.length > 0 ? (samples[Math.floor(samples.length * 0.95)] ?? 0) : 0;
      const max = samples.length > 0 ? (samples[samples.length - 1] ?? 0) : 0;
      const rafAvg =
        m.rafDeltas.length > 0
          ? m.rafDeltas.reduce((acc, v) => acc + v, 0) / m.rafDeltas.length
          : 0;

      const mem = (performance as MemoryPerformance).memory;
      const swapStats = swapperRef.current.getStats();

      setTelemetry({
        fps: m.currentFps,
        rafDeltaAvgMs: rafAvg,
        renderAvgMs: avg,
        renderP95Ms: p95,
        renderMaxMs: max,
        longTaskCount: m.longTaskCount,
        longTaskMaxMs: m.longTaskMaxMs,
        heapUsedMb: mem ? mem.usedJSHeapSize / (1024 * 1024) : null,
        heapTotalMb: mem ? mem.totalJSHeapSize / (1024 * 1024) : null,
        visibleNodes: m.visibleNodes,
        totalNodes: m.totalNodes,
        visibleEdges: m.visibleEdges,
        totalEdges: m.totalEdges,
        layer0HitRate: m.l0Total > 0 ? (m.l0Hits / m.l0Total) * 100 : 0,
        layer1HitRate: m.l1Total > 0 ? (m.l1Hits / m.l1Total) * 100 : 0,
        workerFrames: swapStats.framesReceived,
        workerRecycled: swapStats.buffersRecycled,
        workerModeLabel: enableZeroCopyWorker
          ? "Worker Float32Array Ping-Pong"
          : "Main-Thread Sync (No Worker)",
        isSimulating: m.isSimulating,
      });
    }, 250);

    return () => {
      observer?.disconnect();
      window.cancelAnimationFrame(rafId);
      window.clearInterval(flushId);
    };
  }, [enableZeroCopyWorker]);

  // 2. Mount ForceGraph benchmark mode
  useEffect(() => {
    if (mode !== "force") return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    resetMetrics();
    setPathSummary(null);

    const resolver = createSyntheticForceStyleResolver();
    const recordForceMetrics = (fm: ForceFrameMetrics) => {
      const m = metricsRef.current;
      m.renderSamples.push(fm.frameTimeMs);
      if (m.renderSamples.length > 120) m.renderSamples.shift();
      m.visibleNodes = fm.visibleNodes;
      m.totalNodes = fm.totalNodes;
      m.visibleEdges = fm.visibleEdges;
      m.totalEdges = fm.totalEdges;
      m.l0Total += 1;
      if (fm.layer0CacheHit) m.l0Hits += 1;
      m.l1Total += 1;
      if (fm.layer1CacheHit) m.l1Hits += 1;
    };

    const renderer = new ForceCanvasRenderer<
      SyntheticForceNodeMeta,
      SyntheticForceEdgeMeta,
      ForceBenchInteraction
    >({
      canvas,
      styleResolver: resolver,
      initialInteraction: {
        focusedNodeId: null,
        pathNodeIds: new Set<string>(),
        pathEdgeIds: new Set<string>(),
      },
      enableOptimization: optFlagsRef.current.enableOptimization,
      enableOffscreenCache: optFlagsRef.current.enableOffscreenCache,
      callbacks: {
        onSelectNode: (node) => {
          renderer.setInteraction(
            {
              focusedNodeId: node.id,
              pathNodeIds: new Set<string>(),
              pathEdgeIds: new Set<string>(),
            },
            false,
          );
        },
        onSelectBackground: () => {
          renderer.setInteraction(
            {
              focusedNodeId: null,
              pathNodeIds: new Set<string>(),
              pathEdgeIds: new Set<string>(),
            },
            false,
          );
          setPathSummary(null);
        },
        onFrameMetrics: recordForceMetrics,
      },
    });
    forceRendererRef.current = renderer;
    renderer.setGraph(forceGraph);

    const simNodes = forceGraph.nodes.map((n) => ({
      id: n.id,
      clusterId: n.clusterId,
      radius: n.radius,
      isCenterAnchor: n.isCenterAnchor,
    }));
    const simEdges = forceGraph.edges.map((e) => ({
      source: e.source,
      target: e.target,
      weight: e.weight,
    }));

    let disposed = false;
    let mainThreadTimer: number | null = null;
    metricsRef.current.isSimulating = true;

    const nextGen = genRef.current + 1;
    genRef.current = nextGen;
    swapperRef.current.reset(nextGen);

    if (enableZeroCopyWorker) {
      let receivedFirst = false;
      const worker = new Worker(new URL("../../workers/force-layout.worker.ts", import.meta.url), {
        type: "module",
      });
      workerRef.current = worker;

      worker.onmessage = (ev: MessageEvent<ForceWorkerOutMessage>) => {
        if (disposed) return;
        const msg = ev.data;
        if (!msg) return;
        const swap = swapperRef.current.acceptFrame(msg);
        if (!swap.accepted) return;

        const firstFrame = !receivedFirst;
        if (firstFrame) receivedFirst = true;
        if (msg.settled) {
          metricsRef.current.isSimulating = false;
        }
        renderer.updatePositions(msg.positions, firstFrame || msg.settled, msg.settled);
        if (swap.recycleMessage) {
          worker.postMessage(swap.recycleMessage, swap.recycleTransfer);
        }
      };

      const prewarmTicks = forceGraph.nodes.length >= 10_000 ? 6 : 24;
      const ticksPerBatch = forceGraph.nodes.length >= 10_000 ? 1 : 2;
      const { message, transferables } = buildDoubleBufferedInitPayload({
        generation: nextGen,
        nodes: simNodes,
        edges: simEdges,
        options: { alphaDecay: forceGraph.nodes.length >= 10_000 ? 0.065 : 0.035 },
        prewarmTicks,
        ticksPerBatch,
      });
      worker.postMessage(message, transferables);

      return () => {
        disposed = true;
        try {
          worker.postMessage({ type: "terminate" } satisfies ForceWorkerInMessage);
        } catch {
          // ignore
        }
        worker.terminate();
        if (workerRef.current === worker) workerRef.current = null;
        renderer.destroy();
        forceRendererRef.current = null;
      };
    }

    // Main-Thread synchronous simulation baseline (intentionally demonstrates Worker offload gain)
    const sim = new ForceSimulation(simNodes, simEdges, {
      alphaDecay: forceGraph.nodes.length >= 10_000 ? 0.065 : 0.035,
    });
    sim.tick(4);
    renderer.updatePositions(sim.exportPositions(), true, false);

    const stepMainThread = () => {
      if (disposed) return;
      sim.tick(1);
      const settled = sim.isSettled();
      renderer.updatePositions(sim.exportPositions(), settled, settled);
      if (settled) {
        metricsRef.current.isSimulating = false;
        return;
      }
      mainThreadTimer = window.setTimeout(stepMainThread, 16);
    };
    mainThreadTimer = window.setTimeout(stepMainThread, 16);

    return () => {
      disposed = true;
      if (mainThreadTimer !== null) window.clearTimeout(mainThreadTimer);
      renderer.destroy();
      forceRendererRef.current = null;
    };
  }, [mode, forceGraph, enableZeroCopyWorker, resetMetrics]);

  // 3. Mount TimelineGraph benchmark mode
  useEffect(() => {
    if (mode !== "timeline" || !timelineLayout) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    resetMetrics();
    metricsRef.current.isSimulating = false;

    const resolver = createSyntheticTimelineStyleResolver();
    const recordTimelineMetrics = (tm: TimelineFrameMetrics) => {
      const m = metricsRef.current;
      m.renderSamples.push(tm.frameTimeMs);
      if (m.renderSamples.length > 120) m.renderSamples.shift();
      m.visibleNodes = timelineLayout.lanes.length;
      m.totalNodes = timelineLayout.lanes.length;
      m.visibleEdges = tm.visibleEdges;
      m.totalEdges = tm.totalEdges;
      m.l0Total += 1;
      if (tm.layer0CacheHit) m.l0Hits += 1;
      m.l1Total += 1;
      if (tm.layer1CacheHit) m.l1Hits += 1;
    };

    const renderer = new TimelineCanvasRenderer({
      canvas,
      styleResolver: resolver,
      initialInteraction: {
        selectedEdgeId: null,
        focusedEntityId: null,
        selectedColumnId: null,
      },
      enableOptimization: optFlagsRef.current.enableOptimization,
      enableOffscreenCache: optFlagsRef.current.enableOffscreenCache,
      callbacks: {
        onSelectEdge: (edge) => {
          renderer.setInteraction(
            {
              selectedEdgeId: edge.id,
              focusedEntityId: edge.meta.entityId,
              selectedColumnId: null,
            },
            false,
          );
        },
        onClickColumn: (col) => {
          renderer.setInteraction(
            {
              selectedEdgeId: null,
              focusedEntityId: null,
              selectedColumnId: col.id,
            },
            false,
          );
        },
        onSelectBackground: () => {
          renderer.setInteraction(
            { selectedEdgeId: null, focusedEntityId: null, selectedColumnId: null },
            true,
          );
        },
        onFrameMetrics: recordTimelineMetrics,
      },
    });
    timelineRendererRef.current = renderer;
    renderer.setLayout(timelineLayout, true);

    return () => {
      renderer.destroy();
      timelineRendererRef.current = null;
    };
  }, [mode, timelineLayout, resetMetrics]);

  // Sync runtime toggle switches without rebuilding graph when possible
  useEffect(() => {
    forceRendererRef.current?.setEnableOptimization(enableOptimization);
    timelineRendererRef.current?.setEnableOptimization(enableOptimization);
  }, [enableOptimization]);

  useEffect(() => {
    forceRendererRef.current?.setEnableOffscreenCache(enableOffscreenCache);
    timelineRendererRef.current?.setEnableOffscreenCache(enableOffscreenCache);
  }, [enableOffscreenCache]);

  // Trigger a deterministic 4-second two-phase stress sweep:
  // Phase A (0-45%): closed-loop camera orbit (tests Quadtree viewport culling)
  // Phase B (45-100%): static camera + rapid focus/selection cycling (tests Layer 0/1 offscreen cache hits)
  const runAutomatedSweep = useCallback(() => {
    if (isAutoSweeping) return;
    resetMetrics();
    setIsAutoSweeping(true);

    if (mode === "force" && forceRendererRef.current) {
      forceRendererRef.current.fitAll(false);
      forceRendererRef.current.zoomBy(1.75);
      forceRendererRef.current.requestRender();
    }

    const startMs = performance.now();
    const durationMs = 4000;
    let frameIdx = 0;

    const step = (now: number) => {
      const elapsed = now - startMs;
      if (elapsed >= durationMs) {
        setIsAutoSweeping(false);
        return;
      }

      const phase = elapsed / durationMs;
      if (mode === "force" && forceRendererRef.current) {
        const renderer = forceRendererRef.current;
        if (phase < 0.45) {
          // Phase A: closed-loop orbit pan around cluster center (tests Quadtree viewport culling)
          const angle = (phase / 0.45) * Math.PI * 2;
          renderer.camera.pan(Math.cos(angle) * 6, Math.sin(angle) * 4);
          renderer.requestRender();
        } else {
          // Phase B: static camera + cycling focus highlights (tests Layer 0 & Layer 1 offscreen cache hits)
          const focusNode = forceGraph.nodes[frameIdx % Math.min(40, forceGraph.nodes.length)];
          renderer.setInteraction(
            {
              focusedNodeId: focusNode?.id ?? null,
              pathNodeIds: new Set<string>(),
              pathEdgeIds: new Set<string>(),
            },
            false,
          );
        }
      } else if (mode === "timeline" && timelineRendererRef.current && timelineLayout) {
        const renderer = timelineRendererRef.current;
        if (phase < 0.45) {
          const angle = (phase / 0.45) * Math.PI * 2;
          renderer.camera.pan(Math.cos(angle) * 10, Math.sin(angle) * 6);
          renderer.requestRender();
        } else {
          const edge = timelineLayout.edges[frameIdx % Math.min(40, timelineLayout.edges.length)];
          renderer.setInteraction(
            {
              selectedEdgeId: edge?.id ?? null,
              focusedEntityId: edge?.meta.entityId ?? null,
              selectedColumnId: null,
            },
            false,
          );
        }
      }

      frameIdx += 1;
      window.requestAnimationFrame(step);
    };

    window.requestAnimationFrame(step);
  }, [isAutoSweeping, mode, forceGraph.nodes, timelineLayout, resetMetrics]);

  // Run BFS shortest path probe on the synthetic ForceGraph
  const runSyntheticBfsProbe = useCallback(() => {
    if (mode !== "force" || !forceRendererRef.current) return;
    const t0 = performance.now();
    const adj = buildUndirectedAdjacency(forceGraph.nodes, forceGraph.edges);
    const sourceId = forceGraph.nodes[0]?.id ?? "sn-0";
    const targetId = forceGraph.nodes[forceGraph.nodes.length - 1]?.id ?? "sn-1";
    const path = findShortestWeightedPath(adj, sourceId, targetId);
    const dt = performance.now() - t0;

    if (path.found) {
      forceRendererRef.current.setInteraction(
        {
          focusedNodeId: null,
          pathNodeIds: new Set(path.nodeIds),
          pathEdgeIds: new Set(path.edges.map((e) => e.id)),
        },
        false,
      );
      forceRendererRef.current.focusNodes(path.nodeIds, true);
      setPathSummary(
        `BFS ${sourceId} → ${targetId}: ${path.hops} 跳 · 总权重 ${path.totalWeight} (${dt.toFixed(2)} ms)`,
      );
    } else {
      setPathSummary(`BFS 不可达 (${dt.toFixed(2)} ms)`);
    }
  }, [mode, forceGraph]);

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-canvas text-ink select-none">
      {/* Full-viewport Canvas2D synthetic arena */}
      <canvas
        ref={canvasRef}
        aria-label="Graph Engine Synthetic Stress Benchmark Canvas"
        className="block h-full w-full touch-none"
      />

      {/* Top Control Bar (V2 Light Cool-Gray PEN Chamfer #1) */}
      <header
        className={`pointer-events-none absolute right-4 left-4 z-20 flex flex-wrap items-center justify-center gap-2 ${
          mode === "timeline" ? "top-11" : "top-3"
        }`}
      >
        <div className="pointer-events-auto chamfer-sm chamfer-focus-strong">
          <div className="chamfer-sm-inner flex items-center gap-1 px-1.5 py-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setMode("force")}
              aria-pressed={mode === "force"}
              className={`cursor-pointer px-2.5 py-1 transition-colors ${
                mode === "force"
                  ? "bg-ink text-surface"
                  : "text-ink-secondary hover:bg-surface-muted hover:text-ink"
              }`}
            >
              ForceGraph 压测
            </button>
            <button
              type="button"
              onClick={() => setMode("timeline")}
              aria-pressed={mode === "timeline"}
              className={`cursor-pointer px-2.5 py-1 transition-colors ${
                mode === "timeline"
                  ? "bg-ink text-surface"
                  : "text-ink-secondary hover:bg-surface-muted hover:text-ink"
              }`}
            >
              TimelineGraph 压测
            </button>
          </div>
        </div>

        {/* Scale Presets */}
        <fieldset
          aria-label="图谱节点与边规模切换"
          className="pointer-events-auto m-0 flex items-center border border-border-default bg-surface-elevated/95 p-0.5 text-xs shadow-xs"
        >
          <span className="px-2 font-mono text-[10px] font-semibold text-ink-muted">规模</span>
          {mode === "force"
            ? (["1k", "5k", "10k"] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setForceScale(k)}
                  aria-pressed={forceScale === k}
                  className={`cursor-pointer px-2.5 py-1 font-mono font-semibold transition-colors ${
                    forceScale === k
                      ? "bg-ink text-surface"
                      : "text-ink-secondary hover:bg-surface-muted hover:text-ink"
                  }`}
                >
                  {k}
                </button>
              ))
            : (["1k", "5k", "30k"] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setTimelineScale(k)}
                  aria-pressed={timelineScale === k}
                  className={`cursor-pointer px-2.5 py-1 font-mono font-semibold transition-colors ${
                    timelineScale === k
                      ? "bg-ink text-surface"
                      : "text-ink-secondary hover:bg-surface-muted hover:text-ink"
                  }`}
                >
                  {k}
                </button>
              ))}
        </fieldset>

        {/* Optimization A/B Toggles */}
        <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setEnableOptimization((v) => !v)}
            aria-pressed={enableOptimization}
            className={`cursor-pointer border px-2.5 py-1 text-xs font-semibold transition-colors ${
              enableOptimization
                ? "border-border-strong bg-ink text-surface"
                : "border-border-default bg-surface-elevated text-ink-secondary hover:border-border-strong"
            }`}
          >
            四叉树裁剪: {enableOptimization ? "ON" : "OFF"}
          </button>

          <button
            type="button"
            onClick={() => setEnableOffscreenCache((v) => !v)}
            aria-pressed={enableOffscreenCache}
            className={`cursor-pointer border px-2.5 py-1 text-xs font-semibold transition-colors ${
              enableOffscreenCache
                ? "border-border-strong bg-ink text-surface"
                : "border-border-default bg-surface-elevated text-ink-secondary hover:border-border-strong"
            }`}
          >
            离屏分层缓存: {enableOffscreenCache ? "ON" : "OFF"}
          </button>

          {mode === "force" && (
            <button
              type="button"
              onClick={() => setEnableZeroCopyWorker((v) => !v)}
              aria-pressed={enableZeroCopyWorker}
              className={`cursor-pointer border px-2.5 py-1 text-xs font-semibold transition-colors ${
                enableZeroCopyWorker
                  ? "border-border-strong bg-ink text-surface"
                  : "border-border-default bg-surface-elevated text-ink-secondary hover:border-border-strong"
              }`}
            >
              Worker 零拷贝: {enableZeroCopyWorker ? "ON" : "OFF"}
            </button>
          )}

          <button
            type="button"
            onClick={runAutomatedSweep}
            disabled={isAutoSweeping}
            style={{
              backgroundColor: PEL_TOKENS.color.accentMarquee,
              borderColor: PEL_TOKENS.color.accentMarquee,
            }}
            className="cursor-pointer border px-3 py-1 text-xs font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {isAutoSweeping ? "压测巡航中..." : "运行 4s 压测"}
          </button>

          {mode === "force" && (
            <button
              type="button"
              onClick={runSyntheticBfsProbe}
              className="cursor-pointer border border-border-default bg-surface-elevated px-2.5 py-1 text-xs font-semibold text-ink hover:border-border-strong"
            >
              BFS 最短路径
            </button>
          )}

          <button
            type="button"
            onClick={() => setRunNonce((n) => n + 1)}
            className="cursor-pointer border border-border-default bg-surface-elevated px-2.5 py-1 text-xs font-semibold text-ink-secondary hover:border-border-strong hover:text-ink"
          >
            重新运行
          </button>
        </div>
      </header>

      {/* Bottom-Right Telemetry HUD (V2 Light Cool-Gray Elevated Card, Zero Overlap with Top Bar/Ruler) */}
      <aside
        aria-label="实时性能遥测指标"
        className="pointer-events-auto absolute right-4 bottom-4 z-20 w-[308px] border border-border-strong bg-surface-elevated/95 p-3 shadow-sm backdrop-blur-xs"
      >
        <div className="flex items-center justify-between border-b border-border-subtle pb-2">
          <div>
            <div className="font-mono text-[10px] font-bold tracking-wider text-ink-muted uppercase">
              SYNTHETIC BENCHMARK TELEMETRY
            </div>
            <div className="text-xs font-extrabold text-ink">
              {mode === "force"
                ? FORCE_SCALES[forceScale].label
                : TIMELINE_SCALES[timelineScale].label}
            </div>
          </div>
          <span
            className="px-1.5 py-0.5 font-mono text-[10px] font-bold text-white"
            style={{
              backgroundColor:
                telemetry.fps >= 50
                  ? "#15803D"
                  : telemetry.fps >= 30
                    ? "#B45309"
                    : PEL_TOKENS.color.accentMarquee,
            }}
          >
            {telemetry.fps} FPS
          </span>
        </div>

        <dl className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-2 font-mono text-[11px] tabular-nums">
          <div className="border border-border-subtle bg-surface px-2 py-1.5">
            <dt className="text-[9px] text-ink-muted uppercase">渲染耗时 Avg / P95</dt>
            <dd className="mt-0.5 font-bold text-ink">
              {telemetry.renderAvgMs.toFixed(2)} / {telemetry.renderP95Ms.toFixed(2)} ms
            </dd>
          </div>
          <div className="border border-border-subtle bg-surface px-2 py-1.5">
            <dt className="text-[9px] text-ink-muted uppercase">RAF 帧间隔 / Max</dt>
            <dd className="mt-0.5 font-bold text-ink">
              {telemetry.rafDeltaAvgMs.toFixed(1)} / {telemetry.renderMaxMs.toFixed(1)} ms
            </dd>
          </div>
          <div className="border border-border-subtle bg-surface px-2 py-1.5">
            <dt className="text-[9px] text-ink-muted uppercase">Long Task (&gt;50ms)</dt>
            <dd className="mt-0.5 font-bold text-ink">
              {telemetry.longTaskCount} 次 · {telemetry.longTaskMaxMs.toFixed(0)} ms
            </dd>
          </div>
          <div className="border border-border-subtle bg-surface px-2 py-1.5">
            <dt className="text-[9px] text-ink-muted uppercase">JS Heap 内存</dt>
            <dd className="mt-0.5 font-bold text-ink">
              {telemetry.heapUsedMb !== null ? `${telemetry.heapUsedMb.toFixed(1)} MB` : "N/A"}
            </dd>
          </div>
          <div className="border border-border-subtle bg-surface px-2 py-1.5">
            <dt className="text-[9px] text-ink-muted uppercase">可见节点 / 边</dt>
            <dd className="mt-0.5 font-bold text-ink">
              {telemetry.visibleNodes.toLocaleString()} / {telemetry.visibleEdges.toLocaleString()}
            </dd>
          </div>
          <div className="border border-border-subtle bg-surface px-2 py-1.5">
            <dt className="text-[9px] text-ink-muted uppercase">L0 / L1 缓存命中</dt>
            <dd className="mt-0.5 font-bold text-ink">
              {telemetry.layer0HitRate.toFixed(0)}% / {telemetry.layer1HitRate.toFixed(0)}%
            </dd>
          </div>
        </dl>

        {mode === "force" && (
          <div className="mt-2.5 border-t border-border-subtle pt-2 font-mono text-[10px] text-ink-secondary tabular-nums">
            <div className="flex items-center justify-between">
              <span>传输模式:</span>
              <span className="font-bold text-ink">{telemetry.workerModeLabel}</span>
            </div>
            <div className="mt-0.5 flex items-center justify-between">
              <span>零拷贝帧 / Buffer 归还:</span>
              <span className="font-bold text-ink">
                {telemetry.workerFrames} / {telemetry.workerRecycled}
              </span>
            </div>
            <div className="mt-0.5 flex items-center justify-between">
              <span>物理状态:</span>
              <span className="font-bold text-ink">
                {telemetry.isSimulating ? "SIMULATING" : "SETTLED"}
              </span>
            </div>
          </div>
        )}

        {pathSummary && (
          <div
            className="mt-2 border px-2 py-1 font-mono text-[10px] font-semibold text-ink"
            style={{ borderColor: PEL_TOKENS.color.accentMarquee }}
          >
            {pathSummary}
          </div>
        )}
      </aside>

      {/* Bottom-Left Pure Engine Attribution */}
      <div className="pointer-events-none absolute bottom-4 left-4 z-20 border border-border-subtle bg-surface/90 px-2.5 py-1 font-mono text-[10px] text-ink-muted">
        @pel/graph-engine 100% 领域无关合成压测沙盒 · 零后端 / 零 PEL 数据依赖
      </div>
    </main>
  );
}
