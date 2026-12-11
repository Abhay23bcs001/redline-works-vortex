// scene.js — renderer, spiral rig, cards, background light and the render loop
// (Brief §7.1, §7.2, §7.4 geometry/shader/visibility, §7.6; reduced motion §14).
// Plain top-level declarations only. Every top-level name starts with "scn" but never "scnm"
// (that prefix belongs to motion.js). THREE comes from the single module import added by build.mjs.
// Motion (§7.3), hover easing (§7.4) and the flight pose (§7.5) are delegated to motion.js through
// scnmStep / scnmHover / scnmFlightTarget / scnmFlightPose; the small adapters below normalise
// whatever shape those return, so this Part does not depend on motion.js internals.

// ---------------------------------------------------------------------------
// Constants (Brief §7.2, §7.4, §2)
// ---------------------------------------------------------------------------

const scnCardW = 2.5;
const scnCardH = 1.5625;
const scnCardSegs = 40;
const scnCardRadius = 0.085;

// §7.2 rig table. `axis` is the spiral axis (x, y); `fov` is the vertical camera fov in degrees.
const scnRigWide = Object.freeze({
  name: "wide",
  axis: Object.freeze({ x: 1.6, y: -0.45 }),
  r: 2.8,
  step: 0.8,
  dz: 1.35,
  z0: -5.4,
  tilt: 0.86,
  theta0: 2.75,
  dir: -1,
  fov: 50,
});

const scnRigTall = Object.freeze({
  name: "tall",
  axis: Object.freeze({ x: 0.65, y: -0.75 }),
  r: 2.45,
  step: 0.82,
  dz: 1.4,
  z0: -6.4,
  tilt: 0.95,
  theta0: 1.95,
  dir: -1,
  fov: 64,
});

// Stage colour = the theme --bg (§2); lit colour and grain per §7.4 / §7.6.
const scnThemes = Object.freeze({
  dark: Object.freeze({ stage: "#0d0809", lit: Object.freeze([1, 0.96, 0.95]), light: 0, grain: 0.04 }),
  light: Object.freeze({ stage: "#f5f3f2", lit: Object.freeze([1, 1, 1]), light: 1, grain: 0.028 }),
});

// ---------------------------------------------------------------------------
// Small pure helpers
// ---------------------------------------------------------------------------

// Wide or tall rig by aspect = width / height (tall when < .85).
function scnRig(aspect) {
  return aspect < 0.85 ? scnRigTall : scnRigWide;
}

function scnSmooth(e0, e1, x) {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

function scnClamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function scnNum(v, fallback) {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function scnEaseLinear(t) {
  return t;
}

function scnEaseInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function scnEaseOutQuart(t) {
  return 1 - Math.pow(1 - t, 4);
}

// "#rrggbb" / "#rgb" -> [r, g, b] in 0..1, or null.
function scnHexRGB(hex) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = parseInt(h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

// A THREE.Color holding the raw hex components. The renderer outputs linear sRGB with no
// conversion (§7.1), so colours go to the shaders exactly as written in the brief.
function scnColor(hex, out) {
  const c = out || new THREE.Color();
  const rgb = scnHexRGB(hex) || [0, 0, 0];
  return c.setRGB(rgb[0], rgb[1], rgb[2], THREE.LinearSRGBColorSpace);
}

// Adapters for values coming back from motion.js: Vector3-like, [x, y, z] or typed arrays.
function scnReadVec3(v, out) {
  if (!v) return false;
  if (Array.isArray(v) || ArrayBuffer.isView(v)) {
    if (v.length >= 3 && Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2])) {
      out.set(v[0], v[1], v[2]);
      return true;
    }
    return false;
  }
  if (Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)) {
    out.set(v.x, v.y, v.z);
    return true;
  }
  return false;
}

function scnReadQuat(v, out) {
  if (!v) return false;
  if (Array.isArray(v) || ArrayBuffer.isView(v)) {
    if (v.length >= 4 && [0, 1, 2, 3].every((k) => Number.isFinite(v[k]))) {
      out.set(v[0], v[1], v[2], v[3]);
      return true;
    }
    return false;
  }
  if (Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z) && Number.isFinite(v.w)) {
    out.set(v.x, v.y, v.z, v.w);
    return true;
  }
  return false;
}

// THREE.Color, 0xRRGGBB, "#rrggbb", [r, g, b] (0..1) or {r, g, b} (0..1) -> out (raw components).
function scnReadColor(v, out) {
  if (v === null || v === undefined) return false;
  if (v.isColor) {
    out.copy(v);
    return true;
  }
  if (typeof v === "number" && Number.isFinite(v)) {
    out.setHex(v, THREE.LinearSRGBColorSpace);
    return true;
  }
  if (typeof v === "string") {
    const rgb = scnHexRGB(v);
    if (!rgb) return false;
    out.setRGB(rgb[0], rgb[1], rgb[2], THREE.LinearSRGBColorSpace);
    return true;
  }
  if (Array.isArray(v) || ArrayBuffer.isView(v)) {
    if (v.length >= 3 && Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2])) {
      out.setRGB(v[0], v[1], v[2], THREE.LinearSRGBColorSpace);
      return true;
    }
    return false;
  }
  if (Number.isFinite(v.r) && Number.isFinite(v.g) && Number.isFinite(v.b)) {
    out.setRGB(v.r, v.g, v.b, THREE.LinearSRGBColorSpace);
    return true;
  }
  return false;
}

// Scratch objects for scnPlace, created on first use (no work at top level).
let scnScratch = null;

