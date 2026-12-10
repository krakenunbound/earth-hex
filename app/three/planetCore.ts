import * as THREE from "three";
import {
  cellToBoundary,
  cellToChildren,
  cellToLatLng,
  getRes0Cells,
  latLngToCell,
} from "h3-js";
import { RES2_LAND_CELLS } from "../data/res2LandCells";

export type Biome =
  | "deep ocean"
  | "shallow sea"
  | "grassland"
  | "forest"
  | "desert"
  | "mountain"
  | "ice";

export type TerrainKind =
  | "deep ocean"
  | "shallow sea"
  | "river"
  | "grassland"
  | "pine forest"
  | "broadleaf forest"
  | "dune desert"
  | "cactus desert"
  | "joshua desert"
  | "rock desert"
  | "mountain"
  | "snow mountain"
  | "ice"
  | "city";

export type TileFeature =
  /**
   * `lat`/`lng` are the landmark's own coordinates, not the containing cell's
   * centre. At resolution 2 a cell is ~316 km across, so a city can sit up to
   * ~150 km from the centroid — reporting the centroid under a heading that
   * says "Sydney" is simply the wrong number.
   */
  | { kind: "city"; name: string; lat: number; lng: number }
  | { kind: "river"; name: string };

export type TileDatum = {
  cell: string;
  lat: number;
  lng: number;
  biome: Biome;
  terrain: TerrainKind;
  feature?: TileFeature;
  elevation: number;
  elevationMeters: number;
  temperature: number;
  precipitation: number;
  sides: 5 | 6;
};

export const PLANET_RADIUS = 4.45;
export const H3_RESOLUTION = 2;
export const TILE_COUNT = 5882;

export const biomeColors: Record<Biome, number> = {
  "deep ocean": 0x0756a3,
  "shallow sea": 0x1597d1,
  grassland: 0x718743,
  forest: 0x2b5d38,
  desert: 0xb26d35,
  mountain: 0x625b66,
  ice: 0xc7e6ed,
};

export const terrainColors: Record<TerrainKind, number> = {
  "deep ocean": 0x0756a3,
  "shallow sea": 0x1597d1,
  river: 0x2387c8,
  grassland: 0x718743,
  "pine forest": 0x214d35,
  "broadleaf forest": 0x326b3f,
  "dune desert": 0xc98b43,
  "cactus desert": 0xa66b39,
  "joshua desert": 0xa47a45,
  "rock desert": 0xa95832,
  mountain: 0x5d5662,
  "snow mountain": 0x858b90,
  ice: 0xc7e6ed,
  city: 0x55656e,
};

export const terrainLabels: Record<TerrainKind, string> = {
  "deep ocean": "Deep ocean",
  "shallow sea": "Shallow sea",
  river: "River corridor",
  grassland: "Temperate grassland",
  "pine forest": "Pine forest",
  "broadleaf forest": "Broadleaf forest",
  "dune desert": "Sand-dune desert",
  "cactus desert": "Cactus desert",
  "joshua desert": "Joshua tree desert",
  "rock desert": "Rock desert",
  mountain: "Mountain range",
  "snow mountain": "Snow-capped mountains",
  ice: "Polar ice",
  city: "Major city",
};

/**
 * The coordinates a tile should report to the user. For a tile carrying a named
 * point landmark that is the landmark's own position; otherwise it is the H3
 * cell centre. `exact` distinguishes the two so the interface can label them.
 */
export function tileCoordinates(tile: TileDatum) {
  if (tile.feature?.kind === "city") {
    return { lat: tile.feature.lat, lng: tile.feature.lng, exact: true };
  }
  return { lat: tile.lat, lng: tile.lng, exact: false };
}

export function terrainSurfaceColor(terrain: TerrainKind) {
  return terrain === "river" ? 0x526b3d : terrainColors[terrain];
}

