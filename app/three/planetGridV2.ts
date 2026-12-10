import * as THREE from "three";
import { cellToChildren, cellToLatLng, getRes0Cells } from "h3-js";
import {
  createTileDatum,
  H3_RESOLUTION,
  PLANET_RADIUS,
  TerrainKind,
  terrainSurfaceColor,
  TileDatum,
} from "./planetCore";
import {
  createTileFrame,
  directionAt,
  insetPolygon,
  mixHash,
  TileFrame,
} from "./tileFrames";

/**
 * v2 grid — "surveyed".
 *
 * v1 renders every cell as the same regular pentagon/hexagon prototype, scaled
 * by the angle to its first boundary vertex. v2 builds each cell from its real
 * `cellToBoundary` vertices, so cell shape, cell area and the seams between
 * neighbours are all correct. Tiles are merged per terrain rather than
 * instanced per (terrain, sides), which also drops the draw-call count.
 */

/** Uniform world-space gap between neighbouring tiles. */
const SEAM = 0.0055;
/** Width of the lit chamfer that replaces v1's 0.105-wide bevel. */
const CHAMFER = 0.0042;
/** How far the chamfer drops before the vertical wall starts. */
const CHAMFER_DROP = 0.005;
/** Depth of the tile wall below the mean planet radius. */
const SKIRT_DEPTH = 0.085;
/** World units per texture repeat. Constant density regardless of cell size. */
const TEXTURE_WORLD_SCALE = 0.42;

export type PlanetGridV2 = {
  group: THREE.Group;
  tiles: TileDatum[];
  frames: Map<string, TileFrame>;
};

/** World atlases share the H3 sphere and provide only tile identity. */
export type TileFactory = (
  cell: string,
  lat: number,
  lng: number,
  knownSides?: 5 | 6,
) => TileDatum;

type TerrainBucket = {
  tiles: TileDatum[];
  frames: TileFrame[];
};

type MeshBuilder = {
  position: number[];
  normal: number[];
  uv: number[];
  color: number[];
  surfaceIndex: number[];
  sideIndex: number[];
  tileForVertex: number[];
};

function createBuilder(): MeshBuilder {
  return {
    position: [],
    normal: [],
    uv: [],
    color: [],
    surfaceIndex: [],
    sideIndex: [],
    tileForVertex: [],
  };
}

function pushVertex(
  builder: MeshBuilder,
  point: THREE.Vector3,
  normal: THREE.Vector3,
  u: number,
  v: number,
  color: THREE.Color,
  tileIndex: number,
) {
  builder.position.push(point.x, point.y, point.z);
  builder.normal.push(normal.x, normal.y, normal.z);
  builder.uv.push(u, v);
  builder.color.push(color.r, color.g, color.b);
  builder.tileForVertex.push(tileIndex);
  return builder.tileForVertex.length - 1;
}

const scratchAB = new THREE.Vector3();
const scratchAC = new THREE.Vector3();

function faceNormal(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) {
  scratchAB.subVectors(b, a);
  scratchAC.subVectors(c, a);
  return new THREE.Vector3().crossVectors(scratchAB, scratchAC).normalize();
}

/**
 * Adds an outward-facing quad a->b->c->d. Winding is chosen so the face normal
 * is (b - a) x (c - a); callers order corners upper-inner, lower-outer,
 * lower-outer-next, upper-inner-next.
 */
function addQuad(
  builder: MeshBuilder,
  target: number[],
  corners: [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3],
  uvs: [number, number][],
  color: THREE.Color,
  tileIndex: number,
) {
  const normal = faceNormal(corners[0], corners[1], corners[2]);
  const base = corners.map((corner, index) =>
    pushVertex(
      builder,
      corner,
      normal,
      uvs[index][0],
      uvs[index][1],
      color,
      tileIndex,
    ),
  );
  target.push(base[0], base[1], base[2], base[0], base[2], base[3]);
}

