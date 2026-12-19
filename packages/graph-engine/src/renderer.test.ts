import type { TransferGraphResponse } from "@pel/shared";
import { describe, expect, it } from "vitest";
import { computePortraitCoverCrop, derivePlayerMonogram } from "./avatar-cache.js";
import { evaluateCubicBezier, hitTestEdge } from "./bezier.js";
import { Camera2D } from "./camera.js";
import { buildTimelineLayout } from "./layout.js";
import {
  buildAndResolveEdgeLabels,
  collectVisibleEdges,
  formatCanvasFee,
  resolveLodLevel,
} from "./renderer.js";
import { computePathEdgeBadgePlacement } from "./teammate-renderer.js";

function createSampleGraph(): TransferGraphResponse {
  return {
    franchises: [
      {
        id: "f-a",
        canonicalCode: "NV",
        canonicalNameZh: "上海NV",
        canonicalNameEn: "Nova Esports",
        logoUrl: "/logos/nv.png",
        brandColor: "#6D28D9",
        homeCity: "上海",
        isActive: true,
        liquipediaPage: "Nova_Esports",
        foundedDate: "2020-01-01",
      },
      {
        id: "f-b",
        canonicalCode: "LGD",
        canonicalNameZh: "杭州LGD",
        canonicalNameEn: "LGD Gaming",
        logoUrl: "/logos/lgd.png",
        brandColor: "#DC2626",
        homeCity: "杭州",
        isActive: true,
        liquipediaPage: "LGD_Gaming",
        foundedDate: "2020-01-01",
      },
      {
        id: "f-c",
        canonicalCode: "TT",
        canonicalNameZh: "广州TT",
        canonicalNameEn: "TT Gaming",
        logoUrl: "/logos/tt.png",
        brandColor: "#2563EB",
        homeCity: "广州",
        isActive: true,
        liquipediaPage: "TT_Gaming",
        foundedDate: "2020-01-01",
      },
      {
        id: "f-d",
        canonicalCode: "WBG",
        canonicalNameZh: "北京WBG",
        canonicalNameEn: "Weibo Gaming",
        logoUrl: "/logos/wbg.png",
        brandColor: "#EA580C",
        homeCity: "北京",
        isActive: true,
        liquipediaPage: "Weibo_Gaming",
        foundedDate: "2020-01-01",
      },
    ],
    teamIdentities: [],
    seasons: [
      { code: "2022-Spring", label: "2022 春", year: 2022, order: 1 },
      { code: "2022-Summer", label: "2022 夏", year: 2022, order: 2 },
      { code: "2023-Spring", label: "2023 春", year: 2023, order: 3 },
    ],
    players: [
      {
        id: "p-chengc",
        liquipediaSlug: "ChengC",
        currentHandle: "诚c",
        realNameZh: "糜加诚",
        realNamePinyin: "Mi Jiacheng",
        nationality: "CN",
        primaryRole: "player",
        status: "active",
        currentFranchiseId: "f-b",
        avatarUrl: null,
      },
      {
        id: "p-suk",
        liquipediaSlug: "Suk",
        currentHandle: "Suk",
        realNameZh: "冯姝杰",
        realNamePinyin: "Feng Shujie",
        nationality: "CN",
        primaryRole: "player",
        status: "active",
        currentFranchiseId: "f-d",
        avatarUrl: null,
      },
    ],
    transfers: [
      {
        id: 1,
        playerId: "p-chengc",
        fromFranchiseId: "f-a",
        toFranchiseId: "f-c",
        fromExternalTeam: null,
        toExternalTeam: null,
        transferDate: "2022-02-10",
        rawDateText: "2022-02-10",
        datePrecision: "day",
        seasonCode: "2022-Spring",
        windowType: "spring",
        transferType: "permanent",
        roleFrom: "player",
        roleTo: "player",
        feeCny: 11_780_000,
        feeSource: "official",
        feeSourceNote: null,
        isTopBid: true,
        sourceUrl: null,
        notes: null,
      },
      {
        id: 2,
        playerId: "p-suk",
        fromFranchiseId: "f-b",
        toFranchiseId: "f-d",
        fromExternalTeam: null,
        toExternalTeam: null,
        transferDate: "2022-02-12",
        rawDateText: "2022-02-12",
        datePrecision: "day",
        seasonCode: "2022-Spring",
        windowType: "spring",
        transferType: "permanent",
        roleFrom: "player",
        roleTo: "player",
        feeCny: 5_000_000,
        feeSource: "community_reported",
        feeSourceNote: "媒报测试",
        isTopBid: false,
        sourceUrl: null,
        notes: null,
      },
    ],
  };
}

