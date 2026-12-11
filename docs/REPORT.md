# Redline Works vortex hero: build report

Spec: `.kiro/specs/redline-works-vortex-hero/` (`brief.md` holds the values, `design.md` the Part layout). Evidence in this folder comes from the last runs of `tools/verify.mjs`: `--video` at 2026-12-11T10:57:15Z, and `--smoke` at 11:07:11Z and `--full` at 11:10:05Z after the final-checkpoint fix to the stat parser (timestamps as recorded in the JSON files). Every recorded check passed. The clip predates that fix; the case it opens (Kerbline) has no unit token in its stats, so its content is unchanged.

## 1. What was built

- A standalone, single-file hero page, [`../index.html`](../index.html) (about 165 KB). It is generated: [`../build.mjs`](../build.mjs) concatenates the Parts in [`../src/`](../src/) as `head.html`, `styles.css` (in a `<style>`), `body.html`, one `<script type="module">` that starts with `import * as THREE from "three";` followed by `data.js`, `cardArt.js`, `motion.js`, `scene.js`, `dialogs.js`, `ui.js`, `main.js`, then `tail.html`. The build is idempotent and rejects any `import`/`export` inside a Part.
- three.js r170 is loaded from unpkg (`https://unpkg.com/three@0.170.0/build/three.module.min.js`) through an import map. No other libraries, no `package.json`, nothing installed.
- The Anybody variable font (latin subset) is self-hosted as [`../fonts/anybody-latin.woff2`](../fonts/anybody-latin.woff2) and declared as "Anybody Variable". It is the only local runtime asset.
- 14 campaign cards from brief §9 are drawn into 1024 × 640 canvases (brief §8) using photos loaded through the Higgsfield image proxy (`images.higgs.ai`).
- Nothing under `NexusRAG/` was changed. `tools/verify.mjs` only imports `playwright-core` from `NexusRAG/frontend/node_modules` by absolute path, read-only.

## 2. How to build, serve and verify

Run everything from `redline-works/`. It needs Node.js 18+ and Python 3.

| Step | Command |
|---|---|
| Build `index.html` | `node build.mjs` |
| Check the Parts | `node tools/check-parts.mjs` |
| Serve | `python -m http.server 4173`, then open http://localhost:4173 |
| Browser smoke check (server running) | `node tools/verify.mjs --smoke` |
| Full verification (server running) | `node tools/verify.mjs --full` |
| Record the demo clip (server running) | `node tools/verify.mjs --video` |

Serve over HTTP; module scripts and fonts do not load from `file://`. Each `verify.mjs` mode writes its result to `verify-smoke.json`, `verify-full.json` or `verify-video.json`, plus screenshots or the clip, in this folder. `--full` also writes [`full-tilt-measurements.json`](full-tilt-measurements.json).

## 3. Brief §15 acceptance checklist

Check names below are quoted from [`verify-full.json`](verify-full.json) without their `[viewport theme]` prefix. "All six runs" means 1440×900, 768×1024 and 390×844, each in dark and light.

**1. On load the spiral flies out of the light into place in about 1 s; the top bar fades up first, the caption at .35 s, the meter at .45 s.** PASS
- Source: the spiral starts at displayed position −5.5 and eases to 0 at rate 6 (`scnmIntroDisp`, `scnmDispRate` in [`../src/motion.js`](../src/motion.js)). [`../src/styles.css`](../src/styles.css) plays `vx-in` on the top bar children (.9 s; tagline .08 s, nav .16 s), on the caption children at .35 s and `vx-in-meter` at .45 s.
- Seen in the first seconds of [`vortex-demo.webm`](vortex-demo.webm).
- No check times these animations. The reduced-motion run confirms the intro is skipped there: "intro skipped: counter "01" and disp ≈ 0 from the first frame" (disp 0 at load and at +150 ms).