type ProceduralSurfaceMaps = {
  roughness: THREE.DataTexture;
  normal: THREE.DataTexture;
  ao: THREE.DataTexture;
};

/**
 * Same idea as the v1 map generator but at 512 instead of 1024. The v2 grid
 * controls texel density through world-space UVs, so a smaller map lands at the
 * same on-screen detail for a quarter of the generation cost.
 */
function createSurfaceMaps(size = 512): ProceduralSurfaceMaps {
  const roughnessData = new Uint8Array(size * size * 4);
  const normalData = new Uint8Array(size * size * 4);
  const aoData = new Uint8Array(size * size * 4);
  const heightField = new Float32Array(size * size);

  const integerHash = (x: number, y: number, seed: number) => {
    let value = Math.imul(x + seed, 374761393) ^ Math.imul(y - seed, 668265263);
    value = Math.imul(value ^ (value >>> 13), 1274126177);
    return ((value ^ (value >>> 16)) >>> 0) / 4294967295;
  };
  const smooth = (value: number) => value * value * (3 - 2 * value);
  const valueNoise = (x: number, y: number, step: number, seed: number) => {
    const gridX = Math.floor(x / step);
    const gridY = Math.floor(y / step);
    const fx = smooth((x % step) / step);
    const fy = smooth((y % step) / step);
    const a = integerHash(gridX, gridY, seed);
    const b = integerHash(gridX + 1, gridY, seed);
    const c = integerHash(gridX, gridY + 1, seed);
    const d = integerHash(gridX + 1, gridY + 1, seed);
    return THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(a, b, fx),
      THREE.MathUtils.lerp(c, d, fx),
      fy,
    );
  };
  const multiBand = (x: number, y: number, seed: number) =>
    valueNoise(x, y, 64, seed) * 0.44 +
    valueNoise(x, y, 21, seed + 19) * 0.31 +
    valueNoise(x, y, 7, seed + 53) * 0.16 +
    valueNoise(x, y, 3, seed + 91) * 0.09;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = (y * size + x) * 4;
      const rough = Math.round(112 + multiBand(x, y, 17) * 116);
      roughnessData.set([rough, rough, rough, 255], index);
      heightField[y * size + x] = multiBand(x, y, 71);
      const ao = Math.round(172 + multiBand(x, y, 143) * 83);
      aoData.set([ao, ao, ao, 255], index);
    }
  }

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = (y * size + x) * 4;
      const left = heightField[y * size + Math.max(0, x - 1)];
      const right = heightField[y * size + Math.min(size - 1, x + 1)];
      const down = heightField[Math.max(0, y - 1) * size + x];
      const up = heightField[Math.min(size - 1, y + 1) * size + x];
      const nx = (left - right) * 0.42;
      const ny = (down - up) * 0.42;
      const length = Math.hypot(nx, ny, 1);
      normalData.set(
        [
          Math.round(((nx / length) * 0.5 + 0.5) * 255),
          Math.round(((ny / length) * 0.5 + 0.5) * 255),
          Math.round(((1 / length) * 0.5 + 0.5) * 255),
          255,
        ],
        index,
      );
    }
  }

  const makeTexture = (data: Uint8Array) => {
    const texture = new THREE.DataTexture(
      data,
      size,
      size,
      THREE.RGBAFormat,
      THREE.UnsignedByteType,
    );
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.colorSpace = THREE.NoColorSpace;
    texture.anisotropy = 4;
    texture.needsUpdate = true;
    return texture;
  };

  return {
    roughness: makeTexture(roughnessData),
    normal: makeTexture(normalData),
    ao: makeTexture(aoData),
  };
}

/**
 * v1 picked its tile colours knowing the props would cover most of the surface.
 * Now that props stay inside their tile, bare rock and sand show through — and
 * v1's mid-grey mountain and hot orange desert blow out to beige under the warm
 * key light. These are v2-only overrides; v1 keeps its original palette.
 */
