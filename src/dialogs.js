// dialogs.js — Brief §4 Contact pop-up, §11 case-study layer, §12 Index list, plus the §4/§10
// rules that belong to them (mutual exclusion, Escape, arrow-key case switching, wheel/touchmove
// blocking while a case or the Index is open).
// Part rules: top-level declarations only, every name prefixed "dlg". No work runs at top level.
//
// Contract (design.md "Shared globals" + main.js wiring):
//   dlgInit(ctx) is called once by main.js with the same ctx it gives uiInit(ctx).
//   It defines on ctx (and returns as an object):
//     openCase(i)        open campaign i (switches when another case is already open)
//     closeCase()        close the open case (no-op when none is open)
//     isCaseOpen()       true while a case is open
//     isIndexOpen()      true while the Index dialog is open
//     isContactOpen()    true while the Contact pop-up is open
//     closeAll()         close Contact, Index and any open case; true when something closed
//     setIndexCurrent(i) mark Index row i as current (also kept in sync here while the Index is open)
//   It reads at call time: ctx.scene (Scene API: open/switchTo/close/getDisp), ctx.goTo(i, {smooth})
//   (ui.js; a local scroll fallback is used when it is missing), ctx.campaigns (default
//   dataCampaigns) and ctx.reducedMotion (boolean or function; default: the media query).
//
// Open/closed state is the `inert` attribute on #contactPop, #case and #index (CSS keys every
// transition, the child staggers and the nav/caption/meter fade off it via :not([inert]) / :has()).

const dlgEmail = "hello@redlineworks.studio";
const dlgCountDelayMs = 420; // stat count-up starts .42 s after opening (Brief §11)
const dlgCountMs = 900; // and runs .9 s with ease-out-cubic
const dlgCopiedMs = 1800; // check-mark state after a successful copy (Brief §4)

const dlgState = {
  ready: false,
  api: null,
  ctx: null,
  // elements
  stage: null,
  contactBtn: null,
  contactPop: null,
  copyBtn: null,
  live: null,
  indexBtn: null,
  indexEl: null,
  list: null,
  rows: [],
  caseEl: null,
  slot: null,
  panel: null,
  caseDot: null,
  caseNo: null,
  caseBrand: null,
  caseTitle: null,
  caseText: null,
  caseRole: null,
  caseChannels: null,
  closeBtn: null,
  stats: [],
  // state
  caseIndex: null, // open case index, or null
  returnFocus: null, // element to focus when the case closes
  current: -1, // Index row marked current
  indexRaf: 0,
  countRaf: 0,
  countGen: 0,
  copyTimer: 0,
  blocking: false,
};

