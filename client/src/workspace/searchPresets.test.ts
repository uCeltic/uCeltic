import { describe, expect, it } from "vitest";
import {
  DEFAULT_SEARCH_PRESET,
  SEARCH_PRESETS,
  detectActivePreset,
  dissimilarityToSimilarity,
  formatScanStep,
  similarityToDissimilarity,
} from "./searchPresets";

describe("similarity ↔ dissimilarity conversion", () => {
  it.each([
    [80, 0.2],
    [50, 0.5],
    [40, 0.6],
    [0, 1],
    [100, 0],
    [73, 0.27],
  ])("converts %i%% Minimum Similarity to %s dissimilarity_threshold cleanly", (pct, wire) => {
    expect(similarityToDissimilarity(pct)).toBe(wire);
    expect(dissimilarityToSimilarity(wire)).toBe(pct);
  });

  it("recovers exact integer percentages despite JS floating-point drift", () => {
    // 1 - 0.8 === 0.19999999999999996 in IEEE 754 float arithmetic
    expect(dissimilarityToSimilarity(1 - 0.8)).toBe(80);
    expect(dissimilarityToSimilarity(1 - 0.4)).toBe(40);
    expect(dissimilarityToSimilarity(0.19999999999999996)).toBe(80);
  });

  it("clamps out-of-range inputs safely", () => {
    expect(similarityToDissimilarity(-5)).toBe(1);
    expect(similarityToDissimilarity(120)).toBe(0);
    expect(dissimilarityToSimilarity(1.5)).toBe(0);
    expect(dissimilarityToSimilarity(-0.2)).toBe(100);
  });
});

describe("SEARCH_PRESETS & detectActivePreset", () => {
  it("defines Strict, Balanced (default), and Flexible with exact spec values", () => {
    expect(SEARCH_PRESETS.map((p) => p.id)).toEqual([
      "strict",
      "balanced",
      "flexible",
    ]);

    const strict = SEARCH_PRESETS.find((p) => p.id === "strict")!;
    expect(strict).toMatchObject({
      label: "Strict",
      similarityPct: 80,
      matchLength: 100,
      precision: 1,
      topK: 10,
    });

    const balanced = SEARCH_PRESETS.find((p) => p.id === "balanced")!;
    expect(balanced).toMatchObject({
      label: "Balanced",
      isDefault: true,
      similarityPct: 50,
      matchLength: 130,
      precision: 1,
      topK: 10,
    });
    expect(DEFAULT_SEARCH_PRESET.id).toBe("balanced");

    const flexible = SEARCH_PRESETS.find((p) => p.id === "flexible")!;
    expect(flexible).toMatchObject({
      label: "Flexible",
      similarityPct: 40,
      matchLength: 160,
      precision: 1,
      topK: 10,
    });
  });

  it("detects each preset accurately even with IEEE 754 float drift", () => {
    expect(
      detectActivePreset({
        dissimilarityScore: 1 - 0.8,
        matchLength: 100,
        precision: 1,
        topK: 10,
      }),
    ).toBe("strict");

    expect(
      detectActivePreset({
        dissimilarityScore: 0.5,
        matchLength: 130,
        precision: 1,
        topK: 10,
      }),
    ).toBe("balanced");

    expect(
      detectActivePreset({
        dissimilarityScore: 1 - 0.4,
        matchLength: 160,
        precision: 1,
        topK: 10,
      }),
    ).toBe("flexible");
  });

  it("returns null (Custom) when any parameter deviates from all presets", () => {
    expect(
      detectActivePreset({
        dissimilarityScore: 0.5,
        matchLength: 130,
        precision: 2,
        topK: 10,
      }),
    ).toBeNull();

    expect(
      detectActivePreset({
        dissimilarityScore: 0.5,
        matchLength: 130,
        precision: 1,
        topK: 6,
      }),
    ).toBeNull();
  });
});

describe("formatScanStep", () => {
  it("uses singular for 1 and plural for 2+", () => {
    expect(formatScanStep(1)).toBe("Every 1 word");
    expect(formatScanStep(2)).toBe("Every 2 words");
    expect(formatScanStep(10)).toBe("Every 10 words");
  });
});