const V2_TERRAIN_TINT: Partial<Record<TerrainKind, number>> = {
  mountain: 0x40404b,
  "snow mountain": 0x555f68,
  "rock desert": 0x8a5233,
  "dune desert": 0xa9763d,
  "cactus desert": 0x8a6237,
  "joshua desert": 0x8a7146,
  grassland: 0x5f7440,
  // Forest floors, not canopy. v1 coloured these the same green as its tree
  // crowns, which is why v2's correctly-sized trees vanished into the tile.
  "pine forest": 0x1b3327,
  "broadleaf forest": 0x27401f,
};

function v2SurfaceColor(terrain: TerrainKind) {
  return V2_TERRAIN_TINT[terrain] ?? terrainSurfaceColor(terrain);
}

function isWater(terrain: TerrainKind) {
  return (
    terrain === "deep ocean" ||
    terrain === "shallow sea" ||
    terrain === "river"
  );
}

function surfaceMaterial(terrain: TerrainKind, maps: ProceduralSurfaceMaps) {
  const water = isWater(terrain);
  const material = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: water ? 0.22 : terrain === "ice" ? 0.36 : 0.74,
    metalness: water ? 0.08 : 0.02,
    clearcoat: water ? 0.62 : 0.06,
    clearcoatRoughness: water ? 0.26 : 0.62,
    roughnessMap: maps.roughness,
    normalMap: maps.normal,
    normalScale: new THREE.Vector2(
      water ? 0.09 : terrain === "ice" ? 0.14 : 0.26,
      water ? 0.09 : terrain === "ice" ? 0.14 : 0.26,
    ),
    aoMap: maps.ao,
    aoMapIntensity: 0.3,
  });
  material.name = `v2-${terrain}-surface`;
  return material;
}

function sidewallMaterial(terrain: TerrainKind, maps: ProceduralSurfaceMaps) {
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.02,
    roughnessMap: maps.roughness,
    normalMap: maps.normal,
    normalScale: new THREE.Vector2(0.14, 0.14),
    aoMap: maps.ao,
    aoMapIntensity: 0.62,
  });
  material.name = `v2-${terrain}-sidewall`;
  return material;
}

