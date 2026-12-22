"use strict";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/**
 * Return true only for local loopback hostnames/addresses.
 *
 * @param {string} hostname
 * @returns {boolean}
 */
function isLoopbackHost(hostname) {
  if (typeof hostname !== "string") return false;
  return LOOPBACK_HOSTS.has(hostname.trim().toLowerCase());
}

/**
 * Classify a URL opened via `target="_blank"`, `window.open`, or navigation.
 *
 * Policy:
 * - Same-origin loopback route (e.g. `/guide`, `/history`) -> `'internal-window'`
 * - External `http:` or `https:` URL -> `'external-browser'`
 * - All other protocols (`file:`, `javascript:`, `data:`, `mailto:`, etc.) or
 *   invalid URLs -> `'deny'`
 *
 * @param {string} targetUrl
 * @param {string | null | undefined} appOrigin
 * @returns {{ action: 'internal-window' | 'external-browser' | 'deny', url?: string, reason?: string }}
 */
function classifyNavigationUrl(targetUrl, appOrigin) {
  if (typeof targetUrl !== "string" || !targetUrl.trim()) {
    return { action: "deny", reason: "Empty URL" };
  }

  let parsedTarget;
  try {
    parsedTarget = new URL(targetUrl);
  } catch {
    return { action: "deny", reason: "Malformed URL" };
  }

  if (parsedTarget.protocol !== "http:" && parsedTarget.protocol !== "https:") {
    return {
      action: "deny",
      reason: `Disallowed protocol: ${parsedTarget.protocol}`,
    };
  }

  if (typeof appOrigin === "string" && appOrigin.trim()) {
    try {
      const parsedApp = new URL(appOrigin);
      if (
        parsedApp.protocol === "http:" &&
        isLoopbackHost(parsedApp.hostname) &&
        parsedTarget.origin === parsedApp.origin
      ) {
        return { action: "internal-window", url: parsedTarget.href };
      }
    } catch {
      // Fall through to external-browser classification if appOrigin is invalid.
    }
  }

  return { action: "external-browser", url: parsedTarget.href };
}

module.exports = {
  isLoopbackHost,
  classifyNavigationUrl,
};
