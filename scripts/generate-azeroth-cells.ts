import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import sharp from "sharp";
import {
  cellToBoundary,
  cellToChildren,
  cellToLatLng,
  getRes0Cells,
} from "h3-js";
import { H3_RESOLUTION } from "../app/three/planetCore";

/**
 * Bakes Azeroth's coastlines from the reference world map.
 *
 * The first atlas hand-typed coastline polygons as pixel coordinates. That
 * cannot produce an accurate outline — every landmass came out a smooth convex
 * blob, because a person typing two dozen points around a shape writes a
 * rounded ring, not a coastline with inlets and channels. It is also
 * unauditable: nothing ties the numbers back to the map.
 *
 * Sampling the image fixes both, and mirrors what generate-land-cells.ts
 * already does for Earth: measure offline, bake a constant-time lookup, keep
 * the source data out of the runtime bundle.
 *
 * Usage:
 *   npx tsx scripts/generate-azeroth-cells.ts [image] [--border=0.02] [--mask]
 */

const args = process.argv.slice(2);
const flags = new Map(
  args
    .filter((arg) => arg.startsWith("--"))
    .map((arg) => {
      const [key, value = "true"] = arg.slice(2).split("=");
      return [key, value] as const;
    }),
);
const SOURCE =
  args.find((arg) => !arg.startsWith("--")) ??
  "design/azeroth/WorldMap-World.jpg";

/**
 * Inset of the map window from the image edge, as a fraction of each axis.
 * Held as a fraction rather than absolute pixels so the source can be saved at
 * any resolution. The default trims the torn parchment edge and the corner
 * ornaments.
 */
const BORDER = Number(flags.get("border") ?? 0.02);

/** Longitude and latitude span the map is stretched across. */
const LNG_SPAN = 340;
const LAT_SPAN = 160;

/** Fraction of a cell's sampled area that must be land, as for Earth. */
const COVERAGE_THRESHOLD = 0.3;

/**
 * Outline of the painted map area, as fractions of the image.
 *
 * The aged parchment surrounding the artwork is the same warm yellow as land,
 * and where a continent runs near the edge the two touch, so no colour or
 * connectivity rule can separate them — the frame merges with Khaz Algar and
 * southern Pandaria into a single component.
 *
 * This is the one piece of geometry worth authoring by hand. A coastline
 * cannot be eyeballed, but "where does the artwork stop" is a loose curve that
 * only has to be approximately right, and it costs a dozen points instead of
 * hundreds. Everything outside it is parchment by definition.
 */
const MAP_BOUNDARY: readonly (readonly [number, number])[] = [
  [0.105, 0.13],
  [0.17, 0.07],
  [0.35, 0.05],
  [0.62, 0.046],
  [0.82, 0.062],
  [0.915, 0.115],
  [0.945, 0.25],
  [0.95, 0.55],
  [0.938, 0.78],
  [0.9, 0.86],
  [0.78, 0.888],
  [0.5, 0.895],
  [0.3, 0.888],
  [0.16, 0.855],
  [0.085, 0.72],
  [0.078, 0.35],
];

