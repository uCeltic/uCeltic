"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { createLineBuffer, parseReadyLine } = require("../src/readyParser");

test("parseReadyLine accepts valid loopback HTTP ready lines", () => {
  assert.deepEqual(parseReadyLine("UCELTIC_READY http://127.0.0.1:54321"), {
    url: "http://127.0.0.1:54321",
    origin: "http://127.0.0.1:54321",
    host: "127.0.0.1",
    port: 54321,
  });

  assert.deepEqual(parseReadyLine("  UCELTIC_READY http://localhost:8000\r\n"), {
    url: "http://localhost:8000",
    origin: "http://localhost:8000",
    host: "localhost",
    port: 8000,
  });

  assert.deepEqual(parseReadyLine("UCELTIC_READY http://[::1]:61000"), {
    url: "http://[::1]:61000",
    origin: "http://[::1]:61000",
    host: "[::1]",
    port: 61000,
  });
});

test("parseReadyLine rejects non-loopback, non-http, or malformed lines", () => {
  const rejected = [
    "",
    null,
    "INFO server starting",
    "UCELTIC_READY http://0.0.0.0:8000",
    "UCELTIC_READY http://192.168.1.20:8000",
    "UCELTIC_READY http://example.com:8000",
    "UCELTIC_READY https://127.0.0.1:8000",
    "UCELTIC_READY file:///etc/passwd",
    "UCELTIC_READY http://127.0.0.1",
    "UCELTIC_READY http://127.0.0.1:0",
    "UCELTIC_READY http://127.0.0.1:70000",
    "UCELTIC_READY http://user:pass@127.0.0.1:8000",
    "UCELTIC_READY http://127.0.0.1:8000/extra",
    "UCELTIC_READY http://127.0.0.1:8000/?q=1",
    "UCELTIC_READY http://127.0.0.1:8000 extra-token",
  ];

  for (const sample of rejected) {
    assert.equal(
      parseReadyLine(sample),
      null,
      `Expected rejection for ${JSON.stringify(sample)}`
    );
  }
});

test("createLineBuffer handles split chunks, CRLF, and flush", () => {
  const received = [];
  const buf = createLineBuffer((line) => received.push(line));

  buf.push(Buffer.from("first "));
  buf.push("line\r\nsecond");
  buf.push("\nUCELTIC_READY http://127.0.0.1:51234\ntrailing");
  assert.deepEqual(received, [
    "first line",
    "second",
    "UCELTIC_READY http://127.0.0.1:51234",
  ]);

  buf.flush();
  assert.deepEqual(received, [
    "first line",
    "second",
    "UCELTIC_READY http://127.0.0.1:51234",
    "trailing",
  ]);
});
