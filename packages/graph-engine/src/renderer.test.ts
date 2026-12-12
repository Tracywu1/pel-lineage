import type { TransferGraphResponse } from "@pel/shared";
import { describe, expect, it } from "vitest";
import { Camera2D } from "./camera.js";
import { buildTimelineLayout } from "./layout.js";
import {
  buildAndResolveEdgeLabels,
  collectVisibleEdges,
  formatCanvasFee,
  resolveLodLevel,
} from "./renderer.js";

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
      },
    ],
    transfers: [
      {
        id: 1,
        playerId: "p-chengc",
        fromFranchiseId: "f-a",
        toFranchiseId: "f-c",
        transferDate: "2022-02-10",
        rawDateText: "2022-02-10",
        datePrecision: "day",
        seasonCode: "2022-Spring",
        windowType: "spring",
        transferType: "permanent",
        roleFrom: "player",
        roleTo: "player",
        feeCny: 11_780_000,
        isTopBid: true,
        sourceUrl: null,
        notes: null,
      },
      {
        id: 2,
        playerId: "p-suk",
        fromFranchiseId: "f-b",
        toFranchiseId: "f-d",
        transferDate: "2022-02-12",
        rawDateText: "2022-02-12",
        datePrecision: "day",
        seasonCode: "2022-Spring",
        windowType: "spring",
        transferType: "permanent",
        roleFrom: "player",
        roleTo: "player",
        feeCny: 5_000_000,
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

  it("formats marquee fees cleanly for canvas labels", () => {
    expect(formatCanvasFee(11_780_000)).toBe("¥11.78M");
    expect(formatCanvasFee(10_000_000)).toBe("¥10M");
    expect(formatCanvasFee(650_000)).toBe("¥65万");
    expect(formatCanvasFee(null)).toBeNull();
    expect(formatCanvasFee(0)).toBeNull();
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

    // LOD 1: only marquee top-bid label (诚c ¥11.78M) appears when nothing is focused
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
    expect(lod1Labels[0]?.meta.text).toBe("诚c ¥11.78M");

    // LOD 2: both marquee and regular player labels appear without overlap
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
  });
});