/** Standard ray cast, in normalised image coordinates. */
function insideMapArea(fx: number, fy: number) {
  let inside = false;
  for (
    let i = 0, j = MAP_BOUNDARY.length - 1;
    i < MAP_BOUNDARY.length;
    j = i, i += 1
  ) {
    const [xi, yi] = MAP_BOUNDARY[i];
    const [xj, yj] = MAP_BOUNDARY[j];
    if (
      yi > fy !== yj > fy &&
      fx < ((xj - xi) * (fy - yi)) / (yj - yi) + xi
    ) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * Region seeds as fractions of the map window, read off the printed labels.
 * A land cell takes whichever seed is nearest, which is unambiguous here
 * because every landmass is separated by open ocean.
 */
const regionSeeds = [
  { name: "Kalimdor", fx: 0.185, fy: 0.55 },
  { name: "Northrend", fx: 0.5, fy: 0.11 },
  { name: "Dragon Isles", fx: 0.79, fy: 0.16 },
  { name: "Broken Isles", fx: 0.585, fy: 0.42 },
  { name: "Kul Tiras", fx: 0.72, fy: 0.5 },
  { name: "Eastern Kingdoms", fx: 0.925, fy: 0.5 },
  { name: "Zandalar", fx: 0.555, fy: 0.63 },
  { name: "Pandaria", fx: 0.485, fy: 0.83 },
  { name: "Khaz Algar", fx: 0.295, fy: 0.83 },
];

const image = sharp(resolve(SOURCE));
const meta = await image.metadata();
const { data, info } = await image
  .ensureAlpha()
  .raw()
  .toBuffer({ resolveWithObject: true });

const MAP_LEFT = info.width * BORDER;
const MAP_RIGHT = info.width * (1 - BORDER);
const MAP_TOP = info.height * BORDER;
const MAP_BOTTOM = info.height * (1 - BORDER);

console.log(`Source ${SOURCE} — ${meta.width}x${meta.height}, border ${BORDER}`);

/**
 * Land is defined as "not sea", not by its own colour.
 *
 * Keying on land colour fails twice over. First, no single-pixel rule exists:
 * measured across the map, land runs g/r 0.59-0.94, ocean 0.72-1.09 and
 * parchment 0.67-0.95 — they overlap almost completely, because the artwork
 * shades every zone differently (Eastern Kingdoms alone spans yellow Westfall,
 * green Elwynn and red Searing Gorge). A yellow-only test drops the red zones
 * and Eastern Kingdoms shatters into islands.
 *
 * Second, and worse, rivers and lakes are painted in the same blue as the sea.
 * Any test that calls blue "water" cuts a continent in half wherever a river
 * crosses it.
 *
 * Flooding the sea instead fixes both. The sea is one connected body reachable
 * from open water; a river is not, provided the flood cannot squeeze down it.
 * An erosion step guarantees that: it strips anything narrower than the erosion
 * radius, which deletes rivers and thin inlets while a whole ocean survives.
 * Taking the largest surviving component then discards inland lakes, and a
 * constrained dilation puts the coastline back where it was.
 */
const WORK_SCALE = 2;
const workWidth = Math.floor(info.width / WORK_SCALE);
const workHeight = Math.floor(info.height / WORK_SCALE);
/** Below this many working-resolution pixels a blob is texture speckle. */
const MIN_COMPONENT_AREA = 600;
/**
 * Erosion radius, in working pixels. Must exceed half a river's width so the
 * sea flood cannot travel inland, and stay well under the width of a strait.
 */
const OCEAN_OPEN_RADIUS = 3;
/** Closes pin-holes the parchment texture punches through the ocean wash. */
const HOLE_FILL_RADIUS = 2;

/** Deliberately loose: erosion and the largest-component step clean up after it. */
function isOceanColour(x: number, y: number) {
  if (!insideMapArea(x / info.width, y / info.height)) return false;
  const index = (Math.round(y) * info.width + Math.round(x)) * info.channels;
  const r = data[index];
  const g = data[index + 1];
  const b = data[index + 2];
  if (r <= 0) return false;
  return r - b < 70 && g / r > 0.8;
}

const inMap = new Uint8Array(workWidth * workHeight);
const oceanRaw = new Uint8Array(workWidth * workHeight);
for (let y = 0; y < workHeight; y += 1) {
  for (let x = 0; x < workWidth; x += 1) {
    const sx = x * WORK_SCALE;
    const sy = y * WORK_SCALE;
    const index = y * workWidth + x;
    const inside =
      sx >= MAP_LEFT &&
      sx < MAP_RIGHT &&
      sy >= MAP_TOP &&
      sy < MAP_BOTTOM &&
      insideMapArea(sx / info.width, sy / info.height);
    inMap[index] = inside ? 1 : 0;
    oceanRaw[index] = inside && isOceanColour(sx, sy) ? 1 : 0;
  }
}

function erode(source: Uint8Array, radius: number) {
  let current = source;
  for (let step = 0; step < radius; step += 1) {
    const next = new Uint8Array(current.length);
    for (let y = 0; y < workHeight; y += 1) {
      for (let x = 0; x < workWidth; x += 1) {
        const index = y * workWidth + x;
        if (current[index] !== 1) continue;
        const up = y > 0 ? current[index - workWidth] : 1;
        const down = y < workHeight - 1 ? current[index + workWidth] : 1;
        const left = x > 0 ? current[index - 1] : 1;
        const right = x < workWidth - 1 ? current[index + 1] : 1;
        next[index] = up && down && left && right ? 1 : 0;
      }
    }
    current = next;
  }
  return current;
}

function dilate(source: Uint8Array, radius: number) {
  let current = source;
  for (let step = 0; step < radius; step += 1) {
    const next = Uint8Array.from(current);
    for (let y = 0; y < workHeight; y += 1) {
      for (let x = 0; x < workWidth; x += 1) {
        const index = y * workWidth + x;
        if (current[index] === 1) continue;
        const up = y > 0 && current[index - workWidth] === 1;
        const down = y < workHeight - 1 && current[index + workWidth] === 1;
        const left = x > 0 && current[index - 1] === 1;
        const right = x < workWidth - 1 && current[index + 1] === 1;
        if (up || down || left || right) next[index] = 1;
      }
    }
    current = next;
  }
  return current;
}

/** Grows a mask back out, but only into pixels the mask was allowed to occupy. */
function dilateWithin(source: Uint8Array, allowed: Uint8Array, radius: number) {
  let current = Uint8Array.from(source);
  for (let step = 0; step < radius; step += 1) {
    const next = Uint8Array.from(current);
    for (let y = 0; y < workHeight; y += 1) {
      for (let x = 0; x < workWidth; x += 1) {
        const index = y * workWidth + x;
        if (current[index] === 1 || allowed[index] !== 1) continue;
        const up = y > 0 && current[index - workWidth] === 1;
        const down = y < workHeight - 1 && current[index + workWidth] === 1;
        const left = x > 0 && current[index - 1] === 1;
        const right = x < workWidth - 1 && current[index + 1] === 1;
        if (up || down || left || right) next[index] = 1;
      }
    }
    current = next;
  }
  return current;
}

/** Iterative flood fill; recursion would blow the stack at this size. */
function flood(
  mask: Uint8Array,
  seen: Uint8Array,
  start: number,
  value: number,
) {
  const pixels: number[] = [];
  const stack = [start];
  seen[start] = 1;
  while (stack.length > 0) {
    const index = stack.pop()!;
    pixels.push(index);
    const x = index % workWidth;
    const y = (index - x) / workWidth;
    const neighbours = [
      x > 0 ? index - 1 : -1,
      x < workWidth - 1 ? index + 1 : -1,
      y > 0 ? index - workWidth : -1,
      y < workHeight - 1 ? index + workWidth : -1,
    ];
    for (const next of neighbours) {
      if (next < 0 || seen[next] || mask[next] !== value) continue;
      seen[next] = 1;
      stack.push(next);
    }
  }
  return pixels;
}

// Close first. The parchment texture punches thousands of pin-holes through
// the ocean wash, and eroding straight away would eat the sea outward from
// every one of them — the first attempt left only 8% of the ocean standing and
// two thirds of the world came back as land.
const oceanClosed = erode(dilate(oceanRaw, HOLE_FILL_RADIUS), HOLE_FILL_RADIUS);
const opened = erode(oceanClosed, OCEAN_OPEN_RADIUS);

// Largest surviving body is the sea; anything else is an inland lake.
const seaSeen = new Uint8Array(opened.length);
let seaPixels: number[] = [];
for (let index = 0; index < opened.length; index += 1) {
  if (opened[index] !== 1 || seaSeen[index]) continue;
  const pixels = flood(opened, seaSeen, index, 1);
  if (pixels.length > seaPixels.length) seaPixels = pixels;
}
const seaCore = new Uint8Array(opened.length);
for (const pixel of seaPixels) seaCore[pixel] = 1;

const sea = dilateWithin(seaCore, oceanClosed, OCEAN_OPEN_RADIUS);

const landMask = new Uint8Array(sea.length);
for (let index = 0; index < sea.length; index += 1) {
  landMask[index] = inMap[index] === 1 && sea[index] === 0 ? 1 : 0;
}

let removedSpeckle = 0;
const speckleSeen = new Uint8Array(landMask.length);
for (let index = 0; index < landMask.length; index += 1) {
  if (landMask[index] !== 1 || speckleSeen[index]) continue;
  const pixels = flood(landMask, speckleSeen, index, 1);
  if (pixels.length < MIN_COMPONENT_AREA) {
    for (const pixel of pixels) landMask[pixel] = 0;
    removedSpeckle += pixels.length;
  }
}

console.log(
  `Sea ${seaPixels.length} px opened at radius ${OCEAN_OPEN_RADIUS}, ` +
    `removed ${removedSpeckle} px of speckle`,
);

function isLandPixel(x: number, y: number) {
  const wx = Math.round(x / WORK_SCALE);
  const wy = Math.round(y / WORK_SCALE);
  if (wx < 0 || wy < 0 || wx >= workWidth || wy >= workHeight) return false;
  return landMask[wy * workWidth + wx] === 1;
}

/** Inverse of the atlas projection: lat/lng back to a pixel on the map. */
function toPixel(lat: number, lng: number) {
  const x =
    MAP_LEFT + ((lng + LNG_SPAN / 2) / LNG_SPAN) * (MAP_RIGHT - MAP_LEFT);
  const y =
    MAP_TOP + ((LAT_SPAN / 2 - lat) / LAT_SPAN) * (MAP_BOTTOM - MAP_TOP);
  return { x, y };
}

/** Same area-sampling rule as the Earth generator. */
function landCoverage(cell: string, lat: number, lng: number) {
  const boundary = cellToBoundary(cell);
  const centre = toPixel(lat, lng);
  let hits = isLandPixel(centre.x, centre.y) ? 1 : 0;
  let total = 1;

  for (let index = 0; index < boundary.length; index += 1) {
    const [vertexLat, vertexLng] = boundary[index];
    const [nextLat, nextLng] = boundary[(index + 1) % boundary.length];
    const samples: [number, number][] = [
      [lat + (vertexLat - lat) * 0.78, lng + (vertexLng - lng) * 0.78],
      [
        lat + ((vertexLat + nextLat) / 2 - lat) * 0.78,
        lng + ((vertexLng + nextLng) / 2 - lng) * 0.78,
      ],
    ];
    for (const [sampleLat, sampleLng] of samples) {
      const point = toPixel(sampleLat, sampleLng);
      if (isLandPixel(point.x, point.y)) hits += 1;
      total += 1;
    }
  }

  return hits / total;
}

const seeds = regionSeeds.map((seed) => ({
  name: seed.name,
  lng: seed.fx * LNG_SPAN - LNG_SPAN / 2,
  lat: LAT_SPAN / 2 - seed.fy * LAT_SPAN,
}));

function nearestRegion(lat: number, lng: number) {
  let best = seeds[0].name;
  let bestDistance = Infinity;
  for (const seed of seeds) {
    const dLat = lat - seed.lat;
    const dLng = (lng - seed.lng) * Math.cos((lat * Math.PI) / 180);
    const distance = dLat * dLat + dLng * dLng;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = seed.name;
    }
  }
  return best;
}

const cells = getRes0Cells().flatMap((cell) =>
  cellToChildren(cell, H3_RESOLUTION),
);

const assignments: [string, string][] = [];
const tally = new Map<string, number>();

for (const cell of cells) {
  const [lat, lng] = cellToLatLng(cell);
  if (landCoverage(cell, lat, lng) < COVERAGE_THRESHOLD) continue;
  const region = nearestRegion(lat, lng);
  assignments.push([cell, region]);
  tally.set(region, (tally.get(region) ?? 0) + 1);
}

assignments.sort((a, b) => (a[0] < b[0] ? -1 : 1));

const output = resolve("app/data/azerothCells.ts");
await mkdir(dirname(output), { recursive: true });
await writeFile(
  output,
  [
    "// Generated by scripts/generate-azeroth-cells.ts.",
    `// Resolution-2 cells sampled from ${SOURCE}.`,
    "// Do not edit by hand — re-run the generator instead.",
    "export const AZEROTH_REGION_CELLS = new Map<string, string>(",
    `  ${JSON.stringify(assignments)} as [string, string][],`,
    ");",
    "",
  ].join("\n"),
  "utf8",
);

const landPercent = ((assignments.length / cells.length) * 100).toFixed(1);
console.log(`\nLand cells: ${assignments.length} of ${cells.length} (${landPercent}%)`);
for (const [name, count] of [...tally].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${String(count).padStart(4)}  ${name}`);
}
console.log(`\nWrote ${output}`);

/**
 * Optional visual check. Writes the pixel classification next to the source so
 * the colour rule can be eyeballed rather than trusted — the thresholds above
 * were derived from a handful of samples and deserve a look.
 */
if (flags.has("mask")) {
  const maskWidth = workWidth;
  const maskHeight = workHeight;
  const mask = Buffer.alloc(maskWidth * maskHeight * 3);
  for (let i = 0; i < landMask.length; i += 1) {
    const land = landMask[i] === 1;
    mask[i * 3] = land ? 240 : 12;
    mask[i * 3 + 1] = land ? 210 : 30;
    mask[i * 3 + 2] = land ? 90 : 48;
  }
  const maskPath = resolve("design/reviews/azeroth/land-mask.png");
  await mkdir(dirname(maskPath), { recursive: true });
  await sharp(mask, {
    raw: { width: maskWidth, height: maskHeight, channels: 3 },
  })
    .png()
    .toFile(maskPath);
  console.log(`Wrote mask ${maskPath}`);
}
