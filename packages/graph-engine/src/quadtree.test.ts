import { describe, expect, it } from "vitest";
import {
  type LabelCandidate,
  Quadtree,
  type Rect2D,
  rectsIntersect,
  resolveLabelPlacements,
} from "./quadtree.js";

describe("Quadtree spatial index", () => {
  it("retrieves all items intersecting a query range without duplicates or misses", () => {
    const world: Rect2D = { minX: 0, minY: 0, maxX: 1000, maxY: 1000 };
    const tree = new Quadtree<number>(world, { maxObjects: 4, maxDepth: 6 });

    const rects: Array<{ id: number; bounds: Rect2D }> = [];
    for (let i = 0; i < 200; i += 1) {
      const x = ((i * 73) % 940) + 10;
      const y = ((i * 137) % 940) + 10;
      const w = 12 + (i % 5) * 18;
      const h = 10 + (i % 4) * 22;
      const bounds: Rect2D = { minX: x, minY: y, maxX: x + w, maxY: y + h };
      rects.push({ id: i, bounds });
      expect(tree.insert(bounds, i)).toBe(true);
    }

    expect(tree.size).toBe(200);

    const queryRange: Rect2D = { minX: 220, minY: 310, maxX: 540, maxY: 670 };
    const found = tree.query(queryRange);
    const expected = rects.filter((r) => rectsIntersect(r.bounds, queryRange)).map((r) => r.id);

    // Exact completeness & zero duplicates
    expect(found.length).toBe(expected.length);
    expect(new Set(found)).toEqual(new Set(expected));
  });

  it("hits exact boundary points and split-line spanning rectangles", () => {
    const world: Rect2D = { minX: 0, minY: 0, maxX: 100, maxY: 100 };
    const tree = new Quadtree<string>(world, { maxObjects: 2, maxDepth: 5 });

    // Items on corners, split axes (x=50, y=50), and spanning center
    tree.insert({ minX: 0, minY: 0, maxX: 0, maxY: 0 }, "origin");
    tree.insert({ minX: 100, minY: 100, maxX: 100, maxY: 100 }, "corner-max");
    tree.insert({ minX: 45, minY: 45, maxX: 55, maxY: 55 }, "center-span");
    tree.insert({ minX: 50, minY: 20, maxX: 50, maxY: 20 }, "mid-x");

    expect(tree.query({ minX: 0, minY: 0, maxX: 0, maxY: 0 })).toContain("origin");
    expect(tree.query({ minX: 100, minY: 100, maxX: 100, maxY: 100 })).toContain("corner-max");
    expect(tree.query({ minX: 50, minY: 50, maxX: 50, maxY: 50 })).toContain("center-span");
    expect(tree.query({ minX: 50, minY: 20, maxX: 50, maxY: 20 })).toContain("mid-x");
  });

  it("handles hundreds of coincident coordinates without stack overflow", () => {
    const world: Rect2D = { minX: 0, minY: 0, maxX: 500, maxY: 500 };
    const tree = new Quadtree<number>(world, { maxObjects: 4, maxDepth: 8 });

    const point: Rect2D = { minX: 250, minY: 250, maxX: 250, maxY: 250 };
    for (let i = 0; i < 400; i += 1) {
      tree.insert(point, i);
    }

    expect(tree.size).toBe(400);
    const hits = tree.query({ minX: 249, minY: 249, maxX: 251, maxY: 251 });
    expect(hits.length).toBe(400);

    tree.clear();
    expect(tree.size).toBe(0);
    expect(tree.query(world)).toEqual([]);
  });

  it("short-circuits collision checks via hasIntersection()", () => {
    const tree = new Quadtree<string>({ minX: 0, minY: 0, maxX: 400, maxY: 400 });
    tree.insert({ minX: 100, minY: 100, maxX: 160, maxY: 120 }, "label-a");

    expect(tree.hasIntersection({ minX: 150, minY: 110, maxX: 200, maxY: 130 })).toBe(true);
    expect(tree.hasIntersection({ minX: 165, minY: 100, maxX: 210, maxY: 120 })).toBe(false);
  });

  it("guarantees zero overlap and respects priority during label collision avoidance", () => {
    const viewport: Rect2D = { minX: 0, minY: 0, maxX: 800, maxY: 600 };
    const candidates: LabelCandidate<string>[] = [
      {
        id: "normal-1",
        anchorX: 300,
        anchorY: 200,
        width: 90,
        height: 18,
        priority: 100,
        meta: "normal-1",
      },
      {
        id: "marquee-top",
        anchorX: 300,
        anchorY: 200,
        width: 96,
        height: 18,
        priority: 900,
        meta: "marquee-top",
      },
      {
        id: "focused-player",
        anchorX: 302,
        anchorY: 201,
        width: 88,
        height: 18,
        priority: 1000,
        meta: "focused-player",
      },
    ];

    // Add 80 dense overlapping cluster labels to stress test collision avoidance
    for (let i = 0; i < 80; i += 1) {
      candidates.push({
        id: `cluster-${i}`,
        anchorX: 280 + (i % 7) * 8,
        anchorY: 190 + Math.floor(i / 7) * 6,
        width: 72,
        height: 18,
        priority: 200 + (i % 10),
        meta: `cluster-${i}`,
      });
    }

    const result = resolveLabelPlacements(candidates, viewport);
    const placedIds = new Set(result.placed.map((p) => p.id));

    // Highest priority labels must win placement
    expect(placedIds.has("focused-player")).toBe(true);
    expect(placedIds.has("marquee-top")).toBe(true);
    expect(result.skippedCount).toBeGreaterThan(0);

    // Exhaustive pairwise O(N^2) verification: zero overlapping placed boxes
    for (let i = 0; i < result.placed.length; i += 1) {
      const a = result.placed[i];
      if (!a) {
        continue;
      }
      for (let j = i + 1; j < result.placed.length; j += 1) {
        const b = result.placed[j];
        if (!b) {
          continue;
        }
        expect(rectsIntersect(a.bounds, b.bounds)).toBe(false);
      }
    }
  });
});