function scnScratchGet() {
  if (!scnScratch) {
    scnScratch = {
      n: new THREE.Vector3(),
      up: new THREE.Vector3(),
      right: new THREE.Vector3(),
      m: new THREE.Matrix4(),
    };
  }
  return scnScratch;
}

// ---------------------------------------------------------------------------
// §7.4 card geometry: a 2.5 × 1.5625 plane, 40 width segments, bent around a vertical axis
// ---------------------------------------------------------------------------

function scnCardGeometry() {
  const geo = new THREE.PlaneGeometry(scnCardW, scnCardH, scnCardSegs, 1);
  const pos = geo.attributes.position;
  const baseX = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) baseX[i] = pos.getX(i);
  geo.userData.scnBaseX = baseX;
  geo.userData.scnK = 0; // PlaneGeometry is built flat
  return geo;
}

// x' = sin(x·k)/k, z' = (1 − cos(x·k))/k, normal (−sin(x·k), 0, cos(x·k)); flat when k < 1e−4.
// Rewrites the buffers only when k changed (beyond 1e−5); returns true when it did.
function scnBend(geo, k) {
  const kk = Number.isFinite(k) && k >= 1e-4 ? k : 0;
  const ud = geo.userData;
  if (!ud.scnBaseX) {
    const p = geo.attributes.position;
    ud.scnBaseX = new Float32Array(p.count);
    for (let i = 0; i < p.count; i++) ud.scnBaseX[i] = p.getX(i);
    ud.scnK = NaN;
  }
  if (Math.abs(ud.scnK - kk) < 1e-5) return false;
  const pos = geo.attributes.position;
  const nrm = geo.attributes.normal;
  const baseX = ud.scnBaseX;
  for (let i = 0; i < pos.count; i++) {
    const x = baseX[i];
    const y = pos.getY(i);
    if (kk === 0) {
      pos.setXYZ(i, x, y, 0);
      nrm.setXYZ(i, 0, 0, 1);
    } else {
      const a = x * kk;
      const s = Math.sin(a);
      const c = Math.cos(a);
      pos.setXYZ(i, s / kk, y, (1 - c) / kk);
      nrm.setXYZ(i, -s, 0, c);
    }
  }
  pos.needsUpdate = true;
  nrm.needsUpdate = true;
  geo.computeBoundingSphere();
  ud.scnK = kk;
  return true;
}

// ---------------------------------------------------------------------------
// §7.4 card shader
// ---------------------------------------------------------------------------

const scnCardVert = `
varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

// No loops, no pow() (both trigger shader-compiler warnings on ANGLE/D3D); the texture is sampled
// and fwidth taken before any branch or discard.
const scnCardFrag = `
uniform sampler2D uMap;
uniform float uLoaded;
uniform vec3 uColor;
uniform vec3 uLit;
uniform vec3 uStage;
uniform vec3 uCorePos;
uniform vec2 uSize;
uniform float uRadius;
uniform float uAlpha;
uniform float uFog;
uniform float uHover;
uniform float uGlint;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

float scnRoundRect(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + vec2(r);
  return length(max(q, vec2(0.0))) + min(max(q.x, q.y), 0.0) - r;
}

