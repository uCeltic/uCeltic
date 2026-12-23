"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const REPO_ROOT = path.resolve(__dirname, "..", "..");
const WORKFLOW_PATH = path.join(
  REPO_ROOT,
  ".github",
  "workflows",
  "desktop-release.yml"
);
const INSTALL_GUIDE_PATH = path.join(
  REPO_ROOT,
  "docs",
  "desktop-install-guide.md"
);

function extractJobBlock(yamlText, jobName) {
  const lines = yamlText.split(/\r?\n/);
  const startIdx = lines.findIndex((line) => line === `  ${jobName}:`);
  assert.notEqual(startIdx, -1, `Expected job "${jobName}" in workflow`);

  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i += 1) {
    if (/^  [a-zA-Z0-9_-]+:\s*$/.test(lines[i])) {
      endIdx = i;
      break;
    }
  }
  return lines.slice(startIdx, endIdx).join("\n");
}

function extractRunBlocks(yamlText) {
  const lines = yamlText.split(/\r?\n/);
  const blocks = [];

  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(/^(\s*)run:\s*(.*)$/);
    if (!match) continue;
    const baseIndent = match[1].length;
    const rest = match[2].trim();

    if (rest === "|" || rest === "|-" || rest === ">" || rest === ">-") {
      const body = [];
      let j = i + 1;
      while (j < lines.length) {
        const line = lines[j];
        if (line.trim() === "") {
          body.push("");
          j += 1;
          continue;
        }
        const indent = line.length - line.trimStart().length;
        if (indent <= baseIndent) break;
        body.push(line);
        j += 1;
      }
      blocks.push(body.join("\n"));
      i = j - 1;
    } else if (rest.length > 0) {
      blocks.push(rest);
    }
  }
  return blocks;
}

test("desktop-release workflow enforces least-privilege permissions and tag-only publishing", () => {
  const workflow = fs.readFileSync(WORKFLOW_PATH, "utf8");

  // Top-level permissions remain read-only.
  assert.match(workflow, /^permissions:\r?\n  contents: read$/m);
  assert.doesNotMatch(workflow, /^permissions:\r?\n  contents: write$/m);

  // macOS job avoids retired macos-14 runner and targets Apple Silicon arm64.
  const macJob = extractJobBlock(workflow, "build-macos");
  assert.doesNotMatch(macJob, /runs-on:\s*macos-14\b/);
  assert.match(macJob, /runs-on:\s*macos-latest\b/);

  // publish-release job requirements.
  const publishJob = extractJobBlock(workflow, "publish-release");
  assert.match(publishJob, /runs-on:\s*ubuntu-latest\b/);
  assert.match(publishJob, /needs:\s*\[build-macos,\s*build-windows\]/);
  assert.match(
    publishJob,
    /if:\s*github\.event_name == 'push' && startsWith\(github\.ref, 'refs\/tags\/desktop-v'\)/
  );
  assert.match(publishJob, /permissions:\r?\n\s+contents:\s*write/);

  // Downloads both build artifacts with actions/download-artifact@v4.
  assert.match(
    publishJob,
    /uses:\s*actions\/download-artifact@v4[\s\S]*?name:\s*uCeltic-mac-arm64-dmg/
  );
  assert.match(
    publishJob,
    /uses:\s*actions\/download-artifact@v4[\s\S]*?name:\s*uCeltic-win-x64-exe/
  );

  // Generates SHA256SUMS.txt and handles idempotent release create/update via gh.
  assert.match(publishJob, /sha256sum\b[\s\S]*SHA256SUMS\.txt/);
  assert.match(publishJob, /GH_TOKEN:\s*\$\{\{\s*github\.token\s*\}\}/);
  assert.match(publishJob, /RELEASE_TAG:\s*\$\{\{\s*github\.ref_name\s*\}\}/);
  assert.match(publishJob, /gh release view\b/);
  assert.match(publishJob, /gh release upload\b[\s\S]*--clobber/);
  assert.match(publishJob, /gh release edit\b/);
  assert.match(publishJob, /gh release create\b/);

  // Plain-English release notes for Humanities researchers.
  assert.match(publishJob, /macOS \(Apple Silicon/);
  assert.match(publishJob, /Windows \(64-bit/);
  assert.match(publishJob, /Gatekeeper/);
  assert.match(publishJob, /SmartScreen/);
  assert.match(publishJob, /docs\/desktop-install-guide\.md/);
  assert.match(publishJob, /Manuscript/);
});

test("desktop-release workflow avoids shell injection via direct GitHub expressions in run steps", () => {
  const workflow = fs.readFileSync(WORKFLOW_PATH, "utf8");
  const runBlocks = extractRunBlocks(workflow);
  assert.ok(runBlocks.length > 0, "Expected at least one run block");

  for (const block of runBlocks) {
    assert.doesNotMatch(
      block,
      /\$\{\{/,
      `Avoid interpolating \${{ ... }} directly inside run: blocks (use env: instead):\n${block}`
    );
  }
});

test("desktop install guide points end users to GitHub Releases and documents tag publishing", () => {
  const guide = fs.readFileSync(INSTALL_GUIDE_PATH, "utf8");
  assert.match(
    guide,
    /https:\/\/github\.com\/uCeltic\/uCeltic\/releases/
  );
  assert.match(guide, /git tag desktop-v/);
  assert.match(guide, /git push origin desktop-v/);
});
