// tools/check-parts.mjs: zero-dependency sanity check for the redline-works Parts.
//
// Usage (from any cwd):  node tools/check-parts.mjs
//
// Checks, in order:
//   1. Every expected Part exists in src/ (HTML_PARTS + JS_ORDER from ../build.mjs).
//   2. No JS Part has a statement-leading `import`/`export` (scanForModules from
//      ../build.mjs, applied line by line so every offending line is reported).
//   3. Every top-level name declared in a JS Part (function / async function /
//      class / const / let / var, including simple destructuring and extra
//      declarators on the same statement) starts with that Part's prefix
//      (design.md), does not start with a longer prefix owned by another Part
//      (scene.js names start with "scn" but not "scnm"), and is declared once.
//   4. If index.html exists: the only local asset it references is
//      fonts/anybody-latin.woff2 (and it does reference it, and the file exists).
//      Resource URLs (src=, srcset=, poster=, <link href>, CSS url()/@import,
//      import map entries) must be https://unpkg.com or https://images.higgs.ai;
//      <a href> may be "/" (the wordmark), a #fragment, or any absolute URL.
//
// Exit codes: 0 = clean; 1 = at least one problem (listed on stderr).
// Importing this module has no side effects; the pure checks are exported.

import { readFileSync, statSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { scanForModules, HTML_PARTS, JS_ORDER } from "../build.mjs";

/** Top-level name prefix per JS Part (design.md "Parallel-authoring rules"). */
export const PART_PREFIXES = Object.freeze({
  "data.js": "data",
  "cardArt.js": "art",
  "motion.js": "scnm",
  "scene.js": "scn",
  "dialogs.js": "dlg",
  "ui.js": "ui",
  "main.js": "mn",
});

export const FONT_PATH = "fonts/anybody-latin.woff2";
export const ALLOWED_HOSTS = Object.freeze(["unpkg.com", "images.higgs.ai"]);

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function normalize(text) {
  return text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
}

/** Returns offset -> 1-based line number. */
function lineIndex(source) {
  const starts = [0];
  for (let i = 0; i < source.length; i++) if (source.charCodeAt(i) === 10) starts.push(i + 1);
  return (offset) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

// ---------------------------------------------------------------------------
// Import/export scan (reuses build.mjs's guard, but reports every line)
// ---------------------------------------------------------------------------

/** Returns [{ line, text }] for every line scanForModules would reject. */
export function findModuleStatements(partName, source) {
  const hits = [];
  const lines = source.split("\n");
  for (let i = 0; i < lines.length; i++) {
    try {
      scanForModules(partName, lines[i]);
    } catch (e) {
      if (e && e.line !== undefined) hits.push({ line: i + 1, text: lines[i].trim() });
      else throw e;
    }
  }
  return hits;
}

// ---------------------------------------------------------------------------
// Minimal JS lexer: enough to find top-level declarations while skipping
// strings, template literals (including ${...}), comments and regex literals.
// ---------------------------------------------------------------------------

const REGEX_AFTER_PUNCT = new Set([
  "(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "+", "-", "*", "%", "<", ">", "~", "^", "=>", "...",
]);
const REGEX_AFTER_WORD = new Set([
  "return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "throw", "case", "do", "else", "yield", "await",
]);
const ID_START = /[A-Za-z_$\u0080-\uFFFF]/;
const ID_PART = /[\w$\u0080-\uFFFF]/;

function skipString(src, i, quote) {
  while (i < src.length) {
    const c = src[i];
    if (c === "\\") i += 2;
    else if (c === quote) return i + 1;
    else if (c === "\n") return i;
    else i++;
  }
  return src.length;
}

function skipRegex(src, i) {
  let inClass = false;
  while (i < src.length) {
    const c = src[i];
    if (c === "\\") {
      i += 2;
    } else if (c === "\n") {
      return i;
    } else if (c === "[" || c === "]") {
      inClass = c === "[";
      i++;
    } else if (c === "/" && !inClass) {
      i++;
      while (i < src.length && /[a-z]/i.test(src[i])) i++;
      return i;
    } else i++;
  }
  return src.length;
}

function skipTemplate(src, i) {
  while (i < src.length) {
    const c = src[i];
    if (c === "\\") i += 2;
    else if (c === "`") return i + 1;
    else if (c === "$" && src[i + 1] === "{") i = lex(src, i + 2, true).end;
    else i++;
  }
  return src.length;
}

function regexAllowed(tokens) {
  const p = tokens[tokens.length - 1];
  if (!p) return true;
  if (p.type === "punct") return REGEX_AFTER_PUNCT.has(p.value);
  if (p.type === "ident") return REGEX_AFTER_WORD.has(p.value);
  return false;
}

/**
 * Tokens: { type: "ident"|"punct"|"string"|"template"|"regex"|"number", value, start, nl }
 * where `nl` is true when a line break separates the token from the previous one.
 * With stopAtBrace, stops after the unmatched "}" that closes a template ${...}.
 */
function lex(src, start = 0, stopAtBrace = false) {
  const tokens = [];
  const n = src.length;
  let i = start;
  let depth = 0;
  let prevEnd = start;
  const add = (type, s) => {
    tokens.push({ type, value: src.slice(s, i), start: s, nl: src.slice(prevEnd, s).includes("\n") });
    prevEnd = i;
  };
  while (i < n) {
    const c = src[i];
    if (c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\f" || c === "\v" || c === "\u00A0" || c === "\uFEFF") {
      i++;
      continue;
    }
    if (c === "/" && src[i + 1] === "/") {
      const e = src.indexOf("\n", i);
      i = e === -1 ? n : e;
      continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      const e = src.indexOf("*/", i + 2);
      i = e === -1 ? n : e + 2;
      continue;
    }
    const s = i;
    if (c === '"' || c === "'") {
      i = skipString(src, i + 1, c);
      add("string", s);
    } else if (c === "`") {
      i = skipTemplate(src, i + 1);
      add("template", s);
    } else if (ID_START.test(c)) {
      i++;
      while (i < n && ID_PART.test(src[i])) i++;
      add("ident", s);
    } else if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1] || ""))) {
      i++;
      while (i < n && /[\w.]/.test(src[i])) i++;
      add("number", s);
    } else if (c === "/" && regexAllowed(tokens)) {
      i = skipRegex(src, i + 1);
      add("regex", s);
    } else if (c === "." && src.startsWith("...", i)) {
      i += 3;
      add("punct", s);
    } else if (c === "=" && src[i + 1] === ">") {
      i += 2;
      add("punct", s);
    } else {
      if (c === "{" || c === "(" || c === "[") depth++;
      else if (c === "}" || c === ")" || c === "]") {
        if (stopAtBrace && depth === 0 && c === "}") return { tokens, end: i + 1 };
        depth--;
      }
      i++;
      add("punct", s);
    }
  }
  return { tokens, end: n };
}

