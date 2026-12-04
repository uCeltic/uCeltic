import { describe, expect, it } from "vitest";
import { MARK_LINE_PX, placeRailMarks, railWidth, wheelPixels } from "./overviewRail";

describe("placeRailMarks (#221)", () => {
    it("puts each page where the scrollbar's thumb top sits when that page is at the top of the column", () => {
        // 4000px of text in a 500px column: the track is 500px, so 1px of
        // track stands for 8px of text.
        const marks = placeRailMarks([0, 800, 2000], { scrollHeight: 4000, clientHeight: 500 });
        expect(marks).toEqual([0, 100, 250]);
    });

    it("keeps a page near the very end inside the track", () => {
        const marks = placeRailMarks([3999], { scrollHeight: 4000, clientHeight: 500 });
        expect(marks).toEqual([500 - MARK_LINE_PX]);
    });

    it("keeps the line at the top of a track shorter than the line", () => {
        expect(placeRailMarks([900], { scrollHeight: 1000, clientHeight: 1 })).toEqual([0]);
    });

    it("draws nothing when the column has nothing to scroll", () => {
        expect(placeRailMarks([0, 120], { scrollHeight: 500, clientHeight: 500 })).toEqual([]);
        expect(placeRailMarks([0], { scrollHeight: 0, clientHeight: 0 })).toEqual([]);
    });
});

describe("railWidth (#221)", () => {
    it("covers a classic scrollbar exactly", () => {
        expect(railWidth({ offsetWidth: 400, clientWidth: 385 })).toBe(15);
    });

    it("covers the thumb an overlay scrollbar draws though it reports no width", () => {
        // About 10 px: the thumb macOS draws over the column's right edge.
        expect(railWidth({ offsetWidth: 400, clientWidth: 400 })).toBe(10);
    });
});

describe("wheelPixels (#221)", () => {
    it("reads a wheel's turn in pixels, lines or pages", () => {
        expect(wheelPixels({ deltaY: 120, deltaMode: 0 }, 500)).toBe(120);
        // Firefox's mouse wheel counts in lines.
        expect(wheelPixels({ deltaY: -3, deltaMode: 1 }, 500)).toBe(-48);
        expect(wheelPixels({ deltaY: 1, deltaMode: 2 }, 500)).toBe(500);
    });
});
