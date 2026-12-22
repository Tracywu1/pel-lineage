"use client";

import {
  buildDoubleBufferedInitPayload,
  computeDegreeNodeRadius,
  DoubleBufferSwapper,
  ForceCanvasRenderer,
  ForceSimulation,
  type Point2D,
} from "@pel/graph-engine";
import type {
  FranchiseSummary,
  TeammateGraphEdge,
  TeammateGraphNode,
  TeammateGraphResponse,
} from "@pel/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  buildPelForceGraphData,
  buildPelTeammateAdjacency,
  createPelForceStyleResolver,
  FEATURED_CENTER_PLAYER_ID,
  filterPelTeammateGraph,
  findPelShortestTeammatePath,
  formatCoStintEdgeBadge,
  PEL_SPRITE_CACHE_OPTIONS,
  type PelForceEdgeMeta,
  type PelForceInteraction,
  type PelForceNodeMeta,
} from "@/adapters/pel-graph-adapter";
import { PlayerAvatar } from "@/components/player-avatar";
import { useCanvasStore } from "@/stores/canvas-store";
import type { ForceWorkerInMessage, ForceWorkerOutMessage } from "@/workers/force-layout-protocol";
import { TeammateDetailCard } from "./teammate-detail-card";
import { TeammatePathProbe } from "./teammate-path-probe";

interface TeammateArenaViewProps {
  graph: TeammateGraphResponse | null;
  loading: boolean;
  errorMessage: string | null;
  focusCommandSignal: { kind: "player" | "franchise"; id: string; nonce: number } | null;
  onSwitchToTimelineFocusPlayer: (playerId: string) => void;
}

interface HoverNodeTip {
  node: TeammateGraphNode;
  pos: Point2D;
}

interface HoverEdgeTip {
  edge: TeammateGraphEdge;
  pos: Point2D;
}

/** Module-level LRU cache of settled force-layout coordinates for instant 0ms tab switches */
const MAX_CACHED_LAYOUTS = 12;
const settledPositionsCache = new Map<string, Float32Array>();

function getCachedPositions(key: string): Float32Array | null {
  const hit = settledPositionsCache.get(key);
  if (!hit) {
    return null;
  }
  // Refresh LRU order & return a fresh copy so renderer mutations don't corrupt the cache
  settledPositionsCache.delete(key);
  settledPositionsCache.set(key, hit);
  return new Float32Array(hit);
}

function setCachedPositions(key: string, positions: Float32Array): void {
  if (settledPositionsCache.has(key)) {
    settledPositionsCache.delete(key);
  } else if (settledPositionsCache.size >= MAX_CACHED_LAYOUTS) {
    const oldestKey = settledPositionsCache.keys().next().value;
    if (oldestKey !== undefined) {
      settledPositionsCache.delete(oldestKey);
    }
  }
  settledPositionsCache.set(key, new Float32Array(positions));
}

