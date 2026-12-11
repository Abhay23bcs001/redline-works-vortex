// tools/verify.mjs: Playwright (Chromium) browser checks for redline-works/index.html.
//
// Usage (from redline-works/, with `python -m http.server 4173` running in redline-works/):
//   node tools/verify.mjs --smoke            1440 × 900 dark, WebGL: console clean, canvas drawn,
//                                            font loaded, 14 photos, counter "01", title "Night Apex"
//   node tools/verify.mjs --full             first paint (stored light theme), 1440×900 / 768×1024 /
//                                            390×844 × dark/light scripted sessions (layout, overlap,
//                                            wheel, hover, case, theme, Index/Contact, console), the
//                                            opened-card tilt bounds (docs/full-tilt-measurements.json),
//                                            reduced motion at 1440, no-WebGL fallback at 1440 and 390
//   node tools/verify.mjs --video            records docs/vortex-demo.webm (1440×900 dark)
//   node tools/verify.mjs --smoke --headed   same, with a visible browser window
//   VERIFY_URL=http://localhost:4173/ node tools/verify.mjs --smoke
//
// Playwright is not a dependency of this project: playwright-core is imported read-only by
// absolute path from NexusRAG/frontend/node_modules (nothing is installed or changed there).
//
// Adding a mode: write `async function runX(env)` that uses the helpers below and records
// results with `env.checks.ok(name, condition, detail)`, then add it to MODES. Each mode gets a
// fresh browser; evidence goes to docs/.
//
// Exit codes: 0 = every check passed; 1 = at least one check failed; 2 = could not run.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const DOCS = join(ROOT, "docs");
const PLAYWRIGHT_CORE = "C:\\Users\\abhay\\OneDrive\\Desktop\\RAG_Evals\\NexusRAG\\frontend\\node_modules\\playwright-core\\index.mjs";
const BASE_URL = process.env.VERIFY_URL || "http://localhost:4173/";

/** Chromium flags for a hardware WebGL context on Windows (tasks.md conventions). */
export const GPU_ARGS = Object.freeze(["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=d3d11"]);
/** Added for the WebGL-disabled fallback run (Brief §14). */
export const NO_WEBGL_ARGS = Object.freeze(["--disable-webgl", "--disable-3d-apis"]);

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

export class Checks {
  constructor() {
    this.items = [];
  }
  ok(name, condition, detail) {
    const pass = !!condition;
    this.items.push({ name, pass, detail: detail === undefined ? "" : String(detail) });
    process.stdout.write(`  ${pass ? "PASS" : "FAIL"}  ${name}${detail !== undefined && detail !== "" ? `  (${detail})` : ""}\n`);
    return pass;
  }
  get failed() {
    return this.items.filter((c) => !c.pass);
  }
}

// ---------------------------------------------------------------------------
// Browser helpers
// ---------------------------------------------------------------------------

let pwPromise = null;
export function loadPlaywright() {
  if (!pwPromise) pwPromise = import(pathToFileURL(PLAYWRIGHT_CORE).href);
  return pwPromise;
}

export async function launch({ extraArgs = [], headed = false } = {}) {
  const pw = await loadPlaywright();
  const chromium = pw.chromium || (pw.default && pw.default.chromium);
  const args = [...GPU_ARGS, ...extraArgs];
  try {
    // The full Chromium build in new headless mode keeps the GPU path (headless-shell may not).
    return await chromium.launch({ channel: "chromium", headless: !headed, args });
  } catch (e) {
    return await chromium.launch({ headless: !headed, args });
  }
}

/**
 * Opens BASE_URL in a fresh context and starts collecting console errors/warnings, page
 * errors and failed requests into `log` before the first byte loads.
 */
export async function openPage(browser, { width = 1440, height = 900, reducedMotion = "no-preference", theme = null, recordVideoDir = null } = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1,
    reducedMotion,
    ...(recordVideoDir ? { recordVideo: { dir: recordVideoDir, size: { width, height } } } : {}),
  });
  if (theme) {
    await context.addInitScript((t) => {
      try {
        window.localStorage.setItem("rw-theme", t);
      } catch (e) {
        /* storage blocked */
      }
    }, theme);
  }
  const page = await context.newPage();
  const log = { console: [], pageErrors: [], failedRequests: [] };
  page.on("console", (msg) => {
    const type = msg.type();
    if (type === "error" || type === "warning") {
      const loc = msg.location();
      log.console.push(`${type}: ${msg.text()}${loc && loc.url ? ` @ ${loc.url}:${loc.lineNumber}` : ""}`);
    }
  });
  page.on("pageerror", (err) => log.pageErrors.push(String((err && err.stack) || err)));
  page.on("requestfailed", (req) => {
    const f = req.failure();
    log.failedRequests.push(`${req.url()} (${f ? f.errorText : "failed"})`);
  });
  page.on("response", (res) => {
    if (res.status() >= 400) log.failedRequests.push(`${res.url()} (HTTP ${res.status()})`);
  });
  await page.goto(BASE_URL, { waitUntil: "load", timeout: 60000 });
  return { context, page, log };
}

/** Waits (up to timeoutMs) until main.js reports fonts + all 14 cards settled. */
export async function waitForCards(page, timeoutMs = 30000) {
  try {
    await page.waitForFunction(
      () => {
        const s = window.__rw && window.__rw.status();
        return !!s && s.fonts && s.cards.length === 14 && s.cards.every((c) => c.ready);
      },
      null,
      { timeout: timeoutMs, polling: 200 },
    );
  } catch (e) {
    /* reported by the caller from the final status */
  }
  return page.evaluate(() => (window.__rw ? window.__rw.status() : null));
}

