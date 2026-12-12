import { PEL_TOKENS } from "@pel/shared";

/**
 * Pure framework-agnostic geometry helper placeholder for Canvas2D lane layout.
 * Computes the vertical center Y coordinate (in CSS pixels) of a club swimlane.
 */
export function computeLaneCenterY(laneIndex: number): number {
  if (!Number.isInteger(laneIndex) || laneIndex < 0) {
    throw new RangeError("laneIndex must be a non-negative integer");
  }

  const { rulerHeight, laneHeight, laneGap } = PEL_TOKENS.geometry;
  return rulerHeight + laneIndex * (laneHeight + laneGap) + laneHeight / 2;
}