**2. One wheel notch moves exactly one card forward and settles on it; the counter rolls, the title and meta line slide up, the progress bar fills, the hint is gone.** PASS
- "one wheel notch → "02" "Long Exposure", bar filled, hint gone" passed in all six runs: counter 02, bar fill 0.0769 (= 1/13), hint gone, displayed position 1.000 (0.999 at 390).
- Reduced motion: "wheel notch settles on "02" quickly".
- The video session steps four notches to "05" ("session: 4 notches → "05", case opened, theme switched" in [`verify-video.json`](verify-video.json)).

**3. The front card is on the left; the next cards arc over the top and down the right side into the light; nothing covers the big title.** PASS
- "idle big title not covered by a visible card (projected bounds)" and "after wheel big title not covered by a visible card (projected bounds)" passed in all six runs. They compare the title box with every visible card's projected screen bounds (from `scene.debugCardRect`).
- Spiral shape: [`full-1440-dark-idle.png`](full-1440-dark-idle.png), [`full-768-dark-idle.png`](full-768-dark-idle.png) (tall rig), [`full-390-dark-idle.png`](full-390-dark-idle.png), and the light versions.

**4. Hovering a card lifts it toward you with a glint and shows the "Brand · View" pill; the system cursor stays visible.** PASS
- "hover: pill on with "Long Exposure", cursor visible" passed at 1440 and 768 in both themes (cursor `pointer/auto/auto`). Hover is desktop-mouse only (brief §7.4), so the 390 runs skip this check.
- The lift and glint follow brief §7.4 in `scnmHover` ([`../src/motion.js`](../src/motion.js): rate 9, glint starts at −.4 and grows 2.2/s). The lift and glint are not measured; they are visible in [`vortex-demo.webm`](vortex-demo.webm).

**5. Clicking a card flies it, flattening and rolling slightly, into the left panel; the case text rises in one line after another and the stats count up; the close button springs in; closing sends the card back.** PASS
- "click opens case "Long Exposure" (layer not inert)" passed in all six runs.
- "stats reached final text" passed in all six runs: value `9M` with label `film views`, value `30 s` with label `per exposure`. After ArrowRight, Flagfall shows `18k` `new members`, `+27%` `renewals`.
- "close button visible" passed in all six runs (opacity 1, 42 × 42 px).
- "case panel text clear of the close button" passed in all six runs.
- "opened card stays in the viewport and clear of the panel text at pointer (±1,0),(0,0),(0,±1)" passed in the dark run of each viewport. Raw bounds are in [`full-tilt-measurements.json`](full-tilt-measurements.json).
- "ArrowRight switches to "Flagfall"" and "Escape closes the case" passed in all six runs.
- Reduced motion: "Enter opens the case; card cross-fades exactly into the slot" (card 864.8 px wide = slot F).
- Screenshots: [`full-1440-dark-case-open.png`](full-1440-dark-case-open.png), [`full-1440-light-case-open.png`](full-1440-light-case-open.png), [`full-768-dark-case-open.png`](full-768-dark-case-open.png), [`full-768-light-case-open.png`](full-768-light-case-open.png), [`full-390-dark-case-open.png`](full-390-dark-case-open.png), [`full-390-light-case-open.png`](full-390-light-case-open.png), [`full-1440-reduced-motion-case-open.png`](full-1440-reduced-motion-case-open.png).
- The flatten and roll come from the brief §7.5 constants in [`../src/motion.js`](../src/motion.js) (arc .7, roll .22, tilt .1/.14, flatten from .12 to .85). They are visible in the clip. No check measures them, and none measures the panel stagger or the count-up curve.

