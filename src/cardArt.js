// cardArt.js — Brief §8 card art (1024 × 640 canvas per campaign), §1.1 photo load, §1.2 font wait.
// Part rules: top-level declarations only, every name prefixed "art". No work runs at top level.
//
// Font stretch uses the canvas keyword values, which map to the variable font's wdth axis
// like CSS: "condensed" = 75 %, "extra-condensed" = 62.5 % (inside the 50–150 % range declared
// by the "Anybody Variable" @font-face).

const artW = 1024;
const artH = 640;
const artM = 30;
const artFamily = '"Anybody Variable", system-ui, sans-serif';

let artFontsPromise = null;

// Sets weight, size and stretch. ctx.fontStretch is applied after ctx.font because setting
// the shorthand resets the stretch. Where fontStretch is missing, the keyword is tried in the
// shorthand; an unparsable value is ignored by the canvas, leaving the plain font in place.
function artSetFont(ctx, weight, stretch, px) {
  const base = weight + " " + px + "px " + artFamily;
  ctx.font = base;
  if ("fontStretch" in ctx) {
    ctx.fontStretch = stretch || "normal";
  } else if (stretch && stretch !== "normal") {
    ctx.font = weight + " " + stretch + " " + px + "px " + artFamily;
  }
}

// Letter-spacing in em (e.g. -0.025 for −2.5 %). Skipped where ctx.letterSpacing is unsupported.
function artSetSpacing(ctx, em, px) {
  if ("letterSpacing" in ctx) {
    ctx.letterSpacing = (em ? (em * px).toFixed(2) : "0") + "px";
  }
}

function artTextWidth(ctx, text, weight, stretch, px, spacingEm) {
  ctx.save();
  artSetFont(ctx, weight, stretch, px);
  artSetSpacing(ctx, spacingEm || 0, px);
  const w = ctx.measureText(text).width;
  ctx.restore();
  return w;
}

// Shrinks the font 2 px at a time from startPx until every line fits maxW. Returns the px size.
function artFit(ctx, lines, maxW, startPx, weight, stretch, spacingEm, minPx) {
  const floor = minPx || 10;
  let px = startPx;
  while (px > floor) {
    let widest = 0;
    for (let i = 0; i < lines.length; i++) {
      widest = Math.max(widest, artTextWidth(ctx, lines[i], weight, stretch, px, spacingEm));
    }
    if (widest <= maxW) break;
    px -= 2;
  }
  return px;
}

function artRoundRect(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r || 0, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.arcTo(x + w, y, x + w, y + rr, rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
  ctx.lineTo(x + rr, y + h);
  ctx.arcTo(x, y + h, x, y + h - rr, rr);
  ctx.lineTo(x, y + rr);
  ctx.arcTo(x, y, x + rr, y, rr);
  ctx.closePath();
}

// Cover-fits img into box {x, y, w, h, r} inside a rounded clip. fy is the vertical focus
// (0 = top of the photo, 1 = bottom); horizontal is centred. Without an image the box is
// filled with fillColor (the campaign colour on load errors).
function artDrawPhoto(ctx, img, box, fy, fillColor) {
  ctx.save();
  artRoundRect(ctx, box.x, box.y, box.w, box.h, box.r || 0);
  ctx.clip();
  const iw = img ? img.naturalWidth || img.width || 0 : 0;
  const ih = img ? img.naturalHeight || img.height || 0 : 0;
  if (iw > 0 && ih > 0) {
    const s = Math.max(box.w / iw, box.h / ih);
    const dw = iw * s;
    const dh = ih * s;
    const f = Math.min(1, Math.max(0, typeof fy === "number" ? fy : 0.5));
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, box.x + (box.w - dw) / 2, box.y + (box.h - dh) * f, dw, dh);
  } else if (fillColor) {
    ctx.fillStyle = fillColor;
    ctx.fillRect(box.x, box.y, box.w, box.h);
  }
  ctx.restore();
}

