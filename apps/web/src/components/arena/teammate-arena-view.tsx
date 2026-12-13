"use client";

import {
  buildTeammateAdjacency,
  type CameraState,
  findShortestTeammatePath,
  formatCoStintEdgeBadge,
  type Point2D,
  TeammateCanvasRenderer,
  type TeammateFrameMetrics,
} from "@pel/graph-engine";
import type {
  FranchiseSummary,
  TeammateGraphEdge,
  TeammateGraphNode,
  TeammateGraphResponse,
} from "@pel/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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

export function TeammateArenaView({
  graph,
  loading,
  errorMessage,
  focusCommandSignal,
  onSwitchToTimelineFocusPlayer,
}: TeammateArenaViewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<TeammateCanvasRenderer | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const userInteractedRef = useRef(false);
  const hasAutoFitSettledRef = useRef(false);

  const [cameraState, setCameraState] = useState<CameraState>({ x: 0, y: 0, zoom: 1 });
  const [simStatus, setSimStatus] = useState<"INIT" | "SIMULATING" | "SETTLED">("INIT");
  const [simTick, setSimTick] = useState(0);
  const [frameMetrics, setFrameMetrics] = useState<TeammateFrameMetrics | null>(null);
  const [hoverNodeTip, setHoverNodeTip] = useState<HoverNodeTip | null>(null);
  const [hoverEdgeTip, setHoverEdgeTip] = useState<HoverEdgeTip | null>(null);

  const focusedPlayerId = useCanvasStore((s) => s.teammateFocusedPlayerId);
  const focusedFranchiseId = useCanvasStore((s) => s.teammateFocusedFranchiseId);
  const selectedEdgeId = useCanvasStore((s) => s.teammateSelectedEdgeId);
  const pathSourcePlayerId = useCanvasStore((s) => s.pathSourcePlayerId);
  const pathTargetPlayerId = useCanvasStore((s) => s.pathTargetPlayerId);

  const focusTeammatePlayer = useCanvasStore((s) => s.focusTeammatePlayer);
  const focusTeammateFranchise = useCanvasStore((s) => s.focusTeammateFranchise);
  const selectTeammateEdge = useCanvasStore((s) => s.selectTeammateEdge);
  const setPathSourcePlayer = useCanvasStore((s) => s.setPathSourcePlayer);
  const setPathTargetPlayer = useCanvasStore((s) => s.setPathTargetPlayer);
  const swapPathPlayers = useCanvasStore((s) => s.swapPathPlayers);
  const clearPath = useCanvasStore((s) => s.clearPath);
  const clearTeammateFocus = useCanvasStore((s) => s.clearTeammateFocus);

  // Build deterministic adjacency & fast lookup maps
  const adjacency = useMemo(() => {
    if (!graph) return null;
    return buildTeammateAdjacency(graph.nodes, graph.edges);
  }, [graph]);

  const franchiseById = useMemo(() => {
    const map = new Map<string, FranchiseSummary>();
    if (!graph) return map;
    for (const f of graph.franchises) {
      map.set(f.id, f);
    }
    return map;
  }, [graph]);

  // Compute BFS six-degree shortest path in real time
  const activePath = useMemo(() => {
    if (!adjacency || !pathSourcePlayerId || !pathTargetPlayerId) {
      return null;
    }
    return findShortestTeammatePath(adjacency, pathSourcePlayerId, pathTargetPlayerId);
  }, [adjacency, pathSourcePlayerId, pathTargetPlayerId]);

  const postToWorker = useCallback((msg: ForceWorkerInMessage) => {
    workerRef.current?.postMessage(msg);
  }, []);

  // 1. Mount Canvas2D TeammateCanvasRenderer
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    const renderer = new TeammateCanvasRenderer({
      canvas,
      onCameraChange: (state) => {
        setCameraState(state);
      },
      onSelectNode: (node) => {
        userInteractedRef.current = true;
        focusTeammatePlayer(node.id);
      },
      onHoverNode: (node, pos) => {
        setHoverNodeTip(node && pos ? { node, pos } : null);
      },
      onSelectEdge: (edge) => {
        userInteractedRef.current = true;
        selectTeammateEdge(edge.id);
      },
      onHoverEdge: (edge, pos) => {
        setHoverEdgeTip(edge && pos ? { edge, pos } : null);
      },
      onSelectBackground: () => {
        clearTeammateFocus();
      },
      onDragNodeStart: (nodeIndex, worldPos) => {
        userInteractedRef.current = true;
        setSimStatus("SIMULATING");
        postToWorker({ type: "pinNode", index: nodeIndex, x: worldPos.x, y: worldPos.y });
      },
      onDragNodeMove: (nodeIndex, worldPos) => {
        postToWorker({ type: "moveNode", index: nodeIndex, x: worldPos.x, y: worldPos.y });
      },
      onDragNodeEnd: (nodeIndex) => {
        postToWorker({ type: "unpinNode", index: nodeIndex });
      },
      onFrameMetrics: (metrics) => {
        setFrameMetrics(metrics);
      },
    });
    rendererRef.current = renderer;

    return () => {
      renderer.destroy();
      rendererRef.current = null;
    };
  }, [focusTeammatePlayer, selectTeammateEdge, clearTeammateFocus, postToWorker]);

  // 2. Initialize Web Worker & feed graph to renderer when graph loads
  useEffect(() => {
    if (!graph || !rendererRef.current) {
      return;
    }

    const renderer = rendererRef.current;
    renderer.setGraph(graph);
    userInteractedRef.current = false;
    hasAutoFitSettledRef.current = false;
    setSimStatus("SIMULATING");
    setSimTick(0);

    const worker = new Worker(new URL("../../workers/force-layout.worker.ts", import.meta.url), {
      type: "module",
    });
    workerRef.current = worker;

    let receivedFirstFrame = false;

    worker.onmessage = (event: MessageEvent<ForceWorkerOutMessage>) => {
      const msg = event.data;
      if (!msg || !rendererRef.current) {
        return;
      }

      const shouldAutoFit =
        !receivedFirstFrame ||
        (msg.settled && !userInteractedRef.current && !hasAutoFitSettledRef.current);

      if (!receivedFirstFrame) {
        receivedFirstFrame = true;
      }

      setSimTick(msg.tick);
      if (msg.settled) {
        setSimStatus("SETTLED");
        if (shouldAutoFit) {
          hasAutoFitSettledRef.current = true;
        }
      } else {
        setSimStatus("SIMULATING");
      }

      rendererRef.current.updatePositions(msg.positions, shouldAutoFit);
    };

    const initMessage: ForceWorkerInMessage = {
      type: "init",
      nodes: graph.nodes.map((n) => ({
        id: n.id,
        primaryFranchiseId: n.primaryFranchiseId,
        teammateCount: n.teammateCount,
        topBidCount: n.topBidCount,
      })),
      edges: graph.edges.map((e) => ({
        source: e.source,
        target: e.target,
        sharedSeasonsCount: e.sharedSeasonsCount,
      })),
    };
    worker.postMessage(initMessage);

    return () => {
      try {
        worker.postMessage({ type: "terminate" } satisfies ForceWorkerInMessage);
      } catch {
        // Ignore if already closed
      }
      worker.terminate();
      if (workerRef.current === worker) {
        workerRef.current = null;
      }
    };
  }, [graph]);

  // 3. Sync highlight state (player focus, edge selection, franchise highlight, active BFS path)
  useEffect(() => {
    rendererRef.current?.setHighlight({
      focusedPlayerId,
      focusedFranchiseId,
      selectedEdgeId,
      activePath,
    });
  }, [focusedPlayerId, focusedFranchiseId, selectedEdgeId, activePath]);

  // 4. Smooth camera flight when BFS shortest path resolves
  useEffect(() => {
    if (activePath?.found && activePath.nodeIds.length > 0) {
      userInteractedRef.current = true;
      rendererRef.current?.focusNodes(activePath.nodeIds, true);
    }
  }, [activePath]);

  // 5. Respond to Cmd+K entity selection signals from parent shell
  useEffect(() => {
    if (!focusCommandSignal || !graph) {
      return;
    }
    userInteractedRef.current = true;
    if (focusCommandSignal.kind === "player") {
      focusTeammatePlayer(focusCommandSignal.id);
      rendererRef.current?.focusPlayer(focusCommandSignal.id, true);
    } else {
      focusTeammateFranchise(focusCommandSignal.id);
      const clubPlayerIds = graph.nodes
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
  }, [focusCommandSignal, graph, focusTeammatePlayer, focusTeammateFranchise]);

  const handleFocusPlayerAndFly = useCallback(
    (playerId: string) => {
      userInteractedRef.current = true;
      focusTeammatePlayer(playerId);
      rendererRef.current?.focusPlayer(playerId, true);
    },
    [focusTeammatePlayer],
  );

  const handleFocusFranchiseAndFly = useCallback(
    (franchiseId: string) => {
      if (!graph) return;
      userInteractedRef.current = true;
      focusTeammateFranchise(franchiseId);
      const ids = graph.nodes
        .filter((n) => n.primaryFranchiseId === franchiseId || n.currentFranchiseId === franchiseId)
        .map((n) => n.id);
      if (ids.length > 0) {
        rendererRef.current?.focusNodes(ids, true);
      }
    },
    [graph, focusTeammateFranchise],
  );

  const handleSelectEdgeAndFly = useCallback(
    (edge: TeammateGraphEdge) => {
      userInteractedRef.current = true;
      selectTeammateEdge(edge.id);
      rendererRef.current?.focusNodes([edge.source, edge.target], true);
    },
    [selectTeammateEdge],
  );

  const handleReheat = useCallback(() => {
    setSimStatus("SIMULATING");
    postToWorker({ type: "reheat", alpha: 0.6 });
  }, [postToWorker]);

  // Derived data for Detail Card
  const nodeById = adjacency?.nodeById ?? new Map<string, TeammateGraphNode>();
  const focusedPlayer = focusedPlayerId ? (nodeById.get(focusedPlayerId) ?? null) : null;
  const focusedPlayerNeighbors = useMemo(() => {
    if (!focusedPlayerId || !adjacency) return [];
    return adjacency.adjacency.get(focusedPlayerId) ?? [];
  }, [focusedPlayerId, adjacency]);

  const selectedEdge =
    selectedEdgeId && adjacency ? (adjacency.edgeById.get(selectedEdgeId) ?? null) : null;
  const focusedFranchise = focusedFranchiseId
    ? (franchiseById.get(focusedFranchiseId) ?? null)
    : null;
  const focusedFranchisePlayerCount = useMemo(() => {
    if (!focusedFranchiseId || !graph) return 0;
    let count = 0;
    for (const n of graph.nodes) {
      if (
        n.primaryFranchiseId === focusedFranchiseId ||
        n.currentFranchiseId === focusedFranchiseId
      ) {
        count += 1;
      }
    }
    return count;
  }, [focusedFranchiseId, graph]);

  const zoomPercent = Math.round(cameraState.zoom * 100);

  return (
    <>
      {/* Layer 1: Full-Viewport Canvas2D Force-Directed Teammate Graph */}
      <canvas
        ref={canvasRef}
        aria-label="PEL 队友关系图谱画布"
        className="block h-full w-full touch-none"
      />

      {/* Layer 2: Top-Left Six-Degree Teammate Path Probe (Chamfer surface #2 in Teammate view) */}
      {graph && (
        <TeammatePathProbe
          nodes={graph.nodes}
          nodeById={nodeById}
          franchiseById={franchiseById}
          sourcePlayerId={pathSourcePlayerId}
          targetPlayerId={pathTargetPlayerId}
          activePath={activePath}
          onSelectSource={(id) => {
            userInteractedRef.current = true;
            setPathSourcePlayer(id);
          }}
          onSelectTarget={(id) => {
            userInteractedRef.current = true;
            setPathTargetPlayer(id);
          }}
          onSwap={swapPathPlayers}
          onClearPath={clearPath}
          onFocusNode={handleFocusPlayerAndFly}
          onSelectEdge={handleSelectEdgeAndFly}
          onFocusFranchise={handleFocusFranchiseAndFly}
        />
      )}

      {/* Layer 3: Top-Right On-Demand 45° Chamfer Detail Card (Chamfer surface #3) */}
      <TeammateDetailCard
        focusedPlayer={focusedPlayer}
        focusedPlayerNeighbors={focusedPlayerNeighbors}
        selectedEdge={selectedEdge}
        focusedFranchise={focusedFranchise}
        focusedFranchisePlayerCount={focusedFranchisePlayerCount}
        nodeById={nodeById}
        franchiseById={franchiseById}
        onFocusPlayer={handleFocusPlayerAndFly}
        onSetPathSource={(id) => setPathSourcePlayer(id)}
        onSetPathTarget={(id) => setPathTargetPlayer(id)}
        onSwitchToTimelineFocusPlayer={onSwitchToTimelineFocusPlayer}
        onClearFocus={clearTeammateFocus}
      />

      {/* Lightweight Hover Tooltip */}
      {hoverNodeTip && (
        <div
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
            拖拽可牵引
          </div>
        </div>
      )}

      {!hoverNodeTip && hoverEdgeTip && (
        <div
          className="pointer-events-none fixed z-30 border border-border-strong bg-surface-elevated/95 px-2.5 py-1.5 text-xs shadow-sm"
          style={{
            left: Math.min(hoverEdgeTip.pos.x + 14, window.innerWidth - 240),
            top: Math.max(12, hoverEdgeTip.pos.y - 36),
          }}
        >
          <div className="font-semibold text-ink">
            {nodeById.get(hoverEdgeTip.edge.source)?.handle ?? hoverEdgeTip.edge.source} ↔{" "}
            {nodeById.get(hoverEdgeTip.edge.target)?.handle ?? hoverEdgeTip.edge.target}
          </div>
          <div className="font-mono text-[10px] text-ink-secondary">
            {formatCoStintEdgeBadge(hoverEdgeTip.edge)} · 点击查看共事清单
          </div>
        </div>
      )}

      {/* Layer 4: Bottom-Left Unified Zoom Capsule & Worker Telemetry */}
      <div className="pointer-events-auto absolute bottom-4 left-4 z-20 flex flex-col items-start gap-1.5">
        {graph && (
          <div className="hidden items-center gap-2 border border-border-subtle bg-surface/90 px-2.5 py-1 font-mono text-[10px] text-ink-muted tabular-nums lg:flex">
            <span>
              {graph.nodes.length} NODES · {graph.edges.length} EDGES
            </span>
            <span className="text-border-default">|</span>
            <span
              className={`inline-flex items-center gap-1 font-bold ${
                simStatus === "SETTLED" ? "text-ink" : "text-accent-marquee"
              }`}
            >
              <span
                className={`inline-block h-1.5 w-1.5 rounded-full ${
                  simStatus === "SETTLED" ? "bg-ink" : "bg-accent-marquee"
                }`}
              />
              {simStatus}
              {simTick > 0 ? ` (#${simTick})` : ""}
            </span>
            {frameMetrics && (
              <>
                <span className="text-border-default">|</span>
                <span>{frameMetrics.frameTimeMs.toFixed(1)}ms</span>
              </>
            )}
          </div>
        )}

        <div className="flex items-center border border-border-default bg-surface-elevated/95 font-mono text-xs shadow-xs backdrop-blur-xs">
          <button
            type="button"
            onClick={() => {
              userInteractedRef.current = true;
              rendererRef.current?.zoomBy(0.82);
            }}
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
            onClick={() => {
              userInteractedRef.current = true;
              rendererRef.current?.zoomBy(1.22);
            }}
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
            Fit
          </button>
          <button
            type="button"
            onClick={handleReheat}
            aria-label="重热物理布局"
            title="重新触发力导向模拟"
            className="cursor-pointer border-l border-border-subtle px-2.5 py-1.5 text-ink-secondary hover:bg-surface-muted hover:text-ink"
          >
            Reheat
          </button>
        </div>
      </div>

      {/* Loading / Error State Overlay */}
      {loading && (
        <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center bg-canvas/75">
          <div className="border border-border-default bg-surface-elevated px-5 py-3 font-mono text-xs font-medium text-ink">
            正在构建 PEL 选手共事关系网络与力导向引擎...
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
