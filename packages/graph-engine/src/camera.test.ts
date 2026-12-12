import { describe, expect, it } from "vitest";
import { Camera2D } from "./camera.js";

describe("Camera2D", () => {
  it("preserves world <-> screen roundtrip coordinate precision across pan and zoom states", () => {
    const camera = new Camera2D({ initial: { x: 145.5, y: -82.25, zoom: 1.65 } });
    const samples = [
      { x: 0, y: 0 },
      { x: 420.125, y: 312.75 },
      { x: -150, y: 980.4 },
      { x: 2400, y: 1200 },
    ];

    for (const pt of samples) {
      const screen = camera.worldToScreen(pt.x, pt.y);
      const back = camera.screenToWorld(screen.x, screen.y);
      expect(back.x).toBeCloseTo(pt.x, 8);
      expect(back.y).toBeCloseTo(pt.y, 8);
    }
  });

  it("shifts screen positions by exact delta on pan(dx, dy)", () => {
    const camera = new Camera2D({ initial: { x: 20, y: 40, zoom: 1.5 } });
    const before = camera.worldToScreen(100, 200);

    camera.pan(-35, 62.5);
    const after = camera.worldToScreen(100, 200);

    expect(after.x - before.x).toBeCloseTo(-35, 8);
    expect(after.y - before.y).toBeCloseTo(62.5, 8);
  });

  it("keeps the anchor point stationary under zoomAt(screenX, screenY, factor)", () => {
    const camera = new Camera2D({ initial: { x: 110, y: 55, zoom: 1 } });
    const anchorScreen = { x: 640, y: 360 };
    const worldBefore = camera.screenToWorld(anchorScreen.x, anchorScreen.y);

    camera.zoomAt(anchorScreen.x, anchorScreen.y, 1.8);
    const worldAfterZoomIn = camera.screenToWorld(anchorScreen.x, anchorScreen.y);
    const screenAfterZoomIn = camera.worldToScreen(worldBefore.x, worldBefore.y);

    expect(worldAfterZoomIn.x).toBeCloseTo(worldBefore.x, 8);
    expect(worldAfterZoomIn.y).toBeCloseTo(worldBefore.y, 8);
    expect(screenAfterZoomIn.x).toBeCloseTo(anchorScreen.x, 8);
    expect(screenAfterZoomIn.y).toBeCloseTo(anchorScreen.y, 8);

    camera.zoomAt(anchorScreen.x, anchorScreen.y, 0.5);
    const worldAfterZoomOut = camera.screenToWorld(anchorScreen.x, anchorScreen.y);
    expect(worldAfterZoomOut.x).toBeCloseTo(worldBefore.x, 8);
    expect(worldAfterZoomOut.y).toBeCloseTo(worldBefore.y, 8);
  });

  it("clamps zoom within [minZoom, maxZoom]", () => {
    const camera = new Camera2D({ minZoom: 0.35, maxZoom: 3.5 });

    camera.zoomAt(300, 200, 100);
    expect(camera.getState().zoom).toBe(3.5);

    camera.zoomAt(300, 200, 0.001);
    expect(camera.getState().zoom).toBe(0.35);
  });

  it("computes accurate fitBounds with uniform and asymmetric padding", () => {
    const camera = new Camera2D({ minZoom: 0.35, maxZoom: 3.5 });
    const bounds = { minX: 0, minY: 0, maxX: 1000, maxY: 500 };

    // Viewport 1200x700 with asymmetric padding (e.g. left swimlane rail 200px, top ruler 60px)
    const state = camera.fitBounds(bounds, 1200, 700, {
      left: 200,
      right: 100,
      top: 60,
      bottom: 40,
    });
    // Available area: 900 x 600 -> scale limited by width: 900 / 1000 = 0.9
    expect(state.zoom).toBeCloseTo(0.9, 8);

    const topLeft = camera.worldToScreen(bounds.minX, bounds.minY);
    const bottomRight = camera.worldToScreen(bounds.maxX, bounds.maxY);

    // Horizontally fills [200, 1100]
    expect(topLeft.x).toBeCloseTo(200, 6);
    expect(bottomRight.x).toBeCloseTo(1100, 6);
    // Vertically centered inside [60, 660] -> height 450 -> [135, 585]
    expect(topLeft.y).toBeCloseTo(135, 6);
    expect(bottomRight.y).toBeCloseTo(585, 6);
  });
});
