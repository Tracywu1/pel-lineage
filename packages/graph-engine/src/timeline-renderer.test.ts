import { afterEach, describe, expect, it, vi } from "vitest";
import { Camera2D } from "./camera.js";
import { OffscreenLayerCache } from "./offscreen-layers.js";
import {
  generateSyntheticTimelineGraph,
  type SyntheticTimelineColumnMeta,
  type SyntheticTimelineEdgeMeta,
  type SyntheticTimelineLaneMeta,
} from "./synthetic.js";
import { buildTimelineLayout } from "./timeline-layout.js";
import {
  collectVisibleTimelineEdges,
  renderTimelineFrame,
  TimelineCanvasRenderer,
} from "./timeline-renderer.js";
import type { Canvas2DContextLike, TimelineStyleResolver } from "./types.js";

function createCountingContext(): Canvas2DContextLike & { drawCalls: number; blits: number } {
  const ctx: Canvas2DContextLike & { drawCalls: number; blits: number } = {
    fillStyle: "#000",
    strokeStyle: "#000",
    lineWidth: 1,
    lineCap: "butt",
    font: "11px sans-serif",
    textAlign: "left",
    textBaseline: "alphabetic",
    drawCalls: 0,
    blits: 0,
    save: () => {},
    restore: () => {},
    setTransform: () => {},
    translate: () => {},
    scale: () => {},
    beginPath: () => {},
    rect: () => {},
    clip: () => {},
    clearRect: () => {},
    fillRect: () => {
      ctx.drawCalls += 1;
    },
    strokeRect: () => {
      ctx.drawCalls += 1;
    },
    moveTo: () => {},
    lineTo: () => {},
    bezierCurveTo: () => {
      ctx.drawCalls += 1;
    },
    arc: () => {
      ctx.drawCalls += 1;
    },
    closePath: () => {},
    fill: () => {
      ctx.drawCalls += 1;
    },
    stroke: () => {
      ctx.drawCalls += 1;
    },
    setLineDash: () => {},
    fillText: () => {
      ctx.drawCalls += 1;
    },
    measureText: (text: string) => ({ width: text.length * 6.5 }),
    drawImage: () => {
      ctx.blits += 1;
    },
  };
  return ctx;
}

interface TestInteraction {
  readonly selectedEdgeId: string | null;
  readonly focusedEntityId: string | null;
  readonly selectedColumnId: string | null;
}

function createTestStyleResolver(): TimelineStyleResolver<
  SyntheticTimelineLaneMeta,
  SyntheticTimelineColumnMeta,
  SyntheticTimelineEdgeMeta,
  TestInteraction