/**
 * Screenshots the element and measures it in the page (the browser decodes the PNG, so no
 * image library is needed). Returns { w, h, mean, std, distinct, dominantShare }.
 */
export async function elementPixelStats(page, selector) {
  const png = await page.locator(selector).screenshot({ animations: "allow", timeout: 15000 });
  const stats = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = "data:image/png;base64," + b64;
    await img.decode();
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const cv = document.createElement("canvas");
    cv.width = w;
    cv.height = h;
    const cx = cv.getContext("2d", { willReadFrequently: true });
    cx.drawImage(img, 0, 0);
    const d = cx.getImageData(0, 0, w, h).data;
    let n = 0;
    let sum = 0;
    let sum2 = 0;
    const buckets = new Map();
    const step = 4 * 3; // every third pixel
    for (let i = 0; i < d.length; i += step) {
      const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      sum += l;
      sum2 += l * l;
      n++;
      const key = ((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3);
      buckets.set(key, (buckets.get(key) || 0) + 1);
    }
    const mean = sum / n;
    const std = Math.sqrt(Math.max(0, sum2 / n - mean * mean));
    let top = 0;
    buckets.forEach((v) => {
      if (v > top) top = v;
    });
    return { w, h, mean, std, distinct: buckets.size, dominantShare: top / n };
  }, png.toString("base64"));
  return stats;
}

/** Reads the caption / font / WebGL facts the smoke and full modes assert on. */
export async function pageFacts(page) {
  return page.evaluate(() => {
    const text = (el) => (el ? el.textContent.trim() : null);
    const gl = (() => {
      try {
        const c = document.createElement("canvas").getContext("webgl2");
        if (!c) return null;
        const ext = c.getExtension("WEBGL_debug_renderer_info");
        return ext ? c.getParameter(ext.UNMASKED_RENDERER_WEBGL) : c.getParameter(c.RENDERER);
      } catch (e) {
        return null;
      }
    })();
    return {
      fontCheck: document.fonts.check('800 64px "Anybody Variable"'),
      fontFaceLoaded: [...document.fonts].some((f) => /Anybody Variable/.test(f.family) && f.status === "loaded"),
      counter: text(document.querySelector("#counterStrip > .is-current")),
      counterIdx: getComputedStyle(document.getElementById("counterStrip")).getPropertyValue("--idx").trim(),
      title: text(document.querySelector("#titleStack > .is-current .vx-title-text") || document.querySelector("#titleStack > .is-current")),
      theme: document.getElementById("vx").getAttribute("data-theme"),
      fallbackHidden: document.getElementById("fallback").hidden,
      scrollW: document.documentElement.scrollWidth,
      clientW: document.documentElement.clientWidth,
      renderer: gl,
    };
  });
}

export function consoleProblems(log) {
  return [...log.console, ...log.pageErrors.map((e) => `pageerror: ${e}`), ...log.failedRequests.map((r) => `request: ${r}`)];
}

export async function saveScreenshot(page, name) {
  mkdirSync(DOCS, { recursive: true });
  const file = join(DOCS, name);
  await page.screenshot({ path: file, animations: "allow", timeout: 20000 });
  return file;
}

