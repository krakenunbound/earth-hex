// Why narrow landmasses break apart, and what fixes them.
//
// getBiome() decides land vs ocean by testing ONE point: the cell centre. An
// H3 res-2 cell is ~316 km across and the Korean peninsula is ~250 km wide, so
// a cell can be most-land yet have its centroid land in the sea. Those cells
// classify as ocean and sever the peninsula from the mainland.
//
// This measures the alternative: sample the cell's area and classify by land
// coverage. Run with: node design/land-coverage-audit.mjs
import { createRequire } from "node:module";
import {
  cellToBoundary,
  cellToChildren,
  cellToLatLng,
  getRes0Cells,
  gridDisk,
  latLngToCell,
} from "h3-js";
import { feature } from "topojson-client";
import { geoContains } from "d3-geo";

const require = createRequire(import.meta.url);
const landTopology = require("world-atlas/land-110m.json");
const landGeo = feature(landTopology, landTopology.objects.land);

const H3_RESOLUTION = 2;

/** Points across the cell: centre, vertices pulled inward, edge midpoints. */
function samplePoints(cell) {
  const [lat, lng] = cellToLatLng(cell);
  const boundary = cellToBoundary(cell);
  const points = [[lat, lng]];
  for (let i = 0; i < boundary.length; i += 1) {
    const [vLat, vLng] = boundary[i];
    const [nLat, nLng] = boundary[(i + 1) % boundary.length];
    // Vertices pulled 78% out from the centre stay clear of the shared edge.
    points.push([lat + (vLat - lat) * 0.78, lng + (vLng - lng) * 0.78]);
    const mLat = (vLat + nLat) / 2;
    const mLng = (vLng + nLng) / 2;
    points.push([lat + (mLat - lat) * 0.78, lng + (mLng - lng) * 0.78]);
  }
  return points;
}

function landFraction(cell) {
  const points = samplePoints(cell);
  let hits = 0;
  for (const [lat, lng] of points) {
    if (geoContains(landGeo, [lng, lat])) hits += 1;
  }
  return hits / points.length;
}

console.log("indexing cells...");
const cells = getRes0Cells().flatMap((cell) =>
  cellToChildren(cell, H3_RESOLUTION),
);
const fractions = new Map();
for (const cell of cells) fractions.set(cell, landFraction(cell));

const centreLand = new Set(
  cells.filter((cell) => {
    const [lat, lng] = cellToLatLng(cell);
    return geoContains(landGeo, [lng, lat]);
  }),
);

/** Can we walk from a to b across neighbouring land cells only? */
function connected(landSet, a, b) {
  if (!landSet.has(a) || !landSet.has(b)) return false;
  const seen = new Set([a]);
  const queue = [a];
  while (queue.length) {
    const current = queue.shift();
    if (current === b) return true;
    for (const next of gridDisk(current, 1)) {
      if (!seen.has(next) && landSet.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return false;
}

const routes = [
  ["Korea -> China", [37.5665, 126.978], [39.9042, 116.4074]],
  ["Italy -> Alps", [41.9028, 12.4964], [48.1351, 11.582]],
  ["Florida -> Georgia", [25.7617, -80.1918], [33.749, -84.388]],
  ["Baja -> Mexico", [24.1426, -110.3128], [20.6597, -103.3496]],
  ["Kamchatka -> Siberia", [53.0195, 158.6483], [62.0355, 129.6755]],
  ["Malaya -> Thailand", [3.139, 101.6869], [13.7563, 100.5018]],
  ["Denmark -> Germany", [55.6761, 12.5683], [53.5511, 9.9937]],
  ["India -> Nepal", [19.076, 72.8777], [28.6139, 77.209]],
  ["Iberia -> France", [40.4168, -3.7038], [48.8566, 2.3522]],
  ["Britain -> France (should FAIL)", [51.5072, -0.1276], [48.8566, 2.3522]],
];

// Places whose cell must classify as land at all, regardless of connectivity.
// Small islands are the hardest case: Iceland is ~103,000 km2 against a
// ~86,000 km2 cell, so a centroid a little offshore loses the whole country.
const mustBeLand = [
  ["Reykjavik", 64.1466, -21.9426],
  ["Honolulu", 21.3069, -157.8583],
  ["Tokyo", 35.6762, 139.6503],
  ["Singapore", 1.3521, 103.8198],
  ["Wellington", -41.2866, 174.7756],
  ["Dublin", 53.3498, -6.2603],
  ["Havana", 23.1136, -82.3666],
  ["Taipei", 25.033, 121.5654],
];

function reportIslands(label, landSet) {
  const rows = mustBeLand.map(([name, lat, lng]) => {
    const cell = latLngToCell(lat, lng, H3_RESOLUTION);
    return `   ${(landSet.has(cell) ? "land" : "OCEAN").padEnd(9)} ${name}`;
  });
  console.log(rows.join("\n"));
}

function report(label, landSet) {
  const results = routes.map(([name, from, to]) => {
    const a = latLngToCell(from[0], from[1], H3_RESOLUTION);
    const b = latLngToCell(to[0], to[1], H3_RESOLUTION);
    return [name, connected(landSet, a, b) ? "joined" : "SEVERED"];
  });
  const landPct = ((landSet.size / cells.length) * 100).toFixed(1);
  console.log(`\n${label}  —  ${landSet.size} land cells (${landPct}% of globe)`);
  for (const [name, state] of results) console.log(`   ${state.padEnd(9)} ${name}`);
  reportIslands(label, landSet);
  return results;
}

report("CURRENT: centre point only", centreLand);

for (const threshold of [0.2, 0.3, 0.35, 0.4, 0.5]) {
  const set = new Set(
    cells.filter((cell) => fractions.get(cell) >= threshold),
  );
  report(`COVERAGE: land fraction >= ${threshold}`, set);
}

console.log(
  "\nReal land is ~29.2% of Earth's surface — use that to sanity-check the totals.",
);
