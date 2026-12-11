// motion.js — Brief §7.3 motion state, §7.4 hover + glint, §7.5 shared-element flight, §14
// reduced motion. Plain top-level declarations only; every top-level name starts with "scnm".
// THREE is the module global; dataCampaigns / dataCount come from data.js. All exponential
// easing is x += (goal − x) × (1 − e^(−rate·dt)). No per-frame allocations: every temporary is
// preallocated below.
//
// ---------------------------------------------------------------------------------------------
// CONTRACT FOR scene.js (the shapes design.md leaves open)
// ---------------------------------------------------------------------------------------------
//
// STATE — create once with scnmCreateState(rm). scene.js owns the object.
//   Inputs (scene.js writes them; motion.js only reads):
//     target      number   scroll target p in 0..13            (scene.setTarget)
//     open        boolean  true while a case is open           (open/switchTo -> true, close -> false)
//     openIndex   int      open card index, -1 when none       (open/switchTo set it)
//     pointer     {x, y}   −1..1 over the pin, y up; (0, 0) on leave (scene.setPointer)
//   Outputs (scnmStep / scnmHover write them):
//     disp        number   displayed position; starts at −5.5 (0 under rm), eases to target
//     v           number   velocity Δdisp / dt of the last step
//     warp        number   0..1.3; always 0 under rm
//     spin        number   radians added to every card angle U; does not advance under rm
//     time        number   motion clock in s; does not advance under rm (stops ring drift)
//     travel      number   disp × .5 + time × .04 (background rings)
//     openAmount  number   0..1, rate 5 toward open ? 1 : 0
//     look        {x, y}   pointer eased at rate 3; (0, 0) under rm
//     camRotX     number   look.y × .035   -> camera.rotation.x
//     camRotY     number   −look.x × .05   -> camera.rotation.y
//     accent      THREE.Color  raw hex / 255 components, no colour management (the §7.1 output
//                 is linear sRGB, so hex values reach the shader as-is). Usable directly as a
//                 vec3 uniform value.
//     hover       number[14]  per-card hover 0..1 (rate 9)
//     glint       number[14]  per-card glint phase; the shader shows it only in [−.4, 1.6];
//                 parked at scnmGlintOff (2) when idle and always under rm
//     hovered     int         last effective hovered index (−1 none); used for glint restarts
//
// FLIGHT TARGET — scnmFlightTarget(camera, slotRect, rig, viewportH, out?) returns
//   { position: Vector3, quaternion: Quaternion, back: Vector3, F, D }
//   position    world point D in front of the camera under the slot centre
//   quaternion  camera world orientation (a card with this quaternion faces the camera)
//   back        unit world vector along the camera's +z (toward the viewer; the view axis)
//   F, D        slot width in CSS px and camera distance (Brief §7.5)
//   slotRect    {left, top, width, height} in CSS px RELATIVE TO THE CANVAS (subtract the
//               canvas's getBoundingClientRect left/top; identical to the raw DOMRect while the
//               pinned canvas sits at the viewport origin). viewportH = canvas CSS height.
//               The horizontal centre comes from camera.aspect × viewportH.
//   rig         accepted for the design.md signature; fov is read from camera.fov, which
//               scene.js sets from the rig. May be null.
//   out         optional object from scnmCreateTarget(); defaults to one shared object, which
//               is fine because every flight targets the same slot.
//   Call after camera.rotation/updateMatrixWorld for the frame (it calls updateMatrixWorld).
//
// FLIGHT POSE — scnmFlightPose(card, target, progress, pointer, roll, rm) -> card
//   card        the mesh (anything with position: Vector3, quaternion: Quaternion and
//               optionally scale: Vector3) ALREADY holding this frame's spiral pose (call it
//               after scnPlace). The pose is blended IN PLACE.
//   progress    eased openProgress 0..1 (see scnmFlightProgress)
//   pointer     {x, y}; pass state.look. Ignored under rm.
//   roll        ±1, picked once per flight: Math.random() < .5 ? −1 : 1
//   p <= 0      card untouched (spiral pose).   p >= 1  exactly target.position and
//               target.quaternion × tilt(pointer) (= target.quaternion for pointer (0, 0)),
//               scale 1.
//   rm          no travel: spiral pose while p < .5, exact target pose from p >= .5 (no tilt);
//               the caller multiplies the card alpha by scnmFlightFade(p, rm), which fades
//               out of the spiral (1 -> 0 over p 0..0.5) and into the slot (0 -> 1 over .5..1).
//   Helpers for the rest of §7.5: scnmFlatten(p) = 1 − smoothstep(.12, .85, p) (curvature
//   factor), scnmFlightOnTop(p) = p > .02 (disable depthTest/depthWrite, draw last).
//
// FLIGHT PROGRESS — per card keep { from, to, elapsed } and each frame:
//   elapsed += dt; p = scnmFlightProgress(from, to, elapsed, rm);
//   done when elapsed >= scnmFlightDuration(to > from, rm). Open 0 -> 1: .95 s ease-in-out-cubic;
//   close 1 -> 0: .85 s ease-out-quart; rm: .32 s linear cross-fade. To reverse mid-flight start
//   a new tween with from = current p. Returns `to` exactly once the duration has elapsed.
//
// PER-FRAME ORDER (scene.js loop):
//   1. scnmStep(state, dt, rm); camera.rotation.set(state.camRotX, state.camRotY, 0)
//   2. scnmHover(state, dt, hoveredIndexOrNull, rm)
//   3. if any flight is active: target = scnmFlightTarget(camera, slotRect, rig, canvasH)
//   4. per card: scnPlace(...) then, while its p > 0, scnmFlightPose(mesh, target, p, state.look,
//      roll, rm); alpha ×= scnmFlightFade(p, rm); curvature ×= scnmFlatten(p).
// ---------------------------------------------------------------------------------------------