const cityLocations = [
  ["San Francisco", 37.7749, -122.4194],
  ["Los Angeles", 34.0522, -118.2437],
  ["New York", 40.7128, -74.006],
  ["Mexico City", 19.4326, -99.1332],
  ["São Paulo", -23.5505, -46.6333],
  ["Buenos Aires", -34.6037, -58.3816],
  ["London", 51.5072, -0.1276],
  ["Paris", 48.8566, 2.3522],
  ["Lagos", 6.5244, 3.3792],
  ["Cairo", 30.0444, 31.2357],
  ["Johannesburg", -26.2041, 28.0473],
  ["Moscow", 55.7558, 37.6173],
  ["Istanbul", 41.0082, 28.9784],
  ["Delhi", 28.6139, 77.209],
  ["Mumbai", 19.076, 72.8777],
  ["Beijing", 39.9042, 116.4074],
  ["Shanghai", 31.2304, 121.4737],
  ["Seoul", 37.5665, 126.978],
  ["Tokyo", 35.6762, 139.6503],
  ["Jakarta", -6.2088, 106.8456],
  ["Singapore", 1.3521, 103.8198],
  ["Sydney", -33.8688, 151.2093],
] as const;

const riverPaths = [
  {
    name: "Amazon",
    points: [
      [-4.4, -73.4], [-4.1, -69.9], [-3.8, -66.4], [-3.3, -62.8],
      [-3.1, -59.9], [-2.5, -55.2], [-1.5, -50.8],
    ],
  },
  {
    name: "Nile",
    points: [
      [-1.0, 33.0], [4.8, 31.5], [10.2, 31.2], [15.6, 32.5],
      [20.7, 31.3], [25.5, 32.6], [30.8, 31.0],
    ],
  },
  {
    name: "Mississippi",
    points: [
      [47.2, -95.2], [43.5, -91.2], [39.1, -90.7], [35.1, -90.2],
      [31.0, -91.5], [29.2, -89.2],
    ],
  },
  {
    name: "Yangtze",
    points: [
      [32.9, 91.2], [31.2, 101.7], [29.6, 106.5], [30.6, 111.3],
      [30.2, 116.5], [31.4, 121.7],
    ],
  },
  {
    name: "Congo",
    points: [
      [-11.5, 27.5], [-7.2, 25.0], [-4.3, 21.2], [-1.8, 18.2],
      [-3.2, 15.4], [-6.0, 12.4],
    ],
  },
  {
    name: "Danube",
    points: [
      [48.1, 8.3], [48.3, 14.3], [47.7, 19.1], [45.3, 25.4],
      [45.2, 29.7],
    ],
  },
] as const;

const cityCells = new Map(
  cityLocations.map(([name, lat, lng]) => [
    latLngToCell(lat, lng, H3_RESOLUTION),
    { name, lat, lng },
  ]),
);

const riverCells = new Map<string, string>();
for (const river of riverPaths) {
  for (let point = 0; point < river.points.length - 1; point += 1) {
    const [latA, lngA] = river.points[point];
    const [latB, lngB] = river.points[point + 1];
    const distance = Math.hypot(latB - latA, lngB - lngA);
    const steps = Math.max(2, Math.ceil(distance / 0.55));
    for (let step = 0; step <= steps; step += 1) {
      const amount = step / steps;
      const lat = THREE.MathUtils.lerp(latA, latB, amount);
      const lng = THREE.MathUtils.lerp(lngA, lngB, amount);
      riverCells.set(latLngToCell(lat, lng, H3_RESOLUTION), river.name);
    }
  }
}

/**
 * Resolution-2 membership is generated once from the world-atlas polygon.
 * Re-running the polygon sampling for all 5,882 cells blocked the first browser
 * frame for roughly 25 seconds.
 */
export function isLandCell(cell: string) {
  return RES2_LAND_CELLS.has(cell);
}

export function hash(text: string) {
  let value = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    value ^= text.charCodeAt(i);
    value = Math.imul(value, 16777619);
  }
  return (value >>> 0) / 4294967295;
}

export function vectorAt(lat: number, lng: number, radius = 1) {
  const phi = THREE.MathUtils.degToRad(lat);
  const theta = THREE.MathUtils.degToRad(lng);
  return new THREE.Vector3(
    Math.cos(phi) * Math.sin(theta) * radius,
    Math.sin(phi) * radius,
    Math.cos(phi) * Math.cos(theta) * radius,
  );
}