> {
  return {
    theme: {
      canvasBg: "#F2F3F5",
      gridColor: "#D6DAE0",
      rulerBg: "#F2F3F5",
      rulerBorder: "#D6DAE0",
      rulerHoverBg: "#E7EBEF",
      rulerTickDefault: "#BCC3CE",
      rulerTickActive: "#0D0F12",
      rulerTextDefault: "#334155",
      rulerTextActive: "#0D0F12",
      rulerSelectedBar: "#0D0F12",
      columnHoverBand: "rgba(214, 218, 224, 0.34)",
      headerTitle: "LANES",
      headerTitleColor: "#64748B",
    },
    getBackgroundCacheSignature: (inter) =>
      inter.selectedEdgeId || inter.focusedEntityId ? "dimmed" : "idle",
    resolveLaneBaselineColor: (lane, inter) =>
      inter.focusedEntityId && lane.index === 0 ? "#BCC3CE" : "#D6DAE0",
    isColumnSelected: (col, inter) => inter.selectedColumnId === col.id,
    resolveContinuityLinks: (layout, inter, _hov, invZoom) => {
      if (!inter.focusedEntityId) return [];
      const first = layout.edges[0];
      const second = layout.edges[1];
      if (!first || !second) return [];
      return [
        {
          x0: first.curve.x1,
          y0: first.curve.y1,
          x1: second.curve.x0,
          y1: second.curve.y0,
          strokeColor: "#334155",
          lineWidth: 1.5 * invZoom,
          lineDash: [5 * invZoom, 4 * invZoom],
        },
      ];
    },
    resolveEdgeStyle: (edge, { interaction, lodLevel, isHovered }) => {
      const isSelected = interaction.selectedEdgeId === edge.id;
      const isFocused =
        interaction.focusedEntityId !== null && edge.meta.entityId === interaction.focusedEntityId;
      if (isSelected) {
        return {
          tier: "selected",
          strokeColor: "#0D0F12",
          lineWidth: 4.2,
          cutoutColor: "#FFFFFF",
          drawStartNode: true,
          drawEndNode: true,
          drawArrow: true,
          nodeRadius: 6,
          nodeFillColor: "#FFFFFF",
          emphasized: true,
          label: {
            text: `▸ ${edge.meta.label}`,
            priority: 1100,
            fillColor: "#0D0F12",
            textColor: "#FFFFFF",
            outerBorderColor: "#FFFFFF",
          },
        };
      }
      if (isFocused || isHovered) {
        return {
          tier: "active",
          strokeColor: "#0D0F12",
          lineWidth: 2.75,
          lineDash: isHovered ? undefined : [6, 4],
          drawStartNode: true,
          drawEndNode: true,
          drawArrow: lodLevel >= 1,
          nodeRadius: 4.5,
          nodeFillColor: "#FFFFFF",
          emphasized: true,
          label: {
            text: edge.meta.label,
            priority: 900,
            fillColor: "#0D0F12",
            textColor: "#FFFFFF",
          },
        };
      }
      if (edge.meta.isHighlighted) {
        return {
          tier: "accent",
          strokeColor: "#FF451A",
          lineWidth: 2.5,
          drawStartNode: lodLevel >= 1,
          drawEndNode: lodLevel >= 1,
          drawArrow: lodLevel === 2,
          nodeRadius: 4.5,
          nodeFillColor: "#FFFFFF",
          emphasized: true,
          label: {
            text: edge.meta.label,
            priority: 650,
            fillColor: "#FFFFFF",
            borderColor: "#FF451A",
            textColor: "#FF451A",
          },
        };
      }
      return {
        tier: "background",
        strokeColor: "#CBD0D6",
        lineWidth: 1.5,
        drawStartNode: lodLevel >= 1,
        drawEndNode: lodLevel >= 1,
        drawArrow: lodLevel === 2,
        nodeRadius: 2.6,
        nodeFillColor: "#FFFFFF",
        emphasized: false,
        label:
          lodLevel === 2
            ? {
                text: edge.meta.label,
                priority: 200,
                fillColor: "#FFFFFF",
                borderColor: "#BCC3CE",
                textColor: "#0D0F12",
              }
            : null,
      };
    },
  };
}

