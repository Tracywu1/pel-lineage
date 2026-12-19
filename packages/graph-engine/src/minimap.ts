import type { CameraState, Point2D, WorldBounds } from "./camera.js";

export interface MinimapSize {
  readonly width: number;
  readonly height: number;
  readonly padding?: number;
}

export interface MinimapMetrics {
  readonly width: number;
  readonly height: number;
  readonly padding: number;
  readonly scale: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly worldBounds: WorldBounds;
}

export interface MinimapRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ViewportInsets {
  readonly left?: number;
  readonly top?: number;
  readonly right?: number;
  readonly bottom?: number;
}

const DEFAULT_INSETS: Required<ViewportInsets> = {
  left: 0,
  top: 0,
  right: 0,
  bottom: 0,
};

function normalizeInsets(insets?: ViewportInsets): Required<ViewportInsets> {
  return {
    left: insets?.left ?? DEFAULT_INSETS.left,
    top: insets?.top ?? DEFAULT_INSETS.top,
    right: insets?.right ?? DEFAULT_INSETS.right,
    bottom: insets?.bottom ?? DEFAULT_INSETS.bottom,
  };
}

/**
 * Computes isotropic scale & centering offsets mapping `worldBounds` into a minimap pixel rectangle.
 */
export function computeMinimapMetrics(worldBounds: WorldBounds, size: MinimapSize): MinimapMetrics {
  const padding = Math.max(0, size.padding ?? 8);
  const innerWidth = Math.max(1, size.width - padding * 2);
  const innerHeight = Math.max(1, size.height - padding * 2);
  const worldWidth = Math.max(1, worldBounds.maxX - worldBounds.minX);
  const worldHeight = Math.max(1, worldBounds.maxY - worldBounds.minY);

  const scale = Math.min(innerWidth / worldWidth, innerHeight / worldHeight);
  const drawnWidth = worldWidth * scale;
  const drawnHeight = worldHeight * scale;

  return {
    width: size.width,
    height: size.height,
    padding,
    scale,
    offsetX: padding + (innerWidth - drawnWidth) * 0.5,
    offsetY: padding + (innerHeight - drawnHeight) * 0.5,
    worldBounds: { ...worldBounds },
  };
}

export function worldToMinimap(point: Point2D, metrics: MinimapMetrics): Point2D {
  return {
    x: metrics.offsetX + (point.x - metrics.worldBounds.minX) * metrics.scale,
    y: metrics.offsetY + (point.y - metrics.worldBounds.minY) * metrics.scale,
  };
}

export function minimapToWorld(point: Point2D, metrics: MinimapMetrics): Point2D {
  return {
    x: metrics.worldBounds.minX + (point.x - metrics.offsetX) / metrics.scale,
    y: metrics.worldBounds.minY + (point.y - metrics.offsetY) / metrics.scale,
  };
}

/**
 * Projects the active Camera2D visible graph region (respecting optional screen-space insets)
 * into minimap pixel coordinates, clamped cleanly within the minimap frame.
 */
export function computeMinimapViewportRect(
  camera: CameraState,
  viewportWidth: number,
  viewportHeight: number,
  metrics: MinimapMetrics,
  insets?: ViewportInsets,
): MinimapRect {
  const ins = normalizeInsets(insets);
  const safeZoom = Math.max(1e-4, camera.zoom);

  const screenLeft = ins.left;
  const screenTop = ins.top;
  const screenRight = Math.max(screenLeft + 1, viewportWidth - ins.right);
  const screenBottom = Math.max(screenTop + 1, viewportHeight - ins.bottom);

  const worldMinX = (screenLeft - camera.x) / safeZoom;
  const worldMinY = (screenTop - camera.y) / safeZoom;
  const worldMaxX = (screenRight - camera.x) / safeZoom;
  const worldMaxY = (screenBottom - camera.y) / safeZoom;

  const topLeft = worldToMinimap({ x: worldMinX, y: worldMinY }, metrics);
  const bottomRight = worldToMinimap({ x: worldMaxX, y: worldMaxY }, metrics);

  const rawX = Math.min(topLeft.x, bottomRight.x);
  const rawY = Math.min(topLeft.y, bottomRight.y);
  const rawW = Math.max(8, Math.abs(bottomRight.x - topLeft.x));
  const rawH = Math.max(8, Math.abs(bottomRight.y - topLeft.y));

  const clampedX = Math.max(1, Math.min(metrics.width - 9, rawX));
  const clampedY = Math.max(1, Math.min(metrics.height - 9, rawY));
  const clampedRight = Math.max(clampedX + 8, Math.min(metrics.width - 1, rawX + rawW));
  const clampedBottom = Math.max(clampedY + 8, Math.min(metrics.height - 1, rawY + rawH));

  return {
    x: clampedX,
    y: clampedY,
    width: clampedRight - clampedX,
    height: clampedBottom - clampedY,
  };
}

/**
 * Reverse-maps a pointer position inside the minimap into the target CameraState
 * that centers the visible graph viewport on that world location.
 */
export function minimapPointToCameraState(
  minimapPoint: Point2D,
  currentCamera: CameraState,
  viewportWidth: number,
  viewportHeight: number,
  metrics: MinimapMetrics,
  insets?: ViewportInsets,
): CameraState {
  const ins = normalizeInsets(insets);
  const worldTarget = minimapToWorld(minimapPoint, metrics);

  const clampedWorldX = Math.max(
    metrics.worldBounds.minX,
    Math.min(metrics.worldBounds.maxX, worldTarget.x),
  );
  const clampedWorldY = Math.max(
    metrics.worldBounds.minY,
    Math.min(metrics.worldBounds.maxY, worldTarget.y),
  );

  const graphCenterScreenX = ins.left + Math.max(1, viewportWidth - ins.left - ins.right) * 0.5;
  const graphCenterScreenY = ins.top + Math.max(1, viewportHeight - ins.top - ins.bottom) * 0.5;

  return {
    x: graphCenterScreenX - clampedWorldX * currentCamera.zoom,
    y: graphCenterScreenY - clampedWorldY * currentCamera.zoom,
    zoom: currentCamera.zoom,
  };
}