export function TeammateArenaView({
  graph,
  loading,
  errorMessage,
  focusCommandSignal,
  onSwitchToTimelineFocusPlayer,
}: TeammateArenaViewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<ForceCanvasRenderer<
    PelForceNodeMeta,
    PelForceEdgeMeta,
    PelForceInteraction
  > | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const workerGenerationRef = useRef(0);
  const swapperRef = useRef(new DoubleBufferSwapper());
  const displayAdjacencyRef = useRef<ReturnType<typeof buildPelTeammateAdjacency> | null>(null);
  const lastHandledCommandNonceRef = useRef<number | null>(null);

  const [zoomPercent, setZoomPercent] = useState(100);
  const [isSimulating, setIsSimulating] = useState(false);
  const [hoverNodeTip, setHoverNodeTip] = useState<HoverNodeTip | null>(null);
  const [hoverEdgeTip, setHoverEdgeTip] = useState<HoverEdgeTip | null>(null);
  const [hoveredCardEdgeId, setHoveredCardEdgeId] = useState<string | null>(null);
  const [missingEntityNotice, setMissingEntityNotice] = useState<{ playerId: string } | null>(null);

  const isCommandOpen = useCanvasStore((s) => s.isCommandOpen);

  const focusedPlayerId = useCanvasStore((s) => s.teammateFocusedPlayerId);
  const focusedFranchiseId = useCanvasStore((s) => s.teammateFocusedFranchiseId);
  const selectedEdgeId = useCanvasStore((s) => s.teammateSelectedEdgeId);
  const minSharedSeasons = useCanvasStore((s) => s.teammateMinSharedSeasons);
  const selectedSeasonCodes = useCanvasStore((s) => s.teammateSelectedSeasonCodes);
  const selectedFranchiseIds = useCanvasStore((s) => s.teammateSelectedFranchiseIds);
  const egoMode = useCanvasStore((s) => s.teammateEgoMode);
  const pathSourcePlayerId = useCanvasStore((s) => s.pathSourcePlayerId);
  const pathTargetPlayerId = useCanvasStore((s) => s.pathTargetPlayerId);

  const focusTeammatePlayer = useCanvasStore((s) => s.focusTeammatePlayer);
  const focusTeammateFranchise = useCanvasStore((s) => s.focusTeammateFranchise);
  const selectTeammateEdge = useCanvasStore((s) => s.selectTeammateEdge);
  const setTeammateMinSharedSeasons = useCanvasStore((s) => s.setTeammateMinSharedSeasons);
  const setTeammateEgoMode = useCanvasStore((s) => s.setTeammateEgoMode);
  const resetTeammateFilters = useCanvasStore((s) => s.resetTeammateFilters);
  const setPathSourcePlayer = useCanvasStore((s) => s.setPathSourcePlayer);
  const setPathTargetPlayer = useCanvasStore((s) => s.setPathTargetPlayer);
  const swapPathPlayers = useCanvasStore((s) => s.swapPathPlayers);
  const clearPath = useCanvasStore((s) => s.clearPath);
  const clearTeammateFocus = useCanvasStore((s) => s.clearTeammateFocus);

  // 1. Full unfiltered adjacency powers Six-Degree BFS shortest path & player picker
  const fullAdjacency = useMemo(() => {
    if (!graph) return null;
    return buildPelTeammateAdjacency(graph.nodes, graph.edges);
  }, [graph]);

  const franchiseById = useMemo(() => {
    const map = new Map<string, FranchiseSummary>();
    if (!graph) return map;
    for (const f of graph.franchises) {
      map.set(f.id, f);
    }
    return map;
  }, [graph]);

  const activePath = useMemo(() => {
    if (!fullAdjacency || !pathSourcePlayerId || !pathTargetPlayerId) {
      return null;
    }
    return findPelShortestTeammatePath(fullAdjacency, pathSourcePlayerId, pathTargetPlayerId);
  }, [fullAdjacency, pathSourcePlayerId, pathTargetPlayerId]);

  const activeEgoPlayerId = egoMode ? focusedPlayerId : null;

  // 2. Filtered display subgraph (strength threshold + season/club scope + optional ego star view)
  const displayGraph = useMemo(() => {
    if (!graph) return null;
    const preserveNodes = activePath?.found ? activePath.nodeIds : [];
    const preserveEdges = activePath?.found ? activePath.edges.map((e) => e.id) : [];
    return filterPelTeammateGraph(graph, {
      minSharedSeasons,
      seasonCodes: selectedSeasonCodes,
      franchiseIds: selectedFranchiseIds,
      egoPlayerId: activeEgoPlayerId,
      preservePathNodeIds: preserveNodes,
      preservePathEdgeIds: preserveEdges,
    });
  }, [
    graph,
    minSharedSeasons,
    selectedSeasonCodes,
    selectedFranchiseIds,
    activeEgoPlayerId,
    activePath,
  ]);

  const displayAdjacency = useMemo(() => {
    if (!displayGraph) return null;
    return buildPelTeammateAdjacency(displayGraph.nodes, displayGraph.edges);
  }, [displayGraph]);
  displayAdjacencyRef.current = displayAdjacency;

  const focusPlayerNeighborhoodOnRenderer = useCallback((playerId: string, animated: boolean) => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    const neighbors = displayAdjacencyRef.current?.adjacency.get(playerId) ?? [];
    if (neighbors.length === 0) {
      renderer.focusNode(playerId, animated);
      return;
    }
    const ids = [playerId, ...neighbors.slice(0, 24).map((n) => n.neighborId)];
    renderer.focusNodes(ids, animated);
  }, []);

  const layoutCacheKey = useMemo(() => {
    if (!displayGraph) return "";
    const pathKey = activePath?.found ? activePath.nodeIds.join(">") : "";
    return [
      `s:${minSharedSeasons}`,
      `sc:${[...selectedSeasonCodes].sort().join(",")}`,
      `fc:${[...selectedFranchiseIds].sort().join(",")}`,
      `ego:${activeEgoPlayerId ?? ""}`,
      `p:${pathKey}`,
      `n:${displayGraph.nodes.length}:e:${displayGraph.edges.length}`,
    ].join("|");
  }, [
    displayGraph,
    minSharedSeasons,
    selectedSeasonCodes,
    selectedFranchiseIds,
    activeEgoPlayerId,
    activePath,
  ]);

  const postToWorker = useCallback((msg: ForceWorkerInMessage) => {
    workerRef.current?.postMessage(msg);
  }, []);

  // 3. Mount generic Canvas2D ForceCanvasRenderer with PEL StyleResolver
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    const emptyGraph: TeammateGraphResponse = { franchises: [], nodes: [], edges: [] };
    const emptyAdj = buildPelTeammateAdjacency([], []);
    const renderer = new ForceCanvasRenderer<
      PelForceNodeMeta,
      PelForceEdgeMeta,
      PelForceInteraction
    >({
      canvas,
      styleResolver: createPelForceStyleResolver(emptyGraph, emptyAdj),
      initialInteraction: {
        focusedPlayerId: null,
        focusedFranchiseId: null,
        selectedEdgeId: null,
        cardHoveredEdgeId: null,
        activePath: null,
      },
      spriteCacheOptions: PEL_SPRITE_CACHE_OPTIONS,
      enableOptimization: true,
      enableOffscreenCache: true,
      callbacks: {
        onCameraChange: (state) => {
          const nextPercent = Math.round(state.zoom * 100);
          setZoomPercent((prev) => (prev === nextPercent ? prev : nextPercent));
        },
        onSelectNode: (node) => {
          setHoverNodeTip(null);
          setHoverEdgeTip(null);
          focusTeammatePlayer(node.id);
          focusPlayerNeighborhoodOnRenderer(node.id, true);
        },
        onHoverNode: (node, pos) => {
          setHoverNodeTip(node && pos ? { node: node.meta.player, pos } : null);
        },
        onSelectEdge: (edge) => {
          setHoverNodeTip(null);
          setHoverEdgeTip(null);
          selectTeammateEdge(edge.id);
          renderer.focusNodes([edge.source, edge.target], true);
        },
        onHoverEdge: (edge, pos) => {
          setHoverEdgeTip(edge && pos ? { edge: edge.meta.edge, pos } : null);
        },
        onSelectBackground: () => {
          setHoverNodeTip(null);
          setHoverEdgeTip(null);
          setHoveredCardEdgeId(null);
          clearTeammateFocus();
        },
        onDragNodeStart: (nodeIndex, worldPos) => {
          postToWorker({
            type: "pinNode",
            generation: workerGenerationRef.current,
            index: nodeIndex,
            x: worldPos.x,
            y: worldPos.y,
          });
        },
        onDragNodeMove: (nodeIndex, worldPos) => {
          postToWorker({
            type: "moveNode",
            generation: workerGenerationRef.current,
            index: nodeIndex,
            x: worldPos.x,
            y: worldPos.y,
          });
        },
        onDragNodeEnd: (nodeIndex) => {
          postToWorker({
            type: "unpinNode",
            generation: workerGenerationRef.current,
            index: nodeIndex,
          });
        },
      },
    });
    rendererRef.current = renderer;

    return () => {
      renderer.destroy();
      rendererRef.current = null;
    };
  }, [
    focusTeammatePlayer,
    focusPlayerNeighborhoodOnRenderer,
    selectTeammateEdge,
    clearTeammateFocus,
    postToWorker,
  ]);

  // 4. Feed displayGraph to renderer & run double-buffered zero-copy Force Worker
  useEffect(() => {
    if (!displayGraph || !displayAdjacency || !rendererRef.current) {
      return;
    }

    const renderer = rendererRef.current;
    const { data: genericGraph, prewarmAvatarUrls } = buildPelForceGraphData(displayGraph);
    renderer.setStyleResolver(createPelForceStyleResolver(displayGraph, displayAdjacency));
    renderer.setGraph(genericGraph, prewarmAvatarUrls);

    if (displayGraph.nodes.length === 0) {
      setIsSimulating(false);
      return;
    }

    const cached = getCachedPositions(layoutCacheKey);
    if (cached && cached.length === displayGraph.nodes.length * 2) {
      setIsSimulating(false);
      renderer.updatePositions(cached, true, true);
      return;
    }

    setIsSimulating(true);
    let disposed = false;
    let receivedFirstFrame = false;
    let fallbackExecuted = false;
    const nextGen = workerGenerationRef.current + 1;
    workerGenerationRef.current = nextGen;
    swapperRef.current.reset(nextGen);

    const workerNodes = displayGraph.nodes.map((n) => ({
      id: n.id,
      clusterId: n.primaryFranchiseId,
      degree: n.teammateCount,
      radius: computeDegreeNodeRadius(n.teammateCount, n.topBidCount > 0 ? 1.2 : 0),
      isCenterAnchor: n.id === FEATURED_CENTER_PLAYER_ID,
    }));
    const workerEdges = displayGraph.edges.map((e) => ({
      source: e.source,
      target: e.target,
      weight: e.sharedSeasonsCount,
    }));

    const runMainThreadFallback = () => {
      if (disposed || fallbackExecuted || !rendererRef.current) {
        return;
      }
      fallbackExecuted = true;
      const sim = new ForceSimulation(workerNodes, workerEdges);
      sim.tick(240);
      const positions = sim.exportPositions();
      setCachedPositions(layoutCacheKey, positions);
      setIsSimulating(false);
      rendererRef.current.updatePositions(positions, true, true);
    };

    let worker: Worker | null = null;
    try {
      worker = new Worker(new URL("../../workers/force-layout.worker.ts", import.meta.url), {
        type: "module",
      });
      workerRef.current = worker;
    } catch {
      runMainThreadFallback();
      return;
    }

    const watchdogId = window.setTimeout(() => {
      if (!receivedFirstFrame && !disposed) {
        worker?.terminate();
        if (workerRef.current === worker) {
          workerRef.current = null;
        }
        runMainThreadFallback();
      }
    }, 3500);

    worker.onerror = () => {
      window.clearTimeout(watchdogId);
      if (workerRef.current === worker) {
        workerRef.current = null;
      }
      runMainThreadFallback();
    };

    worker.onmessageerror = () => {
      window.clearTimeout(watchdogId);
      if (workerRef.current === worker) {
        workerRef.current = null;
      }
      runMainThreadFallback();
    };

    worker.onmessage = (event: MessageEvent<ForceWorkerOutMessage>) => {
      if (disposed) {
        return;
      }
      const msg = event.data;
      if (!msg || !rendererRef.current) {
        return;
      }

      const swap = swapperRef.current.acceptFrame(msg);
      if (!swap.accepted) {
        return;
      }

      const shouldAutoFit = !receivedFirstFrame;
      if (!receivedFirstFrame) {
        receivedFirstFrame = true;
        window.clearTimeout(watchdogId);
      }

      if (msg.settled) {
        setIsSimulating(false);
        setCachedPositions(layoutCacheKey, msg.positions);
      }

      rendererRef.current.updatePositions(msg.positions, shouldAutoFit, msg.settled);

      // Zero-copy ping-pong: immediately return previous front ArrayBuffer back to Worker
      if (swap.recycleMessage && worker) {
        worker.postMessage(swap.recycleMessage, swap.recycleTransfer);
      }
    };

    const { message: initMessage, transferables } = buildDoubleBufferedInitPayload({
      generation: nextGen,
      nodes: workerNodes,
      edges: workerEdges,
      prewarmTicks: 165,
      ticksPerBatch: 3,
    });
    worker.postMessage(initMessage, transferables);

    return () => {
      disposed = true;
      window.clearTimeout(watchdogId);
      if (worker) {
        try {
          worker.postMessage({ type: "terminate" } satisfies ForceWorkerInMessage);
        } catch {
          // Ignore if already closed
        }
        worker.terminate();
        if (workerRef.current === worker) {
          workerRef.current = null;
        }
      }
    };
  }, [displayGraph, displayAdjacency, layoutCacheKey]);

  // 5. Sync interaction state (player focus, edge selection, card neighbor hover, franchise, BFS path)
  useEffect(() => {
    setHoverNodeTip(null);
    setHoverEdgeTip(null);
    rendererRef.current?.setInteraction(
      {
        focusedPlayerId,
        focusedFranchiseId,
        selectedEdgeId,
        cardHoveredEdgeId: hoveredCardEdgeId,
        activePath,
      },
      false,
    );
  }, [focusedPlayerId, focusedFranchiseId, selectedEdgeId, hoveredCardEdgeId, activePath]);

  // 6. Smooth camera flight when BFS shortest path resolves
  useEffect(() => {
    if (activePath?.found && activePath.nodeIds.length > 0) {
      rendererRef.current?.focusNodes(activePath.nodeIds, true);
    }
  }, [activePath]);

  // 7. Respond to Cmd+K entity selection signals from parent shell (once per nonce, relaxing filters if hidden)
  useEffect(() => {
    if (!focusCommandSignal || !graph || !displayGraph) {
      return;
    }
    if (lastHandledCommandNonceRef.current === focusCommandSignal.nonce) {
      return;
    }
    if (focusCommandSignal.kind === "player") {
      const existsInFullGraph = graph.nodes.some((n) => n.id === focusCommandSignal.id);
      if (!existsInFullGraph) {
        lastHandledCommandNonceRef.current = focusCommandSignal.nonce;
        setMissingEntityNotice({ playerId: focusCommandSignal.id });
        return;
      }
      setMissingEntityNotice(null);
      const visibleNow = displayGraph.nodes.some((n) => n.id === focusCommandSignal.id);
      focusTeammatePlayer(focusCommandSignal.id);
      if (!visibleNow) {
        const hasRestrictiveFilters =
          minSharedSeasons > 1 ||
          selectedSeasonCodes.length > 0 ||
          selectedFranchiseIds.length > 0 ||
          egoMode;
        if (hasRestrictiveFilters) {
          resetTeammateFilters();
          setTeammateMinSharedSeasons(1);
          return;
        }
        lastHandledCommandNonceRef.current = focusCommandSignal.nonce;
        return;
      }
      lastHandledCommandNonceRef.current = focusCommandSignal.nonce;
      focusPlayerNeighborhoodOnRenderer(focusCommandSignal.id, true);
    } else {
      setMissingEntityNotice(null);
      lastHandledCommandNonceRef.current = focusCommandSignal.nonce;
      focusTeammateFranchise(focusCommandSignal.id);
      const clubPlayerIds = displayGraph.nodes
        .filter(
          (n) =>
            n.primaryFranchiseId === focusCommandSignal.id ||
            n.currentFranchiseId === focusCommandSignal.id,
        )
        .map((n) => n.id);
      if (clubPlayerIds.length > 0) {
        rendererRef.current?.focusNodes(clubPlayerIds, true);
      }
    }
  }, [
    focusCommandSignal,
    graph,
    displayGraph,
    minSharedSeasons,
    selectedSeasonCodes.length,
    selectedFranchiseIds.length,
    egoMode,
    focusTeammatePlayer,
    focusPlayerNeighborhoodOnRenderer,
    focusTeammateFranchise,
    resetTeammateFilters,
    setTeammateMinSharedSeasons,
  ]);

  // 8. Auto-dismiss missing-entity toast after 6s
  useEffect(() => {
    if (!missingEntityNotice) {
      return;
    }
    const timer = window.setTimeout(() => {
      setMissingEntityNotice(null);
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [missingEntityNotice]);

  // 9. Desktop keyboard shortcuts for teammate canvas (R reset view, +/- zoom)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || isCommandOpen) {
        return;
      }
      const target = event.target as HTMLElement | null;
      const isEditable =
        target !== null &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (isEditable) {
        return;
      }
      if (event.key === "r" || event.key === "R") {
        event.preventDefault();
        rendererRef.current?.fitAll(true);
      } else if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        rendererRef.current?.zoomBy(1.22);
      } else if (event.key === "-" || event.key === "_") {
        event.preventDefault();
        rendererRef.current?.zoomBy(0.82);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isCommandOpen]);

  const handleFocusPlayerAndFly = useCallback(
    (playerId: string) => {
      setHoveredCardEdgeId(null);
      focusTeammatePlayer(playerId);
      const visibleNow = displayGraph?.nodes.some((n) => n.id === playerId) ?? false;
      if (!visibleNow) {
        setTeammateMinSharedSeasons(1);
        return;
      }
      focusPlayerNeighborhoodOnRenderer(playerId, true);
    },
    [
      focusTeammatePlayer,
      focusPlayerNeighborhoodOnRenderer,
      displayGraph,
      setTeammateMinSharedSeasons,
    ],
  );

  const handleFocusFranchiseAndFly = useCallback(
    (franchiseId: string) => {
      if (!displayGraph) return;
      focusTeammateFranchise(franchiseId);
      const ids = displayGraph.nodes
        .filter((n) => n.primaryFranchiseId === franchiseId || n.currentFranchiseId === franchiseId)
        .map((n) => n.id);
      if (ids.length > 0) {
        rendererRef.current?.focusNodes(ids, true);
      }
    },
    [displayGraph, focusTeammateFranchise],
  );

  const handleSelectEdgeAndFly = useCallback(
    (edge: TeammateGraphEdge) => {
      selectTeammateEdge(edge.id);
      rendererRef.current?.focusNodes([edge.source, edge.target], true);
    },
    [selectTeammateEdge],
  );

  // Derived data for Detail Card & Path Probe
  const fullNodeById = fullAdjacency?.nodeById ?? new Map<string, TeammateGraphNode>();
  const focusedPlayer = focusedPlayerId ? (fullNodeById.get(focusedPlayerId) ?? null) : null;
  const focusedPlayerNeighbors = useMemo(() => {
    if (!focusedPlayerId) return [];
    const activeAdj = displayAdjacency ?? fullAdjacency;
    const fromDisplay = activeAdj?.adjacency.get(focusedPlayerId);
    if (fromDisplay && fromDisplay.length > 0) {
      return fromDisplay;
    }
    return fullAdjacency?.adjacency.get(focusedPlayerId) ?? [];
  }, [focusedPlayerId, displayAdjacency, fullAdjacency]);

  const selectedEdge =
    selectedEdgeId && fullAdjacency ? (fullAdjacency.edgeById.get(selectedEdgeId) ?? null) : null;
  const focusedFranchise = focusedFranchiseId
    ? (franchiseById.get(focusedFranchiseId) ?? null)
    : null;
  const focusedFranchisePlayerCount = useMemo(() => {
    if (!focusedFranchiseId || !displayGraph) return 0;
    let count = 0;
    for (const n of displayGraph.nodes) {
      if (
        n.primaryFranchiseId === focusedFranchiseId ||
        n.currentFranchiseId === focusedFranchiseId
      ) {
        count += 1;
      }
    }
    return count;
  }, [focusedFranchiseId, displayGraph]);

  const isEmptyFiltered =
    !loading && !errorMessage && displayGraph !== null && displayGraph.nodes.length === 0;

  return (
    <>
      {/* Layer 1: Full-Viewport Canvas2D Force-Directed Teammate Graph */}
      <canvas
        ref={canvasRef}
        aria-label="PEL 队友关系图谱画布"
        className="block h-full w-full touch-none"
      />

      {/* Layer 2: Top-Left Collapsible & Draggable Six-Degree Teammate Path Probe */}
      {graph && (
        <TeammatePathProbe
          nodes={graph.nodes}
          nodeById={fullNodeById}
          franchiseById={franchiseById}
          sourcePlayerId={pathSourcePlayerId}
          targetPlayerId={pathTargetPlayerId}
          activePath={activePath}
          onSelectSource={setPathSourcePlayer}
          onSelectTarget={setPathTargetPlayer}
          onSwap={swapPathPlayers}
          onClearPath={clearPath}
          onFocusNode={handleFocusPlayerAndFly}
          onSelectEdge={handleSelectEdgeAndFly}
          onFocusFranchise={handleFocusFranchiseAndFly}
        />
      )}

      {/* Layer 3: Draggable On-Demand 45° Chamfer Detail Card */}
      <TeammateDetailCard
        focusedPlayer={focusedPlayer}
        focusedPlayerNeighbors={focusedPlayerNeighbors}
        selectedEdge={selectedEdge}
        focusedFranchise={focusedFranchise}
        focusedFranchisePlayerCount={focusedFranchisePlayerCount}
        egoMode={egoMode}
        onToggleEgoMode={() => setTeammateEgoMode(!egoMode)}
        onHoverNeighborEdge={setHoveredCardEdgeId}
        nodeById={fullNodeById}
        franchiseById={franchiseById}
        onFocusPlayer={handleFocusPlayerAndFly}
        onSetPathSource={(id) => setPathSourcePlayer(id)}
        onSetPathTarget={(id) => setPathTargetPlayer(id)}
        onSwitchToTimelineFocusPlayer={onSwitchToTimelineFocusPlayer}
        onClearFocus={() => {
          setHoveredCardEdgeId(null);
          clearTeammateFocus();
        }}
      />

      {/* Empty Filter State */}
      {isEmptyFiltered && (
        <div className="pointer-events-auto absolute inset-0 z-10 flex items-center justify-center">
          <div className="flex flex-col items-center gap-3 border border-border-strong bg-surface-elevated px-6 py-5 text-center shadow-sm">
            <div className="text-sm font-bold text-ink">当前筛选条件下暂无共事关系</div>
            <p className="max-w-xs text-xs text-ink-muted">
              可尝试降低最低共事赛季要求（如切换至「全部」），或清空当前赛季 / 俱乐部筛选。
            </p>
            <div className="flex items-center gap-2 pt-1">
              {minSharedSeasons > 1 && (
                <button
                  type="button"
                  onClick={() => setTeammateMinSharedSeasons(1)}
                  className="cursor-pointer border border-border-default bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:border-border-strong"
                >
                  显示全部共事（含 1 季）
                </button>
              )}
              <button
                type="button"
                onClick={resetTeammateFilters}
                className="cursor-pointer bg-ink px-3 py-1.5 text-xs font-semibold text-surface hover:opacity-90"
              >
                重置筛选
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Lightweight Hover Tooltip */}
      {hoverNodeTip && (
        <div
          role="tooltip"
          className="pointer-events-none fixed z-30 border border-border-strong bg-surface-elevated/95 px-2.5 py-1.5 text-xs shadow-sm"
          style={{
            left: Math.min(hoverNodeTip.pos.x + 14, window.innerWidth - 220),
            top: Math.max(12, hoverNodeTip.pos.y - 36),
          }}
        >
          <div className="flex items-center gap-1.5 font-semibold text-ink">
            <PlayerAvatar
              src={hoverNodeTip.node.avatarUrl}
              handle={hoverNodeTip.node.handle}
              ringColor={
                hoverNodeTip.node.primaryFranchiseId
                  ? (franchiseById.get(hoverNodeTip.node.primaryFranchiseId)?.brandColor ??
                    undefined)
                  : undefined
              }
              size={20}
            />
            <span>{hoverNodeTip.node.handle}</span>
            {hoverNodeTip.node.realNameZh && (
              <span className="text-[10px] font-normal text-ink-muted">
                {hoverNodeTip.node.realNameZh}
              </span>
            )}
          </div>
          <div className="font-mono text-[10px] text-ink-secondary">
            {hoverNodeTip.node.teammateCount} 位队友 · {hoverNodeTip.node.seasonCount} 赛季 ·
            点击聚焦队友圈
          </div>
        </div>
      )}

      {!hoverNodeTip && hoverEdgeTip && (
        <div
          role="tooltip"
          className="pointer-events-none fixed z-30 border border-border-strong bg-surface-elevated/95 px-2.5 py-1.5 text-xs shadow-sm"
          style={{
            left: Math.min(hoverEdgeTip.pos.x + 14, window.innerWidth - 240),
            top: Math.max(12, hoverEdgeTip.pos.y - 36),
          }}
        >
          <div className="font-semibold text-ink">
            {fullNodeById.get(hoverEdgeTip.edge.source)?.handle ?? hoverEdgeTip.edge.source} ↔{" "}
            {fullNodeById.get(hoverEdgeTip.edge.target)?.handle ?? hoverEdgeTip.edge.target}
          </div>
          <div className="font-mono text-[10px] text-ink-secondary">
            {formatCoStintEdgeBadge(hoverEdgeTip.edge)} · 点击查看共事清单
          </div>
        </div>
      )}

      {/* Notice banner when Cmd+K picks a staff/non-roster member absent from teammate graph */}
      {missingEntityNotice && (
        <div
          role="status"
          className="pointer-events-auto absolute top-14 left-1/2 z-30 flex -translate-x-1/2 items-center gap-3 border border-border-strong bg-surface-elevated px-3.5 py-2 text-xs text-ink shadow-md"
        >
          <span>该成员暂无 PEL 选手大名单共事记录，未出现在队友关系图谱中。</span>
          <button
            type="button"
            onClick={() => {
              const targetId = missingEntityNotice.playerId;
              setMissingEntityNotice(null);
              onSwitchToTimelineFocusPlayer(targetId);
            }}
            className="shrink-0 cursor-pointer bg-ink px-2 py-1 font-mono text-[11px] font-semibold text-surface hover:opacity-90"
          >
            去转会图谱查看 →
          </button>
          <button
            type="button"
            onClick={() => setMissingEntityNotice(null)}
            aria-label="关闭提示"
            className="shrink-0 cursor-pointer font-mono text-ink-muted hover:text-ink"
          >
            ×
          </button>
        </div>
      )}

      {/* Layer 4: Bottom-Left Clean Human-Readable Summary, Minimal Legend & Zoom Capsule */}
      <div className="pointer-events-auto absolute bottom-4 left-4 z-20 flex flex-col items-start gap-1.5">
        <div className="border border-border-subtle bg-surface/85 px-2.5 py-1 font-mono text-[10px] text-ink-muted">
          线粗 = 共事季数 · 环色 = 主属俱乐部 · 拖拽节点微调 · 双击空白 / R 复位
        </div>
        {displayGraph && (
          <div className="flex items-center gap-2 border border-border-subtle bg-surface/90 px-2.5 py-1 font-mono text-[11px] text-ink-secondary tabular-nums">
            <span>
              {displayGraph.nodes.length} 名选手 · {displayGraph.edges.length} 条共事关系
            </span>
            {egoMode && focusedPlayer && (
              <>
                <span className="text-border-default">|</span>
                <span className="font-semibold text-ink">{focusedPlayer.handle} 队友圈</span>
              </>
            )}
            {isSimulating && (
              <>
                <span className="text-border-default">|</span>
                <span className="text-ink-muted">微调排布中...</span>
              </>
            )}
          </div>
        )}

        <div className="flex items-center border border-border-default bg-surface-elevated/95 font-mono text-xs shadow-xs backdrop-blur-xs">
          <button
            type="button"
            onClick={() => rendererRef.current?.zoomBy(0.82)}
            aria-label="缩小图谱"
            className="cursor-pointer px-2.5 py-1.5 text-ink-secondary hover:bg-surface-muted hover:text-ink"
          >
            −
          </button>
          <span className="min-w-[52px] border-x border-border-subtle px-2 py-1.5 text-center font-semibold text-ink tabular-nums">
            {zoomPercent}%
          </span>
          <button
            type="button"
            onClick={() => rendererRef.current?.zoomBy(1.22)}
            aria-label="放大图谱"
            className="cursor-pointer px-2.5 py-1.5 text-ink-secondary hover:bg-surface-muted hover:text-ink"
          >
            +
          </button>
          <button
            type="button"
            onClick={() => rendererRef.current?.fitAll(true)}
            aria-label="全景适配"
            className="cursor-pointer border-l border-border-subtle px-2.5 py-1.5 font-semibold text-ink-secondary hover:bg-surface-muted hover:text-ink"
          >
            适配
          </button>
        </div>
      </div>

      {/* Loading / Error State Overlay */}
      {loading && (
        <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center bg-canvas/75">
          <div className="border border-border-default bg-surface-elevated px-5 py-3 font-mono text-xs font-medium text-ink">
            正在构建 PEL 选手共事关系星图...
          </div>
        </div>
      )}

      {!loading && errorMessage && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-canvas/85 p-6">
          <div className="max-w-md border border-border-strong bg-surface-elevated p-5">
            <div className="font-mono text-[11px] font-bold tracking-wider text-accent-danger uppercase">
              TEAMMATE GRAPH FETCH FAILED
            </div>
            <p className="mt-2 text-sm text-ink">{errorMessage}</p>
            <p className="mt-1 font-mono text-xs text-ink-muted">
              Endpoint: /api/backend/api/graph/teammates
            </p>
          </div>
        </div>
      )}
    </>
  );
}