// §7.3 motion
const scnmDispRate = 6;
const scnmDispRateRM = 40;
const scnmIntroDisp = -5.5;
const scnmWarpRate = 5;
const scnmWarpGain = 0.32;
const scnmWarpMax = 1.3;
const scnmSpinSpeed = 0.03;
const scnmSpinOpenSlow = 0.7;
const scnmTravelDisp = 0.5;
const scnmTravelTime = 0.04;
const scnmOpenRate = 5;
const scnmLookRate = 3;
const scnmLookRotX = 0.035;
const scnmLookRotY = 0.05;
const scnmAccentRate = 3;

// §7.4 hover + glint
const scnmHoverRate = 9;
const scnmGlintStart = -0.4;
const scnmGlintSpeed = 2.2;
const scnmGlintEnd = 1.6;
const scnmGlintOff = 2;

// §7.5 flight (+ §14 cross-fade)
const scnmOpenDur = 0.95;
const scnmCloseDur = 0.85;
const scnmFadeDur = 0.32;
const scnmCardW = 2.5;
const scnmCardAspect = 1.6;
const scnmMinSlotW = 40;
const scnmArc = 0.7;
const scnmRollAmp = 0.22;
const scnmTiltX = 0.1;
const scnmTiltY = 0.14;
const scnmFlattenFrom = 0.12;
const scnmFlattenTo = 0.85;
const scnmOnTopAt = 0.02;

// Preallocated temporaries.
const scnmTmpEuler = new THREE.Euler();
const scnmTmpQ = new THREE.Quaternion();
const scnmTmpRoll = new THREE.Quaternion();
const scnmOne = new THREE.Vector3(1, 1, 1);
let scnmPalette = null; // Float64Array(dataCount × 3) of raw hex / 255, built on first use

// ---------------------------------------------------------------------------------------------
// Small math helpers
// ---------------------------------------------------------------------------------------------

// Frame-rate independent blend factor 1 − e^(−rate·dt).
function scnmEase(rate, dt) {
  return 1 - Math.exp(-rate * dt);
}

function scnmClamp01(t) {
  if (!(t > 0)) return 0;
  return t < 1 ? t : 1;
}

