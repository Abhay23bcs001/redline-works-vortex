// build.mjs: zero-dependency assembler for redline-works/index.html.
//
// Usage (from any cwd):  node build.mjs
//
// Reads the Parts in src/ next to this file, rejects any JS Part with a
// statement-leading `import`/`export`, and writes index.html next to this file:
//
//   <head.html>
//   <style>
//   <styles.css>
//   </style>
//   <body.html>
//   <script type="module">
//   import * as THREE from "three";
//   <data.js> <cardArt.js> <motion.js> <scene.js> <dialogs.js> <ui.js> <main.js>   (joined with "\n")
//   </script>
//   <tail.html>
//
// Parts are read as UTF-8 with any BOM removed and CRLF/CR converted to LF, so
// index.html always has LF line endings and the same bytes for the same Parts.
//
// Exit codes: 0 = index.html written or already identical; 1 = build failed
// (missing/unreadable Part, import/export in a JS Part, "</script" in a JS Part,
// "</style" in styles.css, extra module script in the HTML Parts, write error).
//
// Importing this module has no side effects; tests use the pure exports.

import { readFileSync, writeFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

export const THREE_IMPORT = 'import * as THREE from "three";';

/** HTML/CSS Parts, keyed by their field in assemble(parts). */
export const HTML_PARTS = Object.freeze({
  head: "head.html",
  styles: "styles.css",
  body: "body.html",
  tail: "tail.html",
});

/** JS Parts in the fixed concatenation order (design.md). */
export const JS_ORDER = Object.freeze([
  "data.js",
  "cardArt.js",
  "motion.js",
  "scene.js",
  "dialogs.js",
  "ui.js",
  "main.js",
]);

const MODULE_STMT = /^\s*(import|export)\b/;

/**
 * Throws if any line of `source` starts (after whitespace) with `import` or
 * `export`. The error message is `${partName}:${line}: import/export not allowed
 * in parts` with a 1-based line; the error also carries `part`, `line`, `text`.
 * Occurrences that are not at the start of a line (e.g. inside a string such as
 * `const s = "export";`, or after `//`) are not flagged.
 */
export function scanForModules(partName, source) {
  if (typeof source !== "string") {
    throw new TypeError(`${partName}: part source must be a string`);
  }
  const lines = source.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (MODULE_STMT.test(lines[i])) {
      const err = new Error(`${partName}:${i + 1}: import/export not allowed in parts`);
      err.part = partName;
      err.line = i + 1;
      err.text = lines[i].replace(/\r$/, "");
      throw err;
    }
  }
}

/**
 * Pure and deterministic. `parts` = { head, styles, body, tail, js: [{ name, source }, ...] }
 * with `js` already in the fixed order. Scans every JS Part, then returns the
 * full index.html string.
 */
export function assemble(parts) {
  if (parts === null || typeof parts !== "object") {
    throw new TypeError("assemble: parts must be an object");
  }
  for (const key of Object.keys(HTML_PARTS)) {
    if (typeof parts[key] !== "string") {
      throw new TypeError(`assemble: parts.${key} must be a string`);
    }
  }
  const { head, styles, body, tail, js } = parts;
  if (!Array.isArray(js)) {
    throw new TypeError("assemble: parts.js must be an array of { name, source }");
  }
  for (const p of js) {
    if (p === null || typeof p !== "object" || typeof p.name !== "string") {
      throw new TypeError("assemble: each parts.js entry must be { name: string, source: string }");
    }
    scanForModules(p.name, p.source);
  }
  return (
    head +
    "\n<style>\n" +
    styles +
    "\n</style>\n" +
    body +
    '\n<script type="module">\n' +
    THREE_IMPORT +
    "\n" +
    js.map((p) => p.source).join("\n") +
    "\n</script>\n" +
    tail
  );
}

// ---------------------------------------------------------------------------
// Script mode (only when this file is the entry point)
// ---------------------------------------------------------------------------

function readPart(srcDir, file) {
  return readFileSync(join(srcDir, file), "utf8").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
}

function lineOf(source, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (source.charCodeAt(i) === 10) line++;
  return line;
}

/** Returns { html, problems }; html is null when problems is non-empty. */
function buildFrom(rootDir) {
  const srcDir = join(rootDir, "src");
  const problems = [];
  const text = {};

  for (const file of [...Object.values(HTML_PARTS), ...JS_ORDER]) {
    try {
      text[file] = readPart(srcDir, file);
    } catch (e) {
      problems.push(
        e && e.code === "ENOENT"
          ? `src/${file}: missing required part`
          : `src/${file}: cannot read (${(e && (e.code || e.message)) || e})`,
      );
    }
  }
  if (problems.length) return { html: null, problems };

  const js = JS_ORDER.map((file) => ({ name: `src/${file}`, source: text[file] }));

  for (const p of js) {
    try {
      scanForModules(p.name, p.source);
    } catch (e) {
      problems.push(e.text !== undefined ? `${e.message}\n      > ${e.text.trim()}` : e.message);
    }
    const close = p.source.search(/<\/script/i);
    if (close !== -1) {
      problems.push(`${p.name}:${lineOf(p.source, close)}: "</script" would end the inline module script early`);
    }
  }
  const styleClose = text["styles.css"].search(/<\/style/i);
  if (styleClose !== -1) {
    problems.push(`src/styles.css:${lineOf(text["styles.css"], styleClose)}: "</style" would end the inline <style> early`);
  }
  for (const key of ["head", "body", "tail"]) {
    const file = HTML_PARTS[key];
    const m = text[file].match(/<script\b[^>]*\btype\s*=\s*["']?module\b/i);
    if (m) {
      problems.push(`src/${file}:${lineOf(text[file], m.index)}: contains a module <script>; build.mjs adds the only one`);
    }
  }
  if (problems.length) return { html: null, problems };

  const html = assemble({
    head: text["head.html"],
    styles: text["styles.css"],
    body: text["body.html"],
    tail: text["tail.html"],
    js,
  });
  return { html, problems };
}

function runCli() {
  const rootDir = dirname(fileURLToPath(import.meta.url));
  const outPath = join(rootDir, "index.html");
  try {
    const { html, problems } = buildFrom(rootDir);
    if (problems.length) {
      process.stderr.write(`build.mjs: build failed (${problems.length} problem${problems.length === 1 ? "" : "s"}):\n`);
      for (const p of problems) process.stderr.write(`  ${p}\n`);
      process.exitCode = 1;
      return;
    }
    const bytes = Buffer.from(html, "utf8");
    let previous = null;
    try {
      previous = readFileSync(outPath);
    } catch {
      previous = null;
    }
    const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 12);
    const unchanged = previous !== null && previous.equals(bytes);
    if (!unchanged) writeFileSync(outPath, bytes);
    process.stdout.write(
      `build.mjs: ${unchanged ? "index.html unchanged" : "wrote index.html"} (${bytes.length} bytes, sha256 ${hash}) from ` +
        `${Object.keys(HTML_PARTS).length} HTML/CSS + ${JS_ORDER.length} JS parts\n`,
    );
  } catch (e) {
    process.stderr.write(`build.mjs: build failed: ${(e && e.message) || e}\n`);
    process.exitCode = 1;
  }
}

function isEntryPoint() {
  if (!process.argv[1]) return false;
  try {
    const self = realpathSync(fileURLToPath(import.meta.url));
    const entry = realpathSync(resolve(process.argv[1]));
    return process.platform === "win32" ? self.toLowerCase() === entry.toLowerCase() : self === entry;
  } catch {
    return false;
  }
}

if (isEntryPoint()) runCli();
