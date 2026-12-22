"use strict";

const { isLoopbackHost } = require("./urlPolicy");

const READY_PREFIX = "UCELTIC_READY ";

/**
 * Parse a backend readiness line emitted by `backend/desktop_server.py`:
 *   `UCELTIC_READY http://127.0.0.1:<port>`
 *
 * Strictly validates that the URL is plain HTTP on a loopback interface with an
 * explicit valid TCP port (1..65535) and no credentials, query, or fragment.
 *
 * @param {string} line
 * @returns {{ url: string, origin: string, host: string, port: number } | null}
 */
function parseReadyLine(line) {
  if (typeof line !== "string") return null;
  const trimmed = line.trim();
  if (!trimmed.startsWith(READY_PREFIX)) return null;

  const rawUrl = trimmed.slice(READY_PREFIX.length).trim();
  if (!rawUrl || /\s/.test(rawUrl)) return null;

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:") return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.pathname !== "/" || parsed.search || parsed.hash) return null;
  if (!isLoopbackHost(parsed.hostname)) return null;
  if (!/^\d+$/.test(parsed.port)) return null;

  const port = Number.parseInt(parsed.port, 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;

  return {
    url: parsed.origin,
    origin: parsed.origin,
    host: parsed.hostname,
    port,
  };
}

/**
 * Assemble complete lines from arbitrary stdout/stderr chunks across `\n` and `\r\n`.
 *
 * @param {(line: string) => void} onLine
 */
function createLineBuffer(onLine) {
  let pending = "";

  return {
    push(chunk) {
      pending += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() ?? "";
      for (const line of lines) {
        onLine(line);
      }
    },
    flush() {
      if (pending.length > 0) {
        const rest = pending;
        pending = "";
        onLine(rest);
      }
    },
  };
}

module.exports = {
  READY_PREFIX,
  parseReadyLine,
  createLineBuffer,
};
