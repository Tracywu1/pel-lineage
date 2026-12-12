"use client";

import {
  buildTimelineLayout,
  type CameraState,
  type FrameMetrics,
  type Point2D,
  TimelineCanvasRenderer,
  type TimelineTransferEdgeLayout,
} from "@pel/graph-engine";
import {
  type GraphFranchise,
  type GraphPlayer,
  type GraphTransfer,
  PEL_TOKENS,
  type TransferGraphResponse,
  TransferGraphResponseSchema,
} from "@pel/shared";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useCanvasStore } from "@/stores/canvas-store";
import { ArenaMinimap } from "./arena-minimap";
import { EntityCommandBar } from "./entity-command-bar";
import { FocusDetailCard } from "./focus-detail-card";
import { TeamSwimlaneRail } from "./team-swimlane-rail";
import { TransferHoverTooltip } from "./transfer-hover-tooltip";

interface HoverState {
  edge: TimelineTransferEdgeLayout | null;
  screenPos: Point2D | null;
}

export function TransferArenaClient() {
  const searchParams = useSearchParams();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<TimelineCanvasRenderer | null>(null);
  const initialFocusAppliedRef = useRef(false);
  const pendingFocusRef = useRef<{ kind: "player" | "franchise"; id: string } | null>(null);

  const [graph, setGraph] = useState<TransferGraphResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [frameMetrics, setFrameMetrics] = useState<FrameMetrics | null>(null);
  const [hoverState, setHoverState] = useState<HoverState>({ edge: null, screenPos: null });
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number }>({
    width: 1280,
    height: 720,
  });

  const focusedPlayerId = useCanvasStore((s) => s.focusedPlayerId);
  const focusedFranchiseId = useCanvasStore((s) => s.focusedFranchiseId);
  const selectedTransferId = useCanvasStore((s) => s.selectedTransferId);
  const camera = useCanvasStore((s) => s.camera);
  const filterOnlyTopBid = useCanvasStore((s) => s.filterOnlyTopBid);
  const showStaffTransfers = useCanvasStore((s) => s.showStaffTransfers);
  const optimizeLaneOrder = useCanvasStore((s) => s.optimizeLaneOrder);
  const minimapCollapsed = useCanvasStore((s) => s.minimapCollapsed);
  const isCommandOpen = useCanvasStore((s) => s.isCommandOpen);

  const focusPlayer = useCanvasStore((s) => s.focusPlayer);
  const focusFranchise = useCanvasStore((s) => s.focusFranchise);
  const selectTransfer = useCanvasStore((s) => s.selectTransfer);
  const clearFocus = useCanvasStore((s) => s.clearFocus);
  const setCamera = useCanvasStore((s) => s.setCamera);
  const setFilterOnlyTopBid = useCanvasStore((s) => s.setFilterOnlyTopBid);
  const setShowStaffTransfers = useCanvasStore((s) => s.setShowStaffTransfers);
  const setOptimizeLaneOrder = useCanvasStore((s) => s.setOptimizeLaneOrder);
  const setMinimapCollapsed = useCanvasStore((s) => s.setMinimapCollapsed);
  const setCommandOpen = useCanvasStore((s) => s.setCommandOpen);

  // 1. Fetch real PEL transfer graph from Hono API via Next.js rewrite
  useEffect(() => {
    const controller = new AbortController();
    async function loadGraph() {
      setLoading(true);
      setErrorMessage(null);
      try {
        const res = await fetch("/api/backend/api/graph/transfers", {
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(`API 响应异常 (HTTP ${res.status})`);
        }
        const raw: unknown = await res.json();
        const parsed = TransferGraphResponseSchema.parse(raw);
        setGraph(parsed);
      } catch (err) {
        if ((err as { name?: string }).name === "AbortError") {
          return;
        }
        setErrorMessage(
          err instanceof Error ? err.message : "加载转会谱系数据失败，请确认 Hono API 服务已启动",
        );
      } finally {
        setLoading(false);
      }
    }
    void loadGraph();
    return () => controller.abort();
  }, []);

  // 2. Build deterministic spatiotemporal layout (with Barycenter reordering & same-window spreading)
  const layout = useMemo(() => {
    if (!graph) {
      return null;
    }
    return buildTimelineLayout(graph, {
      filterOnlyTopBid,
      showStaffTransfers,
      optimizeLaneOrder,
      minYear: 2021,
    });
  }, [graph, filterOnlyTopBid, showStaffTransfers, optimizeLaneOrder]);

  // 3. Fast lookup maps
  const franchiseById = useMemo(() => {
    const map = new Map<string, GraphFranchise>();
    if (!graph) {
      return map;
    }
    for (const f of graph.franchises) {
      map.set(f.id, f);
    }
    return map;
  }, [graph]);

  const playerById = useMemo(() => {
    const map = new Map<string, GraphPlayer>();
    if (!graph) {
      return map;
    }
    for (const p of graph.players) {
      map.set(p.id, p);
    }
    return map;
  }, [graph]);

  const transferById = useMemo(() => {
    const map = new Map<number, GraphTransfer>();
    if (!graph) {
      return map;
    }
    for (const tr of graph.transfers) {
      map.set(tr.id, tr);
    }
    return map;
  }, [graph]);

  // 4. Mount Canvas2D TimelineCanvasRenderer once canvas element exists
  const handleSelectTransferFromCanvas = useCallback(
    (edge: TimelineTransferEdgeLayout) => {
      selectTransfer(edge.transfer.id, edge.transfer.playerId);
    },
    [selectTransfer],
  );

  const handleHoverTransferFromCanvas = useCallback(
    (edge: TimelineTransferEdgeLayout | null, screenPos: Point2D | null) => {
      setHoverState((prev) => {
        if (!edge && !prev.edge) {
          return prev;
        }
        return { edge, screenPos };
      });
    },
    [],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    const renderer = new TimelineCanvasRenderer({
      canvas,
      enableOptimization: true,
      onCameraChange: (nextCam) => {
        setCamera(nextCam);
      },
      onSelectTransfer: handleSelectTransferFromCanvas,
      onHoverTransfer: handleHoverTransferFromCanvas,
      onSelectBackground: () => {
        clearFocus();
      },
      onFrameMetrics: (metrics) => {
        setFrameMetrics(metrics);
      },
    });
    rendererRef.current = renderer;

    const syncViewport = () => {
      const size = renderer.getViewportSize();
      setViewportSize((prev) =>
        prev.width === size.width && prev.height === size.height ? prev : size,
      );
    };
    syncViewport();

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(syncViewport);
      observer.observe(canvas);
    }

    return () => {
      observer?.disconnect();
      renderer.destroy();
      rendererRef.current = null;
    };
  }, [setCamera, handleSelectTransferFromCanvas, handleHoverTransferFromCanvas, clearFocus]);

  // 5. Push layout updates to renderer & handle initial fit or pending focus
  const hasFittedOnceRef = useRef(false);
  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer || !layout) {
      return;
    }

    const shouldAutoFit = !hasFittedOnceRef.current;
    renderer.setLayout(layout, shouldAutoFit);
    if (shouldAutoFit) {
      hasFittedOnceRef.current = true;
    }

    if (pendingFocusRef.current) {
      const target = pendingFocusRef.current;
      pendingFocusRef.current = null;
      if (target.kind === "player") {
        renderer.focusPlayer(target.id, true);
      } else {
        renderer.focusFranchise(target.id, true);
      }
    }
  }, [layout]);

  // 6. Sync highlight state to Canvas2D renderer
  useEffect(() => {
    rendererRef.current?.setHighlight({
      focusedPlayerId,
      focusedFranchiseId,
      selectedTransferId,
    });
  }, [focusedPlayerId, focusedFranchiseId, selectedTransferId]);

  // 7. Apply URL deep-link query params (?focusPlayer= or ?focusTeam=)
  useEffect(() => {
    if (!graph || !layout || initialFocusAppliedRef.current) {
      return;
    }
    const focusPlayerParam = searchParams.get("focusPlayer");
    const focusTeamParam = searchParams.get("focusTeam");

    if (focusPlayerParam && playerById.has(focusPlayerParam)) {
      initialFocusAppliedRef.current = true;
      focusPlayer(focusPlayerParam);
      rendererRef.current?.focusPlayer(focusPlayerParam, false);
    } else if (focusTeamParam && franchiseById.has(focusTeamParam)) {
      initialFocusAppliedRef.current = true;
      focusFranchise(focusTeamParam);
      rendererRef.current?.focusFranchise(focusTeamParam, false);
    } else {
      initialFocusAppliedRef.current = true;
    }
  }, [graph, layout, searchParams, playerById, franchiseById, focusPlayer, focusFranchise]);

  // 8. Global ESC clears canvas focus when command popover is closed
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isCommandOpen) {
        clearFocus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isCommandOpen, clearFocus]);

  // Focus handlers (with smooth easeOutCubic camera flights)
  const handleFocusPlayer = useCallback(
    (playerId: string) => {
      focusPlayer(playerId);
      const hasVisibleEdge = layout?.edges.some((edge) => edge.transfer.playerId === playerId);
      if (!hasVisibleEdge && filterOnlyTopBid) {
        pendingFocusRef.current = { kind: "player", id: playerId };
        setFilterOnlyTopBid(false);
        return;
      }
      rendererRef.current?.focusPlayer(playerId, true);
    },
    [focusPlayer, layout, filterOnlyTopBid, setFilterOnlyTopBid],
  );

  const handleFocusFranchise = useCallback(
    (franchiseId: string) => {
      const willClear = focusedFranchiseId === franchiseId && focusedPlayerId === null;
      focusFranchise(franchiseId);
      if (!willClear) {
        rendererRef.current?.focusFranchise(franchiseId, true);
      }
    },
    [focusFranchise, focusedFranchiseId, focusedPlayerId],
  );

  const handleNavigateFromMinimap = useCallback((nextCamera: CameraState, animated: boolean) => {
    rendererRef.current?.panToCameraState(nextCamera, animated);
  }, []);

  // Derived focus metadata for DOM swimlane noise control & detail floating card
  const hasActiveFocus =
    focusedPlayerId !== null || focusedFranchiseId !== null || selectedTransferId !== null;

  const focusedPlayer = focusedPlayerId ? (playerById.get(focusedPlayerId) ?? null) : null;
  const focusedFranchise = focusedFranchiseId
    ? (franchiseById.get(focusedFranchiseId) ?? null)
    : null;
  const selectedTransfer =
    selectedTransferId !== null ? (transferById.get(selectedTransferId) ?? null) : null;

  const playerTransfers = useMemo(() => {
    if (!focusedPlayerId || !graph) {
      return [];
    }
    return graph.transfers
      .filter((tr) => tr.playerId === focusedPlayerId)
      .sort((a, b) => {
        const cmp = b.transferDate.localeCompare(a.transferDate);
        return cmp !== 0 ? cmp : b.id - a.id;
      });
  }, [focusedPlayerId, graph]);

  const relatedFranchiseIds = useMemo(() => {
    const set = new Set<string>();
    if (selectedTransfer) {
      if (selectedTransfer.fromFranchiseId) {
        set.add(selectedTransfer.fromFranchiseId);
      }
      if (selectedTransfer.toFranchiseId) {
        set.add(selectedTransfer.toFranchiseId);
      }
    }
    if (focusedPlayerId) {
      for (const tr of playerTransfers) {
        if (tr.fromFranchiseId) {
          set.add(tr.fromFranchiseId);
        }
        if (tr.toFranchiseId) {
          set.add(tr.toFranchiseId);
        }
      }
      if (focusedPlayer?.currentFranchiseId) {
        set.add(focusedPlayer.currentFranchiseId);
      }
    } else if (focusedFranchiseId) {
      set.add(focusedFranchiseId);
    }
    return set;
  }, [selectedTransfer, focusedPlayerId, playerTransfers, focusedPlayer, focusedFranchiseId]);

  const franchiseStats = useMemo(() => {
    if (!focusedFranchiseId || !graph) {
      return { transfers: 0, topBids: 0, championships: 0 };
    }
    let transferCount = 0;
    let topBidCount = 0;
    for (const tr of graph.transfers) {
      if (tr.fromFranchiseId === focusedFranchiseId || tr.toFranchiseId === focusedFranchiseId) {
        transferCount += 1;
        if (tr.isTopBid && tr.toFranchiseId === focusedFranchiseId) {
          topBidCount += 1;
        }
      }
    }
    let champCount = 0;
    for (const identity of graph.teamIdentities) {
      if (identity.franchiseId === focusedFranchiseId && identity.isChampion) {
        champCount += 1;
      }
    }
    return { transfers: transferCount, topBids: topBidCount, championships: champCount };
  }, [focusedFranchiseId, graph]);

  const zoomPercent = Math.round(camera.zoom * 100);
  const laneOpt = layout?.laneOptimization ?? null;
  const activeCrossings = laneOpt
    ? optimizeLaneOrder
      ? laneOpt.optimizedCrossings
      : laneOpt.originalCrossings
    : 0;
  const crossingReductionRounded = laneOpt ? Math.round(laneOpt.reductionPercent) : 0;

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-canvas text-ink select-none">
      {/* Subtle 4-corner tactical crosshair ticks */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-2 left-2 z-30 font-mono text-[11px] leading-none text-ink-subtle/60"
      >
        +
      </span>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-2 right-2 z-30 font-mono text-[11px] leading-none text-ink-subtle/60"
      >
        +
      </span>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute bottom-2 left-2 z-30 font-mono text-[11px] leading-none text-ink-subtle/60"
      >
        +
      </span>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute right-2 bottom-2 z-30 font-mono text-[11px] leading-none text-ink-subtle/60"
      >
        +
      </span>

      {/* Layer 1: Full-viewport Canvas2D Transfer Graph */}
      <canvas
        ref={canvasRef}
        aria-label="PEL 时空转会谱系画布"
        className="block h-full w-full touch-none"
      />

      {/* Layer 2: Left DOM Full-Color 20x20 Crest Swimlane Rail (Chamfer surface #2) */}
      {layout && (
        <TeamSwimlaneRail
          lanes={layout.lanes}
          camera={camera}
          hasActiveFocus={hasActiveFocus}
          relatedFranchiseIds={relatedFranchiseIds}
          focusedFranchiseId={focusedFranchiseId}
          onFocusFranchise={handleFocusFranchise}
        />
      )}

      {/* Layer 3: Top Center Mode Switcher (Chamfer surface #1) & Lightweight Filter Pills */}
      <header className="pointer-events-none absolute top-12 right-4 left-4 z-20 flex items-center justify-center gap-3">
        <div className="pointer-events-auto chamfer-sm chamfer-focus-strong">
          <div className="chamfer-sm-inner flex items-center gap-1 px-1.5 py-1 text-xs font-semibold">
            <button
              type="button"
              className="cursor-default bg-ink px-2.5 py-1 text-surface"
              aria-current="page"
            >
              时空转会轨道
            </button>
            <button
              type="button"
              disabled
              title="工单 #04B 上线"
              className="flex cursor-not-allowed items-center gap-1.5 px-2.5 py-1 text-ink-muted/80"
            >
              <span>队友关系图谱</span>
              <span className="bg-surface-muted px-1 py-0.5 font-mono text-[9px] font-medium text-ink-muted">
                工单 #04B
              </span>
            </button>
          </div>
        </div>

        <div className="pointer-events-auto hidden items-center gap-1.5 sm:flex">
          <button
            type="button"
            onClick={() => setFilterOnlyTopBid(!filterOnlyTopBid)}
            aria-pressed={filterOnlyTopBid}
            className={`flex cursor-pointer items-center gap-1.5 border px-2.5 py-1 text-xs font-semibold transition-colors ${
              filterOnlyTopBid
                ? "border-border-strong bg-surface-elevated text-ink"
                : "border-border-default bg-surface/90 text-ink-secondary hover:border-border-strong"
            }`}
          >
            <span
              className="inline-block h-2 w-2 rounded-full"
              style={{ backgroundColor: PEL_TOKENS.color.accentMarquee }}
            />
            <span>仅看标王</span>
          </button>

          <button
            type="button"
            onClick={() => setShowStaffTransfers(!showStaffTransfers)}
            aria-pressed={showStaffTransfers}
            className={`cursor-pointer border px-2.5 py-1 text-xs font-medium transition-colors ${
              showStaffTransfers
                ? "border-border-strong bg-surface-elevated text-ink"
                : "border-border-default bg-surface/90 text-ink-muted hover:border-border-strong hover:text-ink"
            }`}
          >
            {showStaffTransfers ? "已含教练/状态" : "仅看选手转会"}
          </button>

          {laneOpt && (
            <button
              type="button"
              onClick={() => setOptimizeLaneOrder(!optimizeLaneOrder)}
              aria-pressed={optimizeLaneOrder}
              title={`Barycenter 泳道重排：原始交叉 ${laneOpt.originalCrossings} → 优化交叉 ${laneOpt.optimizedCrossings}（下降 ${laneOpt.reductionPercent.toFixed(1)}%）`}
              className={`flex cursor-pointer items-center gap-1.5 border px-2.5 py-1 text-xs font-semibold transition-colors tabular-nums ${
                optimizeLaneOrder
                  ? "border-border-strong bg-surface-elevated text-ink"
                  : "border-border-default bg-surface/90 text-ink-muted hover:border-border-strong hover:text-ink"
              }`}
            >
              <span>优化排序 (交叉 -{crossingReductionRounded}%)</span>
              <span className="font-mono text-[10px] font-medium text-ink-muted">
                {activeCrossings}
              </span>
            </button>
          )}
        </div>
      </header>

      {/* Layer 4: On-Demand Top-Right 45° Chamfer Detail Card (Chamfer surface #3) */}
      <FocusDetailCard
        focusedPlayer={focusedPlayer}
        focusedFranchise={focusedFranchise}
        selectedTransfer={selectedTransfer}
        playerTransfers={playerTransfers}
        franchiseById={franchiseById}
        franchiseTransferCount={franchiseStats.transfers}
        franchiseTopBidCount={franchiseStats.topBids}
        franchiseChampionshipCount={franchiseStats.championships}
        onSelectTransfer={selectTransfer}
        onClearFocus={clearFocus}
      />

      {/* Layer 4b: Lightweight Hover Follow Tooltip */}
      <TransferHoverTooltip
        edge={hoverState.edge}
        screenPos={hoverState.screenPos}
        viewportWidth={viewportSize.width}
        viewportHeight={viewportSize.height}
        franchiseById={franchiseById}
      />

      {/* Layer 5: Bottom-Left Collapsible Minimap, Zoom Capsule & Restrained Telemetry */}
      <div className="pointer-events-auto absolute bottom-4 left-4 z-20 flex flex-col items-start gap-2">
        {layout && (
          <ArenaMinimap
            layout={layout}
            camera={camera}
            viewportWidth={viewportSize.width}
            viewportHeight={viewportSize.height}
            hasActiveFocus={hasActiveFocus}
            focusedPlayerId={focusedPlayerId}
            relatedFranchiseIds={relatedFranchiseIds}
            collapsed={minimapCollapsed}
            onToggleCollapse={() => setMinimapCollapsed(!minimapCollapsed)}
            onNavigateCamera={handleNavigateFromMinimap}
          />
        )}

        <div className="flex items-center gap-2">
          <div className="flex items-center border border-border-default bg-surface-elevated/95 font-mono text-xs shadow-xs backdrop-blur-xs">
            <button
              type="button"
              onClick={() => rendererRef.current?.zoomBy(0.82)}
              aria-label="缩小画布"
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
              aria-label="放大画布"
              className="cursor-pointer px-2.5 py-1.5 text-ink-secondary hover:bg-surface-muted hover:text-ink"
            >
              +
            </button>
            <button
              type="button"
              onClick={() => rendererRef.current?.fitAll(true)}
              aria-label="重置视角"
              className="cursor-pointer border-l border-border-subtle px-2.5 py-1.5 font-semibold text-ink-secondary hover:bg-surface-muted hover:text-ink"
            >
              Fit
            </button>
          </div>

          {frameMetrics && (
            <div className="hidden border border-border-subtle bg-surface/85 px-2 py-1 font-mono text-[10px] text-ink-muted tabular-nums lg:block">
              {frameMetrics.visibleEdges}/{frameMetrics.totalEdges} EDGES · LOD{" "}
              {frameMetrics.lodLevel} · {frameMetrics.frameTimeMs.toFixed(1)}ms
            </div>
          )}
        </div>
      </div>

      {/* Layer 6: Bottom-Center Cmd+K Real Entity Quick Search Bar */}
      <EntityCommandBar
        open={isCommandOpen}
        onOpenChange={setCommandOpen}
        onSelectPlayer={handleFocusPlayer}
        onSelectFranchise={handleFocusFranchise}
      />

      {/* Loading / Error State Overlay */}
      {loading && (
        <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center bg-canvas/75">
          <div className="border border-border-default bg-surface-elevated px-5 py-3 font-mono text-xs font-medium text-ink">
            正在载入 PEL 2021–2026 真实转会谱系数据...
          </div>
        </div>
      )}

      {!loading && errorMessage && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-canvas/85 p-6">
          <div className="max-w-md border border-border-strong bg-surface-elevated p-5">
            <div className="font-mono text-[11px] font-bold tracking-wider text-accent-danger uppercase">
              DATA FETCH FAILED
            </div>
            <p className="mt-2 text-sm text-ink">{errorMessage}</p>
            <p className="mt-1 font-mono text-xs text-ink-muted">
              Endpoint: /api/backend/api/graph/transfers
            </p>
          </div>
        </div>
      )}
    </main>
  );
}