function scnmSmoothstep(e0, e1, x) {
  const t = scnmClamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

function scnmMod(n, m) {
  return ((n % m) + m) % m;
}

// Open: .95 s.
function scnmEaseInOutCubic(t) {
  const x = scnmClamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

// Close: .85 s.
function scnmEaseOutQuart(t) {
  const x = scnmClamp01(t);
  return 1 - Math.pow(1 - x, 4);
}

// "#RRGGBB" -> 0xRRGGBB (0 when malformed).
function scnmParseHex(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
  return m ? parseInt(m[1], 16) : 0;
}

function scnmPaletteRGB() {
  if (!scnmPalette) {
    scnmPalette = new Float64Array(dataCount * 3);
    for (let i = 0; i < dataCount; i++) {
      const c = dataCampaigns[i];
      const n = scnmParseHex(c ? c.color : "");
      scnmPalette[i * 3] = ((n >> 16) & 255) / 255;
      scnmPalette[i * 3 + 1] = ((n >> 8) & 255) / 255;
      scnmPalette[i * 3 + 2] = (n & 255) / 255;
    }
  }
  return scnmPalette;
}

// Card whose colour the accent follows: the open card, else round(disp) mod 14.
function scnmAccentIndex(state) {
  if (state.open && state.openIndex >= 0 && state.openIndex < dataCount) return state.openIndex;
  return scnmMod(Math.round(state.disp), dataCount);
}

// ---------------------------------------------------------------------------------------------
// §7.3 motion state
// ---------------------------------------------------------------------------------------------

function scnmCreateState(rm) {
  const disp = rm ? 0 : scnmIntroDisp;
  const state = {
    target: 0,
    open: false,
    openIndex: -1,
    pointer: { x: 0, y: 0 },
    disp,
    v: 0,
    warp: 0,
    spin: 0,
    time: 0,
    travel: disp * scnmTravelDisp,
    openAmount: 0,
    look: { x: 0, y: 0 },
    camRotX: 0,
    camRotY: 0,
    accent: new THREE.Color(),
    hover: [],
    glint: [],
    hovered: -1,
  };
  for (let i = 0; i < dataCount; i++) {
    state.hover.push(0);
    state.glint.push(scnmGlintOff);
  }
  const pal = scnmPaletteRGB();
  const a = scnmAccentIndex(state) * 3;
  state.accent.r = pal[a];
  state.accent.g = pal[a + 1];
  state.accent.b = pal[a + 2];
  return state;
}

// Advances disp / v / warp / spin / time / travel / openAmount / look / camRot / accent.
function scnmStep(state, dt, rm) {
  const t = dt > 0 ? dt : 0;

  const prev = state.disp;
  state.disp += (state.target - state.disp) * scnmEase(rm ? scnmDispRateRM : scnmDispRate, t);
  state.v = t > 0 ? (state.disp - prev) / t : 0;

  if (rm) {
    state.warp = 0;
  } else {
    const goal = Math.min(scnmWarpMax, Math.abs(state.v) * scnmWarpGain);
    state.warp += (goal - state.warp) * scnmEase(scnmWarpRate, t);
    state.spin += t * scnmSpinSpeed * (1 - state.openAmount * scnmSpinOpenSlow);
    state.time += t;
  }
  state.travel = state.disp * scnmTravelDisp + state.time * scnmTravelTime;

  state.openAmount += ((state.open ? 1 : 0) - state.openAmount) * scnmEase(scnmOpenRate, t);

  if (rm) {
    state.look.x = 0;
    state.look.y = 0;
  } else {
    const k = scnmEase(scnmLookRate, t);
    const px = state.pointer ? Number(state.pointer.x) || 0 : 0;
    const py = state.pointer ? Number(state.pointer.y) || 0 : 0;
    state.look.x += (px - state.look.x) * k;
    state.look.y += (py - state.look.y) * k;
  }
  // "0 −" keeps a resting camera at +0 rather than −0.
  state.camRotX = state.look.y * scnmLookRotX;
  state.camRotY = 0 - state.look.x * scnmLookRotY;

  const pal = scnmPaletteRGB();
  const a = scnmAccentIndex(state) * 3;
  const ka = scnmEase(scnmAccentRate, t);
  state.accent.r += (pal[a] - state.accent.r) * ka;
  state.accent.g += (pal[a + 1] - state.accent.g) * ka;
  state.accent.b += (pal[a + 2] - state.accent.b) * ka;
  return state;
}

// ---------------------------------------------------------------------------------------------
// §7.4 hover + glint
// ---------------------------------------------------------------------------------------------

// hovered: card index, or null / −1 for none. Ignored while a case is open (Requirement 11.6).
// The hovered card eases to 1 at rate 9, the others to 0. On hover start the glint restarts at
// −.4; every running glint grows 2.2 / s until it parks at scnmGlintOff. Under rm no glint runs.
function scnmHover(state, dt, hovered, rm) {
  const t = dt > 0 ? dt : 0;
  const n = state.hover.length;
  const h = !state.open && Number.isInteger(hovered) && hovered >= 0 && hovered < n ? hovered : -1;
  const k = scnmEase(scnmHoverRate, t);
  for (let i = 0; i < n; i++) {
    state.hover[i] += ((i === h ? 1 : 0) - state.hover[i]) * k;
    if (rm) state.glint[i] = scnmGlintOff;
    else if (state.glint[i] < scnmGlintOff) state.glint[i] = Math.min(scnmGlintOff, state.glint[i] + scnmGlintSpeed * t);
  }
  if (!rm && h >= 0 && h !== state.hovered) state.glint[h] = scnmGlintStart;
  state.hovered = h;
  return state;
}

// ---------------------------------------------------------------------------------------------
// §7.5 flight
// ---------------------------------------------------------------------------------------------

function scnmCreateTarget() {
  return {
    position: new THREE.Vector3(),
    quaternion: new THREE.Quaternion(),
    back: new THREE.Vector3(0, 0, 1),
    F: 0,
    D: 0,
  };
}

const scnmSharedTarget = scnmCreateTarget();

// F = max(40, min(slotW, slotH × 1.6)); D = 2.5 × H / (2 × F × tan(fov/2)); the slot centre is
// converted to world units at distance D and transformed by the camera matrix.
function scnmFlightTarget(camera, slotRect, rig, viewportH, out) {
  const o = out || scnmSharedTarget;
  const H = viewportH > 0 ? viewportH : 1;
  const W = H * (camera.aspect > 0 ? camera.aspect : 1);
  const left = slotRect ? slotRect.left : 0;
  const top = slotRect ? slotRect.top : 0;
  const sw = slotRect ? slotRect.width : W;
  const sh = slotRect ? slotRect.height : H;
  const F = Math.max(scnmMinSlotW, Math.min(sw, sh * scnmCardAspect));
  const tanHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  const D = (scnmCardW * H) / (2 * F * tanHalf);
  const unit = (2 * D * tanHalf) / H; // world units per CSS px at distance D
  const cx = left + sw / 2;
  const cy = top + sh / 2;
  camera.updateMatrixWorld();
  o.position.set((cx - W / 2) * unit, (H / 2 - cy) * unit, -D).applyMatrix4(camera.matrixWorld);
  camera.getWorldQuaternion(o.quaternion);
  o.back.set(0, 0, 1).applyQuaternion(o.quaternion);
  o.F = F;
  o.D = D;
  return o;
}

// Blends the card (holding its spiral pose) toward the target in place; see the header.
function scnmFlightPose(card, target, progress, pointer, roll, rm) {
  const p = scnmClamp01(progress);
  if (p <= 0) return card;
  if (rm) {
    if (p < 0.5) return card;
    card.position.copy(target.position);
    card.quaternion.copy(target.quaternion);
    if (card.scale) card.scale.set(1, 1, 1);
    return card;
  }

  const px = pointer ? Number(pointer.x) || 0 : 0;
  const py = pointer ? Number(pointer.y) || 0 : 0;
  if (px === 0 && py === 0) {
    scnmTmpQ.copy(target.quaternion);
  } else {
    scnmTmpEuler.set(py * scnmTiltX, -px * scnmTiltY, 0);
    scnmTmpQ.setFromEuler(scnmTmpEuler).premultiply(target.quaternion);
  }

  if (p >= 1) {
    card.position.copy(target.position);
    card.quaternion.copy(scnmTmpQ);
    if (card.scale) card.scale.set(1, 1, 1);
    return card;
  }

  const bump = Math.sin(Math.PI * p);
  card.position.lerp(target.position, p).addScaledVector(target.back, bump * scnmArc);
  card.quaternion.slerp(scnmTmpQ, p);
  scnmTmpRoll.setFromAxisAngle(target.back, bump * scnmRollAmp * (roll < 0 ? -1 : 1));
  card.quaternion.premultiply(scnmTmpRoll);
  if (card.scale) card.scale.lerp(scnmOne, p);
  return card;
}

// Alpha multiplier for the flying card: 1 normally; the §14 cross-fade under rm.
function scnmFlightFade(progress, rm) {
  if (!rm) return 1;
  const p = scnmClamp01(progress);
  return p < 0.5 ? 1 - 2 * p : 2 * p - 1;
}

// Curvature factor: the card flattens as it travels (§7.4 curvature term).
function scnmFlatten(progress) {
  return 1 - scnmSmoothstep(scnmFlattenFrom, scnmFlattenTo, scnmClamp01(progress));
}

// No depth test (drawn on top) once progress > .02.
function scnmFlightOnTop(progress) {
  return progress > scnmOnTopAt;
}

function scnmFlightDuration(opening, rm) {
  if (rm) return scnmFadeDur;
  return opening ? scnmOpenDur : scnmCloseDur;
}

// t in 0..1 of the tween -> eased fraction: in-out-cubic opening, out-quart closing, linear rm.
function scnmFlightEase(t, opening, rm) {
  if (rm) return scnmClamp01(t);
  return opening ? scnmEaseInOutCubic(t) : scnmEaseOutQuart(t);
}

// openProgress for a tween from -> to after `elapsed` seconds; exactly `to` once done.
function scnmFlightProgress(from, to, elapsed, rm) {
  const opening = to > from;
  const t = elapsed / scnmFlightDuration(opening, rm);
  if (!(t < 1)) return to;
  if (!(t > 0)) return from;
  return from + (to - from) * scnmFlightEase(t, opening, rm);
}
