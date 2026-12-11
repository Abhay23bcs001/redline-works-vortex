// ui.js — DOM controllers: scroll → scene target (Brief §3), caption counter / meta / title stacks
// and hint (§5), progress meter ticks + bar (§6), follow pill + pointer → scene (§10), drag-to-scroll
// with click cancel, 170 ms snap, one-card wheel stepping and stage keyboard (§10, §15), theme
// toggle with localStorage "rw-theme" and meta theme-color (§2, §4 item 1).
// Part rules: top-level declarations only, every name prefixed "ui". No work runs at top level.
//
// Contract (design.md "Shared globals"; main.js passes the same ctx to uiInit and dlgInit):
//   uiInit(ctx) reads ctx.scene (Scene API), ctx.campaigns (default dataCampaigns), ctx.els
//   (optional id → element map; falls back to document.getElementById), ctx.reducedMotion
//   (boolean or function; default: the media query) and ctx.theme (optional initial theme).
//   It defines on ctx (unless already a function):
//     goTo(i, {smooth})  scroll to campaign i: top = mainTop + i / 13 × (mainHeight − pinHeight)
//   and sets ctx.theme to the applied theme name.
//   It reads lazily at call time (all optional): ctx.openCase(i), ctx.isCaseOpen(),
//   ctx.isIndexOpen() (DOM fallback: #case / #index without [inert] = open), ctx.setIndexCurrent(i).
//   It registers scene.onFrame (bar + front), scene.onFrontChange (caption/meter/Index row) and,
//   unless scene.isStub, scene.onHover (follow pill, stage cursor, click-to-open).
//   It returns { setFront, setBar, setHover, onScrollTarget, getTarget, getFront, goTo,
//   setTheme, getTheme, update }.

const uiLast = 13; // last campaign index (14 campaigns)
const uiThemeKey = "rw-theme";
const uiThemeColors = Object.freeze({ dark: "#0d0809", light: "#f5f3f2" });
const uiSnapMs = 170; // Brief §10 snap delay
const uiStepMemoryMs = 900; // keyboard/wheel steps chain from the last requested card for this long

function uiClamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// Persisted theme, or null. Storage errors (private mode, blocked storage) are swallowed.
function uiReadStoredTheme() {
  try {
    const v = window.localStorage.getItem(uiThemeKey);
    return v === "light" || v === "dark" ? v : null;
  } catch (e) {
    return null;
  }
}

function uiStoreTheme(name) {
  try {
    window.localStorage.setItem(uiThemeKey, name);
  } catch (e) {
    // storage unavailable: the theme still applies for this session
  }
}

