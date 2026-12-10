# Earth / Hex architecture

## Runtime overview

Earth / Hex is a client-side Three.js scene inside a Vinext application. The
runtime has one terrain implementation: the surveyed V2 model.

```text
Precomputed H3 land membership
             |
             v
Terrain and feature classification
             |
             +--> Measured H3 cell frames
             +--> Merged rounded terrain meshes
             +--> Instanced environment props
             +--> Merged cities and rivers
             +--> Hand-placed animated landmarks
             +--> Scheduled two-sided wildlife tiles
             +--> Spherical toy traffic routes
             |
             +--> On-demand selected-sector inspector
```

## Startup path

`HexEarth.tsx` creates one `WorldBuild` through `buildSurveyedWorld()`:

1. Enumerate the 5,882 resolution-2 H3 cells.
2. Read constant-time land membership from `RES2_LAND_CELLS`.
3. Classify biome, terrain subtype, feature identity, and environment stats.
4. Measure each cell's real H3 boundary in `tileFrames.ts`.
5. Merge rounded tile geometry by terrain family.
6. Generate instanced environment records.
7. Add merged settlements, rivers, landmarks, dormant wildlife tiles, and six
   toy traffic models.
8. Render the first frame and dismiss the loading screen.

The elapsed synchronous construction time is recorded on the canvas as
`data-startup-build-ms`.

### Why land membership is precomputed

The original runtime sampled a world-atlas polygon at the center, vertices, and
edge midpoints of every cell. This required tens of thousands of polygon
containment tests and blocked the browser's main thread for about 25 seconds
before Three.js construction even began.

`scripts/generate-land-cells.ts` performs that geographic operation offline and
writes `app/data/res2LandCells.ts`. Runtime startup now performs a Set lookup,
preserving the same coastline decisions without repeating the GIS work.

## Data and geographic identity

`planetCore.ts` defines each `TileDatum`:

- H3 cell identifier
- center latitude and longitude
- pentagon or hexagon topology
- biome and terrain subtype
- elevation, temperature, and precipitation
- optional city or river identity

Named landmarks carry their own coordinates. `tileCoordinates()` reports those
coordinates rather than incorrectly presenting the containing cell's centroid.

The initial `selected` value is `null`. Selection HUD, recall chip, and inspector
are not rendered until analytic picking returns a real sector. Cairo remains a
coordinate preset but is no longer an implicit selection.

## Measured cell geometry

`tileFrames.ts` gnomonically projects each real H3 boundary into the local
tangent plane. It records:

- surface normal
- geographic east and north vectors
- projected polygon
- inradius and circumradius
- planar and geographic area

`planetGridV2.ts` builds a spherical top cap, narrow chamfer, and vertical wall
for each measured polygon. Tiles are merged by terrain family and share a
constant world-space seam width.

## Environment system

`propLibrary.ts` produces geometry in canonical prop space: footprint radius 1,
base at zero, and height 1. `environmentV2.ts` scales each instance from its
host tile's inradius and scatters it within:

```text
tile inradius × containment − prop footprint
```

This construction prevents trees, mountains, dunes, cacti, grass, ice, and
other props from crossing cell boundaries. Repeated props use
`THREE.InstancedMesh`; settlements and river ribbons are merged.

## Picking and inspection

The tile grid is merged geometry, so triangle raycasting would be unnecessarily
expensive. `worldPresets.ts` instead:

1. transforms the camera ray into globe space;
2. intersects a spherical picking shell;
3. converts the intersection to latitude and longitude;
4. resolves the sector with `latLngToCell`.

The V2 inspector is created only after a sector click. It uses the same prop
library and proportional budgets as the globe, then disposes its renderer,
geometry, and materials when closed.

## Landmarks

`landmarkLibrary.ts` supplies canonical geometry and `landmarks.ts` places it at
curated real-world coordinates. Landmark cells suppress conflicting scattered
terrain props. Volcano activity, plume height, glow, and ballistic lava are
deterministic functions of elapsed time.

