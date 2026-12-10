import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { latLngToCell } from "h3-js";

const H3_RESOLUTION = 2;
const [core, generated, generator] = await Promise.all([
  readFile(new URL("../app/three/planetCore.ts", import.meta.url), "utf8"),
  readFile(new URL("../app/data/res2LandCells.ts", import.meta.url), "utf8"),
  readFile(new URL("../scripts/generate-land-cells.ts", import.meta.url), "utf8"),
]);

const landCells = new Set(
  [...generated.matchAll(/"([0-9a-f]{15})"/g)].map((match) => match[1]),
);

test("runtime land classification is a precomputed constant-time lookup", () => {
  assert.match(core, /RES2_LAND_CELLS\.has\(cell\)/);
  assert.doesNotMatch(core, /geoContains|landCoverage\(|land-110m\.json/);
  assert.ok(landCells.size > 1800, "expected the full resolution-2 land set");
});

test("the offline generator preserves area sampling and island overrides", () => {
  assert.match(generator, /geoContains/);
  assert.match(generator, /hits \/ total >= 0\.3/);
  assert.match(generator, /notableIslands/);
  assert.match(generator, /cellToBoundary/);
});

test("known narrow land connections and islands remain land", () => {
  const mustBeLand = [
    ["Seoul", 37.5665, 126.978],
    ["Pyongyang", 39.0392, 125.7625],
    ["Reykjavik", 64.1466, -21.9426],
    ["Tokyo", 35.6762, 139.6503],
    ["Singapore", 1.3521, 103.8198],
    ["Honolulu", 21.3069, -157.8583],
    ["Copenhagen", 55.6761, 12.5683],
    ["Petropavlovsk", 53.0195, 158.6483],
    ["Kuala Lumpur", 3.139, 101.6869],
    ["La Paz", 24.1426, -110.3128],
  ];

  for (const [name, lat, lng] of mustBeLand) {
    const cell = latLngToCell(lat, lng, H3_RESOLUTION);
    assert.ok(landCells.has(cell), `${name} should classify as land`);
  }
});

test("open ocean remains ocean", () => {
  const mustBeOcean = [
    ["mid Pacific", 0, -150],
    ["mid Atlantic", 20, -40],
    ["Southern Ocean", -55, 90],
    ["Indian Ocean", -20, 75],
  ];

  for (const [name, lat, lng] of mustBeOcean) {
    const cell = latLngToCell(lat, lng, H3_RESOLUTION);
    assert.ok(!landCells.has(cell), `${name} should stay ocean`);
  }
});