describe("timeline-renderer layered offscreen caching & viewport culling", () => {
  const originalOffscreen = globalThis.OffscreenCanvas;

  afterEach(() => {
    globalThis.OffscreenCanvas = originalOffscreen;
  });

  it("culls offscreen edges via Quadtree and hits Layer 0 & Layer 1 caches on hover updates", () => {
    class FakeOffscreenCanvas {
      public width: number;
      public height: number;
      private readonly offCtx = createCountingContext();
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
      }
      public getContext() {
        return this.offCtx;
      }
    }
    globalThis.OffscreenCanvas = FakeOffscreenCanvas as unknown as typeof OffscreenCanvas;

    const data = generateSyntheticTimelineGraph({
      laneCount: 20,
      columnCount: 16,
      edgeCount: 600,
      seed: 11,
    });
    const layout = buildTimelineLayout(data, {
      geometry: { laneHeight: 48, laneGap: 8, rulerHeight: 40, laneHeaderWidth: 184 },
      optimizeLaneOrder: true,
    });
    const resolver = createTestStyleResolver();
    const camera = new Camera2D({ initial: { x: -400, y: -200, zoom: 1.6 } });

    const baselineVisible = collectVisibleTimelineEdges(layout, camera, 1280, 720, false);
    const optimizedVisible = collectVisibleTimelineEdges(layout, camera, 1280, 720, true);
    expect(baselineVisible.length).toBe(600);
    expect(optimizedVisible.length).toBeLessThan(baselineVisible.length * 0.5);

    const caches = {
      staticLayer: new OffscreenLayerCache(),
      backgroundEdgesLayer: new OffscreenLayerCache(),
    };

    const ctx1 = createCountingContext();
    const firstEdge = layout.edges[0];
    const m1 = renderTimelineFrame({
      ctx: ctx1,
      layout,
      camera,
      styleResolver: resolver,
      interaction: {
        selectedEdgeId: firstEdge?.id ?? null,
        focusedEntityId: firstEdge?.meta.entityId ?? null,
        selectedColumnId: "col-0",
      },
      hoveredColumnId: "col-1",
      viewportWidth: 1280,
      viewportHeight: 720,
      dpr: 2,
      enableOptimization: true,
      enableOffscreenCache: true,
      caches,
    });

    expect(m1.layer0CacheHit).toBe(false);
    expect(m1.layer1CacheHit).toBe(false);
    expect(ctx1.blits).toBe(2);

    // Hovering an edge with identical camera & focus signature must HIT both Layer 0 & Layer 1!
    const ctx2 = createCountingContext();
    const m2 = renderTimelineFrame({
      ctx: ctx2,
      layout,
      camera,
      styleResolver: resolver,
      interaction: {
        selectedEdgeId: firstEdge?.id ?? null,
        focusedEntityId: firstEdge?.meta.entityId ?? null,
        selectedColumnId: "col-0",
      },
      hoveredEdgeId: layout.edges[1]?.id ?? null,
      viewportWidth: 1280,
      viewportHeight: 720,
      dpr: 2,
      enableOptimization: true,
      enableOffscreenCache: true,
      caches,
    });

    expect(m2.layer0CacheHit).toBe(true);
    expect(m2.layer1CacheHit).toBe(true);
    expect(ctx2.blits).toBe(2);

    // Baseline unoptimized mode without offscreen cache also succeeds cleanly
    const ctxBase = createCountingContext();
    const mBase = renderTimelineFrame({
      ctx: ctxBase,
      layout,
      camera,
      styleResolver: resolver,
      interaction: { selectedEdgeId: null, focusedEntityId: null, selectedColumnId: null },
      viewportWidth: 1280,
      viewportHeight: 720,
      dpr: 1,
      enableOptimization: false,
      enableOffscreenCache: false,
    });
    expect(mBase.visibleEdges).toBe(600);
    expect(mBase.offscreenCacheEnabled).toBe(false);

    // Null layout path
    const mNull = renderTimelineFrame({
      ctx: ctxBase,
      layout: null,
      camera,
      styleResolver: resolver,
      interaction: { selectedEdgeId: null, focusedEntityId: null, selectedColumnId: null },
      viewportWidth: 1280,
      viewportHeight: 720,
      dpr: 1,
      enableOptimization: true,
    });
    expect(mNull.totalEdges).toBe(0);
    vi.restoreAllMocks();
  });

  it("drives TimelineCanvasRenderer lifecycle, camera helpers, ruler quick-filter, and pointer picking", () => {
    const stubCtx = createCountingContext();
    const listeners = new Map<string, Set<(e: unknown) => void>>();
    const capturedPointers = new Set<number>();

    const fakeCanvas = {
      width: 0,
      height: 0,
      style: { cursor: "default" },
      getContext: () => stubCtx,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
      addEventListener: (type: string, fn: (e: unknown) => void) => {
        let set = listeners.get(type);
        if (!set) {
          set = new Set();
          listeners.set(type, set);
        }
        set.add(fn);
      },
      removeEventListener: (type: string, fn: (e: unknown) => void) => {
        listeners.get(type)?.delete(fn);
      },
      setPointerCapture: (id: number) => capturedPointers.add(id),
      hasPointerCapture: (id: number) => capturedPointers.has(id),
      releasePointerCapture: (id: number) => capturedPointers.delete(id),
    };

    const rafQueue: Array<(t: number) => void> = [];
    const origWindow = globalThis.window;
    globalThis.window = {
      devicePixelRatio: 1,
      requestAnimationFrame: (cb: (t: number) => void) => {
        rafQueue.push(cb);
        return rafQueue.length;
      },
      cancelAnimationFrame: () => {},
    } as unknown as Window & typeof globalThis;

    const flushRaf = () => {
      let guard = 0;
      while (rafQueue.length > 0 && guard < 10) {
        const cb = rafQueue.shift();
        cb?.(performance.now());
        guard += 1;
      }
    };

    const emit = (type: string, ev: Record<string, unknown>) => {
      for (const fn of listeners.get(type) ?? []) {
        fn(ev);
      }
    };

    try {
      const onSelectEdge = vi.fn();
      const onHoverEdge = vi.fn();
      const onClickColumn = vi.fn();
      const onHoverColumn = vi.fn();
      const onSelectBackground = vi.fn();
      const onCameraChange = vi.fn();

      const resolver = createTestStyleResolver();
      const renderer = new TimelineCanvasRenderer({
        canvas: fakeCanvas as unknown as HTMLCanvasElement,
        styleResolver: resolver,
        initialInteraction: {
          selectedEdgeId: null,
          focusedEntityId: null,
          selectedColumnId: null,
        },
        callbacks: {
          onSelectEdge,
          onHoverEdge,
          onClickColumn,
          onHoverColumn,
          onSelectBackground,
          onCameraChange,
        },
      });

      const data = generateSyntheticTimelineGraph({
        laneCount: 6,
        columnCount: 4,
        edgeCount: 24,
        seed: 5,
      });
      const layout = buildTimelineLayout(data, {
        geometry: { laneHeight: 48, laneGap: 8, rulerHeight: 40, laneHeaderWidth: 184 },
      });

      renderer.setLayout(layout, true);
      renderer.setStyleResolver(resolver);
      renderer.setEnableOptimization(false);
      renderer.setEnableOptimization(true);
      renderer.setEnableOffscreenCache(false);
      renderer.setEnableOffscreenCache(true);
      renderer.setInteraction(
        { selectedEdgeId: null, focusedEntityId: null, selectedColumnId: "col-0" },
        true,
      );
      expect(renderer.getViewportSize()).toEqual({ width: 1280, height: 720 });

      // Camera helpers
      renderer.panToCameraState({ x: 0, y: 0, zoom: 1 }, false);
      renderer.zoomBy(1.1);
      renderer.focusEdges(layout.edges.slice(0, 3), false);
      if (layout.edges[0]) renderer.focusEdge(layout.edges[0].id, false);
      if (layout.lanes[0]) renderer.focusLane(layout.lanes[0].id, false);
      renderer.fitAll(true);
      flushRaf();
      expect(renderer.getLastFrameMetrics().totalEdges).toBe(layout.edges.length);

      // Ruler hover & click quick-filter
      renderer.panToCameraState({ x: 200, y: 0, zoom: 1 }, false);
      const col0 = layout.columns[0];
      if (col0) {
        const colScreenX = col0.x + 200;
        emit("pointermove", { pointerId: 1, clientX: colScreenX, clientY: 18 });
        flushRaf();
        expect(onHoverColumn).toHaveBeenCalled();

        emit("pointerdown", { button: 0, pointerId: 1, clientX: colScreenX, clientY: 18 });
        emit("pointerup", { button: 0, pointerId: 1, clientX: colScreenX, clientY: 18 });
        expect(onClickColumn).toHaveBeenCalledWith(col0);
      }

      // Hover in lane header area clears hover
      emit("pointermove", { pointerId: 1, clientX: 50, clientY: 100 });
      flushRaf();

      // Click directly on an edge midpoint
      const firstEdge = layout.edges[0];
      if (firstEdge) {
        const cam = renderer.camera.getState();
        const midX =
          (firstEdge.curve.x0 +
            3 * firstEdge.curve.cx1 +
            3 * firstEdge.curve.cx2 +
            firstEdge.curve.x1) /
          8;
        const midY =
          (firstEdge.curve.y0 +
            3 * firstEdge.curve.cy1 +
            3 * firstEdge.curve.cy2 +
            firstEdge.curve.y1) /
          8;
        const sx = midX * cam.zoom + cam.x;
        const sy = midY * cam.zoom + cam.y;
        emit("pointermove", { pointerId: 1, clientX: sx, clientY: sy });
        flushRaf();
        emit("pointerdown", { button: 0, pointerId: 1, clientX: sx, clientY: sy });
        emit("pointerup", { button: 0, pointerId: 1, clientX: sx, clientY: sy });
        expect(onSelectEdge).toHaveBeenCalled();
      }

      // Click empty background
      emit("pointerdown", { button: 0, pointerId: 2, clientX: 1260, clientY: 700 });
      emit("pointerup", { button: 0, pointerId: 2, clientX: 1260, clientY: 700 });
      expect(onSelectBackground).toHaveBeenCalled();

      // Drag pan + wheel zoom + dblclick + pointerleave
      emit("pointerdown", { button: 0, pointerId: 3, clientX: 500, clientY: 300 });
      emit("pointermove", { pointerId: 3, clientX: 540, clientY: 320 });
      emit("pointerup", { button: 0, pointerId: 3, clientX: 540, clientY: 320 });
      emit("wheel", { clientX: 600, clientY: 300, deltaY: -120, preventDefault: vi.fn() });
      emit("dblclick", { clientX: 1260, clientY: 700 });
      emit("pointerleave", {});
      flushRaf();

      renderer.destroy();
    } finally {
      globalThis.window = origWindow;
    }
  });
});
