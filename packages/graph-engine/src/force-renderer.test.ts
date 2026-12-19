import { afterEach, describe, expect, it, vi } from "vitest";
import { Camera2D } from "./camera.js";
import { ForceSimulation } from "./force-layout.js";
import {
  buildEdgePositionQuadtree,
  buildNodePositionQuadtree,
  computePathEdgeBadgePlacement,
  computePositionsBounds,
  ForceCanvasRenderer,
  renderForceFrame,
} from "./force-renderer.js";
import { OffscreenLayerCache } from "./offscreen-layers.js";
import {
  generateSyntheticForceGraph,
  type SyntheticForceEdgeMeta,
  type SyntheticForceNodeMeta,
} from "./synthetic.js";
import type { Canvas2DContextLike, ForceStyleResolver } from "./types.js";

function createStubContext(): Canvas2DContextLike & { blits: number; strokes: number } {
  const ctx: Canvas2DContextLike & { blits: number; strokes: number } = {
    fillStyle: "#000",
    strokeStyle: "#000",
    lineWidth: 1,
    lineCap: "butt",
    font: "11px sans-serif",
    textAlign: "left",
    textBaseline: "alphabetic",
    blits: 0,
    strokes: 0,
    save: () => {},
    restore: () => {},
    setTransform: () => {},
    translate: () => {},
    scale: () => {},
    beginPath: () => {},
    rect: () => {},
    clip: () => {},
    clearRect: () => {},
    fillRect: () => {},
    strokeRect: () => {},
    moveTo: () => {},
    lineTo: () => {},
    bezierCurveTo: () => {},
    arc: () => {},
    closePath: () => {},
    fill: () => {},
    stroke: () => {
      ctx.strokes += 1;
    },
    setLineDash: () => {},
    fillText: () => {},
    measureText: (t: string) => ({ width: t.length * 6 }),
    drawImage: () => {
      ctx.blits += 1;
    },
  };
  return ctx;
}

interface ForceTestInteraction {
  readonly focusedNodeId: string | null;
  readonly pathEdgeIds: ReadonlySet<string>;
  readonly pathNodeIds: ReadonlySet<string>;
}

function createForceStyleResolver(): ForceStyleResolver<
  SyntheticForceNodeMeta,
  SyntheticForceEdgeMeta,
  ForceTestInteraction
