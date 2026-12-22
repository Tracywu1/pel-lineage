"use client";

import { type CameraState, type Point2D, TimelineCanvasRenderer } from "@pel/graph-engine";
import {
  type GraphFranchise,
  type GraphPlayer,
  type GraphTransfer,
  OFFICIAL_PEL_SEASONS,
  PEL_TOKENS,
  type TeammateGraphResponse,
  TeammateGraphResponseSchema,
  type TransferGraphResponse,
  TransferGraphResponseSchema,
} from "@pel/shared";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  buildPelTimelineLayout,
  createPelTimelineStyleResolver,
  type PelColumnMeta,
  type PelEdgeMeta,
  type PelLaneMeta,
  type PelTimelineEdgeLayout,
  type PelTimelineInteraction,
  type PelTimelineLayout,
} from "@/adapters/pel-graph-adapter";
import { useCanvasStore } from "@/stores/canvas-store";
import { ArenaMinimap } from "./arena-minimap";
import { EntityCommandBar } from "./entity-command-bar";
import { FocusDetailCard } from "./focus-detail-card";
import { TeamSwimlaneRail } from "./team-swimlane-rail";
import { TeammateArenaView } from "./teammate-arena-view";
import { TimelineFilterPopovers } from "./timeline-filter-popovers";
import { TransferHoverTooltip } from "./transfer-hover-tooltip";

interface HoverState {
  edge: PelTimelineEdgeLayout | null;
  screenPos: Point2D | null;
}