export function getBiome(cell: string, lat: number, lng: number): Biome {
  const isLand = isLandCell(cell);
  const randomness = hash(cell);
  const broadClimate =
    Math.sin(THREE.MathUtils.degToRad(lng * 1.7 + lat * 0.8)) * 0.18;
  const climate = broadClimate + randomness;

  if (!isLand) {
    if (Math.abs(lat) > 73) return "ice";
    const nearCoastHint =
      Math.abs(Math.sin(THREE.MathUtils.degToRad(lng * 3 + lat * 5))) > 0.91;
    return randomness > 0.86 || nearCoastHint ? "shallow sea" : "deep ocean";
  }

  const inSouthwestNorthAmerica =
    lat > 24 && lat < 39 && lng > -121 && lng < -101;
  const inSaharaOrArabia =
    lat > 14 && lat < 34 && lng > -18 && lng < 59;
  const inAustralianInterior =
    lat > -35 && lat < -15 && lng > 116 && lng < 146;
  const inAtacama =
    lat > -31 && lat < -14 && lng > -77 && lng < -65;
  const inCentralAsianDesert =
    lat > 34 && lat < 49 && lng > 78 && lng < 116;
  if (
    inSouthwestNorthAmerica ||
    inSaharaOrArabia ||
    inAustralianInterior ||
    inAtacama ||
    inCentralAsianDesert
  ) {
    return "desert";
  }

  const inAndes =
    lat > -56 && lat < 10 && lng > -80 && lng < -66;
  const inRockies =
    lat > 32 && lat < 61 && lng > -124 && lng < -105;
  const inHimalaya =
    lat > 25 && lat < 38 && lng > 69 && lng < 106;
  const inAlps =
    lat > 43 && lat < 49 && lng > 4 && lng < 17;
  if (
    (inAndes || inRockies || inHimalaya || inAlps) &&
    randomness > 0.38
  ) {
    return "mountain";
  }

  const inPacificConiferForest =
    lat > 42 && lat < 62 && lng > -134 && lng < -116;
  const inCanadianBorealForest =
    lat > 49 && lat < 67 && lng > -140 && lng < -52;
  const inScandinavianForest =
    lat > 55 && lat < 69 && lng > 4 && lng < 33;
  const inSiberianForest =
    lat > 49 && lat < 68 && lng > 38 && lng < 164;
  const inEasternBroadleafForest =
    lat > 29 && lat < 49 && lng > -96 && lng < -66;
  const inEuropeanBroadleafForest =
    lat > 41 && lat < 56 && lng > -8 && lng < 31;
  if (
    inPacificConiferForest ||
    inCanadianBorealForest ||
    inScandinavianForest ||
    inSiberianForest ||
    inEasternBroadleafForest ||
    inEuropeanBroadleafForest
  ) {
    return "forest";
  }

  const inAmazon =
    lat > -15 && lat < 7 && lng > -78 && lng < -48;
  const inCongo =
    lat > -8 && lat < 7 && lng > 10 && lng < 31;
  const inSoutheastAsianRainforest =
    lat > -12 && lat < 23 && lng > 94 && lng < 145;
  if (
    inAmazon ||
    inCongo ||
    inSoutheastAsianRainforest
  ) {
    return "forest";
  }

  if (Math.abs(lat) > 67) return "ice";
  if (Math.abs(lat) > 14 && Math.abs(lat) < 38 && climate > 0.64) {
    return "desert";
  }
  if (climate > 0.92 || (Math.abs(lat) > 38 && randomness > 0.86)) {
    return "mountain";
  }
  if (climate > 0.48 && Math.abs(lat) < 63) return "forest";
  return "grassland";
}

