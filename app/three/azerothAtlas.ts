import { cellToBoundary, gridDisk, latLngToCell } from "h3-js";
import { AZEROTH_REGION_CELLS } from "../data/azerothCells";
import {
  Biome,
  H3_RESOLUTION,
  hash,
  TerrainKind,
  TileDatum,
} from "./planetCore";

type PixelPoint = readonly [number, number];

/*
 * Coastlines are no longer typed by hand. They are sampled from the reference
 * world map by scripts/generate-azeroth-cells.ts and baked into
 * app/data/azerothCells.ts, exactly as Earth's are.
 *
 * The previous version listed roughly two dozen pixel coordinates per landmass.
 * That cannot describe a coastline — a person typing points around a shape
 * writes a rounded ring — so every continent came out a convex blob with no
 * inlets, no channels and no archipelagos, and nothing tied the numbers back to
 * the map. Sampling the image fixes both at once.
 *
 * The projection below is still needed: it places settlements, rivers and
 * sub-regional features that are read off the same map by eye. Those are single
 * points, which is the one thing eyeballing is actually good at.
 */
const MAP_LEFT = 45;
const MAP_RIGHT = 1403;
const MAP_TOP = 35;
const MAP_BOTTOM = 1040;

function atlasPoint([x, y]: PixelPoint): readonly [number, number] {
  const lng = -170 + ((x - MAP_LEFT) / (MAP_RIGHT - MAP_LEFT)) * 340;
  const lat = 80 - ((y - MAP_TOP) / (MAP_BOTTOM - MAP_TOP)) * 160;
  return [lat, lng];
}

function atlasLocation(point: PixelPoint) {
  const [lat, lng] = atlasPoint(point);
  return { lat, lng };
}

type AtlasRegion = string;

function regionAt(cell: string) {
  return AZEROTH_REGION_CELLS.get(cell);
}

/** A land neighbour means this water cell is coastal shelf, not open ocean. */
function coastAt(cell: string) {
  for (const neighbour of gridDisk(cell, 1)) {
    if (neighbour !== cell && AZEROTH_REGION_CELLS.has(neighbour)) return true;
  }
  return false;
}

export const azerothPlaces = [
  { name: "Stormwind", ...atlasLocation([1290, 610]) },
  { name: "Ironforge", ...atlasLocation([1288, 566]) },
  { name: "Undercity", ...atlasLocation([1300, 399]) },
  { name: "Silvermoon", ...atlasLocation([1328, 342]) },
  { name: "Booty Bay", ...atlasLocation([1306, 715]) },
  { name: "Blackrock", ...atlasLocation([1270, 533]) },
  { name: "Orgrimmar", ...atlasLocation([302, 512]) },
  { name: "Thunder Bluff", ...atlasLocation([250, 568]) },
  { name: "Darnassus", ...atlasLocation([205, 327]) },
  { name: "Gadgetzan", ...atlasLocation([277, 693]) },
  { name: "Boralus", ...atlasLocation([1030, 470]) },
  { name: "Dazar'alor", ...atlasLocation([800, 620]) },
  { name: "Dalaran", ...atlasLocation([836, 405]) },
  { name: "Valdrakken", ...atlasLocation([1155, 205]) },
  { name: "Dornogal", ...atlasLocation([460, 865]) },
] as const;

const settlementCells = new Map(
  azerothPlaces.filter((place) => place.name !== "Blackrock").map((place) => [
    latLngToCell(place.lat, place.lng, H3_RESOLUTION),
    place,
  ]),
);

const riverPaths = [
  { name: "Southfury", points: ([[280,440],[287,505],[300,575]] as PixelPoint[]).map(atlasPoint) },
  { name: "Elwynn", points: ([[1268,582],[1290,605],[1320,628]] as PixelPoint[]).map(atlasPoint) },
  { name: "Thondroril", points: ([[1315,365],[1305,397],[1300,430]] as PixelPoint[]).map(atlasPoint) },
  { name: "Northrend", points: ([[682,90],[716,153],[760,220]] as PixelPoint[]).map(atlasPoint) },
] as const;

const riverCells = new Map<string, string>();
for (const river of riverPaths) {
  for (let index = 0; index < river.points.length - 1; index += 1) {
    const [latA, lngA] = river.points[index];
    const [latB, lngB] = river.points[index + 1];
    const steps = Math.max(
      2,
      Math.ceil(Math.hypot(latB - latA, lngB - lngA) / 0.6),
    );
    for (let step = 0; step <= steps; step += 1) {
      const amount = step / steps;
      riverCells.set(
        latLngToCell(
          latA + (latB - latA) * amount,
          lngA + (lngB - lngA) * amount,
          H3_RESOLUTION,
        ),
        river.name,
      );
    }
  }
}

function near(
  lat: number,
  lng: number,
  targetLat: number,
  targetLng: number,
  radius: number,
) {
  return (
    Math.hypot(
      lat - targetLat,
      (lng - targetLng) * Math.cos((lat * Math.PI) / 180),
    ) < radius
  );
}