void main() {
  vec2 p = (vUv - 0.5) * uSize;
  float d = scnRoundRect(p, uSize * 0.5, uRadius);
  float aa = max(fwidth(d) * 1.2, 1e-5);
  float cover = clamp(-d / aa, 0.0, 1.0);
  vec3 tex = texture2D(uMap, vUv).rgb;
  if (cover < 0.002) discard;

  vec3 n = normalize(vWorldNormal);
  vec3 N = gl_FrontFacing ? n : -n;
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uCorePos - vWorldPos);
  float facing = clamp(dot(N, V), 0.0, 1.0);
  float lambert = clamp(dot(N, L), 0.0, 1.0);

  vec3 frontCol = mix(uColor, tex, uLoaded);
  vec3 col = gl_FrontFacing ? frontCol : uColor * 0.58;
  col *= 0.84 + 0.16 * facing;

  float edgeGlow = smoothstep(-0.05, 0.0, d);
  float f = 1.0 - facing;
  float fresnel = f * f * f;
  col += uLit * (edgeGlow * 0.3 + fresnel * 0.22) * (0.35 + lambert);

  float g = vUv.x * 0.85 + vUv.y * 0.4 - uGlint;
  col += uLit * (0.2 * exp(-60.0 * g * g));

  col += vec3(0.035 * uHover);
  col = mix(col, uStage, clamp(uFog, 0.0, 1.0));
  gl_FragColor = vec4(col, cover * uAlpha);
}
`;

// 1024 × 640 canvas texture: no colour-space conversion, anisotropy up to 8, trilinear mipmaps.
function scnCardTexture(canvasEl, anisotropy) {
  const tex = new THREE.CanvasTexture(canvasEl);
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = Math.max(1, Math.min(8, anisotropy || 1));
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  return tex;
}

// Double-sided transparent ShaderMaterial. `shared` = { lit, stage, core } lets all cards share
// the lit/stage Color and core Vector3 instances (a theme switch updates them once).
// Uniforms: uMap, uLoaded, uColor, uLit, uStage, uCorePos, uSize, uRadius, uAlpha, uFog, uHover, uGlint.
function scnCardMaterial(texture, color, shared) {
  const s = shared || {};
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: texture || null },
      uLoaded: { value: 0 },
      uColor: { value: color ? color.clone() : new THREE.Color() },
      uLit: { value: s.lit || new THREE.Color().setRGB(1, 0.96, 0.95, THREE.LinearSRGBColorSpace) },
      uStage: { value: s.stage || scnColor(scnThemes.dark.stage) },
      uCorePos: { value: s.core || new THREE.Vector3(0, 0, -21.6) },
      uSize: { value: new THREE.Vector2(scnCardW, scnCardH) },
      uRadius: { value: scnCardRadius },
      uAlpha: { value: 1 },
      uFog: { value: 0 },
      uHover: { value: 0 },
      uGlint: { value: -10 },
    },
    vertexShader: scnCardVert,
    fragmentShader: scnCardFrag,
    side: THREE.DoubleSide,
    transparent: true,
    depthTest: true,
    depthWrite: true,
  });
}

// ---------------------------------------------------------------------------
// §7.6 background: full-screen triangle behind everything
// ---------------------------------------------------------------------------

const scnBgVert = `
void main() {
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const scnBgFrag = `
uniform vec2 uCorePx;
uniform vec2 uRes;
uniform float uAspect;
uniform float uSpin;
uniform float uDisp;
uniform float uTravel;
uniform vec3 uAccent;
uniform vec3 uStage;
uniform float uOpen;
uniform float uLight;
uniform float uGrain;
uniform float uSeed;

float scnHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 px = gl_FragCoord.xy;
  vec2 uv = px / uRes;
  vec2 p = (px - uCorePx) / uRes.y;
  float r = length(p);
  float a = r < 1e-6 ? 0.0 : atan(p.y, p.x);

  float vignette = 1.0 - smoothstep(0.15, 1.3, length((uv - 0.5) * vec2(uAspect, 1.0)));

  float S = uSpin * 2.0 + uDisp * 0.15;
  float ray = (0.5 + 0.5 * sin(9.0 * a + 2.0 * S)) * (0.5 + 0.5 * sin(23.0 * a - 3.0 * S + 1.7));
  float rays = ray * ray * ray * exp(-2.4 * r) * smoothstep(0.0, 0.14, r);

  float ring = clamp(1.0 - abs(fract(log(r + 0.001) * 2.4 - uTravel) - 0.5) * 2.0, 0.0, 1.0);
  float ring2 = ring * ring;
  float ring4 = ring2 * ring2;
  float ring16 = ring4 * ring4 * ring4 * ring4;
  float rings = ring16 * ring4 * ring2 * smoothstep(0.06, 0.35, r) * exp(-1.1 * r);

  float halo = exp(-5.2 * r);
  float core = exp(-260.0 * r * r);
  vec3 tint = mix(vec3(1.0, 0.96, 0.95), uAccent, 0.5);

  vec3 dark = uStage * mix(0.5, 1.0, vignette)
    + tint * (halo * 0.26 + rays * 0.15)
    + vec3(1.0) * (rings * 0.04)
    + vec3(1.0, 0.97, 0.96) * (core * 0.72);
  dark *= 1.0 - uOpen * 0.6;

  vec3 light = uStage * mix(0.9, 1.0, vignette);
  light = mix(light, mix(vec3(1.0), uAccent, 0.2), halo * 0.3);
  light += vec3(1.0) * (rays * 0.09 + core * 0.3);
  light -= vec3(0.025 * rings);
  light = mix(light, vec3(0.955, 0.95, 0.94), uOpen * 0.55);

  vec3 col = mix(dark, light, uLight);
  col += vec3((scnHash(px + vec2(uSeed, uSeed * 0.618)) * 2.0 - 1.0) * uGrain);
  gl_FragColor = vec4(col, 1.0);
}
`;

function scnBgGeometry() {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  return geo;
}

// Uniforms: uCorePx, uRes, uAspect, uSpin, uDisp, uTravel, uAccent, uStage, uOpen, uLight, uGrain, uSeed.
// uCorePx and uRes are in drawing-buffer pixels with y up (gl_FragCoord space).
function scnBgMaterial(stageColor) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uCorePx: { value: new THREE.Vector2() },
      uRes: { value: new THREE.Vector2(1, 1) },
      uAspect: { value: 1 },
      uSpin: { value: 0 },
      uDisp: { value: 0 },
      uTravel: { value: 0 },
      uAccent: { value: new THREE.Color() },
      uStage: { value: stageColor || scnColor(scnThemes.dark.stage) },
      uOpen: { value: 0 },
      uLight: { value: 0 },
      uGrain: { value: scnThemes.dark.grain },
      uSeed: { value: 0 },
    },
    vertexShader: scnBgVert,
    fragmentShader: scnBgFrag,
    depthTest: false,
    depthWrite: false,
  });
}

// ---------------------------------------------------------------------------
// §7.2 placement and §7.4 visibility
// ---------------------------------------------------------------------------

// Writes the spiral pose of the card at slot X into out = { position: Vector3, quaternion:
// Quaternion, scale, angle }. Hover h (0..1) slides .32 toward the axis and .3 toward the camera,
// straightens the lean (tilt × (1 + h × .35)) and scales 1 + .035 h.
function scnPlace(out, X, rig, warp, spin, hover) {
  const s = scnScratchGet();
  const h = scnClamp01(scnNum(hover, 0));
  const w = scnNum(warp, 0);
  const U = rig.theta0 + rig.dir * X * rig.step * (1 - w * 0.06) + scnNum(spin, 0);
  const cu = Math.cos(U);
  const su = Math.sin(U);
  let x = rig.axis.x + rig.r * cu;
  let y = rig.axis.y + rig.r * su;
  let z = rig.z0 - X * rig.dz * (1 + w * 0.2);
  if (h > 0) {
    x -= cu * 0.32 * h;
    y -= su * 0.32 * h;
    const len = Math.hypot(x, y, z) || 1; // camera sits at the origin
    const t = (0.3 * h) / len;
    x -= x * t;
    y -= y * t;
    z -= z * t;
  }
  out.position.set(x, y, z);
  s.n.set(-cu, -su, rig.tilt * (1 + h * 0.35)).normalize();
  s.up.set(0, 1, 0).addScaledVector(s.n, -s.n.y).normalize();
  s.right.crossVectors(s.up, s.n);
  s.m.makeBasis(s.right, s.up, s.n);
  out.quaternion.setFromRotationMatrix(s.m);
  out.scale = 1 + 0.035 * h;
  out.angle = U;
  return out;
}