describe("LOD resolution, fee formatting, viewport culling & label placement", () => {
  it("classifies zoom into 3 distinct LOD tiers", () => {
    expect(resolveLodLevel(0.4)).toBe(0);
    expect(resolveLodLevel(0.54)).toBe(0);
    expect(resolveLodLevel(0.55)).toBe(1);
    expect(resolveLodLevel(1.0)).toBe(1);
    expect(resolveLodLevel(1.14)).toBe(1);
    expect(resolveLodLevel(1.15)).toBe(2);
    expect(resolveLodLevel(2.4)).toBe(2);
  });

  it("formats marquee fees uniformly in Chinese 万 units for canvas labels", () => {
    expect(formatCanvasFee(11_780_000)).toBe("¥1,178万");
    expect(formatCanvasFee(10_000_000)).toBe("¥1,000万");
    expect(formatCanvasFee(680_000)).toBe("¥68万");
    expect(formatCanvasFee(null)).toBeNull();
    expect(formatCanvasFee(0)).toBeNull();
  });

  it("derives crisp player monograms, portrait cover crops, and normal-offset path badges", () => {
    expect(derivePlayerMonogram("诚c")).toBe("诚");
    expect(derivePlayerMonogram("Paraboy")).toBe("PB");
    expect(derivePlayerMonogram("FlowerC")).toBe("FC");
    expect(derivePlayerMonogram("86")).toBe("86");
    expect(derivePlayerMonogram("Order")).toBe("OR");

    // Square/landscape image uses standard vertical bias cover crop
    const squareCrop = computePortraitCoverCrop(200, 220, 0.2);
    expect(squareCrop).toEqual({ sx: 0, sy: 4, sw: 200, sh: 200 });

    // Tall half-body cutout (e.g. 360x650) zooms tightly onto head & upper shoulders
    const tallCrop = computePortraitCoverCrop(360, 650, 0.2);
    expect(tallCrop).toEqual({ sx: 58, sy: 26, sw: 245, sh: 245 });

    // Close path nodes displace the badge along the edge normal
    const closeBadge = computePathEdgeBadgePlacement({
      sx: 100,
      sy: 200,
      tx: 160,
      ty: 200,
      badgeWidth: 96,
      badgeHeight: 18,
      startNodeRadiusPx: 18,
      endNodeRadiusPx: 15,
      edgeIndex: 0,
      viewportCenterX: 600,
      viewportCenterY: 400,
    });
    expect(closeBadge.displaced).toBe(true);
    expect(Math.abs(closeBadge.centerY - closeBadge.midY)).toBeGreaterThanOrEqual(24);

    // Far path nodes keep the badge centered on the edge midpoint
    const farBadge = computePathEdgeBadgePlacement({
      sx: 100,
      sy: 200,
      tx: 420,
      ty: 200,
      badgeWidth: 96,
      badgeHeight: 18,
      startNodeRadiusPx: 18,
      endNodeRadiusPx: 15,
      edgeIndex: 0,
      viewportCenterX: 600,
      viewportCenterY: 400,
    });
    expect(farBadge.displaced).toBe(false);
    expect(farBadge.centerX).toBe(260);
    expect(farBadge.centerY).toBe(200);
  });

  it("culls offscreen edges via Quadtree and filters labels by LOD tier", () => {
    const graph = createSampleGraph();
    const layout = buildTimelineLayout(graph, { optimizeLaneOrder: true });
    expect(layout.laneOptimization.optimizedCrossings).toBe(0);

    // Camera zoomed far away to the right -> 0 visible edges when optimized, 2 when baseline
    const offscreenCam = new Camera2D({ initial: { x: -3000, y: 0, zoom: 1.5 } });
    expect(collectVisibleEdges(layout, offscreenCam, 1280, 720, true).length).toBe(0);
    expect(collectVisibleEdges(layout, offscreenCam, 1280, 720, false).length).toBe(2);

    // Camera framing all edges
    const framingCam = new Camera2D({ initial: { x: 200, y: 0, zoom: 1.0 } });
    const visible = collectVisibleEdges(layout, framingCam, 1280, 720, true);
    expect(visible.length).toBe(2);

    const noHighlight = {
      focusedPlayerId: null,
      focusedFranchiseId: null,
      selectedTransferId: null,
      hoveredTransferId: null,
    };

    // LOD 1: only marquee top-bid label (诚c ¥1,178万) appears when nothing is focused
    const lod1Labels = buildAndResolveEdgeLabels(
      visible,
      framingCam.getState(),
      1,
      noHighlight,
      null,
      1280,
      720,
    );
    expect(lod1Labels.length).toBe(1);
    expect(lod1Labels[0]?.meta.text).toBe("诚c ¥1,178万");

    // LOD 2: both marquee and regular player labels appear without overlap (including 媒报 suffix)
    const lod2Labels = buildAndResolveEdgeLabels(
      visible,
      { x: 200, y: 0, zoom: 1.4 },
      2,
      noHighlight,
      null,
      1280,
      720,
    );
    expect(lod2Labels.length).toBe(2);
    expect(lod2Labels.some((l) => l.meta.text === "Suk ¥500万 媒报")).toBe(true);

    // When focusing a club, suppress all floating marquee callouts (even in LOD 1 / LOD 2)
    const clubFocusLabels = buildAndResolveEdgeLabels(
      visible,
      { x: 200, y: 0, zoom: 1.4 },
      2,
      {
        focusedPlayerId: null,
        focusedFranchiseId: "f-d",
        selectedTransferId: null,
        hoveredTransferId: null,
      },
      null,
      1280,
      720,
    );
    expect(clubFocusLabels).toHaveLength(0);

    // When focusing a player (Suk), suppress unrelated marquee labels (诚c) and format as season + fee
    const playerFocusLabels = buildAndResolveEdgeLabels(
      visible,
      framingCam.getState(),
      1,
      {
        focusedPlayerId: "p-suk",
        focusedFranchiseId: null,
        selectedTransferId: null,
        hoveredTransferId: null,
      },
      null,
      1280,
      720,
    );
    expect(playerFocusLabels).toHaveLength(1);
    expect(playerFocusLabels[0]?.meta.text).toBe("2022 春 · ¥500万 媒报");
  });

  it("filters seasons, clubs (involving vs between), collapsed lanes, and enforces focus-locked hit-testing", () => {
    const graph = createSampleGraph();

    // 1. Season multi-select filter
    const springOnly = buildTimelineLayout(graph, { seasonCodes: ["2022-Spring"] });
    expect(springOnly.seasons.map((s) => s.code)).toEqual(["2022-Spring"]);
    expect(springOnly.edges).toHaveLength(2);

    const summerOnly = buildTimelineLayout(graph, { seasonCodes: ["2022-Summer"] });
    expect(summerOnly.seasons.map((s) => s.code)).toEqual(["2022-Summer"]);
    expect(summerOnly.edges).toHaveLength(0);

    // 2. Club multi-select filter: default "involving" retains counterparty lanes
    const involvingNv = buildTimelineLayout(graph, {
      franchiseIds: ["f-a"],
      clubFilterMode: "involving",
    });
    expect(involvingNv.edges.map((e) => e.transfer.id)).toEqual([1]);
    expect(involvingNv.lanes.map((l) => l.franchiseId).sort()).toEqual(["f-a", "f-c"]);

    // 3. Club multi-select filter: "between" strictly retains edges inside selected club set
    const betweenNvLgd = buildTimelineLayout(graph, {
      franchiseIds: ["f-a", "f-b"],
      clubFilterMode: "between",
    });
    expect(betweenNvLgd.lanes.map((l) => l.franchiseId).sort()).toEqual(["f-a", "f-b"]);
    expect(betweenNvLgd.edges).toHaveLength(0);

    const betweenNvTt = buildTimelineLayout(graph, {
      franchiseIds: ["f-a", "f-c"],
      clubFilterMode: "between",
    });
    expect(betweenNvTt.edges.map((e) => e.transfer.id)).toEqual([1]);

    // 4. Collapsed lanes override (e.g. player focus "收拢关联泳道")
    const collapsedToSuk = buildTimelineLayout(graph, { visibleFranchiseIds: ["f-b", "f-d"] });
    expect(collapsedToSuk.lanes.map((l) => l.franchiseId).sort()).toEqual(["f-b", "f-d"]);
    expect(collapsedToSuk.edges.map((e) => e.transfer.id)).toEqual([2]);

    // 5. Focus-locked hit-testing ignores non-focused players and respects club direction filter
    const fullLayout = buildTimelineLayout(graph, { optimizeLaneOrder: false });
    const chengEdge = fullLayout.edges.find((e) => e.transfer.id === 1);
    const sukEdge = fullLayout.edges.find((e) => e.transfer.id === 2);
    expect(chengEdge).toBeDefined();
    expect(sukEdge).toBeDefined();
    if (!chengEdge || !sukEdge) {
      return;
    }

    const sukMid = evaluateCubicBezier(sukEdge.curve, 0.5);

    // While focused on Suk, hovering directly on ChengC's start anchor (on lane f-a) returns null under lockToFocus
    const lockedMiss = hitTestEdge(
      fullLayout.edgeQuadtree,
      chengEdge.curve.x0,
      chengEdge.curve.y0,
      {
        zoom: 1,
        tolerancePx: 6,
        focus: { focusedPlayerId: "p-suk", lockToFocus: true },
      },
    );
    expect(lockedMiss).toBeNull();

    // Hovering over Suk's own curve still hits normally
    const lockedHit = hitTestEdge(fullLayout.edgeQuadtree, sukMid.x, sukMid.y, {
      zoom: 1,
      tolerancePx: 10,
      focus: { focusedPlayerId: "p-suk", lockToFocus: true },
    });
    expect(lockedHit?.edge.transfer.id).toBe(2);

    // While focused on club f-d (WBG) with direction "out", incoming transfer #2 (f-b -> f-d) is ignored
    const clubOutMiss = hitTestEdge(fullLayout.edgeQuadtree, sukMid.x, sukMid.y, {
      zoom: 1,
      tolerancePx: 10,
      focus: { focusedFranchiseId: "f-d", clubFocusDirection: "out", lockToFocus: true },
    });
    expect(clubOutMiss).toBeNull();

    // With direction "in", transfer #2 hits cleanly
    const clubInHit = hitTestEdge(fullLayout.edgeQuadtree, sukMid.x, sukMid.y, {
      zoom: 1,
      tolerancePx: 10,
      focus: { focusedFranchiseId: "f-d", clubFocusDirection: "in", lockToFocus: true },
    });
    expect(clubInHit?.edge.transfer.id).toBe(2);
  });

  it("excludes single-ended stubs, hides 0-transfer lanes, and adapts spacing to viewport", () => {
    const graph = createSampleGraph();
    // Add an extra club with only single-ended debut + release transfers (0 cross-club transfers)
    graph.franchises.push({
      id: "f-empty",
      canonicalCode: "EMPTY",
      canonicalNameZh: "空队",
      canonicalNameEn: "Empty Club",
      logoUrl: "/logos/empty.png",
      brandColor: "#64748B",
      homeCity: null,
      isActive: false,
      liquipediaPage: "Empty_Club",
      foundedDate: null,
    });
    graph.transfers.push(
      {
        id: 10,
        playerId: "p-chengc",
        fromFranchiseId: null,
        toFranchiseId: "f-empty",
        fromExternalTeam: null,
        toExternalTeam: null,
        transferDate: "2022-03-01",
        rawDateText: "2022-03-01",
        datePrecision: "day",
        seasonCode: "2022-Spring",
        windowType: "spring",
        transferType: "debut_join",
        roleFrom: null,
        roleTo: "player",
        feeCny: null,
        feeSource: "undisclosed",
        feeSourceNote: null,
        isTopBid: false,
        sourceUrl: null,
        notes: null,
      },
      {
        id: 11,
        playerId: "p-chengc",
        fromFranchiseId: "f-empty",
        toFranchiseId: null,
        fromExternalTeam: null,
        toExternalTeam: null,
        transferDate: "2022-04-01",
        rawDateText: "2022-04-01",
        datePrecision: "day",
        seasonCode: "2022-Spring",
        windowType: "spring",
        transferType: "release",
        roleFrom: "player",
        roleTo: null,
        feeCny: null,
        feeSource: "undisclosed",
        feeSourceNote: null,
        isTopBid: false,
        sourceUrl: null,
        notes: null,
      },
    );

    const layout = buildTimelineLayout(graph, {
      viewport: { width: 1440, height: 860 },
    });

    // Only the 2 cross-club edges remain; single-ended stubs & empty club lane are hidden
    expect(layout.edges.map((e) => e.transfer.id)).toEqual([1, 2]);
    expect(layout.lanes.some((l) => l.franchiseId === "f-empty")).toBe(false);

    // Viewport-adaptive spacing widens columns & pitches beyond base 176px / 56px for compact subsets
    const singleSeasonLayout = buildTimelineLayout(graph, {
      seasonCodes: ["2022-Spring"],
      viewport: { width: 1440, height: 860 },
    });
    expect(singleSeasonLayout.seasonColumnWidth).toBeGreaterThan(176);
    expect(singleSeasonLayout.lanePitch).toBeGreaterThan(56);
  });

  it("distinguishes the explicitly selected transfer from sibling transfers of the same player", () => {
    const graph = createSampleGraph();
    // Give ChengC a second cross-club transfer in 2022-Summer so he has 2 career arcs
    graph.transfers.push({
      id: 3,
      playerId: "p-chengc",
      fromFranchiseId: "f-c",
      toFranchiseId: "f-d",
      fromExternalTeam: null,
      toExternalTeam: null,
      transferDate: "2022-06-15",
      rawDateText: "2022-06-15",
      datePrecision: "day",
      seasonCode: "2022-Summer",
      windowType: "summer",
      transferType: "permanent",
      roleFrom: "player",
      roleTo: "player",
      feeCny: null,
      feeSource: "undisclosed",
      feeSourceNote: null,
      isTopBid: false,
      sourceUrl: null,
      notes: null,
    });

    const layout = buildTimelineLayout(graph, { optimizeLaneOrder: false });
    const labels = buildAndResolveEdgeLabels(
      layout.edges,
      { x: 200, y: 0, zoom: 1.0 },
      1,
      {
        focusedPlayerId: "p-chengc",
        focusedFranchiseId: null,
        selectedTransferId: 3,
        hoveredTransferId: null,
      },
      null,
      1280,
      720,
    );

    const selectedLabel = labels.find((l) => l.meta.edge.transfer.id === 3);
    const siblingLabel = labels.find((l) => l.meta.edge.transfer.id === 1);
    expect(selectedLabel?.meta.isSelected).toBe(true);
    expect(selectedLabel?.meta.isSecondaryCareer).toBe(false);
    expect(selectedLabel?.meta.text).toBe("▸ 2022 夏");

    expect(siblingLabel?.meta.isSelected).toBe(false);
    expect(siblingLabel?.meta.isSecondaryCareer).toBe(true);
    expect(siblingLabel?.meta.text).toBe("2022 春 · ¥1,178万");
  });
});
