/**
 * What the workspace says about a **Local Document** — a file a visitor opens
 * from their own machine in "No, read only" mode, added client-side, never
 * uploaded and never stored (CONTEXT.md → Local Document, #175, #227).
 *
 * None of these strings may say **"upload"**: the file never reaches a server,
 * and the word would tell visitors the reverse of the best property the mode
 * has.
 */

/** The limit itself, in the second person, as a clause the sentences share. */
const READING_ONLY_CLAUSE =
  "files you open from your machine are for reading only; they stay in your browser and are not searchable";

/** The chip beside a Local Document column's title. */
export const READING_ONLY_LABEL = "Reading only";

/**
 * The chip's own tooltip. Two words are enough to mark the column, but not to
 * explain it — and at the column's floor width even those two can clip.
 */
export const READING_ONLY_TITLE = `This file was opened from your machine: ${READING_ONLY_CLAUSE}.`;
