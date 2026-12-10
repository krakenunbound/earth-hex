import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request("http://localhost/", {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

test("server-renders the Earth Hex interface and loading state", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<title>Earth \/ Hex — Living Planet Explorer<\/title>/i);
  assert.match(html, /Interactive rounded H3 tile globe/);
  assert.match(html, /Building[\s\S]*5,882[\s\S]*rounded sectors/);
  assert.match(html, /WGS84 coordinates/);
  assert.match(html, /Live UTC solar position/);
  assert.match(html, /Terrain legend/);
  assert.match(html, /Deep ocean/);
  assert.match(html, /Sand-dune desert/);
  assert.match(html, /DRAG TO TURN/);
  assert.match(html, /R TO RESET/);
  assert.match(html, /IDLE AUTO-RESUME 30S/);
  assert.doesNotMatch(html, /Cairo · Major city/);
  assert.doesNotMatch(html, /Terrain model version/);
});

test("keeps the hex legend and one-way orbit behavior in the source", async () => {
  const [css, source, readme, architecture] = await Promise.all([
    readFile(new URL("../app/globals.css", import.meta.url), "utf8"),
    readFile(new URL("../app/HexEarth.tsx", import.meta.url), "utf8"),
    readFile(new URL("../README.md", import.meta.url), "utf8"),
    readFile(new URL("../docs/ARCHITECTURE.md", import.meta.url), "utf8"),
  ]);

  assert.match(
    css,
    /clip-path:\s*polygon\(25% 0,\s*75% 0,\s*100% 50%,\s*75% 100%,\s*25% 100%,\s*0 50%\)/,
  );
  assert.match(css, /--top-rail-height:\s*54px/);
  assert.match(
    css,
    /\.globe-canvas\s*\{[\s\S]*?top:\s*var\(--top-rail-height\)[\s\S]*?height:\s*calc\(100% - var\(--top-rail-height\)\)/,
  );
  assert.match(
    css,
    /\.mission-strip\s*\{[\s\S]*?top:\s*0[\s\S]*?height:\s*var\(--top-rail-height\)/,
  );
  assert.match(source, /const AUTO_RESUME_MS = 30_000/);
  assert.match(source, /dataset\.rotationDirection = "eastward"/);
  assert.doesNotMatch(source, /autoDirectionRef/);
  // Auto-rotation may only ever add eastward spin.
  assert.match(source, /Math\.max\(0, spinVelocityRef\.current\) \* dt/);
  assert.match(readme, /real UTC subsolar coordinates/i);
  assert.match(architecture, /cannot reverse the eastward planetary spin/i);
  assert.match(source, /function subsolarPointAt\(date: Date\)/);
  assert.match(source, /equationOfTimeMinutes/);
  assert.match(source, /vectorAt\(\s*subsolarPoint\.latitude/);
  assert.match(source, /applyAxisAngle\(polarAxis, globeSpinRef\.current\)/);
  assert.match(source, /dataset\.subsolarLatitude/);
  assert.match(source, /dataset\.subsolarLongitude/);
  assert.match(source, /reviewLighting === "grazing"\s*\? 0\.09\s*:\s*0\.12/);
  assert.match(source, /reviewLighting === "neutral" \? 1\.1 : 0\.12/);
  assert.match(source, /dataset\.sunPosition/);
  assert.doesNotMatch(source, /keyLight\.position\.copy\(camera\.position\)/);
});

test("shares the surveyed renderer across Earth and Azeroth atlases", async () => {
  const [source, world, inspector, atlas] = await Promise.all([
    readFile(new URL("../app/HexEarth.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/three/worldPresets.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/TileInspector.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/three/azerothAtlas.ts", import.meta.url), "utf8"),
  ]);

  assert.match(source, /buildSurveyedWorld/);
  assert.match(source, /buildAzerothWorld/);
  assert.match(source, /dataset\.worldPreset = worldMode/);
  assert.match(source, /world-switch/);
  assert.match(source, /switchWorld/);
  assert.match(world, /export function buildSurveyedWorld/);
  assert.match(world, /export function buildAzerothWorld/);
  assert.doesNotMatch(world, /buildLegacyWorld|V1 · ORIGINAL|resolveWorldPreset/);
  assert.match(atlas, /createAzerothTileDatum/);
  assert.match(atlas, /Stormwind/);
  assert.match(atlas, /Orgrimmar/);
  assert.match(inspector, /createInspectorTileV2/);
  assert.doesNotMatch(inspector, /createInspectorTile\(/);
  await assert.rejects(
    access(new URL("../app/three/environment.ts", import.meta.url)),
  );
  await assert.rejects(
    access(new URL("../app/three/inspectorScene.ts", import.meta.url)),
  );
});

test("the planet cannot roll, and focus is exact", async () => {
  const source = await readFile(
    new URL("../app/HexEarth.tsx", import.meta.url),
    "utf8",
  );

  // The old model slerped globe.quaternion to a shortest-arc rotation, which
  // injects roll on every focus, then spun the result about world +Y — an axis
  // the globe was no longer aligned with. That tumbled the map.
  assert.doesNotMatch(source, /Quaternion\(\)\.setFromUnitVectors/);
  assert.doesNotMatch(source, /rotateOnWorldAxis/);
  assert.doesNotMatch(source, /quaternion\.slerp/);

  // The globe's orientation is written in exactly one place, and x/z are
  // literal zeros, so the spin axis can never leave +Y.
  assert.match(source, /globe\.rotation\.set\(0, globeSpinRef\.current, 0\)/);
  // The camera stays in the YZ plane with world +Y up, so the horizon is level.
  assert.match(source, /camera\.up\.set\(0, 1, 0\)/);
  assert.match(source, /camera\.position\.set\(\s*0,/);

  // Focus is two scalars: spin cancels longitude, pitch matches latitude.
  const focus = /const focusOn = \([\s\S]*?\n  \};/.exec(source)?.[0];
  assert.ok(focus, "focusOn() not found");
  assert.match(focus, /focusSpinRef\.current = -THREE\.MathUtils\.degToRad\(lng\)/);
  assert.match(focus, /degToRad\(lat\)/);

  assert.match(source, /const resetView = \(\) => \{/);
  assert.match(source, /resetViewRef/);
});

test("named landmarks report their own coordinates, not the cell centre", async () => {
  const [core, hex, inspector] = await Promise.all([
    readFile(new URL("../app/three/planetCore.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/HexEarth.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/TileInspector.tsx", import.meta.url), "utf8"),
  ]);

  // A resolution-2 cell is ~316 km across, so the centroid is the wrong number
  // to print under a heading that names a city.
  assert.match(core, /kind: "city"; name: string; lat: number; lng: number/);
  assert.match(core, /export function tileCoordinates/);
  assert.match(hex, /tileCoordinates\(selected\)/);
  assert.match(hex, /formatCoord\(selectedCoordinates\.lat/);
  assert.match(inspector, /tileCoordinates\(tile\)/);
  assert.match(inspector, /coordinates\.lat\.toFixed/);
});

test("every v2 prop class fits inside its own tile", async () => {
  const environment = await readFile(
    new URL("../app/three/environmentV2.ts", import.meta.url),
    "utf8",
  );

  const containment = Number(
    /const CONTAINMENT = ([\d.]+);/.exec(environment)?.[1],
  );
  assert.ok(
    Number.isFinite(containment) && containment > 0 && containment <= 1,
    "CONTAINMENT must be a fraction of the tile inradius",
  );

  const budget = /const BUDGET = \{([\s\S]*?)\n\} as const;/.exec(environment)?.[1];
  assert.ok(budget, "BUDGET table not found");

  const entries = [
    ...budget.matchAll(
      /(\w+):\s*\{\s*footprint:\s*([\d.]+),\s*height:\s*([\d.]+)\s*\}/g,
    ),
  ];
  assert.ok(entries.length >= 10, "expected a budget entry per prop class");

  for (const [, name, footprint] of entries) {
    assert.ok(
      Number(footprint) <= containment,
      `${name} footprint ${footprint} exceeds containment ${containment}`,
    );
  }

  // scatter() is what actually enforces the rule at build time.
  assert.match(
    environment,
    /frame\.inradius \* CONTAINMENT - footprint/,
    "scatter() must subtract the footprint from the usable radius",
  );
  // ...and the built scene reports whether anything slipped through.
  assert.match(environment, /containmentViolations/);
});

test("the atmosphere falls off to nothing at its own boundary", async () => {
  const atmosphere = await readFile(
    new URL("../app/three/atmosphere.ts", import.meta.url),
    "utf8",
  );

  // Two flat MeshBasicMaterial shells drew hard-edged grey discs. A normal
  // based Fresnel is no better: it peaks exactly at the shell's silhouette and
  // stops dead, which rings the planet. Driving brightness off the view ray's
  // impact parameter lets the halo reach zero where the geometry ends.
  assert.match(atmosphere, /float impact = length\(toCentre - rayDirection \* along\)/);
  assert.match(atmosphere, /smoothstep\(uShellRadius, uPlanetRadius, impact\)/);
  assert.doesNotMatch(atmosphere, /new THREE.MeshBasicMaterial/);
  assert.match(atmosphere, /blending: THREE\.AdditiveBlending/);
  assert.match(atmosphere, /depthWrite: false/);

  // The sun is fixed in world space, so the shell must be told where it is.
  assert.match(atmosphere, /setSunDirection/);

  // The glass bubble is a separate pass: a glow cannot look like a hard shiny
  // surface, so this one draws FRONT faces with alpha blending and carries a
  // specular highlight and a Fresnel rim.
  assert.match(atmosphere, /side: THREE\.FrontSide/);
  assert.match(atmosphere, /blending: THREE\.NormalBlending/);
  assert.match(atmosphere, /uGlossPower/);
  assert.match(atmosphere, /uGlintPower/);
  assert.match(atmosphere, /uFresnelPower/);
  assert.match(atmosphere, /atmosphere-glass/);
  assert.match(atmosphere, /uGlossStrength:\s*\{\s*value:\s*0\.12\s*\}/);
  assert.match(atmosphere, /uGlintStrength:\s*\{\s*value:\s*0\.22\s*\}/);
});

test("the selection card stands down when the planet resumes spinning", async () => {
  const [source, css] = await Promise.all([
    readFile(new URL("../app/HexEarth.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/globals.css", import.meta.url), "utf8"),
  ]);

  // No sector exists until an actual pick, so a fresh load cannot show Cairo or
  // any other stale selection.
  assert.match(
    source,
    /const \[selected, setSelected\] = useState<TileDatum \| null>\(null\)/,
  );
  assert.match(source, /const \[panelAwake, setPanelAwake\] = useState\(false\)/);
  assert.match(source, /\{selected && !panelAwake && \(/);
  // Resuming rotation - by control, by reset, or by the idle timer - hides it.
  assert.match(source, /setPanelAwake\(false\)/);
  // Any interaction brings it back.
  assert.match(source, /setPanelAwake\(true\)/);

  assert.match(css, /\.coordinate-panel\.dormant/);
  assert.match(css, /transition:\s*\n?\s*opacity 900ms ease/);
  // The card carries the search, so it must stay reachable while dormant.
  // A small labelled chip, NOT an invisible hover region: the first attempt
  // covered a large slice of the corner and sprang the card open whenever the
  // cursor drifted through empty space.
  assert.match(source, /panel-recall/);
  assert.doesNotMatch(source, /panel-reveal/);
  // The canvas covers the whole viewport, so a pointerdown in empty space must
  // NOT raise the card. Only a real tile hit or the search may do that.
  const pointerDown = /const onPointerDown = \([\s\S]*?\n    \};/.exec(source)?.[0];
  assert.ok(pointerDown, "onPointerDown not found");
  assert.doesNotMatch(pointerDown, /setPanelAwake/);
  // Hovering the chip must not open it either — clicking is the only way in.
  const recall = /className=\{`panel-recall[\s\S]*?\}/.exec(source)?.[0] ?? "";
  assert.doesNotMatch(recall, /onPointerOver/);
  assert.match(css, /max-width: 240px;/);
});

test("startup uses precomputed land membership instead of blocking polygon tests", async () => {
  const [core, landCells, source] = await Promise.all([
    readFile(new URL("../app/three/planetCore.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/data/res2LandCells.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/HexEarth.tsx", import.meta.url), "utf8"),
  ]);

  assert.match(core, /RES2_LAND_CELLS\.has\(cell\)/);
  assert.doesNotMatch(core, /geoContains|land-110m\.json|landCoverage\(/);
  assert.match(landCells, /export const RES2_LAND_CELLS = new Set/);
  assert.match(source, /dataset\.startupBuildMs/);
});

test("landmarks obey the same containment rule as terrain props", async () => {
  const [library, system, environment] = await Promise.all([
    readFile(new URL("../app/three/landmarkLibrary.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/three/landmarks.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/three/environmentV2.ts", import.meta.url), "utf8"),
  ]);

  const specs = [
    ...system.matchAll(/footprint:\s*([\d.]+),\s*\n?\s*height:\s*([\d.]+)/g),
  ];
  assert.ok(specs.length >= 10, "expected a spec per landmark");
  for (const [, footprint] of specs) {
    assert.ok(
      Number(footprint) <= 0.94,
      `landmark footprint ${footprint} exceeds the containment budget`,
    );
  }

  // A landmark tile must not also grow scattered terrain props, or a volcano
  // ends up sharing its cell with a field of boulders.
  assert.match(environment, /landmarkCells: Set<string>/);
  assert.match(environment, /if \(landmarkCells\.has\(tile\.cell\)\) continue;/);
  assert.match(system, /export function landmarkCells/);

  // Volcanoes animate, and the plume must scale from the crater rather than
  // inflating about its own centre.
  assert.match(system, /baseMatrix/);
  assert.match(system, /emissiveIntensity = /);
  assert.match(library, /export function makeVolcano/);
  assert.match(library, /export function makeFuji/);
  assert.match(library, /export function makePyramids/);
});

test("ocean toys stay rare, route safely, and remain action-ready", async () => {
  const [seaLife, traffic, world, readme, sculptSpec] = await Promise.all([
    readFile(new URL("../app/three/seaLifeV2.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/three/trafficV2.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/three/worldPresets.ts", import.meta.url), "utf8"),
    readFile(new URL("../README.md", import.meta.url), "utf8"),
    readFile(new URL("../docs/SCULPT-SPECS.md", import.meta.url), "utf8"),
  ]);

  assert.match(seaLife, /const HOLD_SECONDS = 24/);
  assert.match(seaLife, /const MIN_QUIET_SECONDS = 3/);
  assert.match(seaLife, /const EXTRA_QUIET_SECONDS = 5/);
  assert.match(seaLife, /const MAX_CONCURRENT_EVENTS = 3/);
  assert.match(seaLife, /terrain === "deep ocean"/);
  assert.match(seaLife, /concurrentEvents: eventSlots\.length/);
  assert.match(seaLife, /chooseTileForSlot/);
  assert.match(seaLife, /reserved\.has\(candidate\)/);
  assert.match(seaLife, /makeBlowSpray/);
  assert.match(seaLife, /makeClusteredPlume/);
  assert.match(seaLife, /clustered-whale-blow-plume/);
  assert.doesNotMatch(seaLife, /function cylinderBetween/);
  assert.doesNotMatch(seaLife, /TorusGeometry/);
  assert.doesNotMatch(seaLife, /tail-splash-ring/);
  assert.doesNotMatch(seaLife, /finPivot\.visible/);
  assert.match(seaLife, /opposite-vertex-axle-pivot/);
  assert.match(seaLife, /flipAxisThroughOppositeVertices/);
  assert.match(seaLife, /setFromAxisAngle/);
  assert.match(seaLife, /endpoints: "opposite hex vertices"/);
  assert.doesNotMatch(seaLife, /hinge\.rotation\.x/);
  assert.match(seaLife, /whale-continuous-tapered-body/);
  assert.match(seaLife, /left-pectoral-fin-pivot/);
  assert.match(seaLife, /right-pectoral-fin-pivot/);
  assert.match(seaLife, /left-tail-fluke-pivot/);
  assert.match(seaLife, /right-tail-fluke-pivot/);
  assert.match(seaLife, /rostrum-tubercle-/);
  assert.match(seaLife, /pectoral-fin-marking/);
  assert.match(seaLife, /broken-tail-foam-/);
  assert.match(seaLife, /breach-foam-jet-/);
  assert.match(seaLife, /kind === "breach" \? Math\.PI \/ 2 - 0\.38/);

  assert.equal((traffic.match(/kind: "ship"/g) ?? []).length, 3);
  assert.equal((traffic.match(/kind: "plane"/g) ?? []).length, 3);
  assert.match(traffic, /via:\s*\[\[/);
  assert.match(traffic, /function bufferedOceanCells/);
  assert.match(traffic, /gridDisk\(cell, 1\)/);
  assert.match(traffic, /function oceanCellPath/);
  assert.match(traffic, /nearestBufferedOceanCell/);
  assert.match(traffic, /shipRouteLandViolations/);
  assert.match(traffic, /shipRouteBufferViolations/);
  assert.match(traffic, /failedShipSegments/);
  assert.match(traffic, /coastBufferRings: 1/);
  assert.match(traffic, /slerpPath/);
  assert.match(traffic, /propeller\.rotation\.z/);
  assert.match(traffic, /propeller-blade-root-/);
  assert.match(traffic, /left-propeller-shaft-socket/);
  assert.match(traffic, /right-propeller-shaft-socket/);
  assert.match(traffic, /propellerSocket\.position\.set\(0, 0, 0\.035\)/);
  assert.doesNotMatch(
    traffic,
    /blade\.rotation\.z = \(i \/ 3\) \* Math\.PI \* 2/,
  );
  assert.match(traffic, /routeGeometryAllocationsPerFrame: 0/);
  assert.match(traffic, /sculptRuntime/);

  assert.match(world, /createSeaLifeSystem/);
  assert.match(world, /createTrafficSystem/);
  assert.match(world, /createTrafficSystem\(\s*tiles,\s*frames,/);
  assert.match(world, /seaLifeSystem\.update\(elapsed\)/);
  assert.match(world, /trafficSystem\.update\(elapsed\)/);
  assert.match(world, /seaLifeSystem\.dispose\(\)/);
  assert.match(world, /trafficSystem\.dispose\(\)/);
  assert.match(readme, /two-sided deep-ocean tiles/i);
  assert.match(sculptSpec, /Failure modes that block acceptance/);
});