export async function serverUp() {
  try {
    const res = await fetch(BASE_URL, { method: "GET" });
    return res.ok;
  } catch (e) {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Modes
// ---------------------------------------------------------------------------

async function runSmoke(env) {
  const { checks } = env;
  const browser = await launch({ headed: env.headed });
  try {
    const { context, page, log } = await openPage(browser, { width: 1440, height: 900 });
    const status = await waitForCards(page);
    await page.waitForTimeout(3000);

    const facts = await pageFacts(page);
    const px = await elementPixelStats(page, "#gl");
    const shot = await saveScreenshot(page, "smoke-1440.png");
    const problems = consoleProblems(log);

    checks.ok("WebGL scene running (not the stub)", status && status.stub === false, status ? `stub=${status.stub}, renderer=${facts.renderer}` : "no window.__rw");
    checks.ok("zero console errors/warnings, page errors, failed requests", problems.length === 0, problems.length ? `\n      ${problems.join("\n      ")}` : "none");
    checks.ok(
      "canvas is non-blank and not a single flat colour",
      px.std > 3 && px.distinct > 40 && px.dominantShare < 0.9,
      `${px.w}×${px.h}, luma mean ${px.mean.toFixed(1)}, std ${px.std.toFixed(1)}, ${px.distinct} colour buckets, dominant ${(px.dominantShare * 100).toFixed(1)}%`,
    );
    checks.ok('document.fonts.check(\'800 64px "Anybody Variable"\')', facts.fontCheck && facts.fontFaceLoaded, `check=${facts.fontCheck}, face loaded=${facts.fontFaceLoaded}`);
    const cards = status ? status.cards : [];
    const missing = cards.filter((c) => !c.ready || !c.photo).map((c) => c.brand);
    checks.ok("all 14 card photos loaded", cards.length === 14 && missing.length === 0, missing.length ? `not loaded: ${missing.join(", ")}` : `${cards.length}/14`);
    checks.ok('counter shows "01"', facts.counter === "01", `current="${facts.counter}", --idx=${facts.counterIdx}`);
    checks.ok('title stack current item is "Night Apex"', facts.title === "Night Apex", `current="${facts.title}"`);
    checks.ok("no horizontal scroll", facts.scrollW <= facts.clientW, `${facts.scrollW} ≤ ${facts.clientW}`);
    process.stdout.write(`  info  screenshot ${shot}\n`);
    await context.close();
  } finally {
    await browser.close();
  }
}

// ---------------------------------------------------------------------------
// --full helpers
// ---------------------------------------------------------------------------

const VIEWPORTS = Object.freeze([
  [1440, 900],
  [768, 1024],
  [390, 844],
]);
const THEME_COLOR = Object.freeze({ dark: "#0d0809", light: "#f5f3f2" });
// Brief §9 stats strings for the cases the session opens (stat value + label must come from them).
const STATS_RAW = Object.freeze({ "Long Exposure": "9M film views; 30 s per exposure", Flagfall: "18k new members; +27% renewals", "Paddle Shift": "2 days to sell out; 4.9 average rating" });

const sleep = (page, ms) => page.waitForTimeout(ms);

function overlaps(a, b) {
  if (!a || !b) return false;
  return Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
}

const fmtRect = (r) => (r ? `[${Math.round(r.left)},${Math.round(r.top)} → ${Math.round(r.right)},${Math.round(r.bottom)}]` : "none");

/** Rects (client px) and effective visibility of the elements the layout checks look at. */
async function layoutFacts(page) {
  return page.evaluate(() => {
    const SEL = {
      word: ".vx-word",
      tag: ".vx-tag",
      nav: ".vx-nav",
      cap: ".vx-cap",
      counter: "#counter",
      meter: ".vx-meter",
      bar: ".vx-bar",
      ticks: "#ticks",
      hint: "#hint",
      close: "#caseClose",
      slot: "#caseSlot",
      fallback: "#fallback",
    };
    const plain = (r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height });
    const vis = (el) => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return false;
      let op = 1;
      for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
        const cs = getComputedStyle(n);
        if (cs.display === "none" || cs.visibility === "hidden") return false;
        op *= Number(cs.opacity);
      }
      return op > 0.5;
    };
    const out = {};
    for (const [k, s] of Object.entries(SEL)) {
      const el = document.querySelector(s);
      out[k] = el ? { rect: plain(el.getBoundingClientRect()), visible: vis(el), display: getComputedStyle(el).display } : null;
    }
    const titleEl = document.querySelector("#titleStack > .is-current");
    if (titleEl) {
      const rg = document.createRange();
      rg.selectNodeContents(titleEl);
      out.title = { rect: plain(rg.getBoundingClientRect()), visible: vis(titleEl), text: titleEl.textContent.trim() };
    }
    let u = null;
    for (const c of document.querySelectorAll("#casePanel > *")) {
      const r = c.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      u = u ? { left: Math.min(u.left, r.left), top: Math.min(u.top, r.top), right: Math.max(u.right, r.right), bottom: Math.max(u.bottom, r.bottom) } : plain(r);
    }
    if (u) {
      u.width = u.right - u.left;
      u.height = u.bottom - u.top;
    }
    out.panelText = u;
    out.vw = document.documentElement.clientWidth;
    out.vh = window.innerHeight;
    out.scrollW = document.documentElement.scrollWidth;
    out.clientW = document.documentElement.clientWidth;
    return out;
  });
}

async function uiFacts(page) {
  return page.evaluate(() => {
    const t = (s) => {
      const el = document.querySelector(s);
      return el ? el.textContent.trim() : null;
    };
    const st = document.getElementById("stage");
    return {
      counter: t("#counterStrip > .is-current"),
      title: t("#titleStack > .is-current"),
      fill: Number(document.getElementById("barFill").style.getPropertyValue("--fill") || 0),
      hintGone: document.getElementById("hint").classList.contains("is-gone"),
      hintOpacity: Number(getComputedStyle(document.getElementById("hint")).opacity),
      pillOn: document.getElementById("pill").classList.contains("is-on"),
      pillName: t("#pillName"),
      cursor: [getComputedStyle(st).cursor, getComputedStyle(document.body).cursor, getComputedStyle(document.documentElement).cursor],
      caseOpen: !document.getElementById("case").hasAttribute("inert"),
      caseBrand: t("#caseBrand"),
      stats: [...document.querySelectorAll("#caseStats .vx-stat")].map((s) => [s.querySelector(".vx-stat-v").textContent.trim(), s.querySelector(".vx-stat-l").textContent.trim()]),
      closeOpacity: Number(getComputedStyle(document.getElementById("caseClose")).opacity),
      theme: document.getElementById("vx").getAttribute("data-theme"),
      themeColor: document.getElementById("themeColor").getAttribute("content"),
      stored: (() => {
        try {
          return localStorage.getItem("rw-theme");
        } catch (e) {
          return "(blocked)";
        }
      })(),
      indexOpen: !document.getElementById("index").hasAttribute("inert"),
      contactOpen: !document.getElementById("contactPop").hasAttribute("inert"),
      disp: window.__rw && window.__rw.disp ? window.__rw.disp() : null,
    };
  });
}

const cardRect = (page, i) => page.evaluate((k) => (window.__rw && window.__rw.cardRect ? window.__rw.cardRect(k) : null), i);
const allCardRects = (page) => page.evaluate(() => Array.from({ length: 14 }, (_, k) => (window.__rw && window.__rw.cardRect ? window.__rw.cardRect(k) : null)));