function buildTerrainMesh(
  terrain: TerrainKind,
  bucket: TerrainBucket,
  maps: ProceduralSurfaceMaps,
) {
  const builder = createBuilder();
  const baseColor = new THREE.Color(v2SurfaceColor(terrain));
  const white = new THREE.Color(0xffffff);
  const topColor = new THREE.Color();
  const chamferColor = new THREE.Color();
  const sideColor = new THREE.Color();

  bucket.tiles.forEach((tile, tileIndex) => {
    const frame = bucket.frames[tileIndex];
    const sides = frame.polygon.length;

    // Clamp the seam and chamfer on the smallest cells so they never collapse.
    const seam = Math.min(SEAM, frame.inradius * 0.14);
    const chamfer = Math.min(CHAMFER, frame.inradius * 0.16);

    const rimPolygon = insetPolygon(frame.polygon, seam);
    const topPolygon = insetPolygon(rimPolygon, chamfer);

    const topRadius = PLANET_RADIUS + tile.elevation;
    const rimRadius = topRadius - CHAMFER_DROP;
    const baseRadius = PLANET_RADIUS - SKIRT_DEPTH;

    const variation = 0.87 + mixHash(`${tile.cell}-v2-color`) * 0.2;
    topColor.copy(baseColor).multiplyScalar(variation);
    if (terrain === "ice") topColor.lerp(white, 0.18);
    // The chamfer faces up and out, straight into the warm key light, so it
    // needs a much darker base colour than the top or it blows out to beige.
    chamferColor.copy(topColor).multiplyScalar(0.58);
    sideColor.copy(topColor).multiplyScalar(0.34);

    const uvOffsetU = mixHash(`${tile.cell}-uv-u`) * 4;
    const uvOffsetV = mixHash(`${tile.cell}-uv-v`) * 4;
    const uvFor = (x: number, y: number): [number, number] => [
      uvOffsetU + x / TEXTURE_WORLD_SCALE,
      uvOffsetV + y / TEXTURE_WORLD_SCALE,
    ];

    const worldAt = (point: THREE.Vector2, radius: number) =>
      directionAt(frame, point.x, point.y).multiplyScalar(radius);

    // --- smooth spherical top cap -----------------------------------------
    const centreNormal = frame.normal.clone();
    const centreIndex = pushVertex(
      builder,
      centreNormal.clone().multiplyScalar(topRadius),
      centreNormal,
      uvOffsetU,
      uvOffsetV,
      topColor,
      tileIndex,
    );
    const topRing: number[] = [];
    for (const point of topPolygon) {
      const direction = directionAt(frame, point.x, point.y);
      const [u, v] = uvFor(point.x, point.y);
      topRing.push(
        pushVertex(
          builder,
          direction.clone().multiplyScalar(topRadius),
          direction,
          u,
          v,
          topColor,
          tileIndex,
        ),
      );
    }
    for (let i = 0; i < sides; i += 1) {
      builder.surfaceIndex.push(
        centreIndex,
        topRing[i],
        topRing[(i + 1) % sides],
      );
    }

    // --- chamfer band (crisp, per-edge normals) ---------------------------
    for (let i = 0; i < sides; i += 1) {
      const next = (i + 1) % sides;
      addQuad(
        builder,
        builder.surfaceIndex,
        [
          worldAt(topPolygon[i], topRadius),
          worldAt(rimPolygon[i], rimRadius),
          worldAt(rimPolygon[next], rimRadius),
          worldAt(topPolygon[next], topRadius),
        ],
        [
          uvFor(topPolygon[i].x, topPolygon[i].y),
          uvFor(rimPolygon[i].x, rimPolygon[i].y),
          uvFor(rimPolygon[next].x, rimPolygon[next].y),
          uvFor(topPolygon[next].x, topPolygon[next].y),
        ],
        chamferColor,
        tileIndex,
      );
    }

    // --- vertical wall down to the seam floor ------------------------------
    for (let i = 0; i < sides; i += 1) {
      const next = (i + 1) % sides;
      addQuad(
        builder,
        builder.sideIndex,
        [
          worldAt(rimPolygon[i], rimRadius),
          worldAt(rimPolygon[i], baseRadius),
          worldAt(rimPolygon[next], baseRadius),
          worldAt(rimPolygon[next], rimRadius),
        ],
        [
          uvFor(rimPolygon[i].x, rimPolygon[i].y),
          [uvFor(rimPolygon[i].x, rimPolygon[i].y)[0], uvOffsetV - 0.4],
          [uvFor(rimPolygon[next].x, rimPolygon[next].y)[0], uvOffsetV - 0.4],
          uvFor(rimPolygon[next].x, rimPolygon[next].y),
        ],
        sideColor,
        tileIndex,
      );
    }
  });

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(builder.position, 3),
  );
  geometry.setAttribute(
    "normal",
    new THREE.Float32BufferAttribute(builder.normal, 3),
  );
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(builder.uv, 2));
  geometry.setAttribute("uv1", new THREE.Float32BufferAttribute(builder.uv, 2));
  geometry.setAttribute(
    "color",
    new THREE.Float32BufferAttribute(builder.color, 3),
  );
  geometry.setIndex([...builder.surfaceIndex, ...builder.sideIndex]);
  geometry.addGroup(0, builder.surfaceIndex.length, 0);
  geometry.addGroup(builder.surfaceIndex.length, builder.sideIndex.length, 1);
  geometry.computeBoundingSphere();

  const mesh = new THREE.Mesh(geometry, [
    surfaceMaterial(terrain, maps),
    sidewallMaterial(terrain, maps),
  ]);
  mesh.name = `v2-tiles-${terrain}`;
  mesh.userData.tiles = bucket.tiles;
  mesh.userData.tileForVertex = Int32Array.from(builder.tileForVertex);
  return mesh;
}

