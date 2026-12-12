import { describe, expect, it } from "vitest";
import { segmentZhText } from "./segmenter.js";

describe("segmentZhText", () => {
  it("segments mixed Chinese, English, and numeric PEL transfer text cleanly", () => {
    const result = segmentZhText("伞兵2024春季赛转会JDG成为标王");
    const tokens = result.split(" ");

    expect(tokens).toContain("伞兵");
    expect(tokens).toContain("2024");
    expect(tokens).toContain("春季");
    expect(tokens).toContain("JDG");
    expect(tokens).toContain("成为");
    // Native ICU zh-CN segmenter splits unknown/domain compounds cleanly into word-like tokens
    expect(tokens.join("")).toBe("伞兵2024春季赛转会JDG成为标王");
    expect(tokens.length).toBeGreaterThanOrEqual(7);
    expect(result).not.toMatch(/\s{2,}/);
  });

  it("strips punctuation and collapses whitespace", () => {
    const result = segmentZhText("  NV-XQF，夺得 PEL 2021 S3 总冠军！转会费：¥5,300,000。 ");
    expect(result).not.toMatch(/[，！：。¥-]/);
    expect(result).toContain("NV");
    expect(result).toContain("XQF");
    expect(result).toContain("PEL");
    expect(result).toContain("2021");
    expect(result).toContain("S3");
    expect(result).toContain("冠军");
    expect(result).toContain("5,300,000");
  });

  it("returns empty string for blank or punctuation-only input", () => {
    expect(segmentZhText("")).toBe("");
    expect(segmentZhText("   \n\t  ")).toBe("");
    expect(segmentZhText("，。！？—...()[]")).toBe("");
  });
});
