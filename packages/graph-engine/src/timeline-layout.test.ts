import { describe, expect, it } from "vitest";
import { evaluateCubicBezier } from "./bezier.js";
import {
  buildTimelineLayout,
  computeLaneCenterY,
  hitTestTimelineEdge,
  projectLaneOverlays,
} from "./timeline-layout.js";
import type { TimelineGeometryConfig, TimelineGraphData } from "./types.js";

const BASE_GEOMETRY: TimelineGeometryConfig = {
  laneHeight: 48,
  laneGap: 8,
  rulerHeight: 40,
  laneHeaderWidth: 184,
};

describe("timeline-layout generic builder, empty-lane filtering, and overlay projection", () => {
  it("computes deterministic lane centers and rejects invalid indices", () => {
    expect(computeLaneCenterY(0, BASE_GEOMETRY)).toBe(40 + 24);
    expect(computeLaneCenterY(2, BASE_GEOMETRY)).toBe(40 + 2 * 56 + 24);
    expect(() => computeLaneCenterY(-1, BASE_GEOMETRY)).toThrow(RangeError);
    expect(() => computeLaneCenterY(1.5, BASE_GEOMETRY)).toThrow(RangeError);
  });

  it("omits empty lanes by default while preserving pinnedLaneIds and ignoring self-loops", () => {
    const data: TimelineGraphData<{ name: string }, { seq: number }, { tag: string }> = {
      lanes: [
        { id: "L0", meta: { name: "Zero" } },
        { id: "L1", meta: { name: "One" } },
        { id: "L2", meta: { name: "Two-Empty" } },
        { id: "L3", meta: { name: "Three-Pinned" } },
      ],
      columns: [
        { id: "C0", label: "Col 0", meta: { seq: 0 } },
        { id: "C1", label: "Col 1", meta: { seq: 1 } },
      ],
      edges: [
        {
          id: "e1",
          fromLaneId: "L0",
          toLaneId: "L1",
          columnId: "C0",
          intraColumnFraction: 0.4,
          meta: { tag: "cross" },
        },
        {
          id: "e-self",
          fromLaneId: "L2",
          toLaneId: "L2",
          columnId: "C0",
          intraColumnFraction: 0.5,
          meta: { tag: "self" },
        },
        {
          id: "e-bad-col",
          fromLaneId: "L0",
          toLaneId: "L2",
          columnId: "MISSING",
          intraColumnFraction: 0.5,
          meta: { tag: "bad" },
        },
      ],
    };

    const layout = buildTimelineLayout(data, {
      geometry: BASE_GEOMETRY,
      omitEmptyLanes: true,
      pinnedLaneIds: new Set(["L3"]),
      viewport: { width: 1440, height: 900 },
    });

    expect(layout.lanes.map((l) => l.id)).toEqual(["L0", "L1", "L3"]);
    expect(layout.edges).toHaveLength(1);
    expect(layout.edges[0]?.id).toBe("e1");
    expect(layout.edges[0]?.leftBounds.maxX).toBeLessThanOrEqual(
      (layout.edges[0]?.bounds.maxX ?? 0) + 1e-6,
    );
    expect(layout.edges[0]?.rightBounds.minX).toBeGreaterThanOrEqual(
      (layout.edges[0]?.bounds.minX ?? 0) - 1e-6,
    );
    // Viewport adaptive spacing expands small subsets
    expect(layout.columnWidth).toBeGreaterThan(176);
    expect(layout.lanePitch).toBeGreaterThan(56);

    // Hit-test via Quadtree wrapper
    const edge = layout.edges[0];
    expect(edge).toBeDefined();
    if (edge) {
      const mid = evaluateCubicBezier(edge.curve, 0.5);
      const hit = hitTestTimelineEdge(layout, mid.x, mid.y, { zoom: 1, tolerancePx: 6 });
      expect(hit?.id).toBe("e1");
    }
  });

  it("applies Barycenter lane optimization and increments layout version monotonically", () => {
    const data: TimelineGraphData<null, null, null> = {
      lanes: [
        { id: "A", meta: null },
        { id: "B", meta: null },
        { id: "C", meta: null },
        { id: "D", meta: null },
      ],
      columns: [
        { id: "W0", label: "W0", meta: null },
        { id: "W1", label: "W1", meta: null },
      ],
      edges: [
        {
          id: "e1",
          fromLaneId: "A",
          toLaneId: "C",
          columnId: "W0",
          intraColumnFraction: 0.3,
          meta: null,
        },
        {
          id: "e2",
          fromLaneId: "D",
          toLaneId: "B",
          columnId: "W0",
          intraColumnFraction: 0.6,
          meta: null,
        },
        {
          id: "e3",
          fromLaneId: "C",
          toLaneId: "A",
          columnId: "W1",
          intraColumnFraction: 0.4,
          crossingWeight: 3,
          meta: null,
        },
        {
          id: "e4",
          fromLaneId: "B",
          toLaneId: "D",
          columnId: "W1",
          intraColumnFraction: 0.7,
          meta: null,
        },
      ],
    };

    const rawLayout = buildTimelineLayout(data, {
      geometry: BASE_GEOMETRY,
      optimizeLaneOrder: false,
      omitEmptyLanes: false,
    });
    const optLayout = buildTimelineLayout(data, {
      geometry: BASE_GEOMETRY,
      optimizeLaneOrder: true,
      omitEmptyLanes: false,
    });

    expect(optLayout.version).toBeGreaterThan(rawLayout.version);
    expect(optLayout.laneOptimization.originalCrossings).toBe(2);
    expect(optLayout.laneOptimization.optimizedCrossings).toBe(0);
    expect(optLayout.isLaneOrderOptimized).toBe(true);

    const overlays = projectLaneOverlays(optLayout, { x: 0, y: 0, zoom: 1 }, 900);
    expect(overlays).toHaveLength(4);
    expect(overlays.every((o) => o.visible)).toBe(true);
  });
});