function uiInit(ctx) {
  const c = ctx || {};
  const els = c.els && typeof c.els === "object" ? c.els : {};
  const byId = (id) => (els[id] instanceof Element ? els[id] : document.getElementById(id));
  const campaigns = Array.isArray(c.campaigns) && c.campaigns.length ? c.campaigns : dataCampaigns;

  const root = byId("vx");
  const pin = (els.pin instanceof Element && els.pin) || (root && root.querySelector(".vx-pin"));
  const stage = byId("stage");
  const strip = byId("counterStrip");
  const metaStack = byId("metaStack");
  const titleStack = byId("titleStack");
  const hint = byId("hint");
  const ticksEl = byId("ticks");
  const barFill = byId("barFill");
  const pill = byId("pill");
  const pillDot = byId("pillDot");
  const pillName = byId("pillName");
  const themeBtn = byId("themeBtn");
  const themeMeta = byId("themeColor");
  const caseEl = byId("case");
  const indexEl = byId("index");
  const indexList = byId("indexList");

  const hoverNone = window.matchMedia ? window.matchMedia("(hover: none)") : null;
  const rmQuery = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;

  // ---- lazy ctx / scene access ------------------------------------------------------------
  const call = (name, ...args) => {
    const s = c.scene;
    return s && typeof s[name] === "function" ? s[name](...args) : undefined;
  };
  const flag = (v, el) => {
    if (typeof v === "function") return !!v();
    if (typeof v === "boolean") return v;
    return !!el && !el.hasAttribute("inert");
  };
  const caseOpen = () => flag(c.isCaseOpen, caseEl);
  const indexOpen = () => flag(c.isIndexOpen, indexEl);
  const reduced = () => {
    const rm = c.reducedMotion;
    if (typeof rm === "function") return !!rm();
    if (typeof rm === "boolean") return rm;
    return !!(rmQuery && rmQuery.matches);
  };
  const openCase = (i) => {
    if (typeof c.openCase === "function" && !caseOpen()) c.openCase(uiClamp(i, 0, uiLast));
    updatePill();
  };
  const frontNow = () => {
    const d = call("getDisp");
    return typeof d === "number" && Number.isFinite(d) ? dataFrontIndex(d) : front;
  };

  // ---- state ------------------------------------------------------------------------------
  let front = 0;
  let frontSet = false;
  let lastFill = "";
  let target = 0;
  let hintGone = false;
  let hovered = null;
  let overStage = false;
  let lastType = "";
  let stepIdx = null; // last card requested by goTo (keyboard/wheel/tick/snap/dialogs)
  let stepAt = -1e9;
  let snapTimer = 0;
  let touching = false;
  let press = null; // mouse press on the stage: { id, x, y, lx, ly, dragged }
  let suppressClick = false;
  const targetListeners = new Set();

  // ---- scroll geometry (Brief §3) -----------------------------------------------------------
  const metrics = () => {
    if (!root) return { r: { top: 0, height: 0 }, run: 0 };
    const r = root.getBoundingClientRect();
    const pinH = pin ? pin.getBoundingClientRect().height : window.innerHeight;
    return { r, run: r.height - pinH };
  };
  const progress = () => {
    const { r, run } = metrics();
    return run > 0 ? uiClamp(-r.top / run, 0, 1) * uiLast : 0;
  };
  const pinned = () => {
    const { r, run } = metrics();
    return -r.top >= -1 && -r.top <= Math.max(0, run) + 1;
  };

  function goTo(index, opts) {
    const n = Math.round(Number(index));
    const i = uiClamp(Number.isFinite(n) ? n : 0, 0, uiLast);
    const smooth = (typeof opts === "boolean" ? opts : !!(opts && opts.smooth)) && !reduced();
    const { r, run } = metrics();
    const top = r.top + window.scrollY + (i / uiLast) * Math.max(0, run);
    stepIdx = i;
    stepAt = performance.now();
    window.scrollTo({ top, left: window.scrollX, behavior: smooth ? "smooth" : "instant" });
    if (!smooth) update(); // instant scroll: hand the scene its new target in the same frame
  }

  // Next card in direction dir: chains from the last requested card while a step is still
  // settling, otherwise steps from the scroll position (a card that is ~reached counts as reached).
  const stepTarget = (dir, now) => {
    if (stepIdx !== null && now - stepAt < uiStepMemoryMs) return stepIdx + dir;
    const p = progress();
    return dir > 0 ? Math.floor(p + 0.02) + 1 : Math.ceil(p - 0.02) - 1;
  };

  function update() {
    if (!root) return target;
    const p = progress();
    target = p;
    call("setTarget", p);
    if (!hintGone && p > 0.05) {
      hintGone = true;
      if (hint) hint.classList.add("is-gone");
    }
    targetListeners.forEach((fn) => fn(p));
    return p;
  }

  const trySnap = () => {
    snapTimer = 0;
    if (press || touching || caseOpen() || indexOpen() || !pinned()) return;
    const p = progress();
    const n = Math.round(p);
    if (Math.abs(p - n) > 0.01) goTo(n, { smooth: true });
  };
  const armSnap = () => {
    if (snapTimer) clearTimeout(snapTimer);
    snapTimer = setTimeout(trySnap, uiSnapMs);
  };

  // ---- caption + meter (Brief §5, §6) ------------------------------------------------------
  const mk = (tag, cls, text) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  };
  const stripItems = [];
  const metaItems = [];
  const titleItems = [];
  const tickItems = [];
  campaigns.forEach((cp, i) => {
    const no = cp.no || String(i + 1).padStart(2, "0");
    stripItems.push(mk("span", "", no));
    metaItems.push(mk("p", "vx-meta-line", cp.meta || [cp.role, cp.channels, cp.year].join(" · ")));
    const title = mk("h2", "vx-title");
    const dot = mk("span", "vx-dot");
    dot.style.setProperty("--c", cp.color);
    dot.setAttribute("aria-hidden", "true");
    title.append(dot, mk("span", "vx-title-text", cp.brand));
    titleItems.push(title);
    const tick = mk("button", "vx-tick");
    tick.type = "button";
    tick.dataset.name = cp.brand;
    tick.setAttribute("aria-label", cp.brand);
    tick.style.setProperty("--c", cp.color);
    tick.addEventListener("click", () => goTo(i, { smooth: true }));
    tickItems.push(tick);
  });
  if (strip) strip.replaceChildren(...stripItems);
  if (metaStack) metaStack.replaceChildren(...metaItems);
  if (titleStack) titleStack.replaceChildren(...titleItems);
  if (ticksEl) ticksEl.replaceChildren(...tickItems);

  const mark = (items, i) => {
    items.forEach((el, k) => {
      el.classList.toggle("is-current", k === i);
      el.classList.toggle("is-past", k < i);
      if (k === i) el.removeAttribute("aria-hidden");
      else el.setAttribute("aria-hidden", "true");
    });
  };

  function setFront(value) {
    const n = Math.round(Number(value));
    const i = uiClamp(Number.isFinite(n) ? n : 0, 0, uiLast);
    if (frontSet && i === front) return;
    front = i;
    frontSet = true;
    if (strip) strip.style.setProperty("--idx", String(i));
    mark(stripItems, i);
    mark(metaItems, i);
    mark(titleItems, i);
    tickItems.forEach((t, k) => {
      t.classList.toggle("is-current", k === i);
      if (k === i) t.setAttribute("aria-current", "true");
      else t.removeAttribute("aria-current");
    });
    if (typeof c.setIndexCurrent === "function") {
      c.setIndexCurrent(i);
    } else if (indexList) {
      indexList.querySelectorAll("button").forEach((row, k) => {
        const at = row.dataset.index !== undefined ? Number(row.dataset.index) : k;
        row.classList.toggle("is-current", at === i);
        if (at === i) row.setAttribute("aria-current", "true");
        else row.removeAttribute("aria-current");
      });
    }
  }

  // Accepts the onFrame payload {disp, front, barFill} or a bare displayed position.
  function setBar(info) {
    const d = typeof info === "number" ? info : info && typeof info.disp === "number" ? info.disp : null;
    let f = d !== null ? d / uiLast : info && typeof info.barFill === "number" ? info.barFill : null;
    if (f === null || !Number.isFinite(f)) return;
    f = uiClamp(f, 0, 1);
    const s = f.toFixed(4);
    if (s !== lastFill && barFill) {
      lastFill = s;
      barFill.style.setProperty("--fill", s);
    }
    if (info && typeof info.front === "number") setFront(info.front);
    else if (d !== null) setFront(dataFrontIndex(d));
  }

  // ---- follow pill + stage cursor (Brief §10) ----------------------------------------------
  let px = 0;
  let py = 0;
  let tx = 0;
  let ty = 0;
  let havePos = false;
  let pillRaf = 0;

  function updatePill() {
    const on = hovered !== null && overStage && !caseOpen();
    if (stage) stage.classList.toggle("is-hover", on);
    const touchOnly = !!(hoverNone && hoverNone.matches);
    const show = on && !touchOnly && lastType === "mouse";
    if (pill && pill.classList.contains("is-on") !== show) {
      pill.classList.toggle("is-on", show);
      if (show) kickPill();
    }
  }

  const pillTick = () => {
    pillRaf = 0;
    if (!pill) return;
    px += (tx - px) * 0.22;
    py += (ty - py) * 0.22;
    if (Math.abs(tx - px) < 0.1 && Math.abs(ty - py) < 0.1) {
      px = tx;
      py = ty;
    }
    pill.style.setProperty("--px", px.toFixed(2) + "px");
    pill.style.setProperty("--py", py.toFixed(2) + "px");
    updatePill(); // also hides the pill within a frame when a case opens (may re-kick the loop)
    if (!pillRaf && (px !== tx || py !== ty || pill.classList.contains("is-on"))) {
      pillRaf = requestAnimationFrame(pillTick);
    }
  };
  function kickPill() {
    if (!pillRaf && pill) pillRaf = requestAnimationFrame(pillTick);
  }

  function setHover(index) {
    const i = typeof index === "number" && index >= 0 && index <= uiLast ? Math.round(index) : null;
    hovered = i;
    if (i !== null && campaigns[i]) {
      if (pillDot) pillDot.style.setProperty("--c", campaigns[i].color);
      if (pillName) pillName.textContent = campaigns[i].brand;
    }
    updatePill();
  }

  if (pin) {
    pin.addEventListener("pointermove", (e) => {
      lastType = e.pointerType || "mouse";
      overStage = !!stage && stage.contains(e.target);
      if (lastType !== "touch") {
        const r = pin.getBoundingClientRect();
        const x = r.width ? ((e.clientX - r.left) / r.width) * 2 - 1 : 0;
        const y = r.height ? 1 - ((e.clientY - r.top) / r.height) * 2 : 0;
        call("setPointer", uiClamp(x, -1, 1), uiClamp(y, -1, 1));
        tx = e.clientX;
        ty = e.clientY;
        if (!havePos) {
          px = tx;
          py = ty;
          havePos = true;
        }
        kickPill();
      }
      updatePill();
    });
    pin.addEventListener("pointerleave", () => {
      overStage = false;
      call("setPointer", 0, 0);
      updatePill();
    });
  }

  // ---- drag-to-scroll, click-to-open (Brief §10, §7.5) -------------------------------------
  const endPress = (e) => {
    if (!press || e.pointerId !== press.id) return;
    if (press.dragged) suppressClick = true;
    press = null;
    if (stage) stage.classList.remove("is-grabbing");
    armSnap();
  };
  if (stage) {
    stage.addEventListener("pointerdown", (e) => {
      lastType = e.pointerType || "mouse";
      suppressClick = false;
      if (lastType !== "mouse" || e.button !== 0) return;
      press = { id: e.pointerId, x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, dragged: false };
      stage.classList.add("is-grabbing");
      try {
        stage.setPointerCapture(e.pointerId);
      } catch (err) {
        // capture is best effort; moves inside the stage still drag
      }
    });
    stage.addEventListener("pointermove", (e) => {
      if (!press || e.pointerId !== press.id) return;
      const dx = e.clientX - press.lx;
      const dy = e.clientY - press.ly;
      press.lx = e.clientX;
      press.ly = e.clientY;
      if (!press.dragged && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 5) {
        press.dragged = true;
        stepIdx = null;
      }
      if (press.dragged && (dx || dy)) {
        window.scrollBy({ top: -(dy * 2.2 + dx * 1.4), left: 0, behavior: "instant" });
      }
    });
    stage.addEventListener("pointerup", endPress);
    stage.addEventListener("pointercancel", endPress);
    stage.addEventListener("lostpointercapture", endPress);

    stage.addEventListener("click", (e) => {
      if (suppressClick) {
        suppressClick = false;
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      if (caseOpen() || indexOpen()) return;
      const type = e.pointerType || lastType;
      if (type === "mouse") {
        if (hovered !== null) openCase(hovered);
      } else if (type === "pen") {
        openCase(hovered !== null ? hovered : frontNow());
      } else {
        // touch: no hover raycast on touch devices (Brief §7.4), so a tap opens the front card
        openCase(frontNow());
      }
    });

    // ---- keyboard on the stage (Brief §10) ---------------------------------------------------
    stage.addEventListener("keydown", (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.target !== stage) return;
      if (caseOpen()) return; // dialogs.js maps the arrows to previous/next case
      const now = performance.now();
      let to = null;
      switch (e.key) {
        case "ArrowDown":
        case "ArrowRight":
        case "PageDown":
          to = stepTarget(1, now);
          break;
        case "ArrowUp":
        case "ArrowLeft":
        case "PageUp":
          to = stepTarget(-1, now);
          break;
        case "Home":
          to = 0;
          break;
        case "End":
          to = uiLast;
          break;
        case "Enter":
        case " ":
        case "Spacebar":
          e.preventDefault();
          if (!e.repeat) openCase(frontNow());
          return;
        default:
          return;
      }
      e.preventDefault();
      goTo(uiClamp(to, 0, uiLast), { smooth: true });
    });
  }

  // ---- wheel: exactly one card per notch while the hero is pinned (Brief §10, §15) ---------
  let wAcc = 0;
  let wLast = -1e9;
  let wStepAt = -1e9;
  let wDir = 0;
  let wLocked = false;
  const onWheel = (e) => {
    if (e.ctrlKey || e.defaultPrevented) return; // pinch-zoom / already handled
    if (caseOpen() || indexOpen()) return; // dialogs.js blocks the wheel then
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || !e.deltaY) return; // horizontal: native
    let d = e.deltaY;
    if (e.deltaMode === 1) d *= 16;
    else if (e.deltaMode === 2) d *= window.innerHeight;
    if (!pinned()) return;
    const now = performance.now();
    const gap = now - wLast;
    wLast = now;
    const dir = d > 0 ? 1 : -1;
    const next = stepTarget(dir, now);
    if (next < 0 || next > uiLast) {
      wAcc = 0; // past the first/last card: let the page scroll natively
      return;
    }
    e.preventDefault();
    if (wLocked) {
      const since = now - wStepAt;
      // A new notch (pause in the stream, a large discrete delta, or a reversal) unlocks;
      // a continuous trackpad/inertia stream stays locked to one card for up to 800 ms.
      const fresh = gap >= 160 || (Math.abs(d) >= 50 && gap >= 90) || dir !== wDir;
      if ((fresh && since >= 90) || since >= 800) wLocked = false;
      else return;
    }
    if (gap >= 160 || (wAcc !== 0 && (wAcc > 0) !== (d > 0))) wAcc = 0;
    wAcc += d;
    if (Math.abs(wAcc) >= 24) {
      wAcc = 0;
      wLocked = true;
      wStepAt = now;
      wDir = dir;
      goTo(next, { smooth: true });
    }
  };
  if (pin) pin.addEventListener("wheel", onWheel, { passive: false });

  // ---- scroll / resize / touch -------------------------------------------------------------
  window.addEventListener(
    "scroll",
    () => {
      update();
      armSnap();
    },
    { passive: true },
  );
  window.addEventListener("resize", () => {
    update();
    armSnap();
  });
  window.addEventListener(
    "touchstart",
    () => {
      touching = true;
      stepIdx = null;
    },
    { passive: true },
  );
  const touchEnd = () => {
    touching = false;
    armSnap();
  };
  window.addEventListener("touchend", touchEnd, { passive: true });
  window.addEventListener("touchcancel", touchEnd, { passive: true });

  // ---- theme (Brief §2, §4 item 1) ---------------------------------------------------------
  const getTheme = () => (root && root.getAttribute("data-theme") === "light" ? "light" : "dark");
  function setTheme(name, persist) {
    const t = name === "light" ? "light" : "dark";
    if (root) root.setAttribute("data-theme", t);
    if (themeMeta) themeMeta.setAttribute("content", uiThemeColors[t]);
    if (persist !== false) uiStoreTheme(t);
    c.theme = t;
    call("setTheme", t);
    return t;
  }
  if (themeBtn) themeBtn.addEventListener("click", () => setTheme(getTheme() === "light" ? "dark" : "light", true));
  const initialTheme = c.theme === "light" || c.theme === "dark" ? c.theme : uiReadStoredTheme() || getTheme();
  setTheme(initialTheme, false);

  // ---- scene wiring ------------------------------------------------------------------------
  const sc = c.scene;
  if (sc) {
    if (typeof sc.onFrame === "function") sc.onFrame(setBar);
    if (typeof sc.onFrontChange === "function") sc.onFrontChange(setFront);
    if (!sc.isStub && typeof sc.onHover === "function") sc.onHover(setHover);
  }

  const onScrollTarget = (fn) => {
    if (typeof fn !== "function") return () => {};
    targetListeners.add(fn);
    return () => targetListeners.delete(fn);
  };

  if (typeof c.goTo !== "function") c.goTo = goTo;

  // initial state: caption/meter at the displayed position, scene target from the scroll
  const d0 = call("getDisp");
  setFront(typeof d0 === "number" && Number.isFinite(d0) ? dataFrontIndex(d0) : 0);
  setBar(typeof d0 === "number" && Number.isFinite(d0) ? d0 : 0);
  updatePill();
  update();

  return {
    setFront,
    setBar,
    setHover,
    onScrollTarget,
    getTarget: () => target,
    getFront: () => front,
    goTo,
    setTheme,
    getTheme,
    update,
  };
}
