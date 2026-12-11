// data.js — the 14 campaigns (Brief §9, photo URLs from Brief §1.1) and pure helpers.
// Plain top-level declarations only; every top-level name uses the "data" prefix.
// The block between the pure markers has no DOM access; tools/assemble.test.mjs mirrors it.

// @pure-begin
const dataCount = 14;

// Front card index: round(clamp(disp, 0, 13)) (Brief §5). Follows the displayed position.
function dataFrontIndex(disp) {
  const d = Number.isFinite(disp) ? disp : 0;
  return Math.round(Math.min(dataCount - 1, Math.max(0, d)));
}

// Spiral slot X for card j (Brief §7.2): X = (j - disp) mod 14, then X -= 14 when X > 11.5,
// so the card that just passed sits at negative X. Result lies in (-2.5, 11.5].
function dataSlotX(j, disp) {
  let x = (((j - disp) % dataCount) + dataCount) % dataCount;
  if (x > 11.5) x -= dataCount;
  return x;
}

// Card headline split on " / " (Brief §9), each line trimmed.
function dataSplitHeadline(text) {
  return String(text).trim().split(" / ").map((s) => s.trim());
}

// Short unit tokens that belong to the value when they follow a bare number,
// e.g. "30 s per exposure" -> value "30 s", label "per exposure".
const dataStatUnits = ["s", "ms", "h", "km"];

// One stat, e.g. "+42% ticket sales" -> value "+42%", label "ticket sales",
// prefix "+", num 42, decimals 0, suffix "%". value + " " + label === text.
// A unit token right after a bare number joins the value: "30 s" -> suffix " s".
function dataParseStat(text) {
  const t = String(text).trim();
  const m = /^(\S+)\s+(.*)$/.exec(t);
  let value = m ? m[1] : t;
  let label = m ? m[2] : "";
  const u = /^(\S+)\s+(.+)$/.exec(label);
  if (u && /^\D*?\d+(?:\.\d+)?$/.test(value) && dataStatUnits.includes(u[1])) {
    value = value + " " + u[1];
    label = u[2];
  }
  const n = /^(\D*?)(\d+(?:\.\d+)?)(.*)$/.exec(value);
  if (!n) return { text: t, value, label, prefix: "", num: null, decimals: 0, suffix: "" };
  const dot = n[2].indexOf(".");
  return {
    text: t,
    value,
    label,
    prefix: n[1],
    num: Number(n[2]),
    decimals: dot < 0 ? 0 : n[2].length - dot - 1,
    suffix: n[3],
  };
}

// Stats cell (Brief §9) -> one parsed stat per "; "-separated part (two per campaign).
function dataParseStats(cell) {
  return String(cell)
    .split("; ")
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map(dataParseStat);
}

// Value text for a count-up frame: prefix + n (fixed to the original decimals) + suffix.
// With n omitted it returns the final value, which equals stat.value.
function dataFormatStat(stat, n) {
  if (stat.num === null) return stat.value;
  const v = n === undefined ? stat.num : n;
  return stat.prefix + v.toFixed(stat.decimals) + stat.suffix;
}

// Raw Brief §9 row (+ §1.1 photo) -> campaign object with derived fields.
function dataBuildCampaign(raw, i) {
  const no = String(i + 1).padStart(2, "0");
  return {
    i,
    no,
    brand: raw.brand,
    title: raw.title,
    headline: raw.headline,
    headlineLines: dataSplitHeadline(raw.headline),
    layout: raw.layout,
    color: raw.color,
    ink: raw.ink,
    fy: raw.fy,
    role: raw.role,
    channels: raw.channels,
    year: raw.year,
    meta: raw.role + " · " + raw.channels + " · " + raw.year,
    caseNo: "Case " + no + " / " + dataCount + " · " + raw.year,
    stats: dataParseStats(raw.stats),
    caseText: raw.caseText,
    photoKey: raw.photoKey,
    photo: raw.photo,
  };
}
// @pure-end

