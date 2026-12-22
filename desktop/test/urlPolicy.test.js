"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { classifyNavigationUrl, isLoopbackHost } = require("../src/urlPolicy");

test("isLoopbackHost matches loopback interfaces only", () => {
  assert.equal(isLoopbackHost("127.0.0.1"), true);
  assert.equal(isLoopbackHost("localhost"), true);
  assert.equal(isLoopbackHost("LOCALHOST"), true);
  assert.equal(isLoopbackHost("::1"), true);
  assert.equal(isLoopbackHost("[::1]"), true);

  assert.equal(isLoopbackHost("0.0.0.0"), false);
  assert.equal(isLoopbackHost("127.0.0.2"), false);
  assert.equal(isLoopbackHost("uceltic.com"), false);
  assert.equal(isLoopbackHost(""), false);
});

test("classifyNavigationUrl routes same-origin loopback paths to internal window", () => {
  const appOrigin = "http://127.0.0.1:54321";

  assert.deepEqual(
    classifyNavigationUrl("http://127.0.0.1:54321/guide", appOrigin),
    {
      action: "internal-window",
      url: "http://127.0.0.1:54321/guide",
    }
  );

  assert.deepEqual(
    classifyNavigationUrl("http://127.0.0.1:54321/history?tab=all", appOrigin),
    {
      action: "internal-window",
      url: "http://127.0.0.1:54321/history?tab=all",
    }
  );
});

test("classifyNavigationUrl routes external http(s) links to OS browser", () => {
  const appOrigin = "http://127.0.0.1:54321";

  assert.deepEqual(
    classifyNavigationUrl("https://www.isos.dias.ie/libraries/", appOrigin),
    {
      action: "external-browser",
      url: "https://www.isos.dias.ie/libraries/",
    }
  );

  // Different port on loopback is NOT the app origin -> treat as external.
  assert.deepEqual(
    classifyNavigationUrl("http://127.0.0.1:9999/other", appOrigin),
    {
      action: "external-browser",
      url: "http://127.0.0.1:9999/other",
    }
  );
});

test("classifyNavigationUrl strictly denies non-http(s) and invalid URLs", () => {
  const appOrigin = "http://127.0.0.1:54321";
  const denied = [
    "",
    "not a url",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "mailto:researcher@example.edu",
    "ftp://example.com/archive.zip",
  ];

  for (const url of denied) {
    const decision = classifyNavigationUrl(url, appOrigin);
    assert.equal(
      decision.action,
      "deny",
      `Expected deny for ${JSON.stringify(url)}, got ${JSON.stringify(decision)}`
    );
  }
});