> {
  return {
    theme: {
      canvasBg: "#F2F3F5",
      gridColor: "#D6DAE0",
      surfaceElevated: "#FFFFFF",
      surfaceMuted: "#E7EBEF",
      dimmedVeilColor: "rgba(242, 243, 245, 0.52)",
    },
    getBackgroundCacheSignature: (inter) =>
      inter.focusedNodeId || inter.pathNodeIds.size > 0 ? "focused" : "idle",
    resolveClusterWatermark: (clusterId, count, ctx) =>
      ctx.interaction.focusedNodeId === null && count >= 4
        ? { text: clusterId.toUpperCase(), color: "rgba(15, 23, 42, 0.13)" }
        : null,
    resolveEdgeStyle: (edge, ctx) => {
      if (ctx.interaction.pathEdgeIds.has(edge.id)) {
        return {
          tier: "path",
          strokeColor: "#FF451A",
          lineWidth: 3.2,
          underStrokeColor: "#FFFFFF",
          underStrokeWidth: 5.6,
          badge: {
            text: `W:${edge.weight}`,
            fillColor: "#FFFFFF",
            borderColor: "#FF451A",
            textColor: "#0D0F12",
            leaderColor: "#FF451A",
          },
        };
      }
      if (
        ctx.interaction.focusedNodeId &&
        (edge.source === ctx.interaction.focusedNodeId ||
          edge.target === ctx.interaction.focusedNodeId)
      ) {
        return { tier: "focus", strokeColor: "#0D0F12", lineWidth: 2.0 };
      }
      return { tier: "background", strokeColor: "#CBD0D6", lineWidth: 0.9 };
    },
    resolveNodeStyle: (node, ctx) => {
      const inPath = ctx.interaction.pathNodeIds.has(node.id);
      const isFocused = ctx.interaction.focusedNodeId === node.id;
      const hasDim = ctx.interaction.focusedNodeId !== null || ctx.interaction.pathNodeIds.size > 0;
      if (inPath || isFocused) {
        return {
          tier: "highlighted",
          radius: node.radius + 2,
          minScreenRadius: 15,
          showSprite: false,
          fillColor: inPath ? "#FF451A" : "#0D0F12",
          ringColor: inPath ? "#FF451A" : "#0D0F12",
          ringWidth: 2.4,
          whiteHaloWidth: 2.4,
          outerHairlineColor: "#0D0F12",
          outerHairlineWidth: 1,
          label: {
            text: node.meta.label,
            priority: 1200,
            fillColor: inPath ? "#FF451A" : "#0D0F12",
            textColor: "#FFFFFF",
            bypassBadgeAvoidance: inPath,
          },
        };
      }
      if (hasDim) {
        return {
          tier: "dimmed",
          radius: node.radius * 0.9,
          showSprite: false,
          fillColor: "#E7EBEF",
          ringColor: "#CBD0D6",
          ringWidth: 1.1,
        };
      }
      if (node.meta.isHub) {
        return {
          tier: "featured",
          radius: node.radius + 1,
          minScreenRadius: 13,
          showSprite: false,
          fillColor: "#FFFFFF",
          ringColor: "#1D4ED8",
          ringWidth: 2.2,
          innerDotColor: "#0D0F12",
          innerDotRadius: 2.5,
          label: {
            text: node.meta.label,
            priority: 900,
            fillColor: "#FFFFFF",
            borderColor: "#BCC3CE",
            textColor: "#0D0F12",
          },
        };
      }
      return {
        tier: "regular",
        radius: node.radius,
        showSprite: false,
        fillColor: "#FFFFFF",
        ringColor: "#64748B",
        ringWidth: 1.6,
        label: {
          text: node.meta.label,
          priority: 200,
          fillColor: "rgba(255,255,255,0.92)",
          borderColor: "#BCC3CE",
          textColor: "#0D0F12",
        },
      };
    },
  };
}