function terrainFor(
  cell: string,
  biome: Biome,
  lat: number,
  lng: number,
  stats: Pick<TileDatum, "elevationMeters" | "temperature">,
): { terrain: TerrainKind; feature?: TileFeature } {
  const city = cityCells.get(cell);
  if (city) {
    return {
      terrain: "city",
      feature: {
        kind: "city",
        name: city.name,
        lat: city.lat,
        lng: city.lng,
      },
    };
  }

  const river = riverCells.get(cell);
  if (river && biome !== "deep ocean" && biome !== "shallow sea" && biome !== "ice") {
    return { terrain: "river", feature: { kind: "river", name: river } };
  }

  if (biome === "forest") {
    const westernNorthAmerica =
      lat > 34 && lat < 63 && lng > -132 && lng < -102;
    const northernConifer =
      Math.abs(lat) > 45 || (lat > 38 && lng > 15 && lng < 150);
    return {
      terrain: westernNorthAmerica || northernConifer
        ? "pine forest"
        : "broadleaf forest",
    };
  }

  if (biome === "desert") {
    const californiaMojave =
      lat > 31 && lat < 38.5 && lng > -120.5 && lng < -113.2;
    if (californiaMojave) return { terrain: "joshua desert" };
    const cactusCountry =
      lat > 17 && lat < 37 && lng > -116 && lng < -96;
    if (cactusCountry) return { terrain: "cactus desert" };
    const majorErg =
      (lat > 15 && lat < 31 && lng > -16 && lng < 58) ||
      (lat < -18 && lat > -32 && lng > 115 && lng < 145);
    return { terrain: majorErg ? "dune desert" : "rock desert" };
  }

  if (biome === "mountain") {
    return {
      terrain:
        stats.temperature < 8 || stats.elevationMeters > 2700
          ? "snow mountain"
          : "mountain",
    };
  }

  return { terrain: biome };
}

function environmentStats(
  cell: string,
  biome: Biome,
  lat: number,
): Pick<TileDatum, "elevationMeters" | "temperature" | "precipitation"> {
  const seed = hash(`${cell}-stats`);
  const baseTemp = 29 - Math.abs(lat) * 0.48;
  const temperature =
    biome === "ice" ? Math.min(-4, baseTemp - 12) :
    biome === "mountain" ? baseTemp - 9 :
    biome === "desert" ? baseTemp + 7 : baseTemp;
  const precipitation =
    biome === "forest" ? 1200 + seed * 1800 :
    biome === "grassland" ? 350 + seed * 900 :
    biome === "desert" ? 20 + seed * 180 :
    biome === "mountain" ? 300 + seed * 1000 :
    biome === "ice" ? 90 + seed * 320 :
    600 + seed * 1600;
  const elevationMeters =
    biome === "mountain" ? 900 + Math.round(seed * 3900) :
    biome === "ice" ? 50 + Math.round(seed * 2500) :
    biome.includes("ocean") || biome === "shallow sea" ? -200 - Math.round(seed * 5200) :
    Math.round(seed * 1300);
  return {
    temperature: Math.round(temperature * 10) / 10,
    precipitation: Math.round(precipitation),
    elevationMeters,
  };
}

export function createTileDatum(
  cell: string,
  lat: number,
  lng: number,
  knownSides?: 5 | 6,
): TileDatum {
  const sides = knownSides ?? (cellToBoundary(cell).length === 5 ? 5 : 6);
  const biome = getBiome(cell, lat, lng);
  const stats = environmentStats(cell, biome, lat);
  const identity = terrainFor(cell, biome, lat, lng, stats);
  const elevation =
    identity.terrain === "snow mountain" || identity.terrain === "mountain" ? 0.16 :
    identity.terrain === "city" ? 0.112 :
    identity.terrain === "ice" ? 0.125 :
    identity.terrain === "deep ocean" ? 0.062 :
    identity.terrain === "shallow sea" ? 0.074 :
    identity.terrain === "river" ? 0.09 : 0.105;
  return {
    cell,
    lat,
    lng,
    biome,
    ...identity,
    elevation,
    sides,
    ...stats,
  };
}

function makeRoundedTileGeometry(sides: 5 | 6) {
  const shape = new THREE.Shape();
  const radius = 0.88;
  for (let i = 0; i < sides; i += 1) {
    const angle = (i / sides) * Math.PI * 2;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();

  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: 1,
    steps: 1,
    bevelEnabled: true,
    bevelSegments: 5,
    bevelSize: 0.105,
    bevelThickness: 0.18,
    curveSegments: 1,
  });
  if (geometry.attributes.uv) {
    geometry.setAttribute("uv1", geometry.attributes.uv);
  }
  return geometry;
}

