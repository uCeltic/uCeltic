import { useEffect, useRef, useState } from "react";
import { Link, useInRouterContext } from "react-router-dom";
import { useRuntimeStore } from "../../store/runtimeStore";
import { useSearchStore } from "../../store/searchStore";
import {
  DEFAULT_SEARCH_PRESET,
  SEARCH_PRESETS,
  detectActivePreset,
  dissimilarityToSimilarity,
  formatScanStep,
  similarityToDissimilarity,
  type SearchPreset,
} from "../searchPresets";
import { toolbarLabelFirstToGo } from "./buttonStyles";
import { SlidersIcon } from "./icons";
import { useDismissableDropdown } from "./useDismissableDropdown";

type ParamFlashKey = "similarity" | "windowLength" | "scanStep" | "maxResults";

const READOUT_FLASH_MS = 650;

/* AdvancedSearchPopover: intuitive match presets paired with live-synced search parameters (#233). */
export default function AdvancedSearchPopover() {
  const { open, setOpen, ref: popoverRef } = useDismissableDropdown<HTMLDivElement>();
  const desktopMode = useRuntimeStore((s) => s.desktopMode);
  const inRouter = useInRouterContext();
  const [flashedParams, setFlashedParams] = useState<ReadonlySet<ParamFlashKey>>(
    () => new Set(),
  );
  const flashTimerRef = useRef<number | null>(null);

  const matchLength = useSearchStore((s) => s.matchLength);
  const precision = useSearchStore((s) => s.precision);
  const dissimilarityScore = useSearchStore((s) => s.dissimilarityScore);
  const topK = useSearchStore((s) => s.topK);

  const setMatchLength = useSearchStore((s) => s.setMatchLength);
  const setPrecision = useSearchStore((s) => s.setPrecision);
  const setDissimilarityScore = useSearchStore((s) => s.setDissimilarityScore);
  const setTopK = useSearchStore((s) => s.setTopK);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
      }
    };
  }, []);

  const similarityPct = dissimilarityToSimilarity(dissimilarityScore);
  const activePreset = detectActivePreset({
    matchLength,
    precision,
    dissimilarityScore,
    topK,
  });

  function applyPreset(preset: SearchPreset) {
    const nextDissimilarity = similarityToDissimilarity(preset.similarityPct);
    const changed = new Set<ParamFlashKey>();

    if (similarityPct !== preset.similarityPct) changed.add("similarity");
    if (matchLength !== preset.matchLength) changed.add("windowLength");
    if (precision !== preset.precision) changed.add("scanStep");
    if (topK !== preset.topK) changed.add("maxResults");

    // Update each store field through its setter so ADR-0003 `search_param_changed`
    // telemetry is preserved for every parameter that actually moved.
    setDissimilarityScore(nextDissimilarity);
    setMatchLength(preset.matchLength);
    setPrecision(preset.precision);
    setTopK(preset.topK);

    if (changed.size > 0) {
      setFlashedParams(changed);
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
      }
      flashTimerRef.current = window.setTimeout(() => {
        setFlashedParams(new Set());
        flashTimerRef.current = null;
      }, READOUT_FLASH_MS);
    }
  }

  function readoutClass(key: ParamFlashKey): string {
    return `rounded px-1.5 py-0.5 text-xs tabular-nums transition-colors duration-300 ${
      flashedParams.has(key)
        ? "bg-[#F5F1DF] font-semibold text-[#3F3F3C]"
        : "font-medium text-[#52524F]"
    }`;
  }

  return (
    <div className="relative" ref={popoverRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Advanced"
        title="Advanced"
        aria-expanded={open}
        className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium cursor-pointer transition-colors ${
          open
            ? "bg-[#E8E6DE] text-[#3a3a37]"
            : "bg-[#FAF9F3] text-[#52524F] hover:bg-[#F0EEE6]"
        }`}
      >
        <SlidersIcon />
        <span className={toolbarLabelFirstToGo}>Advanced</span>
      </button>

      {open && (
        <div
          className="absolute right-0 top-full z-50 mt-1 w-[352px] rounded-lg border border-[#D8D4C3] bg-white p-4 shadow-lg"
        >
          <p
            id="search-preset-heading"
            className="mb-2.5 text-sm font-semibold text-[#3F3F3C]"
          >
            How closely should results match?
          </p>

          <div
            role="radiogroup"
            aria-labelledby="search-preset-heading"
            className="space-y-2"
          >
            {SEARCH_PRESETS.map((preset) => {
              const selected = activePreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => applyPreset(preset)}
                  className={`flex w-full items-start gap-2.5 rounded-md border px-3 py-2 text-left cursor-pointer transition-colors ${
                    selected
                      ? "border-[#52524F] bg-[#FAF9F3]"
                      : "border-[#E8E4D8] bg-white hover:border-[#D8D4C3] hover:bg-[#FAF9F5]"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`mt-1 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border ${
                      selected ? "border-[#52524F]" : "border-gray-300"
                    }`}
                  >
                    {selected && (
                      <span className="h-1.5 w-1.5 rounded-full bg-[#52524F]" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="text-sm font-medium text-[#3F3F3C]">
                        {preset.label}
                      </span>
                      {preset.isDefault && (
                        <span className="rounded bg-[#F0EEE6] px-1.5 py-0.5 text-[11px] font-medium text-[#52524F]">
                          Default
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 block text-xs leading-snug text-[#6B6B67]">
                      {preset.description}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          <div className="mt-4 border-t border-[#E8E4D8] pt-3.5">
            <div className="mb-3 flex items-center justify-between">
              <p className="text-xs font-semibold uppercase tracking-wide text-[#6B6B67]">
                Parameters
              </p>
              {activePreset === null && (
                <span className="rounded-full border border-[#D8D4C3] bg-[#F5F1DF] px-2 py-0.5 text-[11px] font-medium text-[#52524F]">
                  Custom
                </span>
              )}
            </div>

            <div className="space-y-3.5">
              <div>
                <div className="mb-1 flex items-center justify-between text-sm text-[#3F3F3C]">
                  <span>Minimum Similarity</span>
                  <span className={readoutClass("similarity")}>
                    {similarityPct}%
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Minimum Similarity"
                  min={0}
                  max={100}
                  step={1}
                  value={similarityPct}
                  onChange={(e) =>
                    setDissimilarityScore(
                      similarityToDissimilarity(Number(e.target.value)),
                    )
                  }
                  className="w-full accent-[#52524F]"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between text-sm text-[#3F3F3C]">
                  <span>Window Length</span>
                  <span className={readoutClass("windowLength")}>
                    {matchLength}%
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Window Length"
                  /* 10 % = the lowest window_size_ratio the API accepts (#120) */
                  min={10}
                  max={300}
                  step={1}
                  value={matchLength}
                  onChange={(e) => setMatchLength(Number(e.target.value))}
                  className="w-full accent-[#52524F]"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between text-sm text-[#3F3F3C]">
                  <span>Scan Step</span>
                  <span className={readoutClass("scanStep")}>
                    {formatScanStep(precision)}
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Scan Step"
                  min={1}
                  max={10}
                  step={1}
                  value={precision}
                  onChange={(e) => setPrecision(Number(e.target.value))}
                  className="w-full accent-[#52524F]"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between text-sm text-[#3F3F3C]">
                  <span>Max Results per Text</span>
                  <span className={readoutClass("maxResults")}>{topK}</span>
                </div>
                <input
                  type="range"
                  aria-label="Max Results per Text"
                  min={1}
                  max={20}
                  step={1}
                  value={topK}
                  onChange={(e) => setTopK(Number(e.target.value))}
                  className="w-full accent-[#52524F]"
                />
              </div>
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between border-t border-[#E8E4D8] pt-3">
            <button
              type="button"
              onClick={() => applyPreset(DEFAULT_SEARCH_PRESET)}
              className="rounded-md bg-[#F0EEE6] px-2.5 py-1.5 text-xs font-medium text-[#52524F] hover:bg-[#E8E4D8] cursor-pointer transition-colors"
            >
              Reset to Default
            </button>

            {desktopMode ? (
              inRouter ? (
                <Link
                  to="/guide"
                  onClick={() => setOpen(false)}
                  className="text-xs font-medium text-[#52524F] underline underline-offset-2 hover:text-[#3F3F3C]"
                >
                  How does search work?
                </Link>
              ) : (
                <a
                  href="/guide"
                  className="text-xs font-medium text-[#52524F] underline underline-offset-2 hover:text-[#3F3F3C]"
                >
                  How does search work?
                </a>
              )
            ) : (
              <a
                href="/guide"
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs font-medium text-[#52524F] underline underline-offset-2 hover:text-[#3F3F3C]"
              >
                How does search work? ↗
              </a>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
