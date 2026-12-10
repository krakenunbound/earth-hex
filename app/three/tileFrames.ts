import * as THREE from "three";
import { cellToBoundary } from "h3-js";
import { PLANET_RADIUS, vectorAt } from "./planetCore";

export const EARTH_RADIUS_KM = 6371;
export const KM_PER_WORLD_UNIT = EARTH_RADIUS_KM / PLANET_RADIUS;

/**
 * An H3 cell measured as it actually is, rather than as a regular polygon.
 *
 * The v1 grid scales one regular hexagon prototype by `angle(centre, vertex_0)`
 * for every cell. Real H3 res-2 cells are irregular spherical polygons whose
 * area varies by roughly 2:1 across the icosahedral distortion field, so that
 * prototype is wrong for almost every tile. Everything in the v2 grid and the
 * v2 environment is sized against the numbers below instead.
 */
export type TileFrame = {
  cell: string;
  /** Unit surface normal at the cell centre. */
  normal: THREE.Vector3;
  /** Geographic east at the cell centre, orthonormal to `normal`. */
  east: THREE.Vector3;
  /** Geographic north at the cell centre, orthonormal to `normal`. */
  north: THREE.Vector3;
  /** Cell boundary gnomonically projected into the tangent plane, world units. */
  polygon: THREE.Vector2[];
  /** Shortest centre-to-edge distance. The containment budget for props. */
  inradius: number;
  /** Longest centre-to-vertex distance. */
  circumradius: number;
  /** Tangent-plane area, world units squared. */
  area: number;
  /** Real surface area of the cell. */
  areaKm2: number;
};

const POLE_LIMIT = 89.5;

/**
 * FNV-1a with a final avalanche step.
 *
 * `planetCore.hash` returns the raw FNV state divided by 2^32 with no output
 * mixing. Changing only the last character of the key therefore shifts the
 * result by exactly 16777619 / 2^32 ~= 0.0039, so `key-0`, `key-1`, `key-2`
 * come back as a near-linear ramp instead of independent samples. Anything that
 * scatters N items with `hash(`${base}-${i}`)` piles them all on one spot.
 *
 * v1's world generation is seeded from the unmixed function and would change if
 * it were fixed in place, so v2 uses this one and leaves `hash` alone.
 */
export function mixHash(text: string) {
  let value = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    value ^= text.charCodeAt(i);
    value = Math.imul(value, 16777619);
  }
  value ^= value >>> 15;
  value = Math.imul(value, 2246822507);
  value ^= value >>> 13;
  value = Math.imul(value, 3266489909);
  value ^= value >>> 16;
  return (value >>> 0) / 4294967295;
}

export function tangentBasis(lat: number, lng: number) {
  const normal = vectorAt(lat, lng);
  let east: THREE.Vector3;
  if (Math.abs(lat) > POLE_LIMIT) {
    // The geographic basis degenerates at the poles; fall back to world X.
    east = new THREE.Vector3(1, 0, 0).projectOnPlane(normal).normalize();
  } else {
    const theta = THREE.MathUtils.degToRad(lng);
    east = new THREE.Vector3(Math.cos(theta), 0, -Math.sin(theta)).normalize();
  }
  const north = new THREE.Vector3().crossVectors(normal, east).normalize();
  return { normal, east, north };
}

/**
 * Gnomonic projection: great-circle cell edges stay straight lines, which is
 * what H3 edges actually are. Distances are near-exact at res-2 cell scale.
 */
function projectToTangent(
  vertex: THREE.Vector3,
  normal: THREE.Vector3,
  east: THREE.Vector3,
  north: THREE.Vector3,
) {
  const along = vertex.dot(normal);
  const planar = vertex.clone().divideScalar(along).sub(normal);
  return new THREE.Vector2(
    planar.dot(east) * PLANET_RADIUS,
    planar.dot(north) * PLANET_RADIUS,
  );
}

/** Inverse of `projectToTangent` — tangent-plane point back to a unit direction. */
export function directionAt(frame: TileFrame, x: number, y: number) {
  return frame.normal
    .clone()
    .addScaledVector(frame.east, x / PLANET_RADIUS)
    .addScaledVector(frame.north, y / PLANET_RADIUS)
    .normalize();
}

export function createTileFrame(
  cell: string,
  lat: number,
  lng: number,
): TileFrame {
  const { normal, east, north } = tangentBasis(lat, lng);
  const boundary = cellToBoundary(cell);
  const polygon = boundary.map(([vertexLat, vertexLng]) =>
    projectToTangent(vectorAt(vertexLat, vertexLng), normal, east, north),
  );

  // H3 returns boundaries clockwise in some hemispheres and counter-clockwise
  // in others. Normalise to counter-clockwise so inset/winding maths is stable.
  let signedArea = 0;
  for (let i = 0; i < polygon.length; i += 1) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    signedArea += a.x * b.y - b.x * a.y;
  }
  if (signedArea < 0) {
    polygon.reverse();
    signedArea = -signedArea;
  }
  const area = signedArea / 2;

  let inradius = Number.POSITIVE_INFINITY;
  let circumradius = 0;
  for (let i = 0; i < polygon.length; i += 1) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    const edgeLength = Math.hypot(b.x - a.x, b.y - a.y);
    if (edgeLength > 1e-9) {
      inradius = Math.min(inradius, Math.abs(a.x * b.y - b.x * a.y) / edgeLength);
    }
    circumradius = Math.max(circumradius, a.length());
  }

  return {
    cell,
    normal,
    east,
    north,
    polygon,
    inradius,
    circumradius,
    area,
    areaKm2: area * KM_PER_WORLD_UNIT * KM_PER_WORLD_UNIT,
  };
}

/**
 * Shrinks a convex polygon by a uniform world-space distance by offsetting each
 * edge inward and re-intersecting neighbouring edge lines. A constant seam in
 * world units keeps gaps visually even; the v1 grid used a constant *ratio*
 * (0.93), so large cells got wide seams and small cells got hairlines.
 */
export function insetPolygon(polygon: THREE.Vector2[], distance: number) {
  const count = polygon.length;
  const result: THREE.Vector2[] = [];
  for (let i = 0; i < count; i += 1) {
    const previous = polygon[(i - 1 + count) % count];
    const current = polygon[i];
    const next = polygon[(i + 1) % count];

    const inwardBefore = edgeInwardNormal(previous, current);
    const inwardAfter = edgeInwardNormal(current, next);

    // Corner bisector, lengthened so the offset edges meet exactly.
    const bisector = inwardBefore.clone().add(inwardAfter);
    const bisectorLength = bisector.length();
    if (bisectorLength < 1e-6) {
      result.push(current.clone().addScaledVector(inwardAfter, distance));
      continue;
    }
    bisector.divideScalar(bisectorLength);
    const cosHalf = bisector.dot(inwardAfter);
    const reach = cosHalf > 1e-3 ? distance / cosHalf : distance;
    result.push(current.clone().addScaledVector(bisector, reach));
  }
  return result;
}

function edgeInwardNormal(a: THREE.Vector2, b: THREE.Vector2) {
  // Counter-clockwise winding: the interior is to the left of a -> b.
  return new THREE.Vector2(-(b.y - a.y), b.x - a.x).normalize();
}

/** Deterministic point inside the tile, kept `margin` clear of every edge. */
export function pointInTile(
  frame: TileFrame,
  radial: number,
  angle: number,
  margin: number,
) {
  const usable = Math.max(0, frame.inradius - margin);
  const distance = Math.sqrt(radial) * usable;
  return new THREE.Vector2(
    Math.cos(angle) * distance,
    Math.sin(angle) * distance,
  );
}