function tangentFrame(
  cell: string,
  lat: number,
  lng: number,
  scale: number,
  height: number,
) {
  const normal = vectorAt(lat, lng);
  const boundary = cellToBoundary(cell);
  const boundaryDirection = vectorAt(boundary[0][0], boundary[0][1])
    .sub(normal)
    .projectOnPlane(normal)
    .normalize();
  const tangentY = new THREE.Vector3()
    .crossVectors(normal, boundaryDirection)
    .normalize();
  const matrix = new THREE.Matrix4().makeBasis(
    boundaryDirection,
    tangentY,
    normal,
  );
  const quaternion = new THREE.Quaternion().setFromRotationMatrix(matrix);
  const position = normal.multiplyScalar(PLANET_RADIUS - 0.025);
  return new THREE.Matrix4().compose(
    position,
    quaternion,
    new THREE.Vector3(scale, scale, height),
  );
}

function tileScale(cell: string, lat: number, lng: number) {
  const center = vectorAt(lat, lng);
  const boundary = cellToBoundary(cell);
  const edge = vectorAt(boundary[0][0], boundary[0][1]);
  return center.angleTo(edge) * PLANET_RADIUS * 0.93;
}

type ProceduralPbrMaps = {
  roughness: THREE.DataTexture;
  normal: THREE.DataTexture;
  ao: THREE.DataTexture;
};

function createProceduralPbrMaps(size = 1024): ProceduralPbrMaps {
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
    valueNoise(x, y, 128, seed) * 0.48 +
    valueNoise(x, y, 34, seed + 19) * 0.34 +
    valueNoise(x, y, 7, seed + 53) * 0.18;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = (y * size + x) * 4;
      const roughField = multiBand(x, y, 17);
      const rough = Math.round(118 + roughField * 105);
      roughnessData.set([rough, rough, rough, 255], index);

      heightField[y * size + x] = multiBand(x, y, 71);

      const aoField = multiBand(x, y, 143);
      const ao = Math.round(178 + aoField * 77);
      aoData.set([ao, ao, ao, 255], index);
    }
  }

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = (y * size + x) * 4;
      const heightLeft = heightField[y * size + Math.max(0, x - 1)];
      const heightRight = heightField[y * size + Math.min(size - 1, x + 1)];
      const heightDown = heightField[Math.max(0, y - 1) * size + x];
      const heightUp = heightField[Math.min(size - 1, y + 1) * size + x];
      const normalX = (heightLeft - heightRight) * 0.34;
      const normalY = (heightDown - heightUp) * 0.34;
      const normalLength = Math.hypot(normalX, normalY, 1);
      normalData.set(
        [
          Math.round(((normalX / normalLength) * 0.5 + 0.5) * 255),
          Math.round(((normalY / normalLength) * 0.5 + 0.5) * 255),
          Math.round(((1 / normalLength) * 0.5 + 0.5) * 255),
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
    texture.repeat.set(4, 4);
    texture.colorSpace = THREE.NoColorSpace;
    texture.needsUpdate = true;
    return texture;
  };

  return {
    roughness: makeTexture(roughnessData),
    normal: makeTexture(normalData),
    ao: makeTexture(aoData),
  };
}

function materialFor(
  terrain: TerrainKind,
  pbr: ProceduralPbrMaps,
  side = false,
) {
  const base = new THREE.Color(terrainSurfaceColor(terrain));
  if (side) base.multiplyScalar(0.38);
  const water =
    terrain === "deep ocean" ||
    terrain === "shallow sea" ||
    terrain === "river";
  const material = new THREE.MeshPhysicalMaterial({
    color: base,
    roughness: side ? 0.78 : water ? 0.2 : terrain === "ice" ? 0.38 : 0.72,
    metalness: water ? 0.14 : 0.03,
    clearcoat: water && !side ? 0.82 : 0.08,
    clearcoatRoughness: water ? 0.18 : 0.6,
    emissive: water ? base.clone().multiplyScalar(0.1) : new THREE.Color(0),
    roughnessMap: pbr.roughness,
    normalMap: pbr.normal,
    normalScale: new THREE.Vector2(side ? 0.08 : water ? 0.1 : 0.22),
    aoMap: pbr.ao,
    aoMapIntensity: side ? 0.48 : 0.24,
    flatShading: false,
    side: THREE.DoubleSide,
  });
  material.name = `${terrain}-${side ? "sidewall" : "top"}`;
  return material;
}