**6. The theme button switches the stage, light and interface to the light palette and remembers it.** PASS
- "theme toggle → light" and "theme toggle → dark" passed in all six runs: `data-theme`, meta theme-color `#f5f3f2`/`#0d0809`, and localStorage `rw-theme` all updated.
- "theme persisted after reload" passed in all six runs.
- "light palette before main.js/three.js run" passed: the page is light before the module script runs (`booted=false`, html background `rgb(245, 243, 242)`). See [`full-1440-light-first-paint.png`](full-1440-light-first-paint.png).
- Light screenshots: [`full-1440-light-idle.png`](full-1440-light-idle.png), [`full-768-light-idle.png`](full-768-light-idle.png), [`full-390-light-idle.png`](full-390-light-idle.png).

**7. Index and Contact pop-ups open, stagger in and close each other; Escape closes everything.** PASS
- "Index opens with rows visible" passed in all six runs (14/14 rows in view).
- "Contact opens and closes the Index" passed in all six runs. The reverse direction (opening Index closes Contact) is in the source (`dlgOpenIndex` in [`../src/dialogs.js`](../src/dialogs.js)) but is not checked.
- "Escape closes everything" passed in all six runs (contact, index and case all closed).
- The row stagger is CSS (`i × 18 ms + 60 ms` in [`../src/styles.css`](../src/styles.css)) and is not timed by a check.
- Screenshots: [`full-1440-dark-index-open.png`](full-1440-dark-index-open.png), [`full-1440-light-index-open.png`](full-1440-light-index-open.png), [`full-768-dark-index-open.png`](full-768-dark-index-open.png), [`full-768-light-index-open.png`](full-768-light-index-open.png), [`full-390-dark-index-open.png`](full-390-dark-index-open.png), [`full-390-light-index-open.png`](full-390-light-index-open.png).

**8. 1440 × 900, 768 × 1024 and 390 × 844 all show every element without overlap or horizontal scroll.** PASS
- In all six runs, these checks passed: "no horizontal scroll", "no horizontal scroll (case open)", "expected elements visible" (wordmark, tagline, nav, caption, counter, meter, bar, title, plus ticks and hint above 760 px), and "no overlap among wordmark/tagline/nav/caption/meter".
- 1440 and 768: "desktop: vertical meter at the right edge". 390: "≤760: horizontal meter bar at the bottom, hint + ticks hidden".
- One info-level contact at 390 is listed under Limitations.

## 4. Results

| Run | 1440×900 | 768×1024 | 390×844 |
|---|---|---|---|
| Dark (WebGL) | 25/25 | 25/25 | 24/24 |
| Light (WebGL) | 24/24 | 24/24 | 23/23 |
| No-WebGL fallback | 11/11 | — | 11/11 |
| Reduced motion | 5/5 | — | — |
| First paint, light theme stored | 1/1 | — | — |

The counts differ by design. Each viewport's dark run adds the opened-card tilt check (+1), and the 390 runs skip the hover/pill check (−1).

| Mode | Result | File |
|---|---|---|
| `--full` | 173/173 | [`verify-full.json`](verify-full.json) |
| `--smoke` | 8/8: WebGL running (ANGLE, Intel UHD Graphics, D3D11), zero console problems, canvas non-blank (luma std 45.9, 2429 colour buckets), font loaded, 14/14 photos, counter "01", title "Night Apex", no horizontal scroll | [`verify-smoke.json`](verify-smoke.json), [`smoke-1440.png`](smoke-1440.png) |
| `--video` | 3/3 | [`verify-video.json`](verify-video.json), [`vortex-demo.webm`](vortex-demo.webm) |

Every WebGL, reduced-motion, fallback and video run includes "zero console errors/warnings/page errors", and all of them reported none.

Fallback screenshots: [`full-1440-fallback-idle.png`](full-1440-fallback-idle.png), [`full-1440-fallback-case-open.png`](full-1440-fallback-case-open.png), [`full-390-fallback-idle.png`](full-390-fallback-idle.png), [`full-390-fallback-case-open.png`](full-390-fallback-case-open.png).

## 5. Deviations and additions compared with the brief