// Brand label: ring dot (outer radius size × .36 in inkColor, inner dot radius = outer × .42 in
// cardColor) then the name (weight 800, condensed, letter-spacing −2 %, font size = size).
// (x, y): y is the vertical centre; x is the left edge, right edge or centre per align
// ("left" | "right" | "center"). Returns the label's total width.
function artPill(ctx, name, x, y, size, inkColor, cardColor, align) {
  ctx.save();
  artSetFont(ctx, 800, "condensed", size);
  artSetSpacing(ctx, -0.02, size);
  const tw = ctx.measureText(name).width;
  const capM = ctx.measureText("H");
  const cap = capM && capM.actualBoundingBoxAscent > 0 ? capM.actualBoundingBoxAscent : size * 0.7;
  const r = size * 0.36;
  const gap = size * 0.3;
  const total = r * 2 + gap + tw;
  const left = align === "right" ? x - total : align === "center" ? x - total / 2 : x;
  ctx.fillStyle = inkColor;
  ctx.beginPath();
  ctx.arc(left + r, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = cardColor;
  ctx.beginPath();
  ctx.arc(left + r, y, r * 0.42, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = inkColor;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(name, left + r * 2 + gap, y + cap / 2);
  ctx.restore();
  return total;
}

function artLines(campaign) {
  if (Array.isArray(campaign.headlineLines) && campaign.headlineLines.length) {
    return campaign.headlineLines.slice();
  }
  return [String(campaign.title || campaign.brand || "")];
}

// band: photo (30, 168) → bottom/right margins, radius 20; headline centred in the top 168 px.
function artLayoutBand(ctx, c, img) {
  artDrawPhoto(ctx, img, { x: artM, y: 168, w: artW - artM * 2, h: artH - 168 - artM, r: 20 }, c.fy, c.color);
  const lines = artLines(c);
  const px = artFit(ctx, lines, 640, 70, 800, "condensed", -0.025);
  const lh = px * 0.94;
  ctx.save();
  artSetFont(ctx, 800, "condensed", px);
  artSetSpacing(ctx, -0.025, px);
  ctx.fillStyle = c.ink;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const y0 = 168 / 2 - ((lines.length - 1) * lh) / 2;
  for (let i = 0; i < lines.length; i++) ctx.fillText(lines[i], 42, y0 + i * lh);
  ctx.restore();
  artPill(ctx, c.brand, artW - 40, 64, 38, c.ink, c.color, "right");
}

// side: photo x 250 → right margin, full height inside the margins, radius 20; upper-case
// headline rotated −90°, running up the left strip from (38, 606).
function artLayoutSide(ctx, c, img) {
  artDrawPhoto(ctx, img, { x: 250, y: artM, w: artW - artM - 250, h: artH - artM * 2, r: 20 }, c.fy, c.color);
  const lines = artLines(c).map((s) => s.toUpperCase());
  const px = artFit(ctx, lines, 606 - artM, 116, 900, "extra-condensed", 0);
  const lh = px * 0.88;
  ctx.save();
  ctx.translate(38, 606);
  ctx.rotate(-Math.PI / 2);
  artSetFont(ctx, 900, "extra-condensed", px);
  artSetSpacing(ctx, 0, px);
  ctx.fillStyle = c.ink;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  for (let i = 0; i < lines.length; i++) ctx.fillText(lines[i], 0, i * lh);
  ctx.restore();
  artPill(ctx, c.brand, artW - 56, 74, 32, "#ffffff", c.color, "right");
}

// full: photo inside 18 px (radius 22) with a dark gradient, white headline bottom-left,
// solid campaign-colour pill at the top right holding the ring-dot label.
function artLayoutFull(ctx, c, img) {
  const box = { x: 18, y: 18, w: artW - 36, h: artH - 36, r: 22 };
  artDrawPhoto(ctx, img, box, c.fy, c.color);
  ctx.save();
  artRoundRect(ctx, box.x, box.y, box.w, box.h, box.r);
  ctx.clip();
  const g = ctx.createLinearGradient(0, box.y, 0, box.y + box.h);
  g.addColorStop(0.38, "rgba(0,0,0,0)");
  g.addColorStop(1, "rgba(0,0,0,0.62)");
  ctx.fillStyle = g;
  ctx.fillRect(box.x, box.y, box.w, box.h);
  ctx.restore();

  const lines = artLines(c);
  const px = artFit(ctx, lines, artW - 58 * 2, 76, 800, "condensed", -0.03);
  const lh = px * 0.92;
  ctx.save();
  artSetFont(ctx, 800, "condensed", px);
  artSetSpacing(ctx, -0.03, px);
  ctx.fillStyle = "#ffffff";
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  const last = artH - 62;
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], 58, last - (lines.length - 1 - i) * lh);
  }
  ctx.restore();

  const size = 30;
  const nameW = artTextWidth(ctx, c.brand, 800, "condensed", size, -0.02);
  const pw = nameW + 70;
  const ph = 54;
  const px0 = artW - 40 - pw;
  const py0 = 40;
  ctx.save();
  ctx.fillStyle = c.color;
  artRoundRect(ctx, px0, py0, pw, ph, 27);
  ctx.fill();
  ctx.restore();
  artPill(ctx, c.brand, px0 + pw / 2, py0 + ph / 2, size, c.ink, c.color, "center");
}