export type PlanetTileBatch = THREE.InstancedMesh & {
  userData: { tiles: TileDatum[] };
};

export function createPlanetTileSystem() {
  const group = new THREE.Group();
  group.name = "h3-tile-system";
  const cells = getRes0Cells().flatMap((cell) =>
    cellToChildren(cell, H3_RESOLUTION),
  );
  const grouped = new Map<string, TileDatum[]>();

  for (const cell of cells) {
    const [lat, lng] = cellToLatLng(cell);
    const datum = createTileDatum(cell, lat, lng);
    const key = `${datum.terrain}|${datum.sides}`;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key)!.push(datum);
  }

  const tileBatches: PlanetTileBatch[] = [];
  const pbrMaps = createProceduralPbrMaps();
  const prototypes = {
    5: makeRoundedTileGeometry(5),
    6: makeRoundedTileGeometry(6),
  };

  for (const [key, data] of grouped) {
    const [terrainName, sidesText] = key.split("|");
    const terrain = terrainName as TerrainKind;
    const sides = Number(sidesText) as 5 | 6;
    const mesh = new THREE.InstancedMesh(
      prototypes[sides],
      [
        materialFor(terrain, pbrMaps, false),
        materialFor(terrain, pbrMaps, true),
      ],
      data.length,
    ) as unknown as PlanetTileBatch;
    mesh.name = `tiles-${key}`;
    mesh.userData.tiles = data;
    mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    const color = new THREE.Color();

    data.forEach((tile, index) => {
      mesh.setMatrixAt(
        index,
        tangentFrame(
          tile.cell,
          tile.lat,
          tile.lng,
          tileScale(tile.cell, tile.lat, tile.lng),
          tile.elevation,
        ),
      );
      const variation = 0.86 + hash(`${tile.cell}-color`) * 0.22;
      color.setHex(terrainSurfaceColor(tile.terrain)).multiplyScalar(variation);
      color.lerp(new THREE.Color(0xffffff), tile.terrain === "ice" ? 0.16 : 0);
      mesh.setColorAt(index, color);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    tileBatches.push(mesh);
    group.add(mesh);
  }

  const core = new THREE.Mesh(
    new THREE.SphereGeometry(PLANET_RADIUS - 0.035, 96, 96),
    new THREE.MeshStandardMaterial({
      color: 0x030a0d,
      roughness: 0.96,
      metalness: 0.08,
    }),
  );
  core.name = "recessed-seam-core";
  group.add(core);

  group.userData.sculptRuntime = {
    nodes: { tileSystem: group, core },
    meshes: { tileBatches },
    sockets: { planetSurface: { radius: PLANET_RADIUS } },
    colliders: { planet: { type: "sphere", radius: PLANET_RADIUS } },
    destructionGroups: {},
    pbrMaps,
  };
  const tileTriangles = tileBatches.reduce((total, mesh) => {
    const geometryTriangles = mesh.geometry.index
      ? mesh.geometry.index.count / 3
      : mesh.geometry.attributes.position.count / 3;
    return total + geometryTriangles * mesh.count;
  }, 0);
  group.userData.performanceBudget = {
    instances: cells.length,
    tileBatches: tileBatches.length,
    estimatedDrawCalls: tileBatches.length * 2 + 1,
    submittedTriangles: Math.round(tileTriangles),
    textureChannels: 3,
    textureResolution: 1024,
    strategy: "terrain-identity-and-topology InstancedMesh batching",
  };

  return { group, tileBatches, tiles: [...grouped.values()].flat() };
}

export function disposePlanetTiles(group: THREE.Group) {
  group.traverse((object) => {
    if (object instanceof THREE.Mesh || object instanceof THREE.InstancedMesh) {
      object.geometry.dispose();
      const material = object.material;
      if (Array.isArray(material)) material.forEach((item) => item.dispose());
      else material.dispose();
    }
  });
  const pbrMaps = group.userData.sculptRuntime?.pbrMaps as
    | ProceduralPbrMaps
    | undefined;
  pbrMaps?.roughness.dispose();
  pbrMaps?.normal.dispose();
  pbrMaps?.ao.dispose();
}
