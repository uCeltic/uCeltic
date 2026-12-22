import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import ManuscriptViewer from "./ManuscriptViewer";
import { findManuscript } from "../manuscripts";

const book = (id: string) => findManuscript(id)!;

// OpenSeadragon needs a real canvas/WebGL surface, so tests drive a stub viewer
// and assert on the options, handlers, and tile sources the panel uses.
const opened: { tileSource: string }[] = [];
const initOptions: Record<string, unknown>[] = [];
const handlers = new Map<string, Set<() => void>>();

function emitOsdEvent(eventName: string) {
  handlers.get(eventName)?.forEach((cb) => cb());
}

vi.mock("openseadragon", () => ({
  default: (options: Record<string, unknown>) => {
    initOptions.push(options);
    return {
      isOpen: () => true,
      forceResize: () => {},
      viewport: {
        applyConstraints: () => {},
        goHome: () => {},
        zoomBy: () => {},
      },
      addHandler: (eventName: string, cb: () => void) => {
        if (!handlers.has(eventName)) handlers.set(eventName, new Set());
        handlers.get(eventName)!.add(cb);
      },
      removeHandler: (eventName: string, cb: () => void) => {
        handlers.get(eventName)?.delete(cb);
      },
      destroy: () => {},
      open: (opts: { tileSource: string }) => {
        opened.push(opts);
      },
    };
  },
}));

function setOnline(online: boolean) {
  Object.defineProperty(window.navigator, "onLine", {
    configurable: true,
    value: online,
  });
}

function lastTileSource() {
  return opened[opened.length - 1]?.tileSource ?? "";
}

beforeEach(() => {
  opened.length = 0;
  initOptions.length = 0;
  handlers.clear();
  setOnline(true);
  // the manifest-backed manuscript fetches on select; never resolve it so the
  // tests stay on the tile sources the panel asks for
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
});

