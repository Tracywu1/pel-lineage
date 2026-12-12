import { PEL_TOKENS } from "@pel/shared";
import { describe, expect, it } from "vitest";
import { computeLaneCenterY } from "./index.js";

describe("computeLaneCenterY", () => {
  it("computes deterministic lane center coordinates from PEL_TOKENS geometry", () => {
    const { rulerHeight, laneHeight, laneGap } = PEL_TOKENS.geometry;

    expect(computeLaneCenterY(0)).toBe(rulerHeight + laneHeight / 2);
    expect(computeLaneCenterY(2)).toBe(rulerHeight + 2 * (laneHeight + laneGap) + laneHeight / 2);
  });

  it("rejects negative or non-integer lane indices", () => {
    expect(() => computeLaneCenterY(-1)).toThrow(RangeError);
    expect(() => computeLaneCenterY(1.5)).toThrow(RangeError);
  });
});
