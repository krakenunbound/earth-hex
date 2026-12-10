# Earth / Hex

Earth / Hex is a local Three.js planetary atlas built on Uber's H3 global
indexing system. It renders 5,882 selectable resolution-2 sectors on a
three-dimensional globe while preserving valid H3 indexes, WGS84 latitude and
longitude lookup, and terrain identity from the globe through the expanded
inspection view.

The visual direction is a miniature planetary strategy map: measured rounded
H3 cells, blue oceans, biome-scale props, cities, rivers, landmarks, atmosphere,
and an animated day/night system.

## Current features

- 5,882 clickable H3 resolution-2 sectors
- Real `cellToBoundary` outlines and measured per-cell inradius
- Rounded, chamfered 3D pentagon and hexagon bodies
- Blue deep-ocean, shelf, and river palettes
- Distinct grassland, pine, broadleaf, dune, cactus, Joshua-tree, mountain,
  snow-mountain, ice, river, and city models
- Real UTC subsolar coordinates drive the geographic day/night terminator
- Camera tilt without globe roll
- Eastward-only automatic rotation
- 30-second idle restart and immediate fling restart
- Enlarged V2 inspection models for every terrain family
- Hand-placed landmarks and animated erupting volcanoes
- Two-sided deep-ocean tiles that flip to reveal broadside, sculpted humpback
  whales with readable flukes, fins, rostrum detail, splash and blow effects
  for 24 seconds. Three staggered events can run at once, with only 3–8 seconds
  of rest between appearances for each event slot.
- Three 1930s toy cargo steamers routed through buffered ocean H3 cells and
  three twin-engine aircraft on slow intercontinental routes
- Analytic ray/sphere-to-H3 picking
- An empty initial selection state: no Cairo or selection card appears until a
  sector is clicked

## Fast startup

Land classification previously sampled the world-atlas polygon at 13 points for
every H3 cell during every browser startup. That alone took roughly 25 seconds
and blocked the first rendered frame.

The resulting resolution-2 land membership is now generated once and stored in
`app/data/res2LandCells.ts`. Runtime classification is a constant-time set
lookup, while the generator remains available:

```powershell
npx tsx scripts/generate-land-cells.ts
```

The canvas exposes `data-startup-build-ms` for local startup measurement.

## Terrain system

One `TerrainKind` drives:

- tile color and material
- globe-scale environment props
- hover and selection labels
- the expanded inspection model
- environmental statistics and feature identity

The V2 renderer sizes every prop as a fraction of its host tile's measured
inradius. Placement guarantees that the prop footprint remains within the cell.
Tiles are merged by terrain family, repeated props use instancing, and city and
river geometry is merged into shared meshes.

## Geographic identity

The committed land-cell set preserves the earlier coverage-based coastline
classification, including narrow peninsulas and hand-resolved islands. Cities,
rivers, and landmarks use curated coordinate sets. Terrain classification
combines land membership, climate regions, latitude, elevation, temperature,
precipitation, and deterministic per-cell variation.

This is a stylized atlas foundation, not a replacement for a full GIS or
elevation dataset.

## Controls

| Input | Behavior |
| --- | --- |
| Drag left/right | Turn the planet on its polar axis |
| Drag up/down | Raise or lower the camera without rolling the globe |
| Fast drag and release | Keep camera inertia and immediately resume eastward rotation |
| Reset or `R` | Return to the upright default view |
| Mouse wheel or `+` / `−` | Zoom and pause automatic rotation |
| Arrow keys | Adjust the view and pause rotation |
| Click a sector | Select, focus, and open its V2 inspection model |
| No interaction for 30 seconds | Resume automatic rotation |
| Pause / Resume | Explicitly stop or restart rotation |

## URL parameters

| Parameter | Values | Effect |
| --- | --- | --- |
| `review` | `reference`, `neutral`, `grazing` | Fixed lighting rigs for review |
| `cycle` | `live`, `day`, `night`, `terminator` | Use the real UTC sun or pin a review position |
| `capture` | any value | Expose the scene for deterministic review captures |
| `wildlife` | `demo` | Trigger an immediate whale-tile reveal for review |
| `traffic` | `demo` | Hold one ship and one aircraft in visible review positions |

## Run locally

Requirements:

- Node.js 22.13 or newer
- npm

On Windows, double-click `Launch.cmd` to install dependencies if needed, start
the development server, and open the app in your browser.

```powershell
cd F:\Earth-Hex
npm install
npm run dev
```

Open `http://localhost:3000`.

## Validation

```powershell
npx tsc --noEmit
npm run lint
npm test
```

## Project map

```text
app/
  data/
    res2LandCells.ts        Precomputed resolution-2 land membership
  HexEarth.tsx              Globe scene, lighting, picking, and controls
  TileInspector.tsx         Expanded V2 sector interface
  three/
    worldPresets.ts         Surveyed-world assembly and analytic picking
    planetCore.ts           H3 identity and terrain classification
    tileFrames.ts           Measured H3 cell geometry
    planetGridV2.ts         Boundary-accurate rounded grid
    propLibrary.ts          Canonical terrain prop geometry
    environmentV2.ts        In-scale environment placement
    inspectorSceneV2.ts     Expanded inspection models
    landmarks.ts            Landmark placement and animation
    seaLifeV2.ts             Two-sided whale-event tiles and scheduler
    trafficV2.ts             Procedural ships, aircraft, and spherical routes
    atmosphere.ts           Atmospheric scattering and glass shell
scripts/
  generate-land-cells.ts    Regenerates the committed land-cell set
docs/
  ARCHITECTURE.md           Runtime and rendering architecture
  SCULPT-SPECS.md           Ocean-toy modeling and animation contract
```

## Notes

- H3 resolution 2 keeps the complete globe selectable in a browser.
- The live terminator uses NOAA solar-declination and equation-of-time formulas
  to place the Sun over actual WGS84 latitude/longitude coordinates.
- Procedural models are deterministic: a sector retains its terrain details
  between sessions.