export function TransferArenaClient() {
  const searchParams = useSearchParams();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<TimelineCanvasRenderer<
    PelLaneMeta,
    PelColumnMeta,
    PelEdgeMeta,
    PelTimelineInteraction
  > | null>(null);
  const layoutRef = useRef<PelTimelineLayout | null>(null);
  const appliedSearchKeyRef = useRef<string | null>(null);
  const pendingFocusRef = useRef<{ kind: "player" | "franchise"; id: string } | null>(null);
  const hasFittedOnceRef = useRef(false);
  const lastFilterSignatureRef = useRef<string | null>(null);
  const lastViewportKeyRef = useRef<string | null>(null);

  // Cached transfer graph dataset
  const [graph, setGraph] = useState<TransferGraphResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Lazily fetched & cached teammate graph dataset
  const [teammateGraph, setTeammateGraph] = useState<TeammateGraphResponse | null>(null);
  const [teammateLoading, setTeammateLoading] = useState(false);
  const [teammateError, setTeammateError] = useState<string | null>(null);
  const [teammateFocusSignal, setTeammateFocusSignal] = useState<{
    kind: "player" | "franchise";
    id: string;
    nonce: number;
  } | null>(null);

  const [hoverState, setHoverState] = useState<HoverState>({ edge: null, screenPos: null });
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number }>({
    width: 1280,
    height: 720,
  });

  const activeView = useCanvasStore((s) => s.activeView);
  const focusedPlayerId = useCanvasStore((s) => s.focusedPlayerId);
  const focusedFranchiseId = useCanvasStore((s) => s.focusedFranchiseId);
  const clubFocusDirection = useCanvasStore((s) => s.clubFocusDirection);
  const collapseToFocusedLanes = useCanvasStore((s) => s.collapseToFocusedLanes);
  const selectedTransferId = useCanvasStore((s) => s.selectedTransferId);
  const camera = useCanvasStore((s) => s.camera);
  const filterOnlyTopBid = useCanvasStore((s) => s.filterOnlyTopBid);
  const showStaffTransfers = useCanvasStore((s) => s.showStaffTransfers);
  const optimizeLaneOrder = useCanvasStore((s) => s.optimizeLaneOrder);
  const selectedSeasonCodes = useCanvasStore((s) => s.selectedSeasonCodes);
  const selectedFranchiseIds = useCanvasStore((s) => s.selectedFranchiseIds);
  const clubFilterMode = useCanvasStore((s) => s.clubFilterMode);
  const minimapCollapsed = useCanvasStore((s) => s.minimapCollapsed);
  const isCommandOpen = useCanvasStore((s) => s.isCommandOpen);
  const teammateMinSharedSeasons = useCanvasStore((s) => s.teammateMinSharedSeasons);
  const teammateSelectedSeasonCodes = useCanvasStore((s) => s.teammateSelectedSeasonCodes);
  const teammateSelectedFranchiseIds = useCanvasStore((s) => s.teammateSelectedFranchiseIds);

  const setActiveView = useCanvasStore((s) => s.setActiveView);
  const focusPlayer = useCanvasStore((s) => s.focusPlayer);
  const focusFranchise = useCanvasStore((s) => s.focusFranchise);
  const setFocusedFranchise = useCanvasStore((s) => s.setFocusedFranchise);
  const setClubFocusDirection = useCanvasStore((s) => s.setClubFocusDirection);
  const setCollapseToFocusedLanes = useCanvasStore((s) => s.setCollapseToFocusedLanes);
  const selectTransfer = useCanvasStore((s) => s.selectTransfer);
  const toggleSelectTransfer = useCanvasStore((s) => s.toggleSelectTransfer);
  const clearFocus = useCanvasStore((s) => s.clearFocus);
  const clearTeammateFocus = useCanvasStore((s) => s.clearTeammateFocus);
  const setCamera = useCanvasStore((s) => s.setCamera);
  const setFilterOnlyTopBid = useCanvasStore((s) => s.setFilterOnlyTopBid);
  const setShowStaffTransfers = useCanvasStore((s) => s.setShowStaffTransfers);
  const setOptimizeLaneOrder = useCanvasStore((s) => s.setOptimizeLaneOrder);
  const toggleSeasonFilter = useCanvasStore((s) => s.toggleSeasonFilter);
  const soloSeasonFilter = useCanvasStore((s) => s.soloSeasonFilter);
  const clearSeasonFilter = useCanvasStore((s) => s.clearSeasonFilter);
  const toggleFranchiseFilter = useCanvasStore((s) => s.toggleFranchiseFilter);
  const setClubFilterMode = useCanvasStore((s) => s.setClubFilterMode);
  const clearFranchiseFilter = useCanvasStore((s) => s.clearFranchiseFilter);
  const resetTimelineFilters = useCanvasStore((s) => s.resetTimelineFilters);
  const setTeammateMinSharedSeasons = useCanvasStore((s) => s.setTeammateMinSharedSeasons);
  const toggleTeammateSeason = useCanvasStore((s) => s.toggleTeammateSeason);
  const clearTeammateSeasons = useCanvasStore((s) => s.clearTeammateSeasons);
  const toggleTeammateFranchise = useCanvasStore((s) => s.toggleTeammateFranchise);
  const clearTeammateFranchises = useCanvasStore((s) => s.clearTeammateFranchises);
  const resetTeammateFilters = useCanvasStore((s) => s.resetTeammateFilters);
  const setMinimapCollapsed = useCanvasStore((s) => s.setMinimapCollapsed);
  const setCommandOpen = useCanvasStore((s) => s.setCommandOpen);

  // 1a. Fetch real PEL transfer graph from Hono API via Next.js rewrite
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
          err instanceof Error
            ? err.message
            : "加载人员流动谱系数据失败，请确认 Hono API 服务已启动",
        );
      } finally {
        setLoading(false);
      }
    }
    void loadGraph();
    return () => controller.abort();
  }, []);

  // 1b. Lazily fetch & cache teammate relationship graph when switching to teammate view
  useEffect(() => {
    if (activeView !== "teammates" || teammateGraph !== null) {
      return;
    }
    const controller = new AbortController();
    async function loadTeammateGraph() {
      setTeammateLoading(true);
      setTeammateError(null);
      try {
        const res = await fetch("/api/backend/api/graph/teammates", {
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(`API 响应异常 (HTTP ${res.status})`);
        }
        const raw: unknown = await res.json();
        const parsed = TeammateGraphResponseSchema.parse(raw);
        setTeammateGraph(parsed);
      } catch (err) {
        if ((err as { name?: string }).name === "AbortError") {
          return;
        }
        setTeammateError(
          err instanceof Error ? err.message : "加载队友关系图谱失败，请确认 Hono API 服务已启动",
        );
      } finally {
        setTeammateLoading(false);
      }
    }
    void loadTeammateGraph();
    return () => controller.abort();
  }, [activeView, teammateGraph]);

  // 2. Fast lookup maps & player-focus related lanes (needed before layout for lane-collapse)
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

  const playerRelatedFranchiseIds = useMemo(() => {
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
    }
    return set;
  }, [selectedTransfer, focusedPlayerId, playerTransfers, focusedPlayer]);

  const playerCrossClubFranchiseIds = useMemo(() => {
    const set = new Set<string>();
    if (focusedPlayerId) {
      for (const tr of playerTransfers) {
        if (
          tr.fromFranchiseId &&
          tr.toFranchiseId &&
          tr.fromFranchiseId !== tr.toFranchiseId &&
          franchiseById.has(tr.fromFranchiseId) &&
          franchiseById.has(tr.toFranchiseId)
        ) {
          set.add(tr.fromFranchiseId);
          set.add(tr.toFranchiseId);
        }
      }
    }
    return set;
  }, [focusedPlayerId, playerTransfers, franchiseById]);

  const clubCounterpartyFranchiseIds = useMemo(() => {
    const set = new Set<string>();
    if (!focusedFranchiseId || !graph) {
      return set;
    }
    set.add(focusedFranchiseId);
    for (const tr of graph.transfers) {
      if (!showStaffTransfers && tr.transferType === "staff") {
        continue;
      }
      if (filterOnlyTopBid && !tr.isTopBid) {
        continue;
      }
      if (selectedSeasonCodes.length > 0 && !selectedSeasonCodes.includes(tr.seasonCode)) {
        continue;
      }
      if (
        !tr.fromFranchiseId ||
        !tr.toFranchiseId ||
        tr.fromFranchiseId === tr.toFranchiseId ||
        !franchiseById.has(tr.fromFranchiseId) ||
        !franchiseById.has(tr.toFranchiseId)
      ) {
        continue;
      }
      if (tr.fromFranchiseId === focusedFranchiseId) {
        if (clubFocusDirection === "all" || clubFocusDirection === "out") {
          set.add(tr.toFranchiseId);
        }
      } else if (tr.toFranchiseId === focusedFranchiseId) {
        if (clubFocusDirection === "all" || clubFocusDirection === "in") {
          set.add(tr.fromFranchiseId);
        }
      }
    }
    return set;
  }, [
    focusedFranchiseId,
    graph,
    showStaffTransfers,
    filterOnlyTopBid,
    selectedSeasonCodes,
    franchiseById,
    clubFocusDirection,
  ]);

  const collapsedVisibleFranchiseIds = useMemo(() => {
    if (!collapseToFocusedLanes) {
      return undefined;
    }
    if (focusedPlayerId && playerCrossClubFranchiseIds.size > 0) {
      return [...playerCrossClubFranchiseIds];
    }
    if (focusedFranchiseId && clubCounterpartyFranchiseIds.size > 1) {
      return [...clubCounterpartyFranchiseIds];
    }
    return undefined;
  }, [
    collapseToFocusedLanes,
    focusedPlayerId,
    playerCrossClubFranchiseIds,
    focusedFranchiseId,
    clubCounterpartyFranchiseIds,
  ]);

  const selectedFilterFranchiseIdSet = useMemo(
    () => new Set(selectedFranchiseIds),
    [selectedFranchiseIds],
  );

  // 3. Build deterministic viewport-adaptive layout via PEL adapter + domain-free graph-engine
  const layout = useMemo(() => {
    if (!graph) {
      return null;
    }
    return buildPelTimelineLayout(graph, {
      filterOnlyTopBid,
      showStaffTransfers,
      optimizeLaneOrder,
      seasonCodes: selectedSeasonCodes,
      franchiseIds: selectedFranchiseIds,
      clubFilterMode,
      visibleFranchiseIds: collapsedVisibleFranchiseIds,
      viewport: viewportSize,
      minYear: 2021,
    });
  }, [
    graph,
    filterOnlyTopBid,
    showStaffTransfers,
    optimizeLaneOrder,
    selectedSeasonCodes,
    selectedFranchiseIds,
    clubFilterMode,
    collapsedVisibleFranchiseIds,
    viewportSize,
  ]);
  layoutRef.current = layout;

  const focusPlayerOnRenderer = useCallback((playerId: string, animated: boolean) => {
    const renderer = rendererRef.current;
    const currentLayout = layoutRef.current;
    if (!renderer || !currentLayout) return;
    const playerEdges = currentLayout.edges.filter((e) => e.meta.transfer.playerId === playerId);
    if (playerEdges.length > 0) {
      renderer.focusEdges(playerEdges, animated, 372);
    }
  }, []);

  const filterSignature = useMemo(
    () =>
      [
        filterOnlyTopBid ? "top" : "all",
        showStaffTransfers ? "staff" : "player",
        selectedSeasonCodes.join(","),
        selectedFranchiseIds.join(","),
        clubFilterMode,
        collapseToFocusedLanes
          ? `${focusedPlayerId ?? ""}:${focusedFranchiseId ?? ""}:${clubFocusDirection}`
          : "",
      ].join("|"),
    [
      filterOnlyTopBid,
      showStaffTransfers,
      selectedSeasonCodes,
      selectedFranchiseIds,
      clubFilterMode,
      collapseToFocusedLanes,
      focusedPlayerId,
      focusedFranchiseId,
      clubFocusDirection,
    ],
  );

  // 4. Mount Canvas2D TimelineCanvasRenderer only while timeline view is active
  const handleSelectTransferFromCanvas = useCallback(
    (edge: PelTimelineEdgeLayout) => {
      selectTransfer(edge.meta.transfer.id, edge.meta.transfer.playerId);
    },
    [selectTransfer],
  );

  const handleHoverTransferFromCanvas = useCallback(
    (edge: PelTimelineEdgeLayout | null, screenPos: Point2D | null) => {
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
    if (activeView !== "timeline") {
      setHoverState({ edge: null, screenPos: null });
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    hasFittedOnceRef.current = false;
    const styleResolver = createPelTimelineStyleResolver(() => layoutRef.current);
    const renderer = new TimelineCanvasRenderer({
      canvas,
      styleResolver,
      initialInteraction: {
        focusedPlayerId: null,
        focusedFranchiseId: null,
        clubFocusDirection: "all",
        selectedTransferId: null,
        selectedSeasonCodes: [],
      },
      enableOptimization: true,
      enableOffscreenCache: true,
      callbacks: {
        onCameraChange: (nextCam) => {
          setCamera(nextCam);
        },
        onSelectEdge: handleSelectTransferFromCanvas,
        onHoverEdge: handleHoverTransferFromCanvas,
        onClickColumn: (col) => soloSeasonFilter(col.id),
        onSelectBackground: () => {
          clearFocus();
        },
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
  }, [
    activeView,
    setCamera,
    handleSelectTransferFromCanvas,
    handleHoverTransferFromCanvas,
    soloSeasonFilter,
    clearFocus,
  ]);

  // 5. Push layout updates to timeline renderer & handle initial fit, filter auto-fit, or pending focus
  useEffect(() => {
    if (activeView !== "timeline") {
      return;
    }
    const renderer = rendererRef.current;
    if (!renderer || !layout) {
      return;
    }

    const viewportKey = `${viewportSize.width}x${viewportSize.height}`;
    const shouldInitialFit = !hasFittedOnceRef.current;
    const filterChanged =
      lastFilterSignatureRef.current !== null && lastFilterSignatureRef.current !== filterSignature;
    const viewportChanged =
      lastViewportKeyRef.current !== null && lastViewportKeyRef.current !== viewportKey;
    lastFilterSignatureRef.current = filterSignature;
    lastViewportKeyRef.current = viewportKey;

    renderer.setLayout(layout, shouldInitialFit || viewportChanged);
    if (shouldInitialFit) {
      hasFittedOnceRef.current = true;
    }

    if (pendingFocusRef.current) {
      const target = pendingFocusRef.current;
      pendingFocusRef.current = null;
      if (target.kind === "player") {
        focusPlayerOnRenderer(target.id, true);
      } else {
        renderer.focusLane(target.id, true);
      }
      return;
    }

    if (filterChanged && !shouldInitialFit && !viewportChanged) {
      renderer.fitAll(true);
    }
  }, [
    activeView,
    layout,
    filterSignature,
    viewportSize.width,
    viewportSize.height,
    focusPlayerOnRenderer,
  ]);

  // 6. Sync interaction state to Timeline Canvas2D renderer & clear stale hover tooltips on focus change
  useEffect(() => {
    if (activeView !== "timeline") {
      return;
    }
    setHoverState((prev) => (prev.edge ? { edge: null, screenPos: null } : prev));
    rendererRef.current?.setInteraction(
      {
        focusedPlayerId,
        focusedFranchiseId,
        clubFocusDirection,
        selectedTransferId,
        selectedSeasonCodes,
      },
      true,
    );
  }, [
    activeView,
    focusedPlayerId,
    focusedFranchiseId,
    clubFocusDirection,
    selectedTransferId,
    selectedSeasonCodes,
  ]);

  // 7. Apply URL deep-link query params (?view=teammates, ?focusPlayer=, ?focusTeam=)
  const searchKey = searchParams.toString();
  useEffect(() => {
    if (!graph || !layout || appliedSearchKeyRef.current === searchKey) {
      return;
    }
    const viewParam = searchParams.get("view");
    const focusPlayerParam = searchParams.get("focusPlayer");
    const focusTeamParam = searchParams.get("focusTeam");

    appliedSearchKeyRef.current = searchKey;

    if (viewParam === "teammates") {
      setActiveView("teammates");
      if (focusPlayerParam) {
        setTeammateFocusSignal({ kind: "player", id: focusPlayerParam, nonce: Date.now() });
      } else if (focusTeamParam) {
        setTeammateFocusSignal({ kind: "franchise", id: focusTeamParam, nonce: Date.now() });
      }
      return;
    }

    if (focusPlayerParam && playerById.has(focusPlayerParam)) {
      focusPlayer(focusPlayerParam);
      const hasVisibleEdge = layout.edges.some(
        (edge) => edge.meta.transfer.playerId === focusPlayerParam,
      );
      const needsDisableTopBid = !hasVisibleEdge && filterOnlyTopBid;
      if (needsDisableTopBid) {
        setFilterOnlyTopBid(false);
      }
      const needsTimelineMount = activeView !== "timeline" || !rendererRef.current;
      if (needsTimelineMount || needsDisableTopBid) {
        pendingFocusRef.current = { kind: "player", id: focusPlayerParam };
        if (activeView !== "timeline") {
          setActiveView("timeline");
        }
      } else {
        rendererRef.current?.setInteraction(
          {
            focusedPlayerId: focusPlayerParam,
            focusedFranchiseId: null,
            clubFocusDirection: "all",
            selectedTransferId: null,
            selectedSeasonCodes,
          },
          true,
        );
        focusPlayerOnRenderer(focusPlayerParam, false);
      }
    } else if (focusTeamParam && franchiseById.has(focusTeamParam)) {
      setFocusedFranchise(focusTeamParam);
      const hasVisibleEdge = layout.edges.some(
        (edge) => edge.fromLaneId === focusTeamParam || edge.toLaneId === focusTeamParam,
      );
      const needsDisableTopBid = !hasVisibleEdge && filterOnlyTopBid;
      if (needsDisableTopBid) {
        setFilterOnlyTopBid(false);
      }
      const needsTimelineMount = activeView !== "timeline" || !rendererRef.current;
      if (needsTimelineMount || needsDisableTopBid) {
        pendingFocusRef.current = { kind: "franchise", id: focusTeamParam };
        if (activeView !== "timeline") {
          setActiveView("timeline");
        }
      } else {
        rendererRef.current?.setInteraction(
          {
            focusedPlayerId: null,
            focusedFranchiseId: focusTeamParam,
            clubFocusDirection: "all",
            selectedTransferId: null,
            selectedSeasonCodes,
          },
          true,
        );
        rendererRef.current?.focusLane(focusTeamParam, false);
      }
    }
  }, [
    graph,
    layout,
    searchKey,
    searchParams,
    activeView,
    filterOnlyTopBid,
    selectedSeasonCodes,
    playerById,
    franchiseById,
    focusPlayer,
    focusPlayerOnRenderer,
    setFocusedFranchise,
    setFilterOnlyTopBid,
    setActiveView,
  ]);

  // 8. Global desktop keyboard shortcuts: ESC clears focus; R resets view; +/- zoom (when not typing)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      const target = event.target as HTMLElement | null;
      const isEditable =
        target !== null &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if (event.key === "Escape" && !isCommandOpen) {
        if (activeView === "timeline") {
          clearFocus();
        } else {
          clearTeammateFocus();
        }
        return;
      }

      if (isEditable || isCommandOpen || activeView !== "timeline") {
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
  }, [isCommandOpen, activeView, clearFocus, clearTeammateFocus]);

  // Focus handlers (with smooth easeOutCubic camera flights)
  const handleFocusPlayer = useCallback(
    (playerId: string) => {
      if (activeView === "teammates") {
        setTeammateFocusSignal({ kind: "player", id: playerId, nonce: Date.now() });
        return;
      }
      focusPlayer(playerId);
      const hasVisibleEdge = layout?.edges.some((edge) => edge.meta.transfer.playerId === playerId);
      const hasScopeFilters = selectedSeasonCodes.length > 0 || selectedFranchiseIds.length > 0;
      if (!hasVisibleEdge && (filterOnlyTopBid || hasScopeFilters)) {
        pendingFocusRef.current = { kind: "player", id: playerId };
        if (filterOnlyTopBid) {
          setFilterOnlyTopBid(false);
        }
        if (hasScopeFilters) {
          resetTimelineFilters();
        }
        return;
      }
      focusPlayerOnRenderer(playerId, true);
    },
    [
      activeView,
      focusPlayer,
      focusPlayerOnRenderer,
      layout,
      filterOnlyTopBid,
      selectedSeasonCodes.length,
      selectedFranchiseIds.length,
      setFilterOnlyTopBid,
      resetTimelineFilters,
    ],
  );

  const handleFocusFranchise = useCallback(
    (franchiseId: string) => {
      if (activeView === "teammates") {
        setTeammateFocusSignal({ kind: "franchise", id: franchiseId, nonce: Date.now() });
        return;
      }
      const willClear = focusedFranchiseId === franchiseId && focusedPlayerId === null;
      focusFranchise(franchiseId);
      if (!willClear) {
        rendererRef.current?.focusLane(franchiseId, true);
      }
    },
    [activeView, focusFranchise, focusedFranchiseId, focusedPlayerId],
  );

  const handleSelectFranchiseFromCommand = useCallback(
    (franchiseId: string) => {
      if (activeView === "teammates") {
        setTeammateFocusSignal({ kind: "franchise", id: franchiseId, nonce: Date.now() });
        return;
      }
      setFocusedFranchise(franchiseId);
      const laneVisible = layout?.laneById.has(franchiseId) ?? false;
      if (!laneVisible && selectedFranchiseIds.length > 0) {
        pendingFocusRef.current = { kind: "franchise", id: franchiseId };
        clearFranchiseFilter();
        return;
      }
      rendererRef.current?.focusLane(franchiseId, true);
    },
    [activeView, setFocusedFranchise, layout, selectedFranchiseIds.length, clearFranchiseFilter],
  );

  const handleSwitchToTimelineFocusPlayer = useCallback(
    (playerId: string) => {
      focusPlayer(playerId);
      if (filterOnlyTopBid) {
        setFilterOnlyTopBid(false);
      }
      if (selectedSeasonCodes.length > 0 || selectedFranchiseIds.length > 0) {
        resetTimelineFilters();
      }
      pendingFocusRef.current = { kind: "player", id: playerId };
      setActiveView("timeline");
    },
    [
      focusPlayer,
      filterOnlyTopBid,
      selectedSeasonCodes.length,
      selectedFranchiseIds.length,
      setFilterOnlyTopBid,
      resetTimelineFilters,
      setActiveView,
    ],
  );

  const handleSwitchToTeammatesFocusPlayer = useCallback(
    (playerId: string) => {
      setActiveView("teammates");
      setTeammateFocusSignal({ kind: "player", id: playerId, nonce: Date.now() });
    },
    [setActiveView],
  );

  const handleNavigateFromMinimap = useCallback((nextCamera: CameraState, animated: boolean) => {
    rendererRef.current?.panToCameraState(nextCamera, animated);
  }, []);

  const handleToggleSelectTransferFromCard = useCallback(
    (transferId: number, playerId: string) => {
      const willSelect = !(selectedTransferId === transferId && focusedPlayerId === playerId);
      toggleSelectTransfer(transferId, playerId);
      if (willSelect) {
        rendererRef.current?.focusEdge(String(transferId), true);
      }
    },
    [selectedTransferId, focusedPlayerId, toggleSelectTransfer],
  );

  // Derived focus metadata for DOM swimlane noise control & detail floating card
  const hasActiveFocus =
    focusedPlayerId !== null || focusedFranchiseId !== null || selectedTransferId !== null;

  const relatedFranchiseIds = useMemo(() => {
    const set = new Set<string>(playerRelatedFranchiseIds);
    if (!focusedPlayerId && focusedFranchiseId) {
      set.add(focusedFranchiseId);
    }
    return set;
  }, [playerRelatedFranchiseIds, focusedPlayerId, focusedFranchiseId]);

  const clubVisibleEdgeCounts = useMemo(() => {
    if (!focusedFranchiseId || !layout) {
      return { all: 0, in: 0, out: 0 };
    }
    let all = 0;
    let incoming = 0;
    let outgoing = 0;
    for (const edge of layout.edges) {
      const isFrom = edge.fromLaneId === focusedFranchiseId;
      const isTo = edge.toLaneId === focusedFranchiseId;
      if (isFrom || isTo) {
        all += 1;
        if (isTo) {
          incoming += 1;
        }
        if (isFrom) {
          outgoing += 1;
        }
      }
    }
    return { all, in: incoming, out: outgoing };
  }, [focusedFranchiseId, layout]);

  const clubCrossClubTransfers = useMemo(() => {
    if (!focusedFranchiseId || !layout) {
      return [];
    }
    const list: GraphTransfer[] = [];
    for (const edge of layout.edges) {
      const isFrom = edge.fromLaneId === focusedFranchiseId;
      const isTo = edge.toLaneId === focusedFranchiseId;
      if (!isFrom && !isTo) {
        continue;
      }
      if (clubFocusDirection === "in" && !isTo) {
        continue;
      }
      if (clubFocusDirection === "out" && !isFrom) {
        continue;
      }
      list.push(edge.meta.transfer);
    }
    list.sort((a, b) => {
      if (a.isTopBid !== b.isTopBid) {
        return a.isTopBid ? -1 : 1;
      }
      const dateCmp = b.transferDate.localeCompare(a.transferDate);
      return dateCmp !== 0 ? dateCmp : b.id - a.id;
    });
    return list;
  }, [focusedFranchiseId, layout, clubFocusDirection]);

  const franchiseStats = useMemo(() => {
    if (!focusedFranchiseId || !graph) {
      return { transfers: 0, topBids: 0, topBidIn: 0, topBidOut: 0, championships: 0 };
    }
    let transferCount = 0;
    let topBidCount = 0;
    let topBidIn = 0;
    let topBidOut = 0;
    for (const tr of graph.transfers) {
      const isFrom = tr.fromFranchiseId === focusedFranchiseId;
      const isTo = tr.toFranchiseId === focusedFranchiseId;
      if (isFrom || isTo) {
        transferCount += 1;
        if (tr.isTopBid) {
          topBidCount += 1;
          if (isTo) {
            topBidIn += 1;
          }
          if (isFrom) {
            topBidOut += 1;
          }
        }
      }
    }
    let champCount = 0;
    for (const identity of graph.teamIdentities) {
      if (identity.franchiseId === focusedFranchiseId && identity.isChampion) {
        champCount += 1;
      }
    }
    return {
      transfers: transferCount,
      topBids: topBidCount,
      topBidIn,
      topBidOut,
      championships: champCount,
    };
  }, [focusedFranchiseId, graph]);

  const zoomPercent = Math.round(camera.zoom * 100);
  const laneOpt = layout?.laneOptimization ?? null;
  const crossingReductionRounded = laneOpt ? Math.round(laneOpt.reductionPercent) : 0;

  const selectedTransferEndpoints = useMemo(() => {
    if (!selectedTransfer) {
      return null;
    }
    return {
      fromFranchiseId: selectedTransfer.fromFranchiseId,
      toFranchiseId: selectedTransfer.toFranchiseId,
      isTopBid: selectedTransfer.isTopBid,
    };
  }, [selectedTransfer]);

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

      {/* Top Center Mode Switcher (Chamfer surface #1) & View-Specific Lightweight Controls */}
      <header
        className={`pointer-events-none absolute right-4 left-4 z-20 flex items-center justify-center gap-3 ${
          activeView === "timeline" ? "top-12" : "top-3"
        }`}
      >
        <div className="pointer-events-auto chamfer-sm chamfer-focus-strong">
          <div className="chamfer-sm-inner flex items-center gap-1 px-1.5 py-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setActiveView("timeline")}
              aria-current={activeView === "timeline" ? "page" : undefined}
              className={`cursor-pointer px-2.5 py-1 transition-colors ${
                activeView === "timeline"
                  ? "bg-ink text-surface"
                  : "text-ink-secondary hover:bg-surface-muted hover:text-ink"
              }`}
            >
              转会流动图谱
            </button>
            <button
              type="button"
              onClick={() => setActiveView("teammates")}
              aria-current={activeView === "teammates" ? "page" : undefined}
              className={`cursor-pointer px-2.5 py-1 transition-colors ${
                activeView === "teammates"
                  ? "bg-ink text-surface"
                  : "text-ink-secondary hover:bg-surface-muted hover:text-ink"
              }`}
            >
              队友关系图谱
            </button>
          </div>
        </div>

        {activeView === "timeline" && (
          <div className="pointer-events-auto hidden items-center gap-1.5 sm:flex">
            {graph && (
              <TimelineFilterPopovers
                seasons={graph.seasons}
                franchises={graph.franchises}
                selectedSeasonCodes={selectedSeasonCodes}
                selectedFranchiseIds={selectedFranchiseIds}
                clubFilterMode={clubFilterMode}
                hasExtraFilters={filterOnlyTopBid}
                onToggleSeason={toggleSeasonFilter}
                onClearSeasons={clearSeasonFilter}
                onToggleFranchise={toggleFranchiseFilter}
                onSetClubFilterMode={setClubFilterMode}
                onClearFranchises={clearFranchiseFilter}
                onResetAll={resetTimelineFilters}
              />
            )}

            <button
              type="button"
              onClick={() => setFilterOnlyTopBid(!filterOnlyTopBid)}
              aria-pressed={filterOnlyTopBid}
              title="仅展示各官方赛季最高成交价或官方认证当期标王（含未公开具体金额的认证标王）"
              style={
                filterOnlyTopBid
                  ? {
                      backgroundColor: PEL_TOKENS.color.accentMarquee,
                      borderColor: PEL_TOKENS.color.accentMarquee,
                    }
                  : undefined
              }
              className={`flex cursor-pointer items-center gap-1.5 border px-2.5 py-1 text-xs font-semibold transition-colors ${
                filterOnlyTopBid
                  ? "text-white"
                  : "border-border-default bg-surface/90 text-ink-secondary hover:border-border-strong hover:text-ink"
              }`}
            >
              {filterOnlyTopBid ? (
                <span aria-hidden="true" className="font-mono text-[11px] leading-none">
                  ✓
                </span>
              ) : (
                <span
                  aria-hidden="true"
                  className="inline-block h-2 w-2 rounded-full"
                  style={{ backgroundColor: PEL_TOKENS.color.accentMarquee }}
                />
              )}
              <span>仅看标王</span>
            </button>

            <button
              type="button"
              onClick={() => setShowStaffTransfers(!showStaffTransfers)}
              aria-pressed={showStaffTransfers}
              title="默认仅展示选手跨队转会，勾选后追加教练、经理、分析师等赛训跨队变动"
              className={`flex cursor-pointer items-center gap-1.5 border px-2.5 py-1 text-xs font-semibold transition-colors ${
                showStaffTransfers
                  ? "border-border-strong bg-ink text-surface"
                  : "border-border-default bg-surface/90 text-ink-secondary hover:border-border-strong hover:text-ink"
              }`}
            >
              <span
                aria-hidden="true"
                className={`flex h-3 w-3 items-center justify-center border font-mono text-[9px] leading-none ${
                  showStaffTransfers
                    ? "border-surface/70 bg-surface text-ink"
                    : "border-border-strong/50 bg-transparent text-transparent"
                }`}
              >
                ✓
              </span>
              <span>含赛训</span>
            </button>

            {laneOpt && (
              <>
                <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-border-default" />
                <fieldset
                  aria-label="俱乐部泳道排序方式"
                  title={`泳道智能重排：跨队连线交叉数 ${laneOpt.originalCrossings} → ${laneOpt.optimizedCrossings}（减少 ${crossingReductionRounded}%）`}
                  className="m-0 flex items-center border border-border-default bg-surface/90 p-0.5 text-xs"
                >
                  <span className="px-1.5 font-mono text-[10px] font-medium text-ink-muted">
                    泳道
                  </span>
                  <button
                    type="button"
                    onClick={() => setOptimizeLaneOrder(true)}
                    aria-pressed={optimizeLaneOrder}
                    className={`cursor-pointer px-2 py-0.5 font-semibold transition-colors ${
                      optimizeLaneOrder
                        ? "bg-ink text-surface"
                        : "text-ink-secondary hover:text-ink"
                    }`}
                  >
                    少交叉
                  </button>
                  <button
                    type="button"
                    onClick={() => setOptimizeLaneOrder(false)}
                    aria-pressed={!optimizeLaneOrder}
                    className={`cursor-pointer px-2 py-0.5 font-semibold transition-colors ${
                      !optimizeLaneOrder
                        ? "bg-ink text-surface"
                        : "text-ink-secondary hover:text-ink"
                    }`}
                  >
                    默认
                  </button>
                </fieldset>
              </>
            )}
          </div>
        )}
        {activeView === "teammates" && teammateGraph && (
          <div className="pointer-events-auto flex items-center gap-1.5">
            <TimelineFilterPopovers
              seasons={OFFICIAL_PEL_SEASONS}
              franchises={teammateGraph.franchises}
              selectedSeasonCodes={teammateSelectedSeasonCodes}
              selectedFranchiseIds={teammateSelectedFranchiseIds}
              showBetweenModeToggle={false}
              showRulerHint={false}
              hasExtraFilters={teammateMinSharedSeasons !== 2}
              onToggleSeason={toggleTeammateSeason}
              onClearSeasons={clearTeammateSeasons}
              onToggleFranchise={toggleTeammateFranchise}
              onClearFranchises={clearTeammateFranchises}
              onResetAll={resetTeammateFilters}
            />

            <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-border-default" />

            <fieldset
              aria-label="最低共事赛季筛选"
              title="按共同效力赛季数筛选画布连线以减少毛线球干扰；六度关系路径查询始终基于全部完整共事数据计算"
              className="m-0 flex items-center border border-border-default bg-surface/90 p-0.5 text-xs"
            >
              <span className="px-1.5 font-mono text-[10px] font-medium text-ink-muted">共事</span>
              {(
                [
                  { value: 2, label: "≥2季" },
                  { value: 3, label: "≥3季" },
                  { value: 1, label: "全部" },
                ] as const
              ).map((opt) => {
                const active = teammateMinSharedSeasons === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setTeammateMinSharedSeasons(opt.value)}
                    aria-pressed={active}
                    className={`cursor-pointer px-2 py-0.5 font-semibold transition-colors ${
                      active ? "bg-ink text-surface" : "text-ink-secondary hover:text-ink"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </fieldset>
          </div>
        )}
      </header>

      {/* Active View Body (mutually exclusive mount cleanly releases inactive RAF & Worker) */}
      {activeView === "timeline" ? (
        <>
          {/* Layer 1: Full-viewport Canvas2D Transfer Graph */}
          <canvas
            ref={canvasRef}
            aria-label="PEL 转会流动图谱画布"
            className="block h-full w-full touch-none"
          />

          {/* Layer 2: Left DOM Full-Color 20x20 Crest Swimlane Rail (Chamfer surface #2) */}
          {layout && (
            <TeamSwimlaneRail
              layout={layout}
              camera={camera}
              viewportHeight={viewportSize.height}
              hasActiveFocus={hasActiveFocus}
              relatedFranchiseIds={relatedFranchiseIds}
              selectedFilterFranchiseIds={selectedFilterFranchiseIdSet}
              focusedFranchiseId={focusedFranchiseId}
              selectedTransferEndpoints={selectedTransferEndpoints}
              onFocusFranchise={handleFocusFranchise}
            />
          )}

          {/* Layer 4: On-Demand Draggable 45° Chamfer Detail Card (Chamfer surface #3) */}
          <FocusDetailCard
            focusedPlayer={focusedPlayer}
            focusedFranchise={focusedFranchise}
            selectedTransfer={selectedTransfer}
            playerTransfers={playerTransfers}
            playerRelatedLaneCount={playerCrossClubFranchiseIds.size}
            collapseToFocusedLanes={collapseToFocusedLanes}
            onToggleCollapseLanes={() => setCollapseToFocusedLanes(!collapseToFocusedLanes)}
            franchiseById={franchiseById}
            playerById={playerById}
            franchiseTransferCount={franchiseStats.transfers}
            franchiseTopBidCount={franchiseStats.topBids}
            franchiseTopBidInCount={franchiseStats.topBidIn}
            franchiseTopBidOutCount={franchiseStats.topBidOut}
            franchiseChampionshipCount={franchiseStats.championships}
            clubFocusDirection={clubFocusDirection}
            clubVisibleEdgeCounts={clubVisibleEdgeCounts}
            clubCrossClubTransfers={clubCrossClubTransfers}
            clubRelatedLaneCount={clubCounterpartyFranchiseIds.size}
            onChangeClubFocusDirection={setClubFocusDirection}
            onSelectTransfer={handleToggleSelectTransferFromCard}
            onSwitchToTeammatesFocusPlayer={handleSwitchToTeammatesFocusPlayer}
            onClearFocus={clearFocus}
          />

          {/* Empty Filter State Overlay (Timeline) */}
          {!loading && !errorMessage && layout && layout.edges.length === 0 && (
            <div className="pointer-events-auto absolute inset-0 z-10 flex items-center justify-center">
              <div className="flex flex-col items-center gap-3 border border-border-strong bg-surface-elevated px-6 py-5 text-center shadow-sm">
                <div className="text-sm font-bold text-ink">当前筛选条件下暂无跨队转会记录</div>
                <p className="max-w-xs text-xs text-ink-muted">
                  所选赛季或俱乐部组合下没有符合条件的 PEL 俱乐部间跨队流动。
                </p>
                <div className="flex items-center gap-2 pt-1">
                  {clubFilterMode === "between" && selectedFranchiseIds.length >= 2 && (
                    <button
                      type="button"
                      onClick={() => setClubFilterMode("involving")}
                      className="cursor-pointer border border-border-default bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:border-border-strong"
                    >
                      切回「涉及所选」
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={resetTimelineFilters}
                    className="cursor-pointer bg-ink px-3 py-1.5 text-xs font-semibold text-surface hover:opacity-90"
                  >
                    重置筛选
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Layer 4b: Lightweight Hover Follow Tooltip */}
          <TransferHoverTooltip
            edge={hoverState.edge}
            screenPos={hoverState.screenPos}
            viewportWidth={viewportSize.width}
            viewportHeight={viewportSize.height}
            franchiseById={franchiseById}
          />

          {/* Layer 5: Bottom-Left Collapsible Minimap, Zoom Capsule & Restrained Telemetry (offset past 184px swimlane rail) */}
          <div className="pointer-events-auto absolute bottom-4 left-4 z-20 flex flex-col items-start gap-1.5 sm:left-[196px]">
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

            {layout && (
              <div className="border border-border-subtle bg-surface/90 px-2.5 py-1 font-mono text-[11px] text-ink-secondary tabular-nums">
                {layout.edges.length} 笔跨队转会 · {layout.lanes.length} 支俱乐部
              </div>
            )}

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
                aria-label="全景适配"
                className="cursor-pointer border-l border-border-subtle px-2.5 py-1.5 font-semibold text-ink-secondary hover:bg-surface-muted hover:text-ink"
              >
                适配
              </button>
            </div>
          </div>

          {/* Loading / Error State Overlay (Timeline) */}
          {loading && (
            <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center bg-canvas/75">
              <div className="border border-border-default bg-surface-elevated px-5 py-3 font-mono text-xs font-medium text-ink">
                正在载入 PEL 2021–2026 真实人员流动谱系数据...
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
        </>
      ) : (
        <TeammateArenaView
          graph={teammateGraph}
          loading={teammateLoading}
          errorMessage={teammateError}
          focusCommandSignal={teammateFocusSignal}
          onSwitchToTimelineFocusPlayer={handleSwitchToTimelineFocusPlayer}
        />
      )}

      {/* Persistent Bottom-Center Cmd+K Real Entity Quick Search Bar (works across both views) */}
      <EntityCommandBar
        open={isCommandOpen}
        onOpenChange={setCommandOpen}
        onSelectPlayer={handleFocusPlayer}
        onSelectFranchise={handleSelectFranchiseFromCommand}
      />
    </main>
  );
}