function dlgInit(ctx) {
  const st = dlgState;
  if (st.ready) return st.api;
  const c = ctx || {};
  const byId = (id) => document.getElementById(id);
  st.ctx = c;
  st.stage = byId("stage");
  st.contactBtn = byId("contactBtn");
  st.contactPop = byId("contactPop");
  st.copyBtn = byId("copyBtn");
  st.live = byId("live");
  st.indexBtn = byId("indexBtn");
  st.indexEl = byId("index");
  st.list = byId("indexList");
  st.caseEl = byId("case");
  st.slot = byId("caseSlot");
  st.panel = byId("casePanel");
  st.caseDot = byId("caseDot");
  st.caseNo = byId("caseNo");
  st.caseBrand = byId("caseBrand");
  st.caseTitle = byId("caseTitle");
  st.caseText = byId("caseText");
  st.caseRole = byId("caseRole");
  st.caseChannels = byId("caseChannels");
  st.closeBtn = byId("caseClose");
  st.stats = Array.from(document.querySelectorAll("#caseStats .vx-stat")).map((el) => ({
    v: el.querySelector(".vx-stat-v"),
    l: el.querySelector(".vx-stat-l"),
  }));

  // Contact (Brief §4)
  st.contactBtn.addEventListener("click", (e) => {
    if (dlgIsContactOpen()) dlgCloseContact(false);
    else dlgOpenContact(e.detail === 0);
  });
  st.copyBtn.addEventListener("click", dlgCopy);

  // Index (Brief §12)
  dlgBuildRows();
  st.indexBtn.addEventListener("click", (e) => {
    if (dlgIsIndexOpen()) dlgCloseIndex(false);
    else dlgOpenIndex(e.detail === 0);
  });

  // Case layer (Brief §11)
  st.caseEl.addEventListener("click", (e) => {
    if (e.target === st.caseEl) dlgCloseCase();
  });
  st.closeBtn.addEventListener("click", () => dlgCloseCase());
  byId("casePrev").addEventListener("click", () => dlgStep(-1));
  byId("caseNext").addEventListener("click", () => dlgStep(1));
  // #caseLink ("Full case study ↗") has no destination in the brief; it stays a harmless button.

  // Escape, arrow keys, Tab containment. Capture phase so a handled arrow key never reaches
  // the stage's own keyboard handler (ui.js) while a case is open.
  document.addEventListener("keydown", dlgOnKey, true);

  st.api = {
    openCase: (i) => dlgOpenCase(i),
    closeCase: () => dlgCloseCase(),
    isCaseOpen: dlgIsCaseOpen,
    isIndexOpen: dlgIsIndexOpen,
    isContactOpen: dlgIsContactOpen,
    closeAll: () => dlgCloseAll(true),
    setIndexCurrent: (i) => dlgSetCurrent(i),
  };
  Object.assign(c, st.api);
  st.ready = true;
  return st.api;
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function dlgCampaigns() {
  const list = dlgState.ctx && dlgState.ctx.campaigns;
  return Array.isArray(list) && list.length ? list : dataCampaigns;
}

// Any number -> a valid campaign index (wraps), or -1 when not a finite number.
function dlgWrap(i) {
  const n = dlgCampaigns().length;
  const k = Number(i);
  if (!Number.isFinite(k)) return -1;
  return ((Math.round(k) % n) + n) % n;
}

function dlgReduced() {
  const rm = dlgState.ctx && dlgState.ctx.reducedMotion;
  if (typeof rm === "function") return !!rm();
  if (typeof rm === "boolean") return rm;
  return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
}

function dlgScene() {
  const sc = dlgState.ctx && dlgState.ctx.scene;
  return sc && typeof sc === "object" ? sc : null;
}

// Scroll the page to campaign i: ui.js's ctx.goTo when present, else the Brief §3 mapping.
function dlgGoTo(i, smooth) {
  const ctx = dlgState.ctx;
  if (ctx && typeof ctx.goTo === "function") {
    ctx.goTo(i, { smooth: !!smooth });
    return;
  }
  const main = document.getElementById("vx");
  const pin = main && main.querySelector(".vx-pin");
  if (!main || !pin) return;
  const last = Math.max(1, dlgCampaigns().length - 1);
  const run = Math.max(0, main.offsetHeight - pin.offsetHeight);
  const top = main.getBoundingClientRect().top + window.scrollY;
  // "auto" is instant here: the page sets no CSS scroll-behavior.
  window.scrollTo({ top: top + (run * i) / last, behavior: smooth ? "smooth" : "auto" });
}

// The flight target box (Brief §7.5): the case slot's viewport rect.
function dlgSlotRect() {
  return dlgState.slot.getBoundingClientRect();
}

// Focuses el without scrolling; returns true when el now has focus.
function dlgFocus(el) {
  if (!el || !el.isConnected || typeof el.focus !== "function" || el.closest("[inert]")) return false;
  el.focus({ preventScroll: true });
  return document.activeElement === el;
}

function dlgFocusables(root) {
  return Array.from(root.querySelectorAll("button, [href], [tabindex]")).filter(
    (el) => !el.disabled && el.tabIndex >= 0 && el.getClientRects().length > 0,
  );
}

function dlgCanScroll(el) {
  return el.scrollHeight > el.clientHeight + 1;
}

function dlgSetText(el, text) {
  if (el && el.textContent !== text) el.textContent = text;
}

// ---------------------------------------------------------------------------
// Contact pop-up (Brief §4)
// ---------------------------------------------------------------------------

function dlgIsContactOpen() {
  return !!dlgState.contactPop && !dlgState.contactPop.hasAttribute("inert");
}

function dlgOpenContact(moveFocus) {
  const st = dlgState;
  if (dlgIsContactOpen()) return;
  if (dlgIsIndexOpen()) dlgCloseIndex(false);
  st.contactPop.removeAttribute("inert");
  st.contactBtn.setAttribute("aria-expanded", "true");
  if (moveFocus) dlgFocus(st.copyBtn);
}

// restoreFocus: put focus back on the Contact button when it was inside the pop-up.
function dlgCloseContact(restoreFocus) {
  const st = dlgState;
  if (!dlgIsContactOpen()) return;
  const hadFocus = st.contactPop.contains(document.activeElement);
  st.contactPop.setAttribute("inert", "");
  st.contactBtn.setAttribute("aria-expanded", "false");
  if (restoreFocus && hadFocus) dlgFocus(st.contactBtn);
}

function dlgCopy() {
  const st = dlgState;
  let job = null;
  try {
    job = navigator.clipboard && navigator.clipboard.writeText(dlgEmail);
  } catch (e) {
    job = null;
  }
  if (!job || typeof job.then !== "function") return;
  job.then(
    () => {
      st.copyBtn.classList.add("is-copied");
      st.live.textContent = "Email copied";
      clearTimeout(st.copyTimer);
      st.copyTimer = setTimeout(() => {
        st.copyBtn.classList.remove("is-copied");
        st.live.textContent = "";
      }, dlgCopiedMs);
    },
    () => {},
  );
}

// ---------------------------------------------------------------------------
// Index list (Brief §12)
// ---------------------------------------------------------------------------

function dlgIsIndexOpen() {
  return !!dlgState.indexEl && !dlgState.indexEl.hasAttribute("inert");
}

// One button per campaign: number, colour dot, brand, title, year (CSS styles the children by order).
function dlgBuildRows() {
  const st = dlgState;
  const part = (text) => {
    const s = document.createElement("span");
    s.textContent = text;
    return s;
  };
  st.list.textContent = "";
  st.rows = dlgCampaigns().map((c, i) => {
    const row = document.createElement("button");
    row.type = "button";
    const dot = part("");
    dot.style.setProperty("--c", c.color);
    dot.setAttribute("aria-hidden", "true");
    row.append(part(c.no || String(i + 1).padStart(2, "0")), dot, part(c.brand), part(c.title), part(c.year));
    row.addEventListener("pointerenter", () => dlgGoTo(i, true));
    row.addEventListener("focus", () => dlgGoTo(i, true));
    row.addEventListener("click", () => dlgOpenCase(i));
    st.list.append(row);
    return row;
  });
  st.current = -1;
}

function dlgSetCurrent(i) {
  const st = dlgState;
  const k = dlgWrap(i);
  if (k < 0 || k === st.current) return;
  st.current = k;
  st.rows.forEach((row, j) => {
    const on = j === k;
    row.classList.toggle("is-current", on);
    if (on) row.setAttribute("aria-current", "true");
    else row.removeAttribute("aria-current");
  });
}

// The current row follows the displayed spiral position (Brief §5) while the Index is open.
function dlgSyncCurrent() {
  const sc = dlgScene();
  if (sc && typeof sc.getDisp === "function") dlgSetCurrent(dataFrontIndex(sc.getDisp()));
}

function dlgIndexTick() {
  const st = dlgState;
  if (!dlgIsIndexOpen()) {
    st.indexRaf = 0;
    return;
  }
  dlgSyncCurrent();
  st.indexRaf = requestAnimationFrame(dlgIndexTick);
}

function dlgOpenIndex(moveFocus) {
  const st = dlgState;
  if (dlgIsIndexOpen()) return;
  if (dlgIsContactOpen()) dlgCloseContact(false);
  dlgSyncCurrent();
  st.list.scrollTop = 0;
  st.indexEl.removeAttribute("inert");
  st.indexBtn.setAttribute("aria-expanded", "true");
  if (!st.indexRaf) st.indexRaf = requestAnimationFrame(dlgIndexTick);
  dlgSyncBlock();
  if (moveFocus) dlgFocus(st.rows[st.current >= 0 ? st.current : 0]);
}

// restoreFocus: put focus back on the Index button when it was inside the list.
function dlgCloseIndex(restoreFocus) {
  const st = dlgState;
  if (!dlgIsIndexOpen()) return;
  const hadFocus = st.indexEl.contains(document.activeElement);
  st.indexEl.setAttribute("inert", "");
  st.indexBtn.setAttribute("aria-expanded", "false");
  if (st.indexRaf) cancelAnimationFrame(st.indexRaf);
  st.indexRaf = 0;
  dlgSyncBlock();
  if (restoreFocus && hadFocus) dlgFocus(st.indexBtn);
}

// ---------------------------------------------------------------------------
// Case-study layer (Brief §11, flight in §7.5)
// ---------------------------------------------------------------------------

function dlgIsCaseOpen() {
  return dlgState.caseIndex !== null;
}

function dlgFill(c) {
  const st = dlgState;
  st.caseDot.style.setProperty("--c", c.color);
  dlgSetText(st.caseNo, c.caseNo);
  dlgSetText(st.caseBrand, c.brand);
  dlgSetText(st.caseTitle, c.title);
  dlgSetText(st.caseText, c.caseText);
  dlgSetText(st.caseRole, c.role);
  dlgSetText(st.caseChannels, c.channels);
  const stats = c.stats || [];
  st.stats.forEach((el, k) => dlgSetText(el.l, stats[k] ? stats[k].label : ""));
  st.panel.scrollTop = 0;
}

function dlgStopCount() {
  const st = dlgState;
  st.countGen++;
  if (st.countRaf) cancelAnimationFrame(st.countRaf);
  st.countRaf = 0;
}

// Stat values count up from 0 (prefix, suffix and decimals kept by dataFormatStat), starting
// dlgCountDelayMs after the call; reduced motion shows the final values at once.
function dlgCountUp(c) {
  const st = dlgState;
  dlgStopCount();
  const stats = c.stats || [];
  const pairs = st.stats.map((el, k) => ({ el: el.v, s: stats[k] || null }));
  const show = (e) => {
    for (const p of pairs) {
      if (!p.s) dlgSetText(p.el, "");
      else dlgSetText(p.el, e >= 1 || p.s.num === null ? dataFormatStat(p.s) : dataFormatStat(p.s, p.s.num * e));
    }
  };
  if (dlgReduced()) {
    show(1);
    return;
  }
  show(0);
  const gen = st.countGen;
  const t0 = performance.now() + dlgCountDelayMs;
  const tick = (now) => {
    if (gen !== st.countGen) return;
    const t = Math.min(1, Math.max(0, (now - t0) / dlgCountMs));
    show(1 - Math.pow(1 - t, 3));
    st.countRaf = t < 1 ? requestAnimationFrame(tick) : 0;
  };
  st.countRaf = requestAnimationFrame(tick);
}

// Where focus goes back to when the case closes: the opener, or the button of the dialog the
// opener sat in (that dialog closes when the case opens), or the stage.
function dlgReturnTarget() {
  const st = dlgState;
  const a = document.activeElement;
  if (a && st.indexEl.contains(a)) return st.indexBtn;
  if (a && st.contactPop.contains(a)) return st.contactBtn;
  if (a && a !== document.body && a !== document.documentElement) return a;
  return st.stage;
}

function dlgOpenCase(index) {
  const st = dlgState;
  if (!st.ready) return;
  const i = dlgWrap(index);
  if (i < 0) return;
  if (dlgIsCaseOpen()) {
    dlgSwitch(i);
    return;
  }
  st.returnFocus = dlgReturnTarget();
  dlgCloseContact(false);
  dlgCloseIndex(false);
  st.caseIndex = i;
  const c = dlgCampaigns()[i];
  dlgFill(c);
  st.caseEl.removeAttribute("inert");
  dlgSyncBlock();
  dlgGoTo(i, false);
  const sc = dlgScene();
  if (sc && typeof sc.open === "function") sc.open(i, dlgSlotRect);
  dlgCountUp(c);
  dlgFocus(st.closeBtn);
}

// Switch the open case to campaign i (Brief §7.5: previous card back, new card out together).
function dlgSwitch(index) {
  const st = dlgState;
  const i = dlgWrap(index);
  if (i < 0 || !dlgIsCaseOpen()) return;
  if (i === st.caseIndex) return;
  st.caseIndex = i;
  const c = dlgCampaigns()[i];
  // Replay the panel stagger: hide the children without transition, refill, reflow, release.
  st.panel.classList.add("is-refill");
  dlgFill(c);
  void st.panel.offsetWidth;
  st.panel.classList.remove("is-refill");
  dlgGoTo(i, false);
  const sc = dlgScene();
  if (sc && typeof sc.switchTo === "function") sc.switchTo(i);
  dlgCountUp(c);
}

function dlgStep(d) {
  if (dlgIsCaseOpen()) dlgSwitch(dlgState.caseIndex + d);
}

// The layer goes inert at once, so the panel and close button fade out and the nav, caption and
// meter return while the card flies back (.85 s, or the .32 s cross-fade) inside the Scene.
function dlgCloseCase() {
  const st = dlgState;
  if (!dlgIsCaseOpen()) return;
  const a = document.activeElement;
  const restore = !a || a === document.body || st.caseEl.contains(a);
  st.caseIndex = null;
  dlgStopCount();
  const sc = dlgScene();
  if (sc && typeof sc.close === "function") sc.close();
  st.caseEl.setAttribute("inert", "");
  dlgSyncBlock();
  const target = st.returnFocus;
  st.returnFocus = null;
  if (restore && !dlgFocus(target)) dlgFocus(st.stage);
}

function dlgCloseAll(restoreFocus) {
  let any = false;
  if (dlgIsContactOpen()) {
    dlgCloseContact(restoreFocus);
    any = true;
  }
  if (dlgIsIndexOpen()) {
    dlgCloseIndex(restoreFocus);
    any = true;
  }
  if (dlgIsCaseOpen()) {
    dlgCloseCase();
    any = true;
  }
  return any;
}

// ---------------------------------------------------------------------------
// Keyboard (Brief §4 Escape, §10 arrows inside an open case)
// ---------------------------------------------------------------------------

function dlgOnKey(e) {
  const st = dlgState;
  if (e.key === "Escape" || e.key === "Esc") {
    if (dlgCloseAll(true)) e.preventDefault();
    return;
  }
  if (!dlgIsCaseOpen() || e.altKey || e.ctrlKey || e.metaKey) return;
  switch (e.key) {
    case "ArrowLeft":
    case "ArrowUp":
      dlgStep(-1);
      break;
    case "ArrowRight":
    case "ArrowDown":
      dlgStep(1);
      break;
    case "Tab":
      dlgTrapTab(e);
      return;
    case "PageUp":
    case "PageDown":
    case "Home":
    case "End":
      // Keep the page (and so the spiral) still; the panel may still scroll when it can.
      if (!(st.panel.contains(e.target) && dlgCanScroll(st.panel))) e.preventDefault();
      return;
    default:
      return;
  }
  e.preventDefault();
  e.stopPropagation();
}

// The case layer is aria-modal: Tab and Shift+Tab cycle through its controls.
function dlgTrapTab(e) {
  const st = dlgState;
  const items = dlgFocusables(st.caseEl);
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  const a = document.activeElement;
  const inside = st.caseEl.contains(a);
  if (e.shiftKey ? !inside || a === first : !inside || a === last) {
    e.preventDefault();
    dlgFocus(e.shiftKey ? last : first);
  }
}

// ---------------------------------------------------------------------------
// Wheel / touchmove blocking while a case or the Index is open (Brief §10)
// ---------------------------------------------------------------------------

function dlgBlockScroll(e) {
  const st = dlgState;
  const t = e.target;
  if (t instanceof Node) {
    if (dlgIsCaseOpen() && st.panel.contains(t) && dlgCanScroll(st.panel)) return;
    if (dlgIsIndexOpen() && st.list.contains(t) && dlgCanScroll(st.list)) return;
  }
  if (e.cancelable) e.preventDefault();
}

// Listeners exist only while something is open, so normal scrolling stays passive.
function dlgSyncBlock() {
  const st = dlgState;
  const want = dlgIsCaseOpen() || dlgIsIndexOpen();
  if (want === st.blocking) return;
  st.blocking = want;
  const opts = { passive: false };
  if (want) {
    window.addEventListener("wheel", dlgBlockScroll, opts);
    window.addEventListener("touchmove", dlgBlockScroll, opts);
  } else {
    window.removeEventListener("wheel", dlgBlockScroll, opts);
    window.removeEventListener("touchmove", dlgBlockScroll, opts);
  }
}