// ---------------------------------------------------------------------------
// Top-level declaration finder
// ---------------------------------------------------------------------------

const OPENERS = new Set(["{", "(", "["]);
const CLOSERS = new Set(["}", ")", "]"]);
// A line break after one of these (or before one of the next set) continues the expression.
const CONTINUES_AFTER = new Set([
  ",", "=", "(", "[", "{", ".", "?", ":", "=>", "+", "-", "*", "/", "%", "&", "|", "^", "!", "~", "<", ">", "...",
]);
const CONTINUES_BEFORE = new Set([".", "?", ":", "=", "+", "-", "*", "/", "%", "&", "|", "^", "<", ">", ",", "=>"]);

const isP = (t, v) => t !== undefined && t.type === "punct" && t.value === v;

function skipBalanced(toks, k) {
  let d = 0;
  for (; k < toks.length; k++) {
    const t = toks[k];
    if (t.type !== "punct") continue;
    if (OPENERS.has(t.value)) d++;
    else if (CLOSERS.has(t.value) && --d === 0) return k + 1;
  }
  return k;
}

/** Skips an initializer/default expression; stops before "," ";" or a closer at depth 0. */
function skipExpr(toks, k, statementLevel) {
  const first = k;
  let d = 0;
  for (; k < toks.length; k++) {
    const t = toks[k];
    if (d === 0) {
      if (isP(t, ",") || isP(t, ";")) return k;
      if (t.type === "punct" && CLOSERS.has(t.value)) return k;
      if (statementLevel && k > first && t.nl) {
        const p = toks[k - 1];
        const contPrev = p.type === "punct" && CONTINUES_AFTER.has(p.value);
        const contNext = t.type === "punct" && CONTINUES_BEFORE.has(t.value);
        if (!contPrev && !contNext) return k;
      }
    }
    if (t.type === "punct") {
      if (OPENERS.has(t.value)) d++;
      else if (CLOSERS.has(t.value)) d--;
    }
  }
  return k;
}

