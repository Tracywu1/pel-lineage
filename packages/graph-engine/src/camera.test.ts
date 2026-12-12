import { describe, expect, it } from "vitest";
import { Camera2D, easeOutCubic } from "./camera.js";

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

    const state = camera.fitBounds(bounds, 1200, 700, {
      left: 200,
      right: 100,
      top: 60,
      bottom: 40,
    });
    expect(state.zoom).toBeCloseTo(0.9, 8);

    const topLeft = camera.worldToScreen(bounds.minX, bounds.minY);
    const bottomRight = camera.worldToScreen(bounds.maxX, bounds.maxY);

    expect(topLeft.x).toBeCloseTo(200, 6);
    expect(bottomRight.x).toBeCloseTo(1100, 6);
    expect(topLeft.y).toBeCloseTo(135, 6);
    expect(bottomRight.y).toBeCloseTo(585, 6);
  });

  it("animates smoothly with easeOutCubic and cancels immediately on manual pan", () => {
    const camera = new Camera2D({ initial: { x: 0, y: 0, zoom: 1 } });
    camera.animateTo({ x: 200, y: -100, zoom: 2 }, { durationMs: 400, startTimeMs: 1000 });
    expect(camera.isAnimating()).toBe(true);

    const half = camera.stepAnimation(1200);
    expect(half.active).toBe(true);
    const expectedEase = easeOutCubic(0.5);
    expect(half.state.x).toBeCloseTo(200 * expectedEase, 6);
    expect(half.state.y).toBeCloseTo(-100 * expectedEase, 6);
    expect(half.state.zoom).toBeCloseTo(1 + expectedEase, 6);

    const done = camera.stepAnimation(1400);
    expect(done.active).toBe(false);
    expect(camera.isAnimating()).toBe(false);
    expect(done.state).toEqual({ x: 200, y: -100, zoom: 2 });

    // Manual pan interrupts active animation
    camera.animateTo({ x: 0, y: 0, zoom: 1 }, { durationMs: 400, startTimeMs: 2000 });
    expect(camera.isAnimating()).toBe(true);
    camera.pan(10, 5);
    expect(camera.isAnimating()).toBe(false);
  });

  it("returns exact visible world bounds with padding for viewport culling", () => {
    const camera = new Camera2D({ initial: { x: 100, y: 50, zoom: 2 } });
    const bounds = camera.getVisibleWorldBounds(1000, 500, 25);
    expect(bounds.minX).toBeCloseTo(-50 - 25, 6);
    expect(bounds.minY).toBeCloseTo(-25 - 25, 6);
    expect(bounds.maxX).toBeCloseTo(450 + 25, 6);
    expect(bounds.maxY).toBeCloseTo(225 + 25, 6);
  });
});