- **Inline classic theme script.** A small non-module `<script>` at the top of `main` ([`../src/body.html`](../src/body.html), lines 15–24) reads `rw-theme` and sets `data-theme` and the meta theme-color before first paint. Without it, a stored light theme flashes dark while three.js downloads from unpkg. `main.js` re-applies the theme on boot. The built page still has exactly one module script, plus the import map and this classic script. Evidence: the first-paint check.
- **Meter hidden in fallback mode.** The meter tracks the spiral, which the fallback does not have, and it sat over the right end of the fallback row (`.vx.is-stub .vx-meter` in [`../src/styles.css`](../src/styles.css), line 1147). Evidence: "meter hidden in fallback mode" (`display=none`) at 1440 and 390.
- **Fallback case slot shows the card art.** Brief §11 makes the slot a measuring box for the WebGL card. Without WebGL the slot would be empty, so the fallback puts the card's canvas in it, sized like the §7.5 target (F = min(slot width, slot height × 1.6), centred). The fallback row hides while a case is open. Evidence: "case slot shows the card art, row steps aside" and "slot card clear of the panel text" at 1440 and 390.
- **Read-only debug hooks for verification.** `scene.debugCardRect(i)` returns a card's projected screen bounds ([`../src/scene.js`](../src/scene.js), line 1182). `window.__rw` exposes `status()`, `cardRect(i)` and `disp()` as a frozen, non-enumerable object ([`../src/main.js`](../src/main.js), lines 207–215). Neither changes page state.
- **Favicon `data:,` link** ([`../src/head.html`](../src/head.html), line 8). It prevents the browser's `/favicon.ico` request from returning 404, which would count as a console error.
- **Font preload link** ([`../src/head.html`](../src/head.html), line 16). It starts the woff2 download early. The brief does not mention it.
- **Fixed: unit token kept with the stat value.** The brief §9 stat `30 s per exposure` used to split at the first space into value "30" and label "s per exposure". `dataParseStat` ([`../src/data.js`](../src/data.js), lines 27–56) now joins a short unit token (`s`, `ms`, `h` or `km`, listed in `dataStatUnits`) that follows a bare number into the value, so the stat shows value "30 s" (count-up "0 s" to "30 s") and label "per exposure". A one-off script checked all 28 brief §9 stats: value + " " + label rebuilds each stat, the final count-up text equals the value, and the other 27 parse exactly as before. Evidence: "stats reached final text" in [`verify-full.json`](verify-full.json).

No brief value was changed to pass verification. The §7.5 pointer tilt (.1, .14) was kept because the opened card stays in the viewport and clear of the panel text at all five pointer positions on all three viewports.

## 6. Limitations

- **Needs internet at runtime.** three.js comes from unpkg and the photos come from the Higgsfield proxy. If unpkg is unreachable, the module script does not run at all; the WebGL fallback row is built by that script, so it does not cover this case. If only a photo fails, its card shows the campaign colour in place of the photo.
- **390×844 tilted-card contact with the tagline (info only).** With a case open at 390×844 and the pointer at (−1,0) or (1,0), the bounding box of the tilted card touches the tagline's text box by 1.6 px and 1.5 px ([`full-tilt-measurements.json`](full-tilt-measurements.json), `chromeHits`). Both are box-to-box measurements. The card stays inside the viewport and clear of the panel text, which is the pass criterion. At the centre pointer there is no contact.
- **Optional property tests not written.** Task 1.6 (`tools/assemble.test.mjs`, Properties 1–4) was skipped as optional, so `node --test tools/` has no test files to run.
- **Partial measurement.** Animation timing is not measured by any check: the load sequence, glint, flight flatten and roll, panel stagger and count-up curve. Evidence for those is the source constants and the clip.
- **One test setup.** All runs used Chromium (playwright-core from `NexusRAG/frontend/node_modules`) on one Windows machine with Intel UHD Graphics through ANGLE/D3D11. No Firefox, Safari or real touch devices were tested.
- **Nothing committed.** `redline-works/` is not inside a git repository, and no commits were made anywhere.
