import type { SearchParams } from "../api/searchParams";

export type SearchPresetId = "strict" | "balanced" | "flexible";

export interface SearchPreset {
  id: SearchPresetId;
  label: string;
  description: string;
  isDefault?: boolean;
  /** Minimum Similarity shown to the user (0–100%). */
  similarityPct: number;
  /** Window Length shown to the user (10–300%). */
  matchLength: number;
  /** Scan Step shown to the user (1–10 words). */
  precision: number;
  /** Max Results per Text shown to the user (1–20). */
  topK: number;
}

/**
 * Three everyday starting points for Fuzzy Passage Search (#233).
 *
 * Each preset maps straight onto the four existing store/wire knobs so the
 * backend search API stays completely unchanged.
 */
export const SEARCH_PRESETS: readonly SearchPreset[] = [
  {
    id: "strict",
    label: "Strict",
    description:
      "Same length as your query, with only tiny wording differences.",
    similarityPct: 80,
    matchLength: 100,
    precision: 1,
    topK: 10,
  },
  {
    id: "balanced",
    label: "Balanced",
    description:
      "Allows a few extra words and moderate wording differences.",
    isDefault: true,
    similarityPct: 50,
    matchLength: 130,
    precision: 1,
    topK: 10,
  },
  {
    id: "flexible",
    label: "Flexible",
    description:
      "Allows longer passages and bigger wording differences.",
    similarityPct: 40,
    matchLength: 160,
    precision: 1,
    topK: 10,
  },
] as const;

export const DEFAULT_SEARCH_PRESET: SearchPreset = SEARCH_PRESETS[1];

/**
 * Convert user-facing Minimum Similarity (0–100%) to the wire/store
 * `dissimilarity_threshold` (1.00–0.00), rounded to 2 decimal places so JS
 * floating-point arithmetic never leaks drift onto the wire or store.
 */
export function similarityToDissimilarity(similarityPct: number): number {
  const clamped = Math.min(100, Math.max(0, similarityPct));
  return Number(((100 - clamped) / 100).toFixed(2));
}

/**
 * Inverse of `similarityToDissimilarity`: turn the stored dissimilarity score
 * (0.00–1.00) back into an exact integer percentage (100–0%).
 *
 * Rounded cleanly so IEEE 754 drift (such as `1 - 0.8 === 0.19999999999999996`)
 * never breaks display or active-preset detection.
 */
export function dissimilarityToSimilarity(dissimilarity: number): number {
  const pct = Math.round((1 - dissimilarity) * 100);
  return Math.min(100, Math.max(0, pct));
}

/**
 * Return the preset whose values exactly match the current parameters, or
 * `null` when the user has tuned any slider away into Custom territory.
 */
export function detectActivePreset(
  params: SearchParams,
): SearchPresetId | null {
  const currentSimilarity = dissimilarityToSimilarity(
    params.dissimilarityScore,
  );
  const match = SEARCH_PRESETS.find(
    (preset) =>
      preset.similarityPct === currentSimilarity &&
      preset.matchLength === params.matchLength &&
      preset.precision === params.precision &&
      preset.topK === params.topK,
  );
  return match ? match.id : null;
}

/** Human-readable label for the Scan Step readout (1 → singular, 2+ → plural). */
export function formatScanStep(step: number): string {
  return step === 1 ? "Every 1 word" : `Every ${step} words`;
}
