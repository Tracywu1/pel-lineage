import type { TransferGraphResponse } from "@pel/shared";
import { describe, expect, it } from "vitest";
import { computePortraitCoverCrop, derivePlayerMonogram } from "./avatar-cache.js";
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

    // When focusing a player (Suk), suppress unrelated marquee labels (诚c) and show only Suk's trajectory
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
    expect(playerFocusLabels[0]?.meta.text).toBe("Suk ¥500万 媒报");
  });
});
