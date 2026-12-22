import { useState } from "react";
import { Link } from "react-router-dom";

const QUERY_WORDS = ["is", "ann", "sin", "ro", "ráid"] as const;

const MANUSCRIPT_EXAMPLE_WORDS = [
  { text: "is", inserted: false },
  { text: "ann", inserted: false },
  { text: "sin", inserted: false },
  { text: "trá", inserted: true },
  { text: "ro", inserted: false },
  { text: "ráidh", inserted: false },
] as const;

// 9-word strip where the matching 5-word passage ("is ann sin ro ráid") sits at
// indices 1..5. Stepping by 1 lands directly on index 1; stepping by 3 checks
// indices 0 and 3, jumping cleanly over the match.
const SCAN_STRIP = [
  "ocus",
  "is",
  "ann",
  "sin",
  "ro",
  "ráid",
  "Cailte",
  "fris",
  "sin",
] as const;

const WINDOW_WORDS = 5;
const MATCH_START = 1;
const MATCH_END = MATCH_START + WINDOW_WORDS; // exclusive (indices 1..5)

/** Concise, non-technical reading guide for Fuzzy Passage Search (#233). */
export default function GuidePage() {
  const [scanStep, setScanStep] = useState<1 | 3>(1);

  const starts: number[] = [];
  for (let i = 0; i <= SCAN_STRIP.length - WINDOW_WORDS; i += scanStep) {
    starts.push(i);
  }
  const matchedStart = starts.includes(MATCH_START);

  return (
    <div className="min-h-screen bg-[#f5f6ee] text-[#3F3F3C]">
      <header className="border-b border-[#E8E4D8] bg-[#FAF9F3]">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-6 py-3.5">
          <Link
            to="/workspace"
            className="text-xl tracking-wide text-[#52524F] hover:text-[#3F3F3C]"
            style={{ fontFamily: "'Uncial Antiqua', serif" }}
          >
            uCeltic
          </Link>
          <Link
            to="/workspace"
            className="rounded-md border border-[#D8D4C3] bg-white px-3 py-1.5 text-sm font-medium text-[#52524F] hover:bg-[#F0EEE6] transition-colors"
          >
            ← Back to workspace
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-3xl space-y-6 px-6 py-10">
        <div>
          <h1 className="text-2xl font-semibold text-[#3F3F3C]">
            How search works in uCeltic
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-[#6B6B67]">
            uCeltic slides a word window across each open text to find passages
            similar to your query—even when manuscripts vary in spelling or
            insert extra words.
          </p>
        </div>

        {/* 1. Window Length */}
        <section className="rounded-lg border border-[#D8D4C3] bg-white p-6 shadow-xs">
          <h2 className="text-base font-semibold text-[#3F3F3C]">
            1. Window Length
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-[#52524F]">
            Is the result the same length as your query? At 100%, uCeltic
            compares chunks with the exact same number of words as your query.
            At 130%, the window is wider so it can still catch a passage when
            another manuscript inserts extra words.
          </p>

          <div className="mt-4 space-y-3 rounded-md border border-[#E8E4D8] bg-[#FAF9F5] p-4">
            <div>
              <p className="mb-1.5 text-xs font-medium text-[#6B6B67]">
                Your query (5 words)
              </p>
              <div className="flex flex-wrap gap-1.5">
                {QUERY_WORDS.map((word) => (
                  <span
                    key={word}
                    className="rounded border border-[#D8D4C3] bg-white px-2.5 py-1 text-sm font-medium text-[#3F3F3C]"
                  >
                    {word}
                  </span>
                ))}
              </div>
            </div>

            <div className="border-t border-[#E8E4D8] pt-3">
              <p className="mb-1.5 text-xs font-medium text-[#6B6B67]">
                Another manuscript (extra word inserted)
              </p>
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="w-28 shrink-0 text-xs font-medium text-[#6B6B67]">
                    100% (5 words)
                  </span>
                  <span className="inline-flex flex-wrap items-center gap-1 rounded-md border border-amber-300 bg-amber-50/70 px-2 py-1">
                    {MANUSCRIPT_EXAMPLE_WORDS.slice(0, 5).map((item) => (
                      <span
                        key={item.text}
                        className={`rounded px-2 py-0.5 text-sm ${
                          item.inserted
                            ? "border border-amber-400 bg-amber-100 font-medium text-amber-900"
                            : "bg-white text-[#3F3F3C]"
                        }`}
                      >
                        {item.inserted ? `[${item.text}]` : item.text}
                      </span>
                    ))}
                  </span>
                  <span className="rounded border border-dashed border-gray-300 bg-gray-50 px-2 py-1 text-sm text-gray-400">
                    ráidh
                  </span>
                  <span className="text-xs text-amber-800">
                    cuts off “ráidh”
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="w-28 shrink-0 text-xs font-medium text-[#6B6B67]">
                    130% (6 words)
                  </span>
                  <span className="inline-flex flex-wrap items-center gap-1 rounded-md border border-emerald-400 bg-emerald-50/70 px-2 py-1">
                    {MANUSCRIPT_EXAMPLE_WORDS.map((item) => (
                      <span
                        key={item.text}
                        className={`rounded px-2 py-0.5 text-sm ${
                          item.inserted
                            ? "border border-emerald-300 bg-emerald-100 font-medium text-emerald-900"
                            : "bg-white text-[#3F3F3C]"
                        }`}
                      >
                        {item.text}
                      </span>
                    ))}
                  </span>
                  <span className="text-xs font-medium text-emerald-800">
                    captures full passage
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 2. Scan Step */}
        <section className="rounded-lg border border-[#D8D4C3] bg-white p-6 shadow-xs">
          <h2 className="text-base font-semibold text-[#3F3F3C]">
            2. Scan Step
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-[#52524F]">
            How big a step that window takes as it moves forward. A bigger step
            checks fewer windows—so search runs faster—but it can step right
            past the true answer.
          </p>

          <div className="mt-4 rounded-md border border-[#E8E4D8] bg-[#FAF9F5] p-4">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-pressed={scanStep === 1}
                onClick={() => setScanStep(1)}
                className={`rounded-md border px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                  scanStep === 1
                    ? "border-[#52524F] bg-[#52524F] text-white"
                    : "border-[#D8D4C3] bg-white text-[#52524F] hover:bg-[#F0EEE6]"
                }`}
              >
                Step 1: every word
              </button>
              <button
                type="button"
                aria-pressed={scanStep === 3}
                onClick={() => setScanStep(3)}
                className={`rounded-md border px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                  scanStep === 3
                    ? "border-[#52524F] bg-[#52524F] text-white"
                    : "border-[#D8D4C3] bg-white text-[#52524F] hover:bg-[#F0EEE6]"
                }`}
              >
                Step 3: faster, jumps 3
              </button>
            </div>

            <div className="mt-4">
              <div className="mb-1.5 flex items-center justify-between text-xs text-[#6B6B67]">
                <span>Manuscript strip (target passage underlined)</span>
                <span
                  className={`rounded-full px-2 py-0.5 font-medium ${
                    matchedStart
                      ? "bg-emerald-100 text-emerald-800"
                      : "bg-amber-100 text-amber-900"
                  }`}
                >
                  {matchedStart ? "Match found" : "Match skipped"}
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {SCAN_STRIP.map((word, index) => {
                  const isMatchWord = index >= MATCH_START && index < MATCH_END;
                  const isCheckedStart = starts.includes(index);
                  return (
                    <div
                      key={`${word}-${index}`}
                      className="flex flex-col items-center gap-1"
                    >
                      <span
                        className={`rounded border px-2 py-1 text-sm ${
                          isMatchWord
                            ? matchedStart
                              ? "border-emerald-400 bg-emerald-50 font-medium text-emerald-950 underline decoration-emerald-500 underline-offset-4"
                              : "border-amber-300 bg-amber-50 font-medium text-amber-950 underline decoration-amber-500 underline-offset-4"
                            : "border-[#D8D4C3] bg-white text-[#52524F]"
                        }`}
                      >
                        {word}
                      </span>
                      <span
                        className={`text-[10px] tabular-nums ${
                          isCheckedStart
                            ? "font-semibold text-[#3F3F3C]"
                            : "text-gray-400"
                        }`}
                      >
                        {isCheckedStart ? `▲ ${index + 1}` : `${index + 1}`}
                      </span>
                    </div>
                  );
                })}
              </div>

              <div className="mt-3 space-y-1.5 border-t border-[#E8E4D8] pt-3">
                {starts.map((start, idx) => {
                  const isExactMatch = start === MATCH_START;
                  const slice = SCAN_STRIP.slice(
                    start,
                    start + WINDOW_WORDS,
                  ).join(" ");
                  return (
                    <div
                      key={start}
                      className={`flex items-center justify-between rounded px-2.5 py-1 text-xs ${
                        isExactMatch
                          ? "border border-emerald-300 bg-emerald-50 text-emerald-900 font-medium"
                          : "bg-white text-[#6B6B67] border border-[#E8E4D8]"
                      }`}
                    >
                      <span>
                        Window {idx + 1} (word {start + 1}): “{slice}”
                      </span>
                      {isExactMatch && (
                        <span className="font-semibold text-emerald-800">
                          ✓ Match
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>

              <p className="mt-3 text-xs leading-relaxed text-[#52524F]">
                {matchedStart
                  ? "Step 1 checks every starting word (1, 2, 3…) and lands directly on the match at word 2."
                  : "Step 3 checks word 1 and then jumps to word 4—it checks fewer windows, so it runs faster, but steps right past the match at word 2."}
              </p>
            </div>
          </div>
        </section>

        {/* 3. Minimum Similarity & Max Results per Text */}
        <section className="rounded-lg border border-[#D8D4C3] bg-white p-6 shadow-xs">
          <h2 className="text-base font-semibold text-[#3F3F3C]">
            3. The other two settings
          </h2>
          <dl className="mt-3 space-y-3 text-sm leading-relaxed">
            <div>
              <dt className="font-semibold text-[#3F3F3C]">
                Minimum Similarity
              </dt>
              <dd className="text-[#52524F]">
                Sets how closely a passage must match your query to appear in
                the results—higher percentages keep only near-identical wording,
                while lower percentages allow more spelling and phrasing
                differences.
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-[#3F3F3C]">
                Max Results per Text
              </dt>
              <dd className="text-[#52524F]">
                Limits how many of the closest matching passages uCeltic returns
                for each open text.
              </dd>
            </div>
          </dl>
        </section>
      </main>
    </div>
  );
}