// Brief §9 rows in spiral order; photoKey/photo from the matching Brief §1.1 row.
const dataRaw = [
  {
    brand: "Night Apex",
    title: "Late Brake, Early Apex",
    headline: "Late brake, / early apex.",
    layout: "band",
    color: "#D01C35",
    ink: "#FFF3F1",
    fy: 0.55,
    role: "Race campaign",
    channels: "TV · Digital · OOH",
    year: "2026",
    stats: "+42% ticket sales; 1 wet night shoot",
    caseText: "A night-race launch shot in one wet session. Every frame was lit by the circuit's own floodlights and the car's tail lights, nothing else.",
    photoKey: "01-night-apex",
    photo: "https://images.higgs.ai/?default=1&output=webp&url=https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261210_103550_87807193-0fab-4742-b4f7-923833265392.png&w=1400&q=85",
  },
  {
    brand: "Long Exposure",
    title: "Speed Connects Us",
    headline: "Speed / connects us.",
    layout: "full",
    color: "#FF5A3C",
    ink: "#FFF6F0",
    fy: 0.6,
    role: "Series film, stills",
    channels: "Film · Social · OOH",
    year: "2026",
    stats: "9M film views; 30 s per exposure",
    caseText: "A night series told only in light. Thirty-second exposures turn every lap into one red line across the city.",
    photoKey: "06-trails",
    photo: "https://images.higgs.ai/?default=1&output=webp&url=https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261210_103610_5d11ee19-9499-4179-90fc-1413a5efc8ba.png&w=1400&q=85",
  },
  {
    brand: "Flagfall",
    title: "Finish Is a Mindset",
    headline: "Finish / is a mindset",
    layout: "side",
    color: "#E5E5E0",
    ink: "#141414",
    fy: 0.4,
    role: "Brand platform",
    channels: "OOH · Print · Social",
    year: "2026",
    stats: "18k new members; +27% renewals",
    caseText: "A members' club for amateur racers. One flag, one idea: the last lap is the one people remember.",
    photoKey: "05-flag",
    photo: "https://images.higgs.ai/?default=1&output=webp&url=https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261210_103607_548f6621-24b2-4d58-b632-ad355220074b.png&w=1400&q=85",
  },
  {
    brand: "Paddle Shift",
    title: "Control Creates Freedom",
    headline: "Control / creates freedom.",
    layout: "band",
    color: "#A3967F",
    ink: "#141414",
    fy: 0.45,
    role: "Product launch, CGI",
    channels: "Digital · Retail · Social",
    year: "2025",
    stats: "2 days to sell out; 4.9 average rating",
    caseText: "Launch campaign for a sim-racing wheel built like the real thing. We filmed it in a real cockpit and never told anyone which was which.",
    photoKey: "04-wheel",
    photo: "https://images.higgs.ai/?default=1&output=webp&url=https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261210_103603_e0ef6452-7d30-4d20-ad53-7508a7bab5bf.png&w=1400&q=85",
  },
  {
    brand: "Kerbline",
    title: "Grip Builds Speed",
    headline: "Grip / builds speed.",
    layout: "full",
    color: "#B3122B",
    ink: "#FFF1F1",
    fy: 0.45,
    role: "Campaign, OOH",
    channels: "OOH · Print · Retail",
    year: "2025",
    stats: "+31% season sales; 600 garage posters",
    caseText: "Tyres sold the honest way: stacked, scuffed and shot after a full race weekend, with the rubber still warm.",
    photoKey: "03-tyres",
    photo: "https://images.higgs.ai/?default=1&output=webp&url=https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261210_103559_56e5d0e1-0ef8-4705-a4d9-78c8dbbfac67.png&w=1400&q=85",
  },
  {
    brand: "Pit Nine",
    title: "Same Passion",
    headline: "Same / passion.",
    layout: "side",
    color: "#7A1020",
    ink: "#FFEDEF",
    fy: 0.5,
    role: "Team identity",
    channels: "Film · Social · Print",
    year: "2025",
    stats: "3× sponsor enquiries; 1 garage",
    caseText: "A new identity for a privateer team that works out of one garage. The car stays under its cover until the lights go out.",
    photoKey: "07-garage",
    photo: "https://images.higgs.ai/?default=1&output=webp&url=https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261210_103613_2dad73ed-2d8b-44aa-a248-9b17ed03f6bc.png&w=1400&q=85",
  },
  {
    brand: "Visor Labs",
    title: "Built for More",
    headline: "Built / for more.",
    layout: "band",
    color: "#E5E5E0",
    ink: "#141414",
    fy: 0.4,
    role: "Product film, stills",
    channels: "TV · Digital · Retail",
    year: "2025",
    stats: "12M impressions; 9 months of testing",
    caseText: "A helmet launch filmed like a portrait. Rim light, a quiet workbench and a shell that took nine months to get right.",
    photoKey: "02-helmet",
    photo: "https://images.higgs.ai/?default=1&output=webp&url=https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261210_103556_66fe5b44-a84d-4105-859f-7d5cdcc89421.png&w=1400&q=85",
  },
  {
    brand: "Gravel Hour",
    title: "Different Conditions",
    headline: "Different / conditions.",
    layout: "full",
    color: "#A3967F",
    ink: "#141414",
    fy: 0.5,
    role: "Rally campaign",
    channels: "Film · OOH · Social",
    year: "2024",
    stats: "+58% spectators; 14 forest stages",
    caseText: "A rally series sold on the one thing the track can't give you: weather, dust and a forest stage at golden hour.",
    photoKey: "08-rally",
    photo: "https://images.higgs.ai/?default=1&output=webp&url=https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261210_103615_a2bbd679-09fc-4324-b160-cc8f03da5fde.png&w=1400&q=85",
  },
  {
    brand: "Kart Nove",
    title: "Start Small, Brake Late",
    headline: "Start small, / brake late",
    layout: "side",
    color: "#FF5A3C",
    ink: "#FFF6F0",
    fy: 0.55,
    role: "Campaign, stills",
    channels: "OOH · Social",
    year: "2024",
    stats: "2.1k new juniors; +40% weekend bookings",
    caseText: "A karting school for kids who already know every racing line. Shot at track level, where the drivers sit.",
    photoKey: "09-kart",
    photo: "https://images.higgs.ai/?default=1&output=webp&url=https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261210_103619_7c4b6eb1-5b11-47ec-926f-5cd2b0c31bc0.png&w=1400&q=85",
  },
  {
    brand: "Rosso 62",
    title: "Old Soul, New Lap",
    headline: "Old soul, / new lap.",
    layout: "band",
    color: "#949291",
    ink: "#111111",
    fy: 0.55,
    role: "Heritage film",
    channels: "Film · Print · Events",
    year: "2024",
    stats: "640k film views; 62 years later",
    caseText: "A restored 1962 roadster brought back to the paddock it raced from. Shot on film, in the morning, with the doors open.",
    photoKey: "10-roadster",
    photo: "https://images.higgs.ai/?default=1&output=webp&url=https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261210_103621_c9ec1a28-4ac5-4385-b0c3-02acaf769155.png&w=1400&q=85",
  },
  {
    brand: "Lights Out",
    title: "Five Reds, Then Go",
    headline: "Five reds, / then go.",
    layout: "full",
    color: "#D01C35",
    ink: "#FFF3F1",
    fy: 0.35,
    role: "Season opener",
    channels: "TV · Cinema · OOH",
    year: "2023",
    stats: "21M live viewers; 5 seconds of silence",
    caseText: "The season opener told in the five seconds before the start. Five red lights, one empty grid and a stadium holding its breath.",
    photoKey: "11-lights",
    photo: "https://images.higgs.ai/?default=1&output=webp&url=https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261210_103624_6c529109-b869-4a9e-8a79-9940eb36a9d8.png&w=1400&q=85",
  },
  {
    brand: "Hot Disc",
    title: "Stop Harder",
    headline: "Stop / harder",
    layout: "side",
    color: "#F2F0EA",
    ink: "#B3122B",
    fy: 0.5,
    role: "Product campaign",
    channels: "Print · Digital",
    year: "2023",
    stats: "+36% dealer orders; 900° disc temperature",
    caseText: "Carbon brakes photographed at working temperature. We waited for the disc to glow, then had four seconds to shoot.",
    photoKey: "12-brake",
    photo: "https://images.higgs.ai/?default=1&output=webp&url=https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261210_103631_95849c33-33f8-4b00-95df-c694e8d67d8e.png&w=1400&q=85",
  },
  {
    brand: "Dune Seven",
    title: "Sand in the Gearbox",
    headline: "Sand in / the gearbox.",
    layout: "band",
    color: "#C9A27A",
    ink: "#141414",
    fy: 0.5,
    role: "Rally raid film",
    channels: "Film · OOH · Social",
    year: "2023",
    stats: "7 days in the dunes; 3M organic views",
    caseText: "Seven days, one truck and a desert that rewrites the route every night. The film is cut from 40 hours of onboard footage.",
    photoKey: "13-desert",
    photo: "https://images.higgs.ai/?default=1&output=webp&url=https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261210_103634_fc54e337-e03a-4486-91ae-ee19bd8e3167.png&w=1400&q=85",
  },
  {
    brand: "Pitwall Radio",
    title: "Box, Box, Box",
    headline: "Box, / box, box.",
    layout: "full",
    color: "#7A1020",
    ink: "#FFEDEF",
    fy: 0.5,
    role: "Podcast identity",
    channels: "Audio · Social · OOH",
    year: "2023",
    stats: "480k weekly listeners; +64% subscribers",
    caseText: "An identity for a race-strategy podcast. Every poster is a blank pit board, filled in live by listeners on race day.",
    photoKey: "14-pitboard",
    photo: "https://images.higgs.ai/?default=1&output=webp&url=https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261210_103636_540ca6b3-615b-4d3a-a0ec-05344061293f.png&w=1400&q=85",
  },
];

const dataCampaigns = dataRaw.map(dataBuildCampaign);
