import { useCallback, useEffect, useRef, useState } from "react";
import OpenSeadragon from "openseadragon";
import type { ManuscriptConfig } from "../manuscripts";

function isBrowserOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/**
 * One Manuscript's page images, inside its Column (ADR-0025). One book per
 * viewer: there is no switcher — changing book is closing this Column and
 * opening another — so the book is fixed for the viewer's lifetime.
 *
 * The OpenSeadragon instance is created once on mount and re-fitted whenever
 * its box changes, which is what keeps it intact through a drag, a column
 * resize or the strip scrolling sideways.
 *
 * IIIF deep-zoom images live on external institutional servers, so when the
 * app is offline or a manifest/tile fails to load, the panel displays a
 * friendly offline notice with a Retry action instead of a blank screen or raw
 * OpenSeadragon error text (#230).
 */
export default function ManuscriptViewer({
  manuscript,
}: {
  manuscript: ManuscriptConfig;
}) {
  const source = manuscript.source;
  // seeded from the config, so the viewer lands on the book's own opening page
  // rather than page 1
  const [page, setPage] = useState(source.initialPage);
  const [canvases, setCanvases] = useState<string[]>([]); // manifest mode: image service URLs
  const [isOffline, setIsOffline] = useState(isBrowserOffline);
  const [loadFailed, setLoadFailed] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const viewerRef = useRef<HTMLDivElement>(null);
  const osdRef = useRef<OpenSeadragon.Viewer | null>(null);

  const syncViewerSize = useCallback((resetZoom = false) => {
    const viewer = osdRef.current;
    if (!viewer || !viewer.isOpen()) return;

    viewer.forceResize();
    viewer.viewport.applyConstraints(true);

    if (resetZoom) {
      viewer.viewport.goHome(true);
    }
  }, []);

  const totalPages = source.kind === "image-api" ? source.totalPages : canvases.length;
  const showUnavailable = isOffline || loadFailed;

  // Track browser online/offline transitions so reconnecting restores IIIF loading.
  useEffect(() => {
    const handleOffline = () => setIsOffline(true);
    const handleOnline = () => {
      setIsOffline(false);
      setLoadFailed(false);
      setRetryCount((count) => count + 1);
    };
    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
    return () => {
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
    };
  }, []);

  // init OSD once — no external CDN prefixUrl because navigation controls are disabled (#230)
  useEffect(() => {
    if (!viewerRef.current) return;
    osdRef.current = OpenSeadragon({
      element: viewerRef.current,
      showNavigationControl: false,
      gestureSettingsMouse: { clickToZoom: false },
    });

    const viewer = osdRef.current;
    const handleOpen = () => {
      setLoadFailed(false);
      requestAnimationFrame(() => syncViewerSize(true));
    };
    const handleTileLoaded = () => {
      setLoadFailed(false);
    };
    const handleLoadFailure = () => {
      setLoadFailed(true);
    };

    viewer.addHandler("open", handleOpen);
    viewer.addHandler("tile-loaded", handleTileLoaded);
    viewer.addHandler("open-failed", handleLoadFailure);
    viewer.addHandler("tile-load-failed", handleLoadFailure);

    const resizeObserver = new ResizeObserver(() => {
      requestAnimationFrame(() => syncViewerSize(false));
    });
    resizeObserver.observe(viewerRef.current);

    return () => {
      resizeObserver.disconnect();
      viewer.removeHandler("open", handleOpen);
      viewer.removeHandler("tile-loaded", handleTileLoaded);
      viewer.removeHandler("open-failed", handleLoadFailure);
      viewer.removeHandler("tile-load-failed", handleLoadFailure);
      viewer.destroy();
      osdRef.current = null;
    };
  }, [syncViewerSize]);

  // when a manifest-backed manuscript is selected, load its canvas image URLs
  useEffect(() => {
    if (source.kind === "image-api" || isOffline || canvases.length > 0) return;
    let cancelled = false;
    fetch(source.manifestUrl)
      .then((r) => {
        if (!r.ok) throw new Error("manifest_unavailable");
        return r.json();
      })
      .then((manifest) => {
        if (cancelled) return;
        // support IIIF v2 and v3
        const context: string = manifest["@context"] ?? "";
        const urls: string[] = context.includes("presentation/3")
          ? manifest.items.map(
              (canvas: { items: { items: { body: { service: { id: string }[] } }[] }[] }) =>
                canvas.items[0].items[0].body.service[0].id
            )
          : manifest.sequences[0].canvases.map(
              (canvas: { images: { resource: { service: { "@id": string } } }[] }) =>
                canvas.images[0].resource.service["@id"]
            );
        setCanvases(urls);
        setLoadFailed(false);
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [source, isOffline, retryCount, canvases.length]);

  // open OSD tile when page, canvases, connectivity, or retry changes
  useEffect(() => {
    if (!osdRef.current || isOffline) return;
    if (source.kind === "image-api") {
      osdRef.current.open({
        tileSource: `${source.pageTileUrl(page)}/info.json`,
      });
    } else if (canvases.length > 0 && canvases[page - 1]) {
      osdRef.current.open({ tileSource: `${canvases[page - 1]}/info.json` });
    }
  }, [page, canvases, source, isOffline, retryCount]);

  function handleRetry() {
    if (isBrowserOffline()) {
      setIsOffline(true);
      return;
    }
    setIsOffline(false);
    setLoadFailed(false);
    setRetryCount((count) => count + 1);
  }

  function stepPage(computeNext: (current: number) => number) {
    setPage(computeNext);
    if (!isBrowserOffline()) {
      setIsOffline(false);
      setLoadFailed(false);
      if (loadFailed || (source.kind === "manifest" && canvases.length === 0)) {
        setRetryCount((count) => count + 1);
      }
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-white">
      <div className="flex items-center justify-end border-b border-gray-200 px-3 py-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={showUnavailable}
            onClick={() => osdRef.current?.viewport.zoomBy(1.5)}
            className="rounded border border-gray-300 px-2 py-0.5 text-sm text-gray-700 hover:bg-gray-100
cursor-pointer transition-colors disabled:cursor-not-allowed disabled:opacity-40"
            title="Zoom in"
          >
            +
          </button>
          <button
            type="button"
            disabled={showUnavailable}
            onClick={() => osdRef.current?.viewport.zoomBy(0.67)}
            className="rounded border border-gray-300 px-2 py-0.5 text-sm text-gray-700 hover:bg-gray-100
cursor-pointer transition-colors disabled:cursor-not-allowed disabled:opacity-40"
            title="Zoom out"
          >
            −
          </button>
          <button
            type="button"
            disabled={showUnavailable}
            onClick={() => osdRef.current?.viewport.goHome()}
            className="rounded border border-gray-300 px-2 py-0.5 text-sm text-gray-700 hover:bg-gray-100
cursor-pointer transition-colors disabled:cursor-not-allowed disabled:opacity-40"
            title="Reset zoom"
          >
            ⊡
          </button>
          <div className="mx-1 h-4 w-px bg-gray-300" />
          <button
            type="button"
            aria-label="Previous page"
            title="Previous page"
            onClick={() => stepPage((p) => Math.max(1, p - 1))}
            className="rounded border border-gray-300 px-2 py-0.5 text-sm text-gray-700 hover:bg-gray-100
cursor-pointer transition-colors"
          >
            ←
          </button>
          <span className="text-sm text-gray-600">{page}{totalPages > 0 ? ` / ${totalPages}` : ""}</span>
          <button
            type="button"
            aria-label="Next page"
            title="Next page"
            onClick={() => stepPage((p) => Math.min(totalPages || p, p + 1))}
            className="rounded border border-gray-300 px-2 py-0.5 text-sm text-gray-700 hover:bg-gray-100
cursor-pointer transition-colors"
          >
            →
          </button>
        </div>
      </div>

      <div className="relative min-h-0 flex-1">
        <div ref={viewerRef} className="h-full w-full" />

        {showUnavailable && (
          <div
            role="status"
            className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-[#FAF9F5] p-6 text-center"
          >
            <p className="max-w-xs text-sm font-medium text-[#52524F]">
              Manuscript images require an internet connection.
            </p>
            <p className="mt-1.5 max-w-xs text-xs leading-relaxed text-[#6B6B67]">
              All text viewing and search features continue to work offline.
            </p>
            <button
              type="button"
              onClick={handleRetry}
              className="mt-4 rounded-md border border-[#D8D4C3] bg-white px-3 py-1.5 text-xs font-medium text-[#52524F] cursor-pointer hover:bg-[#F0EEE6] transition-colors"
            >
              Retry
            </button>
          </div>
        )}
      </div>

      <div className="border-t border-gray-100 px-4 py-1.5 text-xs text-gray-400">
        Scroll to zoom · Drag to pan · Pinch on touchscreen
      </div>
    </div>
  );
}
