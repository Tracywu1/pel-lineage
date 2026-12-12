import { describe, expect, it } from "vitest";
import { Camera2D, type WorldBounds } from "./camera.js";
import {
  computeMinimapMetrics,
  computeMinimapViewportRect,
  minimapPointToCameraState,
  minimapToWorld,
  worldToMinimap,
} from "./minimap.js";

describe("minimap coordinate projection & reverse camera sync", () => {
  const worldBounds: WorldBounds = { minX: 0, minY: 0, maxX: 2800, maxY: 1200 };

  it("preserves world <-> minimap roundtrip precision", () => {
    const metrics = computeMinimapMetrics(worldBounds, { width: 220, height: 110, padding: 8 });
    const samples = [
      { x: 0, y: 0 },
      { x: 1400, y: 600 },
      { x: 2750, y: 1150 },
    ];

    for (const pt of samples) {
      const mini = worldToMinimap(pt, metrics);
      const back = minimapToWorld(mini, metrics);
      expect(back.x).toBeCloseTo(pt.x, 6);
      expect(back.y).toBeCloseTo(pt.y, 6);
    }
  });

  it("maps minimap clicks back to a CameraState centered on the clicked world coordinate", () => {
    const metrics = computeMinimapMetrics(worldBounds, { width: 200, height: 100, padding: 6 });
    const insets = { left: 184, top: 40, right: 0, bottom: 0 };
    const viewportW = 1440;
    const viewportH = 900;
    const currentCam = { x: 0, y: 0, zoom: 1.5 };

    const targetWorld = { x: 1650, y: 720 };
    const miniClick = worldToMinimap(targetWorld, metrics);

    const nextCam = minimapPointToCameraState(
      miniClick,
      currentCam,
      viewportW,
      viewportH,
      metrics,
      insets,
    );

    const cam = new Camera2D({ initial: nextCam });
    const graphCenterX = insets.left + (viewportW - insets.left) / 2;
    const graphCenterY = insets.top + (viewportH - insets.top) / 2;
    const worldAtCenter = cam.screenToWorld(graphCenterX, graphCenterY);

    expect(worldAtCenter.x).toBeCloseTo(targetWorld.x, 4);
    expect(worldAtCenter.y).toBeCloseTo(targetWorld.y, 4);
    expect(nextCam.zoom).toBe(1.5);
  });

  it("computes clamped viewport rectangle that shrinks proportionally as zoom increases", () => {
    const metrics = computeMinimapMetrics(worldBounds, { width: 200, height: 100, padding: 6 });
    const rectZoom1 = computeMinimapViewportRect({ x: 184, y: 40, zoom: 1.0 }, 1280, 720, metrics);
    const rectZoom2 = computeMinimapViewportRect({ x: 184, y: 40, zoom: 2.0 }, 1280, 720, metrics);

    expect(rectZoom2.width).toBeLessThan(rectZoom1.width);
    expect(rectZoom2.height).toBeLessThan(rectZoom1.height);
    expect(rectZoom2.x).toBeGreaterThanOrEqual(1);
    expect(rectZoom2.y).toBeGreaterThanOrEqual(1);
  });
});