describe("force-renderer layered caching, Quadtree indices, and path edge badges", () => {
  const originalOffscreen = globalThis.OffscreenCanvas;

  afterEach(() => {
    globalThis.OffscreenCanvas = originalOffscreen;
  });

  it("displaces path micro-badges along edge normal when endpoints are tightly spaced", () => {
    const tight = computePathEdgeBadgePlacement({
      sx: 400,
      sy: 300,
      tx: 430,
      ty: 305,
      badgeWidth: 72,
      badgeHeight: 18,
      startNodeRadiusPx: 16,
      endNodeRadiusPx: 16,
      edgeIndex: 0,
      viewportCenterX: 640,
      viewportCenterY: 360,
    });
    expect(tight.displaced).toBe(true);
    expect(Math.hypot(tight.centerX - tight.midX, tight.centerY - tight.midY)).toBeGreaterThan(20);

    const wide = computePathEdgeBadgePlacement({
      sx: 100,
      sy: 300,
      tx: 500,
      ty: 300,
      badgeWidth: 72,
      badgeHeight: 18,
      startNodeRadiusPx: 16,
      endNodeRadiusPx: 16,
      edgeIndex: 1,
      viewportCenterX: 640,
      viewportCenterY: 360,
    });
    expect(wide.displaced).toBe(false);
    expect(wide.centerX).toBe(300);
  });

  it("renders ForceGraph with 3-layer offscreen cache hits and Quadtree node/edge indices", () => {
    class FakeOffscreenCanvas {
      public width: number;
      public height: number;
      private readonly offCtx = createStubContext();
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
      }
      public getContext() {
        return this.offCtx;
      }
    }
    globalThis.OffscreenCanvas = FakeOffscreenCanvas as unknown as typeof OffscreenCanvas;

    const graph = generateSyntheticForceGraph({ nodeCount: 120, edgeCount: 360, seed: 23 });
    const sim = new ForceSimulation(
      graph.nodes.map((n) => ({
        id: n.id,
        clusterId: n.clusterId,
        radius: n.radius,
        isCenterAnchor: n.isCenterAnchor,
      })),
      graph.edges.map((e) => ({ source: e.source, target: e.target, weight: e.weight })),
    );
    sim.tick(40);
    const positions = sim.exportPositions();
    const bounds = computePositionsBounds(graph.nodes.length, positions);
    const nodeIndexById = new Map(graph.nodes.map((n, i) => [n.id, i]));
    const nodeTree = buildNodePositionQuadtree(graph.nodes, positions);
    const edgeTree = buildEdgePositionQuadtree(graph.edges, nodeIndexById, positions, bounds);
    expect(nodeTree.size).toBe(120);
    expect(edgeTree.size).toBe(360);

    const camera = new Camera2D({ initial: { x: 640, y: 360, zoom: 0.9 } });
    const resolver = createForceStyleResolver();
    const caches = {
      staticLayer: new OffscreenLayerCache(),
      backgroundGraphLayer: new OffscreenLayerCache(),
    };

    const firstEdge = graph.edges[0];
    const inter: ForceTestInteraction = {
      focusedNodeId: "sn-0",
      pathEdgeIds: new Set(firstEdge ? [firstEdge.id] : []),
      pathNodeIds: new Set(firstEdge ? [firstEdge.source, firstEdge.target] : []),
    };

    const ctx1 = createStubContext();
    const m1 = renderForceFrame({
      ctx: ctx1,
      graph,
      positions,
      positionsVersion: 1,
      graphVersion: 1,
      nodeQuadtree: nodeTree,
      nodeIndexById,
      camera,
      styleResolver: resolver,
      interaction: inter,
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

    // Second frame with same camera & positionsVersion hits both Layer 0 and Layer 1 caches!
    const ctx2 = createStubContext();
    const m2 = renderForceFrame({
      ctx: ctx2,
      graph,
      positions,
      positionsVersion: 1,
      graphVersion: 1,
      nodeQuadtree: nodeTree,
      nodeIndexById,
      camera,
      styleResolver: resolver,
      interaction: inter,
      hoveredNodeId: "sn-1",
      viewportWidth: 1280,
      viewportHeight: 720,
      dpr: 2,
      enableOptimization: true,
      enableOffscreenCache: true,
      caches,
    });
    expect(m2.layer0CacheHit).toBe(true);
    expect(m2.layer1CacheHit).toBe(true);

    // Unfocused panoramic frame with watermarks and baseline unoptimized mode
    const mBase = renderForceFrame({
      ctx: createStubContext(),
      graph,
      positions,
      nodeQuadtree: nodeTree,
      nodeIndexById,
      camera,
      styleResolver: resolver,
      interaction: {
        focusedNodeId: null,
        pathEdgeIds: new Set<string>(),
        pathNodeIds: new Set<string>(),
      },
      viewportWidth: 1280,
      viewportHeight: 720,
      dpr: 1,
      enableOptimization: false,
      enableOffscreenCache: false,
    });
    expect(mBase.visibleNodes).toBe(120);
    expect(mBase.visibleEdges).toBe(360);
  });

  it("drives ForceCanvasRenderer lifecycle, node/edge picking, node dragging, and camera flights", () => {
    const stubCtx = createStubContext();
    const listeners = new Map<string, Set<(e: unknown) => void>>();
    const captured = new Set<number>();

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
      setPointerCapture: (id: number) => captured.add(id),
      hasPointerCapture: (id: number) => captured.has(id),
      releasePointerCapture: (id: number) => captured.delete(id),
    };

    const rafQueue: Array<(t: number) => void> = [];
    const origWindow = globalThis.window;
    globalThis.window = {
      innerWidth: 1280,
      innerHeight: 720,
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
      const onSelectNode = vi.fn();
      const onSelectEdge = vi.fn();
      const onSelectBackground = vi.fn();
      const onDragNodeStart = vi.fn();
      const onDragNodeMove = vi.fn();
      const onDragNodeEnd = vi.fn();

      const resolver = createForceStyleResolver();
      const renderer = new ForceCanvasRenderer({
        canvas: fakeCanvas as unknown as HTMLCanvasElement,
        styleResolver: resolver,
        initialInteraction: {
          focusedNodeId: null,
          pathEdgeIds: new Set<string>(),
          pathNodeIds: new Set<string>(),
        },
        callbacks: {
          onSelectNode,
          onSelectEdge,
          onSelectBackground,
          onDragNodeStart,
          onDragNodeMove,
          onDragNodeEnd,
        },
      });

      const graph = generateSyntheticForceGraph({ nodeCount: 20, edgeCount: 40, seed: 3 });
      const positions = new Float32Array(graph.nodes.length * 2);
      for (let i = 0; i < graph.nodes.length; i += 1) {
        positions[i * 2] = i * 40;
        positions[i * 2 + 1] = (i % 4) * 40;
      }

      renderer.setGraph(graph);
      renderer.setStyleResolver(resolver);
      renderer.setEnableOptimization(false);
      renderer.setEnableOptimization(true);
      renderer.setEnableOffscreenCache(false);
      renderer.setEnableOffscreenCache(true);
      renderer.updatePositions(positions, true, true);
      renderer.setInteraction(
        { focusedNodeId: null, pathEdgeIds: new Set(), pathNodeIds: new Set() },
        true,
      );
      expect(renderer.getViewportSize()).toEqual({ width: 1280, height: 720 });

      renderer.camera.setState({ x: 200, y: 200, zoom: 1 });
      flushRaf();

      // Hover & click node 0 at screen (200, 200)
      emit("pointermove", { pointerId: 1, clientX: 200, clientY: 200 });
      flushRaf();
      emit("pointerdown", { button: 0, pointerId: 1, clientX: 200, clientY: 200 });
      emit("pointerup", { button: 0, pointerId: 1, clientX: 200, clientY: 200 });
      expect(onSelectNode).toHaveBeenCalled();

      // Drag node 0
      emit("pointerdown", { button: 0, pointerId: 2, clientX: 200, clientY: 200 });
      emit("pointermove", { pointerId: 2, clientX: 230, clientY: 225 });
      emit("pointerup", { button: 0, pointerId: 2, clientX: 230, clientY: 225 });
      expect(onDragNodeStart).toHaveBeenCalled();
      expect(onDragNodeMove).toHaveBeenCalled();
      expect(onDragNodeEnd).toHaveBeenCalled();

      // Hover & click edge midpoint
      const edge0 = graph.edges[0];
      if (edge0) {
        const sIdx = Number(edge0.source.replace("sn-", ""));
        const tIdx = Number(edge0.target.replace("sn-", ""));
        const mx = ((positions[sIdx * 2] ?? 0) + (positions[tIdx * 2] ?? 0)) * 0.5 + 200;
        const my = ((positions[sIdx * 2 + 1] ?? 0) + (positions[tIdx * 2 + 1] ?? 0)) * 0.5 + 200;
        emit("pointermove", { pointerId: 3, clientX: mx, clientY: my });
        flushRaf();
        emit("pointerdown", { button: 0, pointerId: 3, clientX: mx, clientY: my });
        emit("pointerup", { button: 0, pointerId: 3, clientX: mx, clientY: my });
      }

      // Background click, pan drag, wheel zoom, dblclick, focus helpers, leave, destroy
      emit("pointerdown", { button: 0, pointerId: 4, clientX: 1200, clientY: 700 });
      emit("pointerup", { button: 0, pointerId: 4, clientX: 1200, clientY: 700 });
      expect(onSelectBackground).toHaveBeenCalled();

      emit("pointerdown", { button: 0, pointerId: 5, clientX: 1200, clientY: 700 });
      emit("pointermove", { pointerId: 5, clientX: 1160, clientY: 670 });
      emit("pointerup", { button: 0, pointerId: 5, clientX: 1160, clientY: 670 });
      emit("wheel", { clientX: 600, clientY: 360, deltaY: 100, preventDefault: vi.fn() });
      emit("dblclick", { clientX: 1200, clientY: 700 });
      emit("pointerleave", {});

      renderer.zoomBy(1.2);
      renderer.focusNode("sn-0", false);
      renderer.focusNodes(["sn-0", "sn-1", "sn-2"], false);
      renderer.fitAll(true);
      flushRaf();

      renderer.destroy();
    } finally {
      globalThis.window = origWindow;
    }
  });
});