/** Idle-state layout assertions shared by every viewport/theme run. */
function checkLayout(checks, tag, L, mobile) {
  checks.ok(`${tag} no horizontal scroll`, L.scrollW <= L.clientW, `${L.scrollW} ≤ ${L.clientW}`);
  const need = ["word", "tag", "nav", "cap", "counter", "meter", "bar", "title"];
  if (!mobile) need.push("ticks", "hint");
  const hidden = need.filter((k) => !L[k] || !L[k].visible);
  checks.ok(`${tag} expected elements visible`, hidden.length === 0, hidden.length ? `not visible: ${hidden.join(", ")}` : need.join(", "));
  const boxes = ["word", "tag", "nav", "cap", "meter"];
  const hits = [];
  for (let a = 0; a < boxes.length; a++) for (let b = a + 1; b < boxes.length; b++) if (overlaps(L[boxes[a]].rect, L[boxes[b]].rect)) hits.push(`${boxes[a]}×${boxes[b]} ${fmtRect(L[boxes[a]].rect)} ${fmtRect(L[boxes[b]].rect)}`);
  checks.ok(`${tag} no overlap among wordmark/tagline/nav/caption/meter`, hits.length === 0, hits.join("; ") || "clear");
  if (mobile) {
    const m = L.meter.rect;
    checks.ok(
      `${tag} ≤760: horizontal meter bar at the bottom, hint + ticks hidden`,
      m.width > 100 && m.height <= 2 && Math.abs(L.vh - m.bottom - 22) <= 2 && L.hint.display === "none" && L.ticks.display === "none",
      `meter ${fmtRect(m)}, hint ${L.hint.display}, ticks ${L.ticks.display}`,
    );
  } else {
    const m = L.meter.rect;
    checks.ok(`${tag} desktop: vertical meter at the right edge`, m.height > 100 && m.right > L.vw - 60, `meter ${fmtRect(m)}`);
  }
}

async function checkTitleClear(checks, tag, page, L) {
  const rects = await allCardRects(page);
  const tr = L.title && L.title.rect;
  const hits = rects
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => r && r.alpha > 0.15 && overlaps(r, tr))
    .map(({ r, i }) => `card ${i + 1} α${r.alpha.toFixed(2)} ${fmtRect(r)}`);
  checks.ok(`${tag} big title not covered by a visible card (projected bounds)`, !!tr && hits.length === 0, `title ${fmtRect(tr)}${hits.length ? "; " + hits.join("; ") : ""}`);
}

/** Opens the front card's case and measures the opened card at five pointer positions. */
async function measureTilt(page, index, w, h) {
  const spots = [
    ["(-1,0)", 0, h / 2],
    ["(0,0)", w / 2, h / 2],
    ["(1,0)", w - 1, h / 2],
    ["(0,1)", w / 2, 0],
    ["(0,-1)", w / 2, h - 1],
  ];
  const rows = [];
  for (const [name, x, y] of spots) {
    await page.mouse.move(x, y, { steps: 2 });
    await sleep(page, 1600);
    const r = await cardRect(page, index);
    const L = await layoutFacts(page);
    rows.push({ pointer: name, card: r, slot: L.slot.rect, panelText: L.panelText, chrome: [L.word.rect, L.tag.rect, L.close.rect], vw: L.vw, vh: L.vh });
  }
  return rows;
}