afterEach(() => {
  setOnline(true);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ManuscriptViewer", () => {
  it("opens a manuscript on its configured initial page", () => {
    render(<ManuscriptViewer manuscript={book("book-of-lismore")} />);

    expect(screen.getByText(/^325 \//)).toBeInTheDocument();
    expect(lastTileSource()).toContain("325.tif");
  });

  it("uses each manuscript's own initial page", () => {
    render(<ManuscriptViewer manuscript={book("ucd-ms-a-4")} />);

    expect(screen.getByText(/^3 \//)).toBeInTheDocument();
    expect(lastTileSource()).toContain("03.tif");
  });

  it("also honours the initial page of the manifest-backed manuscript", () => {
    render(<ManuscriptViewer manuscript={book("bodleian-ms")} />);

    // no page count until the manifest resolves, so the indicator is bare
    expect(screen.getByText("249")).toBeInTheDocument();
  });

  // One book per Column: changing book is closing one and opening another
  // (ADR-0025), so the viewer offers no way to switch.
  it("has no manuscript switcher", () => {
    render(<ManuscriptViewer manuscript={book("book-of-lismore")} />);

    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("steps pages within the manuscript's range", () => {
    render(<ManuscriptViewer manuscript={book("ucd-ms-a-4")} />);

    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByText("4 / 86")).toBeInTheDocument();
    expect(lastTileSource()).toContain("04.tif");

    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    expect(screen.getByText("2 / 86")).toBeInTheDocument();
  });

  // Two Columns, two viewers: a page turn in one is not a page turn in the other.
  it("keeps each open manuscript's page its own", () => {
    render(
      <>
        <ManuscriptViewer manuscript={book("book-of-lismore")} />
        <ManuscriptViewer manuscript={book("ucd-ms-a-4")} />
      </>,
    );

    fireEvent.click(screen.getAllByRole("button", { name: "Next page" })[1]);

    expect(screen.getByText("325 / 500")).toBeInTheDocument();
    expect(screen.getByText("4 / 86")).toBeInTheDocument();
  });
});

describe("ManuscriptViewer offline & CDN hardening (#230)", () => {
  it("never configures an external cdnjs.cloudflare.com prefixUrl", () => {
    render(<ManuscriptViewer manuscript={book("book-of-lismore")} />);

    expect(initOptions).toHaveLength(1);
    const nonDomOptions = Object.fromEntries(
      Object.entries(initOptions[0]).filter(([key]) => key !== "element"),
    );
    expect(JSON.stringify(nonDomOptions)).not.toContain("cdnjs.cloudflare.com");
    expect(initOptions[0].prefixUrl).toBeUndefined();
  });

  it("shows a friendly offline notice with Retry when navigator.onLine is false and skips network calls", () => {
    setOnline(false);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    render(<ManuscriptViewer manuscript={book("bodleian-ms")} />);

    expect(
      screen.getByText(/Manuscript images require an internet connection/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/All text viewing and search features continue to work offline/i),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /retry/i })).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(opened).toHaveLength(0);
  });

  it("reloads the IIIF image cleanly when back online and Retry is clicked", () => {
    setOnline(false);
    render(<ManuscriptViewer manuscript={book("book-of-lismore")} />);

    expect(opened).toHaveLength(0);
    expect(
      screen.getByText(/Manuscript images require an internet connection/i),
    ).toBeInTheDocument();

    // Still offline: clicking Retry keeps the friendly notice and skips loading.
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(opened).toHaveLength(0);

    // Reconnect and click Retry -> image loads cleanly and notice disappears.
    setOnline(true);
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));

    expect(opened).toHaveLength(1);
    expect(lastTileSource()).toContain("325.tif");
    expect(
      screen.queryByText(/Manuscript images require an internet connection/i),
    ).not.toBeInTheDocument();
  });

  it("displays a friendly notice on OpenSeadragon open-failed and reloads on Retry", () => {
    render(<ManuscriptViewer manuscript={book("book-of-lismore")} />);
    expect(opened).toHaveLength(1);

    act(() => {
      emitOsdEvent("open-failed");
    });

    expect(
      screen.getByText(/Manuscript images require an internet connection/i),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /retry/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /retry/i }));

    expect(opened).toHaveLength(2);
    expect(lastTileSource()).toContain("325.tif");
    expect(
      screen.queryByText(/Manuscript images require an internet connection/i),
    ).not.toBeInTheDocument();
  });

  it("displays a friendly notice on tile-load-failed and clears it when switching pages online", () => {
    render(<ManuscriptViewer manuscript={book("ucd-ms-a-4")} />);
    expect(opened).toHaveLength(1);

    act(() => {
      emitOsdEvent("tile-load-failed");
    });

    expect(
      screen.getByText(/Manuscript images require an internet connection/i),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Next page" }));

    expect(opened).toHaveLength(2);
    expect(lastTileSource()).toContain("04.tif");
    expect(
      screen.queryByText(/Manuscript images require an internet connection/i),
    ).not.toBeInTheDocument();
  });

  it("handles IIIF manifest network failures gracefully and recovers on Retry", async () => {
    const manifest = {
      "@context": "http://iiif.io/api/presentation/2/context.json",
      sequences: [
        {
          canvases: Array.from({ length: 250 }, (_, i) => ({
            images: [
              {
                resource: {
                  service: { "@id": `https://iiif.example/canvas/${i + 1}` },
                },
              },
            ],
          })),
        },
      ],
    };

    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error("Failed to fetch"))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => manifest,
      });
    vi.stubGlobal("fetch", fetchMock);

    render(<ManuscriptViewer manuscript={book("bodleian-ms")} />);

    expect(
      await screen.findByText(/Manuscript images require an internet connection/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Failed to fetch/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /retry/i }));

    await waitFor(() =>
      expect(lastTileSource()).toBe("https://iiif.example/canvas/249/info.json"),
    );
    expect(
      screen.queryByText(/Manuscript images require an internet connection/i),
    ).not.toBeInTheDocument();
  });

  it("re-fetches a failed IIIF manifest when Previous or Next page is clicked", async () => {
    const manifest = {
      "@context": "http://iiif.io/api/presentation/2/context.json",
      sequences: [
        {
          canvases: Array.from({ length: 250 }, (_, i) => ({
            images: [
              {
                resource: {
                  service: { "@id": `https://iiif.example/canvas/${i + 1}` },
                },
              },
            ],
          })),
        },
      ],
    };

    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error("DNS failure"))
      .mockRejectedValueOnce(new Error("Still failing"))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => manifest,
      });
    vi.stubGlobal("fetch", fetchMock);

    render(<ManuscriptViewer manuscript={book("bodleian-ms")} />);

    expect(
      await screen.findByText(/Manuscript images require an internet connection/i),
    ).toBeInTheDocument();

    // Clicking Next page while manifest hasn't loaded re-fetches instead of hiding notice on a blank viewer.
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(
      await screen.findByText(/Manuscript images require an internet connection/i),
    ).toBeInTheDocument();

    // Clicking Previous page triggers another manifest fetch and opens the canvas once it succeeds.
    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    await waitFor(() =>
      expect(lastTileSource()).toBe("https://iiif.example/canvas/248/info.json"),
    );
    expect(
      screen.queryByText(/Manuscript images require an internet connection/i),
    ).not.toBeInTheDocument();
  });

  it("re-opens the tile source on boundary-page clicks after a failure", () => {
    render(<ManuscriptViewer manuscript={book("ucd-ms-a-4")} />);

    // Step back to page 1 (boundary page).
    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    expect(screen.getByText("1 / 86")).toBeInTheDocument();
    const opensBeforeFailure = opened.length;

    act(() => {
      emitOsdEvent("open-failed");
    });
    expect(
      screen.getByText(/Manuscript images require an internet connection/i),
    ).toBeInTheDocument();

    // Clicking Previous page on boundary page 1 must still re-invoke osd.open().
    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    expect(opened.length).toBe(opensBeforeFailure + 1);
    expect(lastTileSource()).toContain("01.tif");
    expect(
      screen.queryByText(/Manuscript images require an internet connection/i),
    ).not.toBeInTheDocument();
  });

  it("re-invokes image loading on window online event even when isOffline was false", () => {
    render(<ManuscriptViewer manuscript={book("book-of-lismore")} />);
    expect(opened).toHaveLength(1);

    act(() => {
      emitOsdEvent("open-failed");
    });
    expect(
      screen.getByText(/Manuscript images require an internet connection/i),
    ).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new Event("online"));
    });

    expect(opened).toHaveLength(2);
    expect(lastTileSource()).toContain("325.tif");
    expect(
      screen.queryByText(/Manuscript images require an internet connection/i),
    ).not.toBeInTheDocument();
  });
});