## Ocean wildlife

`seaLifeV2.ts` selects eight deterministic deep-ocean candidates. Each receives
a thin rounded overlay made from its measured H3 polygon. The outward face
matches normal deep water; the reverse carries a procedural whale, splash, and
optional blowhole plume.

Only one candidate can animate at a time. Its centre pivot rotates the
two-sided tile through 180 degrees, holds the wildlife face outward for 18
seconds, and returns it to water. The first event arrives after roughly 7–17
seconds; later quiet intervals vary from 18 to 42 seconds. The dormant reverse
geometry sits inside the opaque planet core and cannot appear as a floating
icon.

## 1930s toy traffic

`trafficV2.ts` builds three cargo steamers and three twin-engine transports from
procedural Three.js geometry. Ship hierarchy includes a tapered hull, red
keel, deck, stepped bridge, funnel, cargo hatches, masts, cranes, lifeboats, and
wake. Aircraft hierarchy includes a tapered fuselage, broad wings, paired
nacelles, independently rotating three-blade propellers, tailplanes, vertical
tail, cockpit, and passenger windows.

Ship waypoints are only broad corridor hints. At startup `trafficV2.ts` maps
each hint to the nearest ocean H3 cell, removes every water cell that touches a
land neighbour, and breadth-first searches the remaining buffered ocean graph.
The resulting route is therefore one full resolution-2 cell away from land,
leaving clearance for the hull, bow, stern, and wake. Ships interpolate only
between adjacent cells in that verified chain.

Aircraft use direct great-circle routes at a higher radius. Every frame rebuilds
each route root from the local surface normal and travel tangent, so vehicles
stay upright and point along their route. Routes ping-pong slowly and use no
per-frame geometry allocation. The runtime budget reports land violations,
buffer violations, and failed ship-route segments; all must remain zero.

## Atmosphere and lighting

The live sun is computed from the browser's current UTC clock. NOAA's
fractional-year equations provide solar declination and the equation of time;
those values produce the current subsolar WGS84 latitude and longitude. The
subsolar coordinate passes through the same `vectorAt` transform as the H3
tiles, then through the globe's display rotation, so the light remains over the
correct geographic sectors while the user turns the model.

The scene combines:

- warm directional sunlight
- a very faint cool night fill
- low blue hemisphere and ambient visibility floors
- atmospheric scattering
- a separate glass-shell reflection pass
- ACES filmic tone mapping

The night hemisphere remains substantially darker while retaining visible tile
relief and environmental silhouettes. Depending on UTC and the current view,
the day side may be on-screen, behind the globe, or divided by the terminator;
the HUD reports the live subsolar coordinate and UTC time. Review-only pinned
lighting may still be selected explicitly with a URL parameter.

## Rotation model

The planet has two controlled degrees of freedom:

- `globeSpin` changes longitude about world +Y.
- `cameraPitch` changes latitude and is clamped before the camera can flip.

The globe rotation is always written as
`globe.rotation.set(0, globeSpin, 0)`, and the camera keeps world +Y as its up
vector. The globe therefore cannot roll.

Automatic motion only applies `Math.max(0, spinVelocity)`, so mouse direction
cannot reverse the eastward planetary spin. Interaction pauses rotation, a
fling restarts it immediately, and inactivity restarts it after 30 seconds.

## Performance and cleanup

- Land membership is precomputed.
- Terrain geometry is merged by family.
- Repeated environment props use instancing.
- Picking is constant-time analytic H3 lookup.
- Device pixel ratio is capped.
- The inspector is on demand.
- One animation loop updates rotation, atmosphere, landmarks, wildlife, ships,
  and aircraft.
- All Three.js resources and animation frames are disposed during React
  cleanup.

The canvas exposes:

- `data-startup-build-ms`
- `data-runtime-budget`
- `data-world-preset="v2"`
- `data-orbit-mode`
- `data-day-night-phase`
- `data-globe-spin`
- `data-camera-pitch`
- `data-camera-roll`