// Full redraw: background = campaign colour, then the campaign's layout. img may be null.
function artDraw(ctx, c, img) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.fillStyle = c.color;
  ctx.fillRect(0, 0, artW, artH);
  if (c.layout === "side") artLayoutSide(ctx, c, img);
  else if (c.layout === "full") artLayoutFull(ctx, c, img);
  else artLayoutBand(ctx, c, img);
  ctx.restore();
}

// Resolves with the loaded image, or null on error / missing URL. Never rejects.
function artLoadImage(url) {
  return new Promise((resolve) => {
    if (!url || typeof Image === "undefined") {
      resolve(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.onload = () => resolve(img.naturalWidth > 0 ? img : null);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

// Brief §1.2: wait for both weights before drawing the final art. Failures are swallowed.
// Shared by all cards (one pair of loads per page).
function artFontsReady() {
  if (!artFontsPromise) {
    const fonts = typeof document !== "undefined" ? document.fonts : null;
    if (!fonts || typeof fonts.load !== "function") {
      artFontsPromise = Promise.resolve();
    } else {
      const load = (spec) => {
        try {
          return Promise.resolve(fonts.load(spec)).catch(() => null);
        } catch (e) {
          return Promise.resolve(null);
        }
      };
      artFontsPromise = Promise.all([
        load('800 64px "Anybody Variable"'),
        load('900 100px "Anybody Variable"'),
      ]).then(() => undefined);
    }
  }
  return artFontsPromise;
}

// Creates the 1024 × 640 card canvas. It is filled with the campaign colour immediately; the
// photo loads with crossOrigin "anonymous", and once both fonts and photo have settled the full
// layout is drawn and `ready` resolves with this card object (photoLoaded tells whether the
// photo drew). On a photo error the photo box is filled with the campaign colour. `ready` never
// rejects.
function artCreateCard(campaign) {
  const canvas = document.createElement("canvas");
  canvas.width = artW;
  canvas.height = artH;
  const ctx = canvas.getContext("2d");
  const card = { canvas, campaign, photoLoaded: false, ready: null };
  if (ctx) {
    ctx.fillStyle = campaign.color;
    ctx.fillRect(0, 0, artW, artH);
  }
  card.ready = Promise.all([artFontsReady(), artLoadImage(campaign.photo)])
    .then((res) => {
      const img = res[1];
      card.photoLoaded = !!img;
      if (ctx) artDraw(ctx, campaign, img);
      return card;
    })
    .catch(() => card);
  return card;
}