export function createAccuratePlanetGrid(
  tileFactory: TileFactory = createTileDatum,
): PlanetGridV2 {
  const group = new THREE.Group();
  group.name = "v2-surveyed-tile-system";

  const cells = getRes0Cells().flatMap((cell) =>
    cellToChildren(cell, H3_RESOLUTION),
  );
  const frames = new Map<string, TileFrame>();
  const buckets = new Map<TerrainKind, TerrainBucket>();
  const tiles: TileDatum[] = [];

  let smallestArea = Number.POSITIVE_INFINITY;
  let largestArea = 0;

  for (const cell of cells) {
    const [lat, lng] = cellToLatLng(cell);
    const frame = createTileFrame(cell, lat, lng);
    const tile = tileFactory(
      cell,
      lat,
      lng,
      frame.polygon.length === 5 ? 5 : 6,
    );
    frames.set(cell, frame);
    tiles.push(tile);
    smallestArea = Math.min(smallestArea, frame.areaKm2);
    largestArea = Math.max(largestArea, frame.areaKm2);

    let bucket = buckets.get(tile.terrain);
    if (!bucket) {
      bucket = { tiles: [], frames: [] };
      buckets.set(tile.terrain, bucket);
    }
    bucket.tiles.push(tile);
    bucket.frames.push(frame);
  }

  const maps = createSurfaceMaps();
  const meshes: THREE.Mesh[] = [];
  for (const [terrain, bucket] of buckets) {
    const mesh = buildTerrainMesh(terrain, bucket, maps);
    meshes.push(mesh);
    group.add(mesh);
  }

  const core = new THREE.Mesh(
    new THREE.SphereGeometry(PLANET_RADIUS - SKIRT_DEPTH + 0.004, 72, 72),
    new THREE.MeshStandardMaterial({
      color: 0x03090c,
      roughness: 0.95,
      metalness: 0.06,
    }),
  );
  core.name = "v2-seam-floor";
  group.add(core);

  const triangles = meshes.reduce(
    (total, mesh) => total + (mesh.geometry.index?.count ?? 0) / 3,
    0,
  );
  group.userData.sculptRuntime = {
    nodes: { tileSystem: group, core },
    meshes: { tileMeshes: meshes },
    sockets: { planetSurface: { radius: PLANET_RADIUS } },
    colliders: { planet: { type: "sphere", radius: PLANET_RADIUS } },
    destructionGroups: {},
    surfaceMaps: maps,
  };
  group.userData.performanceBudget = {
    tiles: cells.length,
    mergedMeshes: meshes.length,
    estimatedDrawCalls: meshes.length * 2 + 1,
    submittedTriangles: Math.round(triangles),
    textureChannels: 3,
    textureResolution: 512,
    cellAreaKm2: {
      smallest: Math.round(smallestArea),
      largest: Math.round(largestArea),
      spread: `${(largestArea / smallestArea).toFixed(2)}:1`,
    },
    strategy:
      "true H3 boundary polygons merged per terrain; uniform world-space seams",
  };

  return { group, tiles, frames };
}

export function disposeAccuratePlanetGrid(group: THREE.Group) {
  group.traverse((object) => {
    if (object instanceof THREE.Mesh) {
      object.geometry.dispose();
      const material = object.material;
      if (Array.isArray(material)) material.forEach((item) => item.dispose());
      else material.dispose();
    }
  });
  const maps = group.userData.sculptRuntime?.surfaceMaps as
    | ProceduralSurfaceMaps
    | undefined;
  maps?.roughness.dispose();
  maps?.normal.dispose();
  maps?.ao.dispose();
}