// §7.4 visibility for slot X. Returns { back, frontFade, dim, alpha, fog, visible }.
function scnVisibility(X, openAmount, openProgress, out) {
  const o = out || {};
  const oa = scnClamp01(scnNum(openAmount, 0));
  const p = scnClamp01(scnNum(openProgress, 0));
  const back = scnSmooth(1.5, 11, X);
  const frontFade = scnSmooth(-0.95, -0.25, X) * (1 - back * 0.9) * (1 - scnSmooth(9.5, 11.3, X));
  const dim = 1 - oa * (1 - p) * 0.6;
  const alpha = (frontFade + (1 - frontFade) * p) * dim;
  o.back = back;
  o.frontFade = frontFade;
  o.dim = dim;
  o.alpha = alpha;
  o.fog = Math.min(1, back * 0.35 * (1 - p) + oa * (1 - p) * 0.6);
  o.visible = alpha >= 0.002;
  return o;
}

// ---------------------------------------------------------------------------
// Motion state handed to motion.js (scene.js owns the object; motion.js advances it)
// ---------------------------------------------------------------------------

// Defaults for the motion state. scnCreate prefers motion.js's scnmCreateState(rm) when it exists
// and only fills in keys it lacks from here.
// Inputs written by scene.js before each scnmStep: target, open (+ isOpen/openTarget aliases),
// openIndex, pointer, accentTarget (THREE.Color of the front or open card), colors, count, dt, rm.
// Read back after it: disp, warp, spin, travel, openAmount, look {x, y}, camRotX/camRotY, accent.
// scnmHover advances hover[i] (0..1) and glint[i] (or a single number for the hovered card) and
// keeps its own `hovered` bookkeeping, which scene.js never writes.
function scnNewState(rm, colors) {
  const n = colors.length;
  const first = colors[0] ? colors[0].clone() : new THREE.Color();
  return {
    target: 0,
    disp: rm ? 0 : -5.5,
    v: 0,
    warp: 0,
    spin: 0,
    travel: 0,
    time: 0,
    dt: 0,
    openAmount: 0,
    open: false,
    isOpen: false,
    openTarget: 0,
    openIndex: -1,
    pointer: { x: 0, y: 0 },
    look: { x: 0, y: 0 },
    accent: first,
    accentTarget: first.clone(),
    accentIndex: 0,
    colors,
    count: n,
    hover: new Array(n).fill(0),
    glint: new Array(n).fill(2),
    hovered: -1,
    camRotX: 0,
    camRotY: 0,
    rm: !!rm,
  };
}

// Brief §11 slot box for a w × h stage (used only until getSlotRect gives a real rect).
function scnDefaultSlot(w, h) {
  const cl = (lo, v, hi) => Math.min(hi, Math.max(lo, v));
  const gut = cl(16, w * 0.03, 40);
  const left = cl(16, w * 0.04, 72);
  const rightInset = Math.min(420, Math.max(w * 0.34, 300)) + gut + cl(24, w * 0.04, 72);
  const top = 104;
  const width = Math.max(40, w - left - rightInset);
  const height = Math.max(40, h - top - 80);
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top };
}

// ---------------------------------------------------------------------------
// §7.1 scene creation + render loop. Returns the design.md Scene API.
// ---------------------------------------------------------------------------