function parseTarget(toks, k, out) {
  const t = toks[k];
  if (t === undefined) return k;
  if (t.type === "ident") {
    out.push(t);
    return k + 1;
  }
  if (isP(t, "[")) return parseArrayPattern(toks, k + 1, out);
  if (isP(t, "{")) return parseObjectPattern(toks, k + 1, out);
  return k;
}

function parseArrayPattern(toks, k, out) {
  while (k < toks.length) {
    const t = toks[k];
    if (isP(t, "]")) return k + 1;
    if (isP(t, ",")) {
      k++;
      continue;
    }
    if (isP(t, "...")) k++;
    const before = k;
    k = parseTarget(toks, k, out);
    if (k === before) k = skipExpr(toks, k, false);
    if (isP(toks[k], "=")) k = skipExpr(toks, k + 1, false);
    if (k === before) k++;
  }
  return k;
}

function parseObjectPattern(toks, k, out) {
  while (k < toks.length) {
    const t = toks[k];
    if (isP(t, "}")) return k + 1;
    if (isP(t, ",")) {
      k++;
      continue;
    }
    if (isP(t, "...")) {
      k = parseTarget(toks, k + 1, out);
      continue;
    }
    let shorthand = null;
    if (t.type === "ident") {
      shorthand = t;
      k++;
    } else if (isP(t, "[")) {
      k = skipBalanced(toks, k);
    } else {
      k++;
    }
    if (isP(toks[k], ":")) {
      const b = k + 1;
      k = parseTarget(toks, b, out);
      if (k === b) k = skipExpr(toks, k, false);
    } else if (shorthand) {
      out.push(shorthand);
    }
    if (isP(toks[k], "=")) k = skipExpr(toks, k + 1, false);
  }
  return k;
}

function parseDeclarators(toks, k, out) {
  for (;;) {
    const before = k;
    k = parseTarget(toks, k, out);
    if (k === before) return k;
    if (isP(toks[k], "=")) k = skipExpr(toks, k + 1, true);
    if (isP(toks[k], ",")) {
      k++;
      continue;
    }
    if (isP(toks[k], ";")) k++;
    return k;
  }
}

/**
 * Returns [{ name, line, kind }] for every top-level declaration in `source`
 * (nesting depth 0, at the start of a statement), in source order.
 */
export function topLevelNames(source) {
  const toks = lex(source).tokens;
  const lineAt = lineIndex(source);
  const out = [];
  const stmtStart = (k) => {
    if (k === 0) return true;
    const p = toks[k - 1];
    if (isP(p, ";") || isP(p, "}")) return true;
    return toks[k].nl && !(p.type === "punct" && CONTINUES_AFTER.has(p.value));
  };
  let depth = 0;
  let k = 0;
  while (k < toks.length) {
    const t = toks[k];
    if (t.type === "punct") {
      if (OPENERS.has(t.value)) depth++;
      else if (CLOSERS.has(t.value)) depth = Math.max(0, depth - 1);
      k++;
      continue;
    }
    if (depth === 0 && t.type === "ident" && stmtStart(k)) {
      let j = k;
      if (t.value === "async" && toks[k + 1] && toks[k + 1].value === "function" && !toks[k + 1].nl) j = k + 1;
      const kw = toks[j].value;
      if (kw === "function" || kw === "class") {
        let m = j + 1;
        if (isP(toks[m], "*")) m++;
        if (toks[m] && toks[m].type === "ident") {
          out.push({ name: toks[m].value, line: lineAt(toks[m].start), kind: kw });
          k = m + 1;
        } else {
          k = j + 1;
        }
        continue;
      }
      if (kw === "const" || kw === "let" || kw === "var") {
        const found = [];
        const next = parseDeclarators(toks, j + 1, found);
        for (const f of found) out.push({ name: f.value, line: lineAt(f.start), kind: kw });
        k = Math.max(next, j + 1);
        continue;
      }
    }
    k++;
  }
  return out;
}

