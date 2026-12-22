import { describe, expect, it } from "vitest";
import { LOD_MACRO_MAX_ZOOM, LOD_STANDARD_MAX_ZOOM, resolveLodLevel } from "./index.js";

describe("core LOD resolution", () => {
  it("resolves macro, standard, and detail LOD levels from zoom thresholds", () => {
    expect(resolveLodLevel(LOD_MACRO_MAX_ZOOM - 0.1)).toBe(0);
    expect(resolveLodLevel(LOD_MACRO_MAX_ZOOM)).toBe(1);
    expect(resolveLodLevel(LOD_STANDARD_MAX_ZOOM - 0.01)).toBe(1);
    expect(resolveLodLevel(LOD_STANDARD_MAX_ZOOM)).toBe(2);
    expect(resolveLodLevel(2.5)).toBe(2);
  });
});