function scnCreate(canvas, opts) {
  const o = opts || {};
  const campaigns = Array.isArray(o.campaigns) && o.campaigns.length ? o.campaigns : dataCampaigns;
  const count = campaigns.length;
  const cardInputs = Array.isArray(o.cards) ? o.cards : [];
  const stageEl = canvas.parentElement || canvas;
  let rm = !!o.reducedMotion;
  let slotGetter = typeof o.getSlotRect === "function" ? o.getSlotRect : null;
  let disposed = false;

  const listeners = { hover: new Set(), front: new Set(), frame: new Set() };
  const addListener = (set, cb) => {
    if (typeof cb !== "function") return () => {};
    set.add(cb);
    return () => {
      set.delete(cb);
    };
  };
  addListener(listeners.hover, o.onHover);
  addListener(listeners.front, o.onFrontChange);
  addListener(listeners.frame, o.onFrame);

  // Renderer and camera (§7.1)
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: "high-performance",
  });
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));

  const camera = new THREE.PerspectiveCamera(scnRigWide.fov, 1, 0.05, 120);
  camera.position.set(0, 0, 0); // default orientation looks down −z
  const world = new THREE.Scene();

  const stageColor = new THREE.Color();
  const litColor = new THREE.Color();
  const corePos = new THREE.Vector3();
  const shared = { lit: litColor, stage: stageColor, core: corePos };
  const maxAniso = Math.min(8, Math.max(1, renderer.capabilities.getMaxAnisotropy() || 1));

  // Background (drawn first: opaque, no depth)
  const bgGeo = scnBgGeometry();
  const bgMat = scnBgMaterial(stageColor);
  const bgMesh = new THREE.Mesh(bgGeo, bgMat);
  bgMesh.frustumCulled = false;
  bgMesh.renderOrder = -1;
  world.add(bgMesh);
  const bu = bgMat.uniforms;

  // Cards (§7.4)
  const cards = [];
  for (let i = 0; i < count; i++) {
    const c = campaigns[i];
    const input = cardInputs[i] || null;
    let cv = input && input.canvas;
    if (!cv) {
      cv = document.createElement("canvas");
      cv.width = 1024;
      cv.height = 640;
      const cx = cv.getContext("2d");
      if (cx) {
        cx.fillStyle = c.color;
        cx.fillRect(0, 0, cv.width, cv.height);
      }
    }
    const color = scnColor(c.color);
    const tex = scnCardTexture(cv, maxAniso);
    const geo = scnCardGeometry();
    const mat = scnCardMaterial(tex, color, shared);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.userData.scnIndex = i;
    world.add(mesh);
    const card = {
      i,
      mesh,
      geo,
      mat,
      tex,
      color,
      progress: 0,
      flight: null,
      flightPromise: null,
      roll: 1,
      alpha: 0,
      dist: 0,
      flying: false,
      pose: { position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), scale: 1, angle: 0 },
    };
    cards.push(card);
    // The canvas holds the solid colour until fonts + photo settle; then show the drawn art.
    if (input && input.ready && typeof input.ready.then === "function") {
      input.ready.then(
        () => {
          if (disposed) return;
          tex.needsUpdate = true;
          mat.uniforms.uLoaded.value = 1;
        },
        () => {},
      );
    }
  }

  // Theme (§2, §7.4, §7.6)
  const applyTheme = (name) => {
    const t = scnThemes[name === "light" ? "light" : "dark"];
    scnColor(t.stage, stageColor);
    litColor.setRGB(t.lit[0], t.lit[1], t.lit[2], THREE.LinearSRGBColorSpace);
    renderer.setClearColor(stageColor, 1);
    bu.uLight.value = t.light;
    bu.uGrain.value = t.grain;
  };
  applyTheme(o.theme);

  // Motion state: motion.js's own factory when present, topped up with scene.js defaults.
  const defaults = scnNewState(rm, cards.map((c) => c.color));
  const made = typeof scnmCreateState === "function" ? scnmCreateState(rm) : null;
  const state = made && typeof made === "object" ? made : defaults;
  if (state !== defaults) {
    for (const key of Object.keys(defaults)) if (!(key in state)) state[key] = defaults[key];
  }
  const accentNow = defaults.accent.clone();
  scnReadColor(state.accent, accentNow);
  const accentPrev = accentNow.clone();
  bu.uAccent.value.copy(accentNow);

  // Open / flight bookkeeping (§7.5)
  let isOpen = false;
  let openIndex = -1;
  let lastSlot = null;
  let hovered = null;
  let hoverCard = -1; // last non-null hovered card (for scalar hover/glint values)
  let lastFront = -1;

  // Size
  let viewW = 1;
  let viewH = 1;
  let rig = scnRigWide;
  const bufSize = new THREE.Vector2(1, 1);

  // Scratch
  const vis = {};
  const coreNdc = new THREE.Vector3();
  const ndc = new THREE.Vector2();
  const raycaster = new THREE.Raycaster();
  const hits = [];
  const candidates = [];
  const order = cards.slice();
  // Scratch "card" handed to scnmFlightPose: holds the spiral pose; motion.js blends it in place
  // (or returns another object with position/quaternion/scale, which is read instead).
  const flightCard = {
    i: 0,
    index: 0,
    mesh: null,
    position: new THREE.Vector3(),
    quaternion: new THREE.Quaternion(),
    scale: new THREE.Vector3(1, 1, 1),
  };
  const lookArg = { x: 0, y: 0 };

  const wrapIndex = (index) => {
    const n = Math.round(Number(index));
    if (!Number.isFinite(n)) return -1;
    return ((n % count) + count) % count;
  };

  // Pointer for hover raycasting: desktop mouse over the stage only (§7.4, §10).
  const mouse = { inside: false, cx: 0, cy: 0 };
  const onPointerMove = (e) => {
    if (e.pointerType !== "mouse") {
      mouse.inside = false;
      return;
    }
    mouse.inside = true;
    mouse.cx = e.clientX;
    mouse.cy = e.clientY;
  };
  const onPointerLeave = () => {
    mouse.inside = false;
  };
  stageEl.addEventListener("pointermove", onPointerMove, { passive: true });
  stageEl.addEventListener("pointerdown", onPointerMove, { passive: true });
  stageEl.addEventListener("pointerleave", onPointerLeave, { passive: true });

  // ---- resize ----------------------------------------------------------------

  const drawNow = () => {
    // Re-project the core for the current buffer size, then draw the current state.
    coreNdc.copy(corePos).project(camera);
    bu.uCorePx.value.set((coreNdc.x * 0.5 + 0.5) * bufSize.x, (coreNdc.y * 0.5 + 0.5) * bufSize.y);
    renderer.render(world, camera);
  };

  const resize = () => {
    if (disposed) return;
    const w = Math.max(1, Math.round(stageEl.clientWidth || canvas.clientWidth || window.innerWidth || 1));
    const h = Math.max(1, Math.round(stageEl.clientHeight || canvas.clientHeight || window.innerHeight || 1));
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.setSize(w, h, false);
    viewW = w;
    viewH = h;
    camera.aspect = w / h;
    rig = scnRig(camera.aspect);
    camera.fov = rig.fov;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    corePos.set(rig.axis.x, rig.axis.y, rig.z0 - rig.dz * 12);
    renderer.getDrawingBufferSize(bufSize);
    bu.uRes.value.copy(bufSize);
    bu.uAspect.value = w / h;
    // setSize clears the canvas; redraw right away so a resize never shows a blank frame.
    if (raf) drawNow();
  };

  // ---- slot rect → canvas-local rect ------------------------------------------

  const localSlot = () => {
    const r = slotGetter ? slotGetter() : null;
    if (r && r.width > 0 && r.height > 0) {
      const cr = canvas.getBoundingClientRect();
      const left = r.left - cr.left;
      const top = r.top - cr.top;
      lastSlot = {
        left,
        top,
        width: r.width,
        height: r.height,
        right: left + r.width,
        bottom: top + r.height,
        x: left,
        y: top,
      };
    } else if (!lastSlot) {
      lastSlot = scnDefaultSlot(viewW, viewH);
    }
    return lastSlot;
  };

  // ---- flights ----------------------------------------------------------------

  const startFlight = (card, to) => {
    const f = card.flight;
    if (f && f.to === to && card.flightPromise) return card.flightPromise;
    if (f) {
      card.flight = null;
      f.resolve();
    }
    const from = card.progress;
    if (from === to) {
      card.flightPromise = null;
      return Promise.resolve();
    }
    const opening = to > from;
    const dur = rm ? 0.32 : opening ? 0.95 : 0.85;
    const ease = rm ? scnEaseLinear : opening ? scnEaseInOutCubic : scnEaseOutQuart;
    card.roll = Math.random() < 0.5 ? -1 : 1;
    const promise = new Promise((resolve) => {
      card.flight = { from, to, t: 0, dur, ease, resolve };
    });
    card.flightPromise = promise;
    if (!raf) finishFlights();
    return promise;
  };

  const finishFlights = () => {
    for (const card of cards) {
      const f = card.flight;
      if (!f) continue;
      card.progress = f.to;
      card.flight = null;
      card.flightPromise = null;
      f.resolve();
    }
  };

  const advanceFlights = (dt) => {
    for (const card of cards) {
      const f = card.flight;
      if (!f) continue;
      f.t += dt;
      const u = Math.min(1, f.t / f.dur);
      card.progress = f.from + (f.to - f.from) * f.ease(u);
      if (u >= 1) {
        card.progress = f.to;
        card.flight = null;
        card.flightPromise = null;
        f.resolve();
      }
    }
  };

  // ---- motion adapters ----------------------------------------------------------

  const stepMotion = (dt) => {
    state.dt = dt;
    state.rm = rm;
    state.count = count;
    state.open = isOpen;
    state.isOpen = isOpen;
    state.openTarget = isOpen ? 1 : 0;
    state.openIndex = isOpen ? openIndex : -1;
    if (!state.pointer || typeof state.pointer !== "object") state.pointer = { x: 0, y: 0 };
    if (!(state.accentTarget && state.accentTarget.isColor)) state.accentTarget = new THREE.Color();
    const d0 = scnNum(state.disp, 0);
    const ai = isOpen && openIndex >= 0 ? openIndex : wrapIndex(d0);
    state.accentIndex = ai;
    state.accentTarget.copy(cards[ai].color);

    const res = scnmStep(state, dt, rm);
    if (res && typeof res === "object" && res !== state && !Array.isArray(res)) Object.assign(state, res);

    // Accent (§7.3): read whatever representation motion.js keeps; lerp at rate 3 if it did not.
    if (!scnReadColor(state.accent, accentNow)) accentNow.copy(accentPrev);
    if (accentNow.equals(accentPrev) && !accentNow.equals(state.accentTarget)) {
      accentNow.lerp(state.accentTarget, 1 - Math.exp(-3 * dt));
      if (state.accent && state.accent.isColor) state.accent.copy(accentNow);
      else state.accent = accentNow.clone();
    }
    accentPrev.copy(accentNow);
  };

  const stepHover = (dt) => {
    const res = scnmHover(state, dt, hovered, rm);
    if (Array.isArray(res) || ArrayBuffer.isView(res)) state.hover = res;
    else if (res && typeof res === "object" && res !== state) Object.assign(state, res);
  };

  const hoverOf = (i) => {
    const hv = state.hover;
    if (Array.isArray(hv) || ArrayBuffer.isView(hv)) return scnClamp01(scnNum(hv[i], 0));
    if (typeof hv === "number") return i === hoverCard ? scnClamp01(scnNum(hv, 0)) : 0;
    return 0;
  };

  // Returns the active glint for card i, or null (inactive outside −.4…1.6; off with reduced motion).
  const glintOf = (i) => {
    if (rm) return null;
    const g = state.glint;
    let v = NaN;
    if (Array.isArray(g) || ArrayBuffer.isView(g)) v = g[i];
    else if (typeof g === "number" && i === hoverCard) v = g;
    if (!Number.isFinite(v) || v <= -0.4 || v >= 1.6) return null;
    return v;
  };

  const emitHover = (value) => {
    for (const cb of listeners.hover) cb(value);
  };

  // Raycast (with last frame's matrices) against cards with alpha > .35 (§7.4).
  const pickHover = () => {
    let anyFlight = false;
    for (const card of cards) if (card.progress > 0 || card.flight) anyFlight = true;
    let next = null;
    if (mouse.inside && !isOpen && !anyFlight) {
      const rect = canvas.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        ndc.set(((mouse.cx - rect.left) / rect.width) * 2 - 1, -((mouse.cy - rect.top) / rect.height) * 2 + 1);
        if (Math.abs(ndc.x) <= 1 && Math.abs(ndc.y) <= 1) {
          raycaster.setFromCamera(ndc, camera);
          candidates.length = 0;
          for (const card of cards) if (card.mesh.visible && card.alpha > 0.35) candidates.push(card.mesh);
          hits.length = 0;
          if (candidates.length) raycaster.intersectObjects(candidates, false, hits);
          if (hits.length) next = hits[0].object.userData.scnIndex;
        }
      }
    }
    if (next !== hovered) {
      hovered = next;
      if (next !== null) hoverCard = next;
      emitHover(next);
    }
  };

  // ---- one frame ----------------------------------------------------------------

  const tick = (dt) => {
    stepMotion(dt);

    const disp = scnNum(state.disp, 0);
    const warp = rm ? 0 : scnNum(state.warp, 0);
    const spin = scnNum(state.spin, 0);
    const travel = scnNum(state.travel, 0);
    const openAmount = scnClamp01(scnNum(state.openAmount, 0));
    const look = state.look || {};
    const lx = rm ? 0 : scnNum(look.x, 0);
    const ly = rm ? 0 : scnNum(look.y, 0);

    // Pointer parallax (§7.3): x = look.y × .035, y = −look.x × .05 (zero under reduced motion).
    const rotX = rm ? 0 : scnNum(state.camRotX, ly * 0.035);
    const rotY = rm ? 0 : scnNum(state.camRotY, -lx * 0.05);
    camera.rotation.set(rotX, rotY, 0);
    camera.updateMatrixWorld();

    pickHover();
    stepHover(dt);
    advanceFlights(dt);

    let flightTarget = null;
    let anyFlight = false;
    for (const card of cards) if (card.progress > 0) anyFlight = true;
    if (anyFlight) flightTarget = scnmFlightTarget(camera, localSlot(), rig, viewH) || null;
    lookArg.x = lx;
    lookArg.y = ly;

    for (const card of cards) {
      const i = card.i;
      const mesh = card.mesh;
      const X = dataSlotX(i, disp);
      const h = hoverOf(i);
      const p = scnClamp01(card.progress);
      scnVisibility(X, openAmount, p, vis);
      let alpha = vis.alpha;
      scnPlace(card.pose, X, rig, warp, spin, h);
      let scale = card.pose.scale;

      if (p > 0 && flightTarget) {
        flightCard.i = i;
        flightCard.index = i;
        flightCard.mesh = mesh;
        flightCard.position.copy(card.pose.position);
        flightCard.quaternion.copy(card.pose.quaternion);
        flightCard.scale.setScalar(scale);
        const res = scnmFlightPose(flightCard, flightTarget, p, lookArg, card.roll, rm);
        const src = res && typeof res === "object" ? res : flightCard;
        if (!scnReadVec3(src.position || src.pos, mesh.position)) mesh.position.copy(flightCard.position);
        if (!scnReadQuat(src.quaternion || src.quat, mesh.quaternion)) mesh.quaternion.copy(flightCard.quaternion);
        if (typeof src.scale === "number" && Number.isFinite(src.scale)) scale = src.scale;
        else if (src.scale && Number.isFinite(src.scale.x)) scale = src.scale.x;
        // Alpha multiplier: motion.js's §14 cross-fade helper, else an alpha on the result,
        // else (reduced motion only) fade in with progress.
        let a = NaN;
        if (typeof scnmFlightFade === "function") a = scnmFlightFade(p, rm);
        else a = scnNum(src.alpha, scnNum(src.opacity, rm ? p : NaN));
        if (Number.isFinite(a)) alpha *= scnClamp01(a);
      } else {
        mesh.position.copy(card.pose.position);
        mesh.quaternion.copy(card.pose.quaternion);
      }
      mesh.scale.setScalar(scale);

      // Curvature (§7.4): straightens on hover, flattens as it flies.
      const k = 0.42 * (1 + warp * 0.9) * (1 - h * 0.25) * (1 - scnSmooth(0.12, 0.85, p));
      scnBend(card.geo, k);

      const u = card.mat.uniforms;
      const g = glintOf(i);
      u.uAlpha.value = alpha;
      u.uFog.value = vis.fog;
      u.uHover.value = h;
      u.uGlint.value = g === null ? -10 : g;

      card.alpha = alpha;
      mesh.visible = alpha >= 0.002;
      const flying = p > 0.02;
      card.mat.depthTest = !flying;
      card.mat.depthWrite = !flying;
      card.dist = mesh.position.lengthSq();
      card.flying = flying;
    }

    // Transparency order: spiral cards far → near, flying cards last (on top).
    order.sort((a, b) => b.dist - a.dist);
    for (let r = 0; r < order.length; r++) {
      const card = order[r];
      card.mesh.renderOrder = card.flying ? 1000 + Math.round(card.progress * 100) : r + 1;
    }

    // Background uniforms (§7.6)
    bu.uSpin.value = spin;
    bu.uDisp.value = disp;
    bu.uTravel.value = travel;
    bu.uOpen.value = openAmount;
    bu.uAccent.value.copy(accentNow);
    bu.uSeed.value = Math.random() * 1000;

    drawNow();

    // Notify (design.md Scene API)
    const front = dataFrontIndex(disp);
    const payload = { disp, front, barFill: scnClamp01(disp / (count - 1)) };
    for (const cb of listeners.frame) cb(payload);
    if (front !== lastFront) {
      lastFront = front;
      for (const cb of listeners.front) cb(front);
    }
  };

  // ---- loop gating (§7.1) ----------------------------------------------------------

  let raf = 0;
  let lastNow = 0;
  let onScreen = true;
  let pageVisible = document.visibilityState !== "hidden";

  const frame = (now) => {
    raf = requestAnimationFrame(frame);
    const dt = lastNow > 0 ? Math.min(0.05, (now - lastNow) / 1000) : 1 / 60;
    lastNow = now;
    if (!(dt > 0)) return;
    tick(dt);
  };

  const updateRunning = () => {
    const want = !disposed && onScreen && pageVisible;
    if (want && !raf) {
      lastNow = 0;
      raf = requestAnimationFrame(frame);
    } else if (!want && raf) {
      cancelAnimationFrame(raf);
      raf = 0;
      finishFlights();
    }
  };

  const onVisibility = () => {
    pageVisible = document.visibilityState !== "hidden";
    updateRunning();
  };
  document.addEventListener("visibilitychange", onVisibility);

  let io = null;
  if (typeof IntersectionObserver === "function") {
    io = new IntersectionObserver((entries) => {
      const e = entries[entries.length - 1];
      if (e) onScreen = e.isIntersecting;
      updateRunning();
    });
    io.observe(stageEl);
  }

  let ro = null;
  const onWindowResize = () => resize();
  if (typeof ResizeObserver === "function") {
    ro = new ResizeObserver(() => resize());
    ro.observe(stageEl);
  } else {
    window.addEventListener("resize", onWindowResize);
  }

  resize();
  updateRunning();

  // ---- API ---------------------------------------------------------------------

  const api = {
    setTarget(p) {
      const v = Number(p);
      if (!Number.isFinite(v)) return;
      state.target = Math.min(count - 1, Math.max(0, v));
    },
    getDisp() {
      return scnNum(state.disp, 0);
    },
    setTheme(name) {
      applyTheme(name);
    },
    setReducedMotion(value) {
      rm = !!value;
      state.rm = rm;
    },
    setPointer(x, y) {
      if (!state.pointer || typeof state.pointer !== "object") state.pointer = { x: 0, y: 0 };
      state.pointer.x = Math.max(-1, Math.min(1, scnNum(Number(x), 0)));
      state.pointer.y = Math.max(-1, Math.min(1, scnNum(Number(y), 0)));
    },
    open(index, getSlotRect) {
      if (typeof getSlotRect === "function") slotGetter = getSlotRect;
      const i = wrapIndex(index);
      if (disposed || i < 0) return Promise.resolve();
      if (isOpen && openIndex !== i) return api.switchTo(i);
      isOpen = true;
      openIndex = i;
      state.target = i;
      if (hovered !== null) {
        hovered = null;
        emitHover(null);
      }
      return startFlight(cards[i], 1);
    },
    switchTo(index) {
      const i = wrapIndex(index);
      if (disposed || i < 0) return Promise.resolve();
      if (!isOpen) return api.open(i);
      if (i === openIndex) return startFlight(cards[i], 1);
      const prev = openIndex;
      openIndex = i;
      state.target = i;
      if (prev >= 0) startFlight(cards[prev], 0);
      return startFlight(cards[i], 1);
    },
    close() {
      if (disposed) return Promise.resolve();
      isOpen = false;
      openIndex = -1;
      const pending = [];
      for (const card of cards) {
        if (card.progress > 0 || (card.flight && card.flight.to > 0)) pending.push(startFlight(card, 0));
      }
      return Promise.all(pending).then(() => undefined);
    },
    onHover(cb) {
      return addListener(listeners.hover, cb);
    },
    onFrontChange(cb) {
      return addListener(listeners.front, cb);
    },
    onFrame(cb) {
      return addListener(listeners.frame, cb);
    },
    resize() {
      resize();
    },
    // Read-only, for tools/verify.mjs: card i's projected screen bounds (client px) as drawn in
    // the last frame, from its bent vertices and current world matrix; null when hidden.
    debugCardRect(index) {
      const i = wrapIndex(index);
      if (disposed || i < 0) return null;
      const card = cards[i];
      if (!card || !card.mesh.visible) return null;
      card.mesh.updateMatrixWorld();
      const pos = card.geo.attributes.position;
      const cr = canvas.getBoundingClientRect();
      const v = new THREE.Vector3();
      let l = Infinity;
      let t = Infinity;
      let r = -Infinity;
      let b = -Infinity;
      for (let j = 0; j < pos.count; j++) {
        v.fromBufferAttribute(pos, j).applyMatrix4(card.mesh.matrixWorld).project(camera);
        const x = cr.left + ((v.x + 1) / 2) * cr.width;
        const y = cr.top + ((1 - v.y) / 2) * cr.height;
        if (x < l) l = x;
        if (x > r) r = x;
        if (y < t) t = y;
        if (y > b) b = y;
      }
      return { left: l, top: t, right: r, bottom: b, width: r - l, height: b - t, progress: scnClamp01(card.progress), alpha: scnNum(card.alpha, 0) };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      finishFlights();
      if (io) io.disconnect();
      if (ro) ro.disconnect();
      else window.removeEventListener("resize", onWindowResize);
      document.removeEventListener("visibilitychange", onVisibility);
      stageEl.removeEventListener("pointermove", onPointerMove);
      stageEl.removeEventListener("pointerdown", onPointerMove);
      stageEl.removeEventListener("pointerleave", onPointerLeave);
      for (const card of cards) {
        card.geo.dispose();
        card.mat.dispose();
        card.tex.dispose();
      }
      bgGeo.dispose();
      bgMat.dispose();
      renderer.dispose();
      listeners.hover.clear();
      listeners.front.clear();
      listeners.frame.clear();
    },
    isStub: false,
  };

  return api;
}