async function runSession(env, browser, w, h, theme) {
  const { checks } = env;
  const tag = `[${w}×${h} ${theme}]`;
  const mobile = w <= 760;
  const { context, page, log } = await openPage(browser, { width: w, height: h });
  const result = { viewport: `${w}×${h}`, theme, tilt: null };
  try {
    if (theme === "light") {
      await page.evaluate(() => localStorage.setItem("rw-theme", "light"));
      await page.reload({ waitUntil: "load", timeout: 60000 });
    }
    const status = await waitForCards(page);
    await sleep(page, 2000); // intro (~1 s) + caption/meter load animations
    checks.ok(`${tag} WebGL scene running, 14 cards ready`, status && !status.stub && status.cards.every((c) => c.ready), status ? `stub=${status.stub}` : "no __rw");
    let u = await uiFacts(page);
    checks.ok(`${tag} starts in ${theme} theme`, u.theme === theme && u.themeColor === THEME_COLOR[theme], `data-theme=${u.theme}, theme-color=${u.themeColor}`);
    checks.ok(`${tag} idle: counter "01", title "Night Apex"`, u.counter === "01" && u.title === "Night Apex", `${u.counter} / ${u.title}`);
    let L = await layoutFacts(page);
    checkLayout(checks, tag, L, mobile);
    await checkTitleClear(checks, `${tag} idle`, page, L);
    await saveScreenshot(page, `full-${w}-${theme}-idle.png`);

    // One wheel notch = one card.
    await page.mouse.move(w * 0.5, h * 0.45);
    await page.mouse.wheel(0, 100);
    await sleep(page, 1800);
    u = await uiFacts(page);
    checks.ok(
      `${tag} one wheel notch → "02" "Long Exposure", bar filled, hint gone`,
      u.counter === "02" && u.title === "Long Exposure" && u.fill > 0 && u.hintGone,
      `counter=${u.counter}, title=${u.title}, fill=${u.fill}, hintGone=${u.hintGone}, disp=${u.disp && u.disp.toFixed(3)}`,
    );
    L = await layoutFacts(page);
    await checkTitleClear(checks, `${tag} after wheel`, page, L);

    // Hover (desktop) then click the front card.
    const fr = await cardRect(page, 1);
    const cx = fr ? (fr.left + fr.right) / 2 : w * 0.3;
    const cy = fr ? (fr.top + fr.bottom) / 2 : h * 0.4;
    await page.mouse.move(cx - 6, cy - 4, { steps: 3 });
    await page.mouse.move(cx, cy, { steps: 3 });
    await sleep(page, 700);
    u = await uiFacts(page);
    if (!mobile) {
      checks.ok(`${tag} hover: pill on with "Long Exposure", cursor visible`, u.pillOn && u.pillName === "Long Exposure" && !u.cursor.includes("none"), `pillOn=${u.pillOn}, name=${u.pillName}, cursor=${u.cursor.join("/")}`);
    }
    await page.mouse.click(cx, cy);
    await sleep(page, 1700);
    u = await uiFacts(page);
    const raw = STATS_RAW[u.caseBrand] || "";
    const statsOk = u.stats.length === 2 && u.stats.every(([v, l]) => v && l && raw.includes(v) && raw.includes(l));
    checks.ok(`${tag} click opens case "Long Exposure" (layer not inert)`, u.caseOpen && u.caseBrand === "Long Exposure", `open=${u.caseOpen}, brand=${u.caseBrand}`);
    checks.ok(`${tag} stats reached final text`, statsOk, JSON.stringify(u.stats));
    L = await layoutFacts(page);
    checks.ok(`${tag} close button visible`, L.close.visible && u.closeOpacity > 0.95, `opacity=${u.closeOpacity}, ${fmtRect(L.close.rect)}`);
    checks.ok(`${tag} case panel text clear of the close button`, !overlaps(L.panelText, L.close.rect), `panel ${fmtRect(L.panelText)}, close ${fmtRect(L.close.rect)}`);
    checks.ok(`${tag} no horizontal scroll (case open)`, L.scrollW <= L.clientW, `${L.scrollW} ≤ ${L.clientW}`);
    await saveScreenshot(page, `full-${w}-${theme}-case-open.png`);

    if (theme === "dark") {
      const rows = await measureTilt(page, 1, w, h);
      result.tilt = rows;
      // Task 10 criterion for changing the brief's §7.5 tilt: the card leaves the viewport or
      // covers the panel text. Touching the top-bar boxes is reported as info only.
      const bad = rows.filter((r) => !r.card || r.card.left < 0 || r.card.top < 0 || r.card.right > r.vw || r.card.bottom > r.vh || overlaps(r.card, r.panelText));
      const names = ["wordmark", "tagline", "close"];
      for (const r of rows) {
        r.chromeHits = r.card ? r.chrome.map((c, k) => (overlaps(r.card, c) ? `${names[k]} by ${(Math.min(r.card.bottom, c.bottom) - Math.max(r.card.top, c.top)).toFixed(1)} px (box ${fmtRect(c)})` : null)).filter(Boolean) : [];
        if (r.chromeHits.length) process.stdout.write(`  info  ${tag} pointer ${r.pointer}: tilted card box touches ${r.chromeHits.join(", ")}\n`);
      }
      checks.ok(
        `${tag} opened card stays in the viewport and clear of the panel text at pointer (±1,0),(0,0),(0,±1)`,
        bad.length === 0,
        rows.map((r) => `${r.pointer} card ${fmtRect(r.card)} slot ${fmtRect(r.slot)}`).join("; "),
      );
    }

    await page.keyboard.press("ArrowRight");
    await sleep(page, 1700);
    u = await uiFacts(page);
    const raw2 = STATS_RAW[u.caseBrand] || "";
    checks.ok(
      `${tag} ArrowRight switches to "Flagfall"`,
      u.caseOpen && u.caseBrand === "Flagfall" && u.stats.every(([v, l]) => raw2.includes(v) && raw2.includes(l)),
      `brand=${u.caseBrand}, stats=${JSON.stringify(u.stats)}`,
    );
    await page.keyboard.press("Escape");
    await sleep(page, 1000);
    u = await uiFacts(page);
    checks.ok(`${tag} Escape closes the case`, !u.caseOpen, `open=${u.caseOpen}`);

    // Theme toggle + persistence.
    const other = theme === "dark" ? "light" : "dark";
    await page.click("#themeBtn");
    await sleep(page, 400);
    u = await uiFacts(page);
    checks.ok(`${tag} theme toggle → ${other}`, u.theme === other && u.themeColor === THEME_COLOR[other] && u.stored === other, `data-theme=${u.theme}, theme-color=${u.themeColor}, rw-theme=${u.stored}`);
    await page.reload({ waitUntil: "load", timeout: 60000 });
    await sleep(page, 1500);
    u = await uiFacts(page);
    checks.ok(`${tag} theme persisted after reload`, u.theme === other && u.themeColor === THEME_COLOR[other], `data-theme=${u.theme}, theme-color=${u.themeColor}`);

    // Index → Contact → Escape.
    await page.click("#indexBtn");
    await sleep(page, 900);
    const rowsVis = await page.evaluate(() => {
      const list = document.getElementById("indexList");
      const lr = list.getBoundingClientRect();
      const rows = [...list.querySelectorAll("button")];
      const shown = rows.filter((b) => {
        const r = b.getBoundingClientRect();
        return r.height > 0 && r.bottom > lr.top && r.top < lr.bottom && Number(getComputedStyle(b).opacity) > 0.9;
      });
      return { total: rows.length, shown: shown.length, list: { left: lr.left, right: lr.right, top: lr.top, bottom: lr.bottom }, vw: document.documentElement.clientWidth };
    });
    u = await uiFacts(page);
    checks.ok(
      `${tag} Index opens with rows visible`,
      u.indexOpen && rowsVis.total === 14 && rowsVis.shown >= 6 && rowsVis.list.left >= 0 && rowsVis.list.right <= rowsVis.vw,
      `open=${u.indexOpen}, rows ${rowsVis.shown}/${rowsVis.total} in view, list ${fmtRect(rowsVis.list)}`,
    );
    await saveScreenshot(page, `full-${w}-${other}-index-open.png`);
    await page.click("#contactBtn");
    await sleep(page, 600);
    u = await uiFacts(page);
    checks.ok(`${tag} Contact opens and closes the Index`, u.contactOpen && !u.indexOpen, `contact=${u.contactOpen}, index=${u.indexOpen}`);
    await page.keyboard.press("Escape");
    await sleep(page, 500);
    u = await uiFacts(page);
    checks.ok(`${tag} Escape closes everything`, !u.contactOpen && !u.indexOpen && !u.caseOpen, `contact=${u.contactOpen}, index=${u.indexOpen}, case=${u.caseOpen}`);

    const problems = consoleProblems(log);
    checks.ok(`${tag} zero console errors/warnings/page errors`, problems.length === 0, problems.join(" | ") || "none");
  } finally {
    await context.close();
  }
  return result;
}