/** Problems with a name's prefix for `file` (a JS_ORDER entry), or null when fine. */
export function prefixProblem(file, name, prefixes = PART_PREFIXES) {
  const own = prefixes[file];
  if (!own) return `no prefix is assigned to ${file}`;
  if (!name.startsWith(own)) return `"${name}" must start with "${own}"`;
  for (const [other, p] of Object.entries(prefixes)) {
    if (other !== file && p.length > own.length && p.startsWith(own) && name.startsWith(p)) {
      return `"${name}" starts with "${p}", which is reserved for ${other}`;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// index.html asset check
// ---------------------------------------------------------------------------

function decodeEntities(v) {
  return v
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function blank(text) {
  return text.replace(/[^\n]/g, " ");
}

function classify(raw) {
  const v = raw.trim();
  if (v === "") return { kind: "empty" };
  if (v.startsWith("#")) return { kind: "fragment" };
  const abs = v.startsWith("//") ? "https:" + v : v;
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(abs);
  if (m) {
    const scheme = m[1].toLowerCase();
    if (scheme === "https" || scheme === "http") {
      let host = "";
      try {
        host = new URL(abs).hostname.toLowerCase();
      } catch {
        host = "";
      }
      return { kind: "remote", scheme, host };
    }
    if (scheme === "data" || scheme === "blob") return { kind: "inline" };
    return { kind: "other", scheme };
  }
  return { kind: "local", path: v.replace(/^\.\//, "").replace(/[?#].*$/, "") };
}

const ASSET_EXT =
  "png|jpe?g|gif|webp|avif|svg|ico|bmp|woff2?|ttf|otf|eot|css|m?js|json|wasm|glb|gltf|bin|hdr|exr|ktx2|mp3|wav|ogg|mp4|webm|html?";
const JS_ASSET_LITERAL = new RegExp(
  "([\"'`])((?:\\.{0,2}/)?(?:[\\w%@.-]+/)*[\\w%@.-]+\\.(?:" + ASSET_EXT + "))(?:[?#][^\"'`\\s]*)?\\1",
  "gi",
);
const JS_URL_LITERAL = /\burl\(\s*["']?((?:\.{0,2}\/)?(?:[\w%@.-]+\/)*[\w%@.-]+\.[a-z0-9]{2,5})(?:[?#][^"')\s]*)?["']?\s*\)/gi;
const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]*))\s*\)/gi;
const CSS_IMPORT_STRING = /@import\s+(?:"([^"]*)"|'([^']*)')/gi;
const TAG = /<([a-zA-Z][\w:-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>/g;
const ATTR = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const BLOCK = /<(script|style)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi;

function parseAttrs(text) {
  const attrs = {};
  ATTR.lastIndex = 0;
  let m;
  while ((m = ATTR.exec(text)) !== null) {
    const value = m[2] ?? m[3] ?? m[4];
    attrs[m[1].toLowerCase()] = value === undefined ? "" : decodeEntities(value);
  }
  return attrs;
}

/**
 * Pure. Returns { problems: string[], fontReferenced: boolean } for the given
 * index.html text. Problem strings start with "index.html:<line>:".
 */
export function checkIndexHtml(html) {
  const src = normalize(html);
  const lineAt = lineIndex(src);
  const problems = [];
  let fontReferenced = false;
  const allowedHosts = ALLOWED_HOSTS.map((h) => `https://${h}`).join(", ");
  const at = (offset) => `index.html:${lineAt(offset)}`;

  const resource = (value, where, offset) => {
    const c = classify(value);
    if (c.kind === "local") {
      if (c.path === FONT_PATH) fontReferenced = true;
      else problems.push(`${at(offset)}: ${where} references local asset "${value.trim()}"; the only allowed local asset is ${FONT_PATH}`);
    } else if (c.kind === "remote") {
      if (c.scheme !== "https" || !ALLOWED_HOSTS.includes(c.host)) {
        problems.push(`${at(offset)}: ${where} loads "${value.trim()}"; resources may only come from ${allowedHosts}`);
      }
    } else if (c.kind === "other") {
      problems.push(`${at(offset)}: ${where} uses an unexpected "${c.scheme}:" URL "${value.trim()}"`);
    }
  };
  const navigation = (value, where, offset) => {
    const c = classify(value);
    if (c.kind === "local" && value.trim() !== "/") {
      problems.push(`${at(offset)}: ${where} links to local path "${value.trim()}"; only "/" (the wordmark) is allowed`);
    } else if (c.kind === "other" && c.scheme === "javascript") {
      problems.push(`${at(offset)}: ${where} uses a javascript: URL`);
    }
  };
  const scanCss = (css, base, where) => {
    const text = css.replace(/\/\*[\s\S]*?\*\//g, blank);
    let m;
    CSS_URL.lastIndex = 0;
    while ((m = CSS_URL.exec(text)) !== null) resource(m[1] ?? m[2] ?? m[3] ?? "", `${where} url()`, base + m.index);
    CSS_IMPORT_STRING.lastIndex = 0;
    while ((m = CSS_IMPORT_STRING.exec(text)) !== null) resource(m[1] ?? m[2] ?? "", `${where} @import`, base + m.index);
  };
  const scanJs = (js, base) => {
    let m;
    JS_ASSET_LITERAL.lastIndex = 0;
    while ((m = JS_ASSET_LITERAL.exec(js)) !== null) resource(m[2], "script string", base + m.index);
    JS_URL_LITERAL.lastIndex = 0;
    while ((m = JS_URL_LITERAL.exec(js)) !== null) resource(m[1], "script url()", base + m.index);
  };

  // 1. Inline <script>/<style> blocks; blank their contents out of the markup.
  let markup = src;
  BLOCK.lastIndex = 0;
  let b;
  while ((b = BLOCK.exec(src)) !== null) {
    const tag = b[1].toLowerCase();
    const contentStart = b.index + 1 + b[1].length + b[2].length + 1;
    const content = b[3];
    if (tag === "style") {
      scanCss(content, contentStart, "<style>");
    } else {
      const type = (parseAttrs(b[2]).type || "").trim().toLowerCase();
      if (type === "importmap") {
        let map = null;
        try {
          map = JSON.parse(content);
        } catch (e) {
          problems.push(`${at(contentStart)}: import map is not valid JSON (${e.message})`);
        }
        if (map && typeof map === "object") {
          const groups = [map.imports || {}, ...Object.values(map.scopes || {})];
          for (const g of groups) {
            for (const [spec, url] of Object.entries(g || {})) {
              const pos = content.indexOf(String(url));
              resource(String(url), `import map entry "${spec}"`, contentStart + (pos === -1 ? 0 : pos));
            }
          }
        }
      } else {
        scanJs(content, contentStart);
      }
    }
    markup = markup.slice(0, contentStart) + blank(content) + markup.slice(contentStart + content.length);
  }
  markup = markup.replace(/<!--[\s\S]*?-->/g, blank);

  // 2. Attributes in the remaining markup.
  TAG.lastIndex = 0;
  let t;
  while ((t = TAG.exec(markup)) !== null) {
    const name = t[1].toLowerCase();
    const attrs = parseAttrs(t[2]);
    const where = (attr) => `<${name} ${attr}>`;
    for (const [attr, value] of Object.entries(attrs)) {
      if (attr === "style") scanCss(value, t.index, `<${name} style>`);
      else if (attr === "href" && (name === "a" || name === "area")) navigation(value, where(attr), t.index);
      else if (attr === "srcset" || attr === "imagesrcset") {
        for (const cand of value.split(",")) {
          const url = cand.trim().split(/\s+/)[0];
          if (url) resource(url, where(attr), t.index);
        }
      } else if (
        attr === "src" ||
        attr === "href" ||
        attr === "xlink:href" ||
        attr === "poster" ||
        (attr === "data" && name === "object")
      ) {
        resource(value, where(attr), t.index);
      }
    }
  }

  const lineOfProblem = (p) => Number(/^index\.html:(\d+):/.exec(p)?.[1] ?? 0);
  problems.sort((a, b) => lineOfProblem(a) - lineOfProblem(b));
  return { problems, fontReferenced };
}

// ---------------------------------------------------------------------------
// Script mode
// ---------------------------------------------------------------------------

function runCli() {
  const rootDir = dirname(dirname(fileURLToPath(import.meta.url)));
  const srcDir = join(rootDir, "src");
  const problems = [];
  const status = {}; // file -> report line, printed in `expected` order
  const text = {};
  const expected = [...Object.values(HTML_PARTS), ...JS_ORDER];

  for (const file of expected) {
    try {
      text[file] = normalize(readFileSync(join(srcDir, file), "utf8"));
      status[file] = `  ok       src/${file}`;
    } catch (e) {
      const missing = e && e.code === "ENOENT";
      problems.push(
        missing
          ? `src/${file}: missing required part`
          : `src/${file}: cannot read (${(e && (e.code || e.message)) || e})`,
      );
      status[file] = `  ${(missing ? "MISSING" : "UNREADABLE").padEnd(8)} src/${file}`;
    }
  }

  const declared = new Map(); // name -> "src/file:line"
  let nameCount = 0;
  for (const file of JS_ORDER) {
    if (!PART_PREFIXES[file]) problems.push(`tools/check-parts.mjs: no prefix assigned to src/${file} (add it to PART_PREFIXES)`);
    if (text[file] === undefined) continue;
    const part = `src/${file}`;
    const before = problems.length;

    for (const hit of findModuleStatements(part, text[file])) {
      problems.push(`${part}:${hit.line}: import/export not allowed in parts\n      > ${hit.text}`);
    }

    let names = [];
    try {
      names = topLevelNames(text[file]);
    } catch (e) {
      problems.push(`${part}: could not scan top-level names (${(e && e.message) || e})`);
    }
    for (const n of names) {
      const where = `${part}:${n.line}`;
      const bad = prefixProblem(file, n.name);
      if (bad) problems.push(`${where}: top-level ${n.kind} ${bad}`);
      const prev = declared.get(n.name);
      if (prev) problems.push(`${where}: top-level name "${n.name}" is already declared at ${prev}`);
      else declared.set(n.name, where);
    }
    nameCount += names.length;

    const own = problems.length - before;
    status[file] =
      own === 0
        ? `  ok       ${part} (${names.length} top-level names, prefix "${PART_PREFIXES[file]}")`
        : `  FAIL     ${part} (${own} problem${own === 1 ? "" : "s"})`;
  }
  const report = expected.map((file) => status[file]);

  const indexPath = join(rootDir, "index.html");
  let html = null;
  try {
    html = readFileSync(indexPath, "utf8");
  } catch (e) {
    if (!(e && e.code === "ENOENT")) problems.push(`index.html: cannot read (${(e && (e.code || e.message)) || e})`);
  }
  if (html === null) {
    report.push(`  skipped  index.html (not built yet; run node build.mjs)`);
  } else {
    const before = problems.length;
    const result = checkIndexHtml(html);
    problems.push(...result.problems);
    if (!result.fontReferenced) {
      problems.push(`index.html: does not reference ${FONT_PATH} (expected in the @font-face src)`);
    } else {
      let size = 0;
      try {
        size = statSync(join(rootDir, FONT_PATH)).size;
      } catch {
        size = 0;
      }
      if (size === 0) problems.push(`${FONT_PATH}: referenced by index.html but missing or empty`);
    }
    const own = problems.length - before;
    report.push(
      own === 0
        ? `  ok       index.html (only local asset: ${FONT_PATH})`
        : `  FAIL     index.html (${own} problem${own === 1 ? "" : "s"})`,
    );
  }

  process.stdout.write(`check-parts.mjs: ${rootDir}\n${report.join("\n")}\n`);
  if (problems.length) {
    process.stderr.write(`check-parts.mjs: FAIL (${problems.length} problem${problems.length === 1 ? "" : "s"}):\n`);
    for (const p of problems) process.stderr.write(`  ${p}\n`);
    process.exitCode = 1;
  } else {
    process.stdout.write(
      `check-parts.mjs: OK (${expected.length} parts, ${nameCount} top-level names, ` +
        `${html === null ? "index.html not built" : "index.html clean"})\n`,
    );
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
