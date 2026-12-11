// main.js — wiring and boot: persisted theme, reduced motion, 14 card canvases, WebGL2
// detection → real Scene (scene.js) or a stub Scene + the Brief §14 fallback row, then one shared
// ctx handed to uiInit (ui.js) and dlgInit (dialogs.js).
// Part rules: top-level declarations only, every name prefixed "mn". The only top-level work is
// the final mnBoot() call.

const mnThemeKey = "rw-theme";
const mnThemeColors = Object.freeze({ dark: "#0d0809", light: "#f5f3f2" });
const mnLast = 13; // last campaign index

// Persisted theme ("dark" | "light"), or null. Storage errors are swallowed (Requirement 3.5).
function mnReadTheme() {
  try {
    const v = window.localStorage.getItem(mnThemeKey);
    return v === "light" || v === "dark" ? v : null;
  } catch (e) {
    return null;
  }
}

// three.js r170 renders through WebGL2 only. The probe uses a throwaway canvas so the stage
// canvas keeps the context attributes scene.js asks for, and a failed probe logs nothing
// (three's own context failure writes a console error before throwing).
function mnHasWebGL2() {
  try {
    if (typeof WebGL2RenderingContext === "undefined") return false;
    const probe = document.createElement("canvas");
    return !!probe.getContext("webgl2");
  } catch (e) {
    return false;
  }
}

// Same API as scnCreate's Scene (design.md "Stub scene"). setTarget stores the position and
// emits onFrame / onFrontChange right away (no easing: nothing animates in the fallback);
// open / switchTo / close resolve immediately; onHover never fires.
function mnStubScene(opts) {
  const o = opts || {};
  const subs = { hover: new Set(), front: new Set(), frame: new Set() };
  const add = (set, cb) => {
    if (typeof cb !== "function") return () => {};
    set.add(cb);
    return () => {
      set.delete(cb);
    };
  };
  add(subs.hover, o.onHover);
  add(subs.front, o.onFrontChange);
  add(subs.frame, o.onFrame);
  let p = 0;
  let front = -1;
  let disposed = false;

  const emit = () => {
    if (disposed) return;
    const f = dataFrontIndex(p);
    const info = { disp: p, front: f, barFill: Math.min(1, Math.max(0, p / mnLast)) };
    subs.frame.forEach((cb) => cb(info));
    if (f !== front) {
      front = f;
      subs.front.forEach((cb) => cb(f));
    }
  };

  // No WebGL card flies into the case slot here, so the opened card's own canvas art is shown
  // in it instead (CSS sizes it like the §7.5 slot maths and fades it with the case layer).
  const showInSlot = (i) => {
    const k = o.cards && o.cards[i];
    if (o.slot && k && k.canvas && o.slot.firstChild !== k.canvas) o.slot.replaceChildren(k.canvas);
  };

  const api = {
    setTarget(v) {
      const n = Number(v);
      if (!Number.isFinite(n)) return;
      p = Math.min(mnLast, Math.max(0, n));
      emit();
    },
    getDisp() {
      return p;
    },
    setTheme() {},
    setReducedMotion() {},
    setPointer() {},
    open(i) {
      const n = Number(i);
      if (Number.isFinite(n)) {
        api.setTarget(Math.round(n));
        showInSlot(Math.round(p));
      }
      return Promise.resolve();
    },
    switchTo(i) {
      return api.open(i);
    },
    close() {
      return Promise.resolve();
    },
    onHover(cb) {
      return add(subs.hover, cb);
    },
    onFrontChange(cb) {
      return add(subs.front, cb);
    },
    onFrame(cb) {
      return add(subs.frame, cb);
    },
    resize() {},
    dispose() {
      disposed = true;
      subs.hover.clear();
      subs.front.clear();
      subs.frame.clear();
    },
    isStub: true,
  };
  return api;
}

// Brief §14: a horizontal scrolling row of the 14 card photos as buttons that open the cases.
function mnBuildFallback(el, campaigns, ctx) {
  if (!el) return;
  const items = campaigns.map((c, i) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.style.setProperty("--c", c.color);
    const img = document.createElement("img");
    img.src = c.photo;
    img.alt = c.brand;
    img.decoding = "async";
    img.loading = i < 4 ? "eager" : "lazy";
    img.width = 420;
    img.height = 280;
    btn.append(img);
    btn.addEventListener("click", () => {
      if (typeof ctx.openCase === "function") ctx.openCase(i);
    });
    return btn;
  });
  el.replaceChildren(...items);
  el.hidden = false;
}

function mnBoot() {
  const root = document.getElementById("vx");
  const canvas = document.getElementById("gl");
  const themeMeta = document.getElementById("themeColor");
  const slot = document.getElementById("caseSlot");
  const campaigns = dataCampaigns;

  // Theme first, so the stage, the light and the interface start in the remembered palette.
  const theme = mnReadTheme() || (root && root.getAttribute("data-theme") === "light" ? "light" : "dark");
  if (root) root.setAttribute("data-theme", theme);
  if (themeMeta) themeMeta.setAttribute("content", mnThemeColors[theme]);

  const rmQuery = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  const reducedMotion = !!(rmQuery && rmQuery.matches);

  // 14 card canvases. artCreateCard waits for artFontsReady() and the photo before drawing the
  // final art; scene.js re-uploads each texture when its `ready` resolves.
  const cards = campaigns.map((c) => artCreateCard(c));

  const getSlotRect = () => (slot ? slot.getBoundingClientRect() : new DOMRect(0, 0, 0, 0));

  let scene = null;
  if (canvas && typeof scnCreate === "function" && mnHasWebGL2()) {
    try {
      scene = scnCreate(canvas, { campaigns, cards, reducedMotion, theme, getSlotRect });
    } catch (e) {
      scene = null;
    }
  }
  const stub = !scene;
  if (stub) scene = mnStubScene({ slot, cards });
  if (root) root.classList.toggle("is-stub", stub);

  const ctx = { scene, campaigns, reducedMotion, theme };

  if (rmQuery) {
    const onRm = (e) => {
      ctx.reducedMotion = !!e.matches;
      scene.setReducedMotion(ctx.reducedMotion);
    };
    if (typeof rmQuery.addEventListener === "function") rmQuery.addEventListener("change", onRm);
    else if (typeof rmQuery.addListener === "function") rmQuery.addListener(onRm);
  }

  const ui = uiInit(ctx);
  dlgInit(ctx);
  ctx.ui = ui;
  if (typeof ctx.setIndexCurrent === "function") ctx.setIndexCurrent(dataFrontIndex(scene.getDisp()));

  if (stub) mnBuildFallback(document.getElementById("fallback"), campaigns, ctx);

  // Read-only status for tools/verify.mjs (no controls, no references to internals).
  const status = { stub, fonts: false, cards: cards.map((k) => ({ brand: k.campaign.brand, ready: false, photo: false })) };
  artFontsReady().then(() => {
    status.fonts = true;
  });
  cards.forEach((k, i) => {
    k.ready.then(() => {
      status.cards[i].ready = true;
      status.cards[i].photo = !!k.photoLoaded;
    });
  });
  try {
    Object.defineProperty(window, "__rw", {
      configurable: true,
      value: Object.freeze({
        status: () => JSON.parse(JSON.stringify(status)),
        cardRect: (i) => (typeof scene.debugCardRect === "function" ? scene.debugCardRect(i) : null),
        disp: () => scene.getDisp(),
      }),
    });
  } catch (e) {
    // a page that already defines __rw keeps its own
  }
}

mnBoot();