async function runReducedMotion(env, browser) {
  const { checks } = env;
  const tag = "[1440×900 reduced-motion]";
  const { context, page, log } = await openPage(browser, { width: 1440, height: 900, reducedMotion: "reduce" });
  try {
    const first = await uiFacts(page);
    await sleep(page, 150);
    const early = await uiFacts(page);
    checks.ok(`${tag} intro skipped: counter "01" and disp ≈ 0 from the first frame`, first.counter === "01" && Math.abs(first.disp) < 0.01 && Math.abs(early.disp) < 0.01, `disp at load ${first.disp}, +150 ms ${early.disp}, counter ${first.counter}`);
    await waitForCards(page);
    await sleep(page, 600);
    const anim = await page.evaluate(() => getComputedStyle(document.querySelector(".vx-word")).animationDuration);
    checks.ok(`${tag} CSS animations run in .001 ms`, /^(1e-06s|0\.000001s|0s)$/.test(anim), `animation-duration=${anim}`);
    await page.mouse.move(720, 400);
    await page.mouse.wheel(0, 100);
    await sleep(page, 700);
    let u = await uiFacts(page);
    checks.ok(`${tag} wheel notch settles on "02" quickly`, u.counter === "02" && Math.abs(u.disp - 1) < 0.02, `counter=${u.counter}, disp=${u.disp}`);
    await page.focus("#stage");
    await page.keyboard.press("Enter");
    await sleep(page, 900);
    u = await uiFacts(page);
    const r = await cardRect(page, 1);
    const L = await layoutFacts(page);
    const s = L.slot.rect;
    const F = Math.max(40, Math.min(s.width, s.height * 1.6));
    const fit = r && Math.abs((r.left + r.right) / 2 - (s.left + s.right) / 2) < 3 && Math.abs((r.top + r.bottom) / 2 - (s.top + s.bottom) / 2) < 3 && Math.abs(r.width - F) < 4;
    checks.ok(`${tag} Enter opens the case; card cross-fades exactly into the slot`, u.caseOpen && u.caseBrand === "Long Exposure" && fit, `card ${fmtRect(r)} (w ${r && r.width.toFixed(1)}), slot ${fmtRect(s)} F=${F.toFixed(1)}`);
    await saveScreenshot(page, "full-1440-reduced-motion-case-open.png");
    await page.keyboard.press("Escape");
    await sleep(page, 500);
    const problems = consoleProblems(log);
    checks.ok(`${tag} zero console errors/warnings/page errors`, problems.length === 0, problems.join(" | ") || "none");
  } finally {
    await context.close();
  }
}