function nearAtlas(
  lat: number,
  lng: number,
  point: PixelPoint,
  radius: number,
) {
  const [targetLat, targetLng] = atlasPoint(point);
  return near(lat, lng, targetLat, targetLng, radius);
}

function biomeFor(
  region: AtlasRegion | undefined,
  lat: number,
  lng: number,
  cell: string,
): Biome {
  if (!region) return coastAt(cell) ? "shallow sea" : "deep ocean";
  const seed = hash(`azeroth-biome-${cell}`);
  if (region === "Northrend") return lat > 57 || seed > 0.78 ? "ice" : "mountain";
  if (region === "Dragon Isles") return nearAtlas(lat, lng, [1155,205], 9) || seed > 0.78 ? "mountain" : "forest";
  if (region === "Khaz Algar") return nearAtlas(lat, lng, [460,865], 8) ? "mountain" : "forest";
  if (region === "Pandaria") return nearAtlas(lat, lng, [710,825], 11) ? "mountain" : "forest";
  if (region === "Broken Isles") return nearAtlas(lat, lng, [835,410], 8) ? "mountain" : "forest";
  if (region === "Zandalar") return nearAtlas(lat, lng, [805,620], 10) ? "mountain" : "forest";
  if (region === "Kul Tiras") return seed > 0.82 ? "mountain" : "forest";
  if (region === "Kalimdor") {
    if (nearAtlas(lat, lng, [280,685], 13)) return "desert";
    if (nearAtlas(lat, lng, [250,420], 13)) return "forest";
    if (nearAtlas(lat, lng, [304,520], 8) || seed > 0.9) return "mountain";
    return nearAtlas(lat, lng, [250,570], 12) ? "grassland" : "forest";
  }
  if (nearAtlas(lat, lng, [1270,533], 9) || seed > 0.91) return "mountain";
  if (nearAtlas(lat, lng, [1290,665], 12)) return "grassland";
  return "forest";
}

function terrainFor(
  biome: Biome,
  region: AtlasRegion | undefined,
  lat: number,
  lng: number,
  cell: string,
) {
  const city = settlementCells.get(cell);
  if (city) {
    return {
      terrain: "city" as const,
      feature: {
        kind: "city" as const,
        name: city.name,
        lat: city.lat,
        lng: city.lng,
      },
    };
  }
  const river = riverCells.get(cell);
  if (
    river &&
    biome !== "deep ocean" &&
    biome !== "shallow sea" &&
    biome !== "ice"
  ) {
    return {
      terrain: "river" as const,
      feature: { kind: "river" as const, name: river },
    };
  }
  if (biome === "forest") {
    const pine =
      region === "Northrend" ||
      region === "Dragon Isles" ||
      (region === "Kalimdor" && lat > 12);
    return { terrain: pine ? "pine forest" as const : "broadleaf forest" as const };
  }
  if (biome === "desert") {
    return {
      terrain: nearAtlas(lat, lng, [277,693], 13)
        ? "dune desert" as const
        : "rock desert" as const,
    };
  }
  if (biome === "mountain") {
    return {
      terrain:
        region === "Northrend" || lat > 54 || hash(`${cell}-snow`) > 0.77
          ? "snow mountain" as const
          : "mountain" as const,
    };
  }
  return { terrain: biome as TerrainKind };
}

function statsFor(biome: Biome, region: AtlasRegion | undefined, cell: string) {
  const seed = hash(`azeroth-stats-${cell}`);
  const temperature =
    biome === "ice" ? -16 + seed * 8 :
    biome === "desert" ? 25 + seed * 10 :
    biome === "mountain" ? 4 + seed * 10 : 11 + seed * 13;
  const precipitation =
    biome === "forest" ? 1050 + Math.round(seed * 1300) :
    biome === "desert" ? 40 + Math.round(seed * 140) :
    biome === "ice" ? 120 + Math.round(seed * 220) :
    520 + Math.round(seed * 950);
  const elevationMeters =
    biome === "mountain" ? 1100 + Math.round(seed * 3900) :
    biome === "ice" ? 100 + Math.round(seed * 2200) :
    biome === "deep ocean" || biome === "shallow sea" ? -240 - Math.round(seed * 4600) :
    region === "Zandalar" ? 220 + Math.round(seed * 1500) :
    Math.round(seed * 1100);
  return {
    temperature: Math.round(temperature * 10) / 10,
    precipitation,
    elevationMeters,
  };
}

export function createAzerothTileDatum(
  cell: string,
  lat: number,
  lng: number,
  knownSides?: 5 | 6,
): TileDatum {
  const region = regionAt(cell);
  const biome = biomeFor(region, lat, lng, cell);
  const identity = terrainFor(biome, region, lat, lng, cell);
  const stats = statsFor(biome, region, cell);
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
    ...stats,
    sides: knownSides ?? (cellToBoundary(cell).length === 5 ? 5 : 6),
  };
}
