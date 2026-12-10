// Compares how large each world's environment props are relative to the tile
// they sit on. Run with: node design/scale-audit.mjs
import { readFile } from "node:fs/promises";

const PLANET_RADIUS = 4.45;
const TILE_COUNT = 5882;

// Mean H3 res-2 cell on this globe, treated as a regular hexagon.
const cellArea = (4 * Math.PI * PLANET_RADIUS ** 2) / TILE_COUNT;
const circumradius = Math.sqrt((2 * cellArea) / (3 * Math.sqrt(3)));
const inradius = circumradius * (Math.sqrt(3) / 2);

// v1 renders one regular prototype scaled by tileScale() = angle * R * 0.93,
// with shape radius 0.88 plus bevelSize 0.105.
const v1TileCircumradius = 0.985 * circumradius * 0.93;
const v1TileInradius = v1TileCircumradius * (Math.sqrt(3) / 2);

// surfaceMatrix() multiplies every v1 prop scale by this magic constant.
const V1_PROP_SCALE = 1.28;

// name, geometry radius, geometry height, max instance scale xz, max scale y, scatter offset
const v1Props = [
  ["mountain peak", 0.07, 0.24, 1.25, 1.7, 0.09],
  ["snow cap", 0.07, 0.09, 0.575, 0.36, 0.09],
  ["broadleaf crown", 0.052, 0.104, 1.06, 1.1, 0.06],
  ["pine crown", 0.055, 0.13, 0.72, 1.0, 0.06],
  ["tree trunk", 0.02, 0.12, 0.85, 1.35, 0.06],
  ["desert outcrop", 0.055, 0.11, 1.15, 1.25, 0.0525],
  ["ice spire", 0.05, 0.1, 0.6, 1.55, 0.05],
  ["grass blade", 0.008, 0.09, 0.55, 1.35, 0.08],
  ["settlement dome", 0.122, 0.122, 1.0, 1.0, 0.0],
];

const v1Rows = v1Props.map(([name, r, h, sx, sy, jitter]) => {
  const scale = name === "settlement dome" ? 1.82 : V1_PROP_SCALE;
  const worldRadius = r * sx * scale;
  const worldHeight = h * sy * scale;
  const reach = worldRadius + (name === "settlement dome" ? 0 : jitter * scale);
  return {
    prop: name,
    "radius/inradius": +(worldRadius / v1TileInradius).toFixed(2),
    "height/inradius": +(worldHeight / v1TileInradius).toFixed(2),
    "reach/inradius": +(reach / v1TileInradius).toFixed(2),
    contained: reach <= v1TileInradius ? "yes" : "NO",
  };
});

// --- v2: read the live budget table so this can never drift out of sync ------
const source = await readFile(
  new URL("../app/three/environmentV2.ts", import.meta.url),
  "utf8",
);
const containment = Number(
  /const CONTAINMENT = ([\d.]+);/.exec(source)?.[1] ?? NaN,
);
const budgetBlock = /const BUDGET = \{([\s\S]*?)\n\} as const;/.exec(source)?.[1];
if (!budgetBlock || !Number.isFinite(containment)) {
  throw new Error("could not read CONTAINMENT / BUDGET from environmentV2.ts");
}

const v2Rows = [];
const entry = /(\w+):\s*\{\s*footprint:\s*([\d.]+),\s*height:\s*([\d.]+)\s*\}/g;
let match;
while ((match = entry.exec(budgetBlock)) !== null) {
  const [, name, footprint, height] = match;
  // scatter() places props at up to (inradius * CONTAINMENT - footprint), so
  // the outermost reach of any prop is exactly inradius * CONTAINMENT.
  const reach = Math.min(containment, Number(footprint));
  v2Rows.push({
    prop: name,
    "radius/inradius": Number(footprint),
    "height/inradius": Number(height),
    "reach/inradius": +reach.toFixed(2),
    contained: Number(footprint) <= containment ? "yes" : "NO",
  });
}

console.log(`H3 res-2 mean cell area     ${cellArea.toFixed(5)} world units^2`);
console.log(`mean tile circumradius      ${circumradius.toFixed(4)} world units`);
console.log(`mean tile inradius          ${inradius.toFixed(4)} world units`);
console.log(`v1 rendered tile inradius   ${v1TileInradius.toFixed(4)} world units`);
console.log(`ground-truth tile width     ~${((2 * inradius * 6371) / PLANET_RADIUS).toFixed(0)} km`);
console.log(`v2 containment budget       ${containment} of each tile's own inradius`);

console.log("\nV1 — hardcoded prototype sizes x 1.28, measured against one mean tile");
console.table(v1Rows);
const v1Bad = v1Rows.filter((row) => row.contained === "NO").length;
console.log(`  ${v1Bad} of ${v1Rows.length} prop classes leave their tile.`);

console.log("\nV2 — fractions of each tile's own measured inradius");
console.table(v2Rows);
const v2Bad = v2Rows.filter((row) => row.contained === "NO").length;
console.log(`  ${v2Bad} of ${v2Rows.length} prop classes leave their tile.`);

const tallestV1 = Math.max(...v1Rows.map((row) => row["height/inradius"]));
const tallestV2 = Math.max(...v2Rows.map((row) => row["height/inradius"]));
console.log(
  `\nTallest prop dropped from ${tallestV1}x to ${tallestV2}x the tile inradius ` +
    `(${(tallestV1 / tallestV2).toFixed(1)}x reduction).`,
);