async function runFallback(env) {
  const { checks } = env;
  const browser = await launch({ headed: env.headed, extraArgs: [...NO_WEBGL_ARGS] });
  const results = [];
  try {
    for (const [w, h] of [
      [1440, 900],
      [390, 844],
    ]) {
      const tag = `[${w}×${h} no-WebGL fallback]`;
      const { context, page, log } = await openPage(browser, { width: w, height: h });
      try {
        const status = await waitForCards(page);
        await sleep(page, 1500);
        const info = await page.evaluate(() => {
          const fb = document.getElementById("fallback");
          const btns = [...fb.querySelectorAll("button")];
          const meter = document.querySelector(".vx-meter");
          return { hidden: fb.hidden, count: btns.length, meterDisplay: getComputedStyle(meter).display, fb: fb.getBoundingClientRect().toJSON() };
        });
        checks.ok(`${tag} stub scene + fallback row of 14 shown`, status && status.stub && !info.hidden && info.count === 14, `stub=${status && status.stub}, hidden=${info.hidden}, buttons=${info.count}`);
        checks.ok(`${tag} meter hidden in fallback mode`, info.meterDisplay === "none", `display=${info.meterDisplay}`);
        // Every card button is reachable: scroll each into view and hit-test its centre.
        const reach = await page.evaluate(async () => {
          const fb = document.getElementById("fallback");
          const btns = [...fb.querySelectorAll("button")];
          const bad = [];
          for (let k = 0; k < btns.length; k++) {
            btns[k].scrollIntoView({ block: "nearest", inline: "nearest" });
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
            const r = btns[k].getBoundingClientRect();
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            const full = r.left >= -0.5 && r.right <= document.documentElement.clientWidth + 0.5;
            if (!hit || !btns[k].contains(hit) || !full) bad.push(`${k + 1}${!full ? " (not fully in view)" : ` (hit ${hit ? hit.className || hit.tagName : "none"})`}`);
          }
          fb.scrollLeft = 0;
          return bad;
        });
        checks.ok(`${tag} all 14 row buttons fully visible and clickable when scrolled to`, reach.length === 0, reach.join(", ") || "all reachable");
        const L0 = await layoutFacts(page);
        checks.ok(`${tag} no horizontal page scroll`, L0.scrollW <= L0.clientW, `${L0.scrollW} ≤ ${L0.clientW}`);
        checks.ok(`${tag} fallback row clear of the caption`, !overlaps(L0.fallback.rect, L0.cap.rect), `row ${fmtRect(L0.fallback.rect)}, caption ${fmtRect(L0.cap.rect)}`);
        await saveScreenshot(page, `full-${w}-fallback-idle.png`);
        await page.locator("#fallback button").nth(3).scrollIntoViewIfNeeded();
        await page.locator("#fallback button").nth(3).click();
        await sleep(page, 1400);
        const u = await uiFacts(page);
        const slotInfo = await page.evaluate(() => {
          const s = document.getElementById("caseSlot");
          const c = s.querySelector("canvas");
          const fb = document.getElementById("fallback");
          return {
            canvas: !!c,
            c: c ? c.getBoundingClientRect().toJSON() : null,
            s: s.getBoundingClientRect().toJSON(),
            op: c ? Number(getComputedStyle(c).opacity) : 0,
            rowVis: getComputedStyle(fb).visibility,
          };
        });
        const inside = slotInfo.c && slotInfo.c.left >= slotInfo.s.left - 0.5 && slotInfo.c.right <= slotInfo.s.right + 0.5 && slotInfo.c.top >= slotInfo.s.top - 0.5 && slotInfo.c.bottom <= slotInfo.s.bottom + 0.5 && slotInfo.c.width > 100;
        checks.ok(`${tag} clicking the 4th image opens "Paddle Shift"`, u.caseOpen && u.caseBrand === "Paddle Shift", `open=${u.caseOpen}, brand=${u.caseBrand}`);
        checks.ok(`${tag} case slot shows the card art, row steps aside`, slotInfo.canvas && inside && slotInfo.op > 0.95 && slotInfo.rowVis === "hidden", `canvas ${fmtRect(slotInfo.c)} in slot ${fmtRect(slotInfo.s)}, opacity ${slotInfo.op}, row ${slotInfo.rowVis}`);
        const L = await layoutFacts(page);
        checks.ok(`${tag} slot card clear of the panel text`, !overlaps(slotInfo.c, L.panelText), `panel ${fmtRect(L.panelText)}`);
        await saveScreenshot(page, `full-${w}-fallback-case-open.png`);
        await page.keyboard.press("ArrowRight");
        await sleep(page, 900);
        const u2 = await uiFacts(page);
        checks.ok(`${tag} ArrowRight switches case in fallback`, u2.caseBrand === "Kerbline", `brand=${u2.caseBrand}`);
        await page.keyboard.press("Escape");
        await sleep(page, 600);
        const u3 = await uiFacts(page);
        checks.ok(`${tag} Escape closes the case`, !u3.caseOpen, `open=${u3.caseOpen}`);
        const problems = consoleProblems(log);
        checks.ok(`${tag} zero console errors/warnings/page errors`, problems.length === 0, problems.join(" | ") || "none");
        results.push({ w, h, ok: true });
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  return results;
}

/** A remembered light theme is applied before three.js arrives (the module script is held back). */
async function runFirstPaint(env, browser) {
  const { checks } = env;
  const tag = "[1440×900 first paint, light stored]";
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  try {
    await context.addInitScript(() => {
      try {
        if (!sessionStorage.getItem("rw-seeded")) {
          sessionStorage.setItem("rw-seeded", "1");
          localStorage.setItem("rw-theme", "light");
        }
      } catch (e) {
        /* storage blocked */
      }
    });
    const page = await context.newPage();
    await page.route("**/three.module.min.js", async (route) => {
      await new Promise((r) => setTimeout(r, 2500));
      await route.continue();
    });
    await page.goto(BASE_URL, { waitUntil: "commit", timeout: 60000 });
    await page.waitForSelector("#stage", { state: "attached", timeout: 15000 });
    await sleep(page, 300);
    const f = await page.evaluate(() => ({
      booted: !!window.__rw,
      theme: document.getElementById("vx").getAttribute("data-theme"),
      themeColor: document.getElementById("themeColor").getAttribute("content"),
      bg: getComputedStyle(document.documentElement).backgroundColor,
    }));
    await saveScreenshot(page, "full-1440-light-first-paint.png");
    checks.ok(
      `${tag} light palette before main.js/three.js run`,
      !f.booted && f.theme === "light" && f.themeColor === "#f5f3f2" && f.bg === "rgb(245, 243, 242)",
      `booted=${f.booted}, data-theme=${f.theme}, theme-color=${f.themeColor}, html bg=${f.bg}`,
    );
  } finally {
    await context.close();
  }
}

async function runFull(env) {
  const browser = await launch({ headed: env.headed });
  const tilt = [];
  try {
    await runFirstPaint(env, browser);
    for (const [w, h] of VIEWPORTS) {
      for (const theme of ["dark", "light"]) {
        const r = await runSession(env, browser, w, h, theme);
        if (r.tilt) tilt.push({ viewport: r.viewport, rows: r.tilt });
      }
    }
    await runReducedMotion(env, browser);
  } finally {
    await browser.close();
  }
  mkdirSync(DOCS, { recursive: true });
  writeFileSync(join(DOCS, "full-tilt-measurements.json"), JSON.stringify(tilt, null, 2));
  await runFallback(env);
}

/** Records docs/vortex-demo.webm: load → 4 wheel notches → hover → open → close → theme switch. */
async function runVideo(env) {
  const { checks } = env;
  const { renameSync, rmSync, readdirSync, mkdtempSync, existsSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(join(tmpdir(), "rw-video-"));
  const browser = await launch({ headed: env.headed });
  let videoPath = null;
  try {
    const { context, page, log } = await openPage(browser, { width: 1440, height: 900, recordVideoDir: dir });
    await waitForCards(page);
    await sleep(page, 1800);
    await page.mouse.move(720, 420, { steps: 4 });
    for (let k = 0; k < 4; k++) {
      await page.mouse.wheel(0, 100);
      await sleep(page, 1100);
    }
    const u = await uiFacts(page);
    const fr = await cardRect(page, 4);
    const cx = fr ? (fr.left + fr.right) / 2 : 400;
    const cy = fr ? (fr.top + fr.bottom) / 2 : 400;
    await page.mouse.move(cx - 80, cy - 40, { steps: 12 });
    await page.mouse.move(cx, cy, { steps: 12 });
    await sleep(page, 1000);
    await page.mouse.click(cx, cy);
    await sleep(page, 2600);
    const open = await uiFacts(page);
    await page.click("#caseClose");
    await sleep(page, 1300);
    await page.click("#themeBtn");
    await sleep(page, 1800);
    const after = await uiFacts(page);
    checks.ok("[video] session: 4 notches → \"05\", case opened, theme switched", u.counter === "05" && open.caseOpen && after.theme === "light", `counter=${u.counter}, case=${open.caseBrand}, theme=${after.theme}`);
    const problems = consoleProblems(log);
    checks.ok("[video] zero console errors/warnings/page errors", problems.length === 0, problems.join(" | ") || "none");
    const video = page.video();
    await context.close();
    videoPath = video ? await video.path() : null;
  } finally {
    await browser.close();
  }
  const src = videoPath && existsSync(videoPath) ? videoPath : (readdirSync(dir).filter((f) => f.endsWith(".webm")).map((f) => join(dir, f))[0] || null);
  const out = join(DOCS, "vortex-demo.webm");
  if (src) {
    mkdirSync(DOCS, { recursive: true });
    rmSync(out, { force: true });
    try {
      renameSync(src, out);
    } catch (e) {
      const { copyFileSync } = await import("node:fs");
      copyFileSync(src, out);
    }
  }
  rmSync(dir, { recursive: true, force: true });
  checks.ok("[video] docs/vortex-demo.webm written", !!src && existsSync(out), out);
}

export const MODES = Object.freeze({
  smoke: { describe: "1440×900 dark WebGL smoke", run: runSmoke },
  full: { describe: "3 viewports × dark/light sessions, reduced motion, no-WebGL fallback", run: runFull },
  video: { describe: "1440×900 dark recordVideo demo → docs/vortex-demo.webm", run: runVideo },
});

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

async function main() {
  const argv = process.argv.slice(2);
  const headed = argv.includes("--headed");
  const modes = argv.filter((a) => a.startsWith("--") && a !== "--headed").map((a) => a.slice(2));
  if (!modes.length || modes.some((m) => !MODES[m])) {
    process.stderr.write(`usage: node tools/verify.mjs ${Object.keys(MODES).map((m) => `--${m}`).join(" | ")} [--headed]\n`);
    process.exitCode = 2;
    return;
  }
  if (!(await serverUp())) {
    process.stderr.write(`verify.mjs: ${BASE_URL} is not reachable; start \`python -m http.server 4173\` in redline-works/\n`);
    process.exitCode = 2;
    return;
  }
  const checks = new Checks();
  for (const m of modes) {
    process.stdout.write(`verify.mjs --${m}: ${MODES[m].describe} @ ${BASE_URL}\n`);
    try {
      await MODES[m].run({ checks, headed, mode: m });
    } catch (e) {
      checks.ok(`--${m} ran to completion`, false, (e && e.stack) || e);
    }
  }
  const failed = checks.failed;
  mkdirSync(DOCS, { recursive: true });
  writeFileSync(join(DOCS, `verify-${modes.join("+")}.json`), JSON.stringify({ when: new Date().toISOString(), url: BASE_URL, checks: checks.items }, null, 2));
  process.stdout.write(`verify.mjs: ${failed.length ? `FAIL (${failed.length} of ${checks.items.length} checks)` : `OK (${checks.items.length} checks)`}\n`);
  process.exitCode = failed.length ? 1 : 0;
}

function isEntryPoint() {
  try {
    return !!process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === resolve(process.argv[1]).toLowerCase();
  } catch (e) {
    return false;
  }
}

if (isEntryPoint()) {
  main().catch((e) => {
    process.stderr.write(`verify.mjs: ${(e && e.stack) || e}\n`);
    process.exitCode = 2;
  });
}
