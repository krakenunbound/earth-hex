import * as THREE from "three";
import { gridDisk } from "h3-js";
import { PLANET_RADIUS, TileDatum } from "./planetCore";
import { directionAt, mixHash, TileFrame } from "./tileFrames";
import {
  makeBoulder,
  makeBroadleafTree,
  makeCityBlock,
  makeContactPatch,
  makeDuneField,
  makeGrassTuft,
  makeIceRidge,
  makeJoshuaTree,
  makeMassif,
  makePineTree,
  makeSaguaro,
} from "./propLibrary";

/**
 * v2 environment — "in-scale".
 *
 * Every prop is sized as a fraction of its own tile's real inradius and is
 * required to satisfy `offset + footprint <= inradius * CONTAINMENT`. Nothing
 * can cross a tile boundary. The v1 system used hardcoded prototype sizes and a
 * global 1.28 multiplier, which put 8 of its 9 prop classes outside their tile
 * (mountain peaks reached 2.24x the tile inradius and stood 5.16x it tall).
 */

/** Props must stay inside this fraction of the tile inradius. */
const CONTAINMENT = 0.94;

/**
 * Footprint radius and height as fractions of the host tile's inradius.
 * Relative ordering is the point: a massif dominates its tile, a city covers
 * most of it but stays low, a tree is a detail.
 */
const BUDGET = {
  pine: { footprint: 0.3, height: 1.0 },
  broadleaf: { footprint: 0.34, height: 0.86 },
  massif: { footprint: 0.92, height: 1.15 },
  scree: { footprint: 0.13, height: 0.14 },
  dunes: { footprint: 0.94, height: 0.22 },
  butte: { footprint: 0.3, height: 0.5 },
  saguaro: { footprint: 0.18, height: 0.66 },
  joshua: { footprint: 0.24, height: 0.6 },
  grass: { footprint: 0.22, height: 0.46 },
  ice: { footprint: 0.46, height: 0.4 },
  city: { footprint: 0.82, height: 0.6 },
  river: { width: 0.22 },
} as const;

type InstanceRecord = { matrix: THREE.Matrix4 };

type Batch = {
  name: string;
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  records: InstanceRecord[];
};

const scratchEast = new THREE.Vector3();
const scratchZ = new THREE.Vector3();
const scratchBasis = new THREE.Matrix4();
const scratchQuaternion = new THREE.Quaternion();
const scratchEuler = new THREE.Euler();
const scratchSpin = new THREE.Quaternion();

/**
 * Places a prop on the curved tile surface. Unlike v1's `surfaceMatrix`, the
 * position is taken from the true spherical direction at the tangent-plane
 * offset, so props sit on the tile's domed top instead of drifting off its rim.
 */
function placeOn(
  frame: TileFrame,
  tile: TileDatum,
  offsetX: number,
  offsetY: number,
  lift: number,
  footprint: number,
  height: number,
  yaw = 0,
  tiltX = 0,
  tiltZ = 0,
) {
  const up = directionAt(frame, offsetX, offsetY);
  const position = up
    .clone()
    .multiplyScalar(PLANET_RADIUS + tile.elevation + lift);

  scratchEast.copy(frame.east).addScaledVector(up, -frame.east.dot(up)).normalize();
  scratchZ.crossVectors(scratchEast, up);
  scratchBasis.makeBasis(scratchEast, up, scratchZ);
  scratchQuaternion.setFromRotationMatrix(scratchBasis);
  scratchEuler.set(tiltX, yaw, tiltZ, "YXZ");
  scratchQuaternion.multiply(scratchSpin.setFromEuler(scratchEuler));

  return new THREE.Matrix4().compose(
    position,
    scratchQuaternion,
    new THREE.Vector3(footprint, height, footprint),
  );
}

/** Deterministic in-tile offset that always leaves room for the footprint. */
function scatter(
  frame: TileFrame,
  seed: string,
  index: number,
  footprint: number,
) {
  const usable = Math.max(0, frame.inradius * CONTAINMENT - footprint);
  const radial = Math.sqrt(mixHash(`${seed}-sr-${index}`)) * usable;
  const angle = mixHash(`${seed}-sa-${index}`) * Math.PI * 2;
  return { x: Math.cos(angle) * radial, y: Math.sin(angle) * radial };
}

function organicMaterial(flatShading = false) {
  return new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.9,
    metalness: 0.02,
    flatShading,
  });
}

function buildInstances(batch: Batch) {
  const mesh = new THREE.InstancedMesh(
    batch.geometry,
    batch.material,
    batch.records.length,
  );
  mesh.name = batch.name;
  mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
  batch.records.forEach((record, index) => {
    mesh.setMatrixAt(index, record.matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  mesh.frustumCulled = false;
  return mesh;
}

// ---------------------------------------------------------------------------
// Rivers — built as a continuous strip that aims at neighbouring river tiles.
// ---------------------------------------------------------------------------

function buildRiverMesh(
  riverTiles: TileDatum[],
  frames: Map<string, TileFrame>,
  riverCells: Set<string>,
) {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const bright = new THREE.Color(0x7fd4f5);
  const deep = new THREE.Color(0x3d98d6);

  for (const tile of riverTiles) {
    const frame = frames.get(tile.cell);
    if (!frame) continue;

    // Direction (in this tile's tangent plane) toward each neighbouring river
    // tile, so channels line up across cell boundaries instead of stopping dead.
    const exits: THREE.Vector2[] = [];
    for (const neighbour of gridDisk(tile.cell, 1)) {
      if (neighbour === tile.cell || !riverCells.has(neighbour)) continue;
      const neighbourFrame = frames.get(neighbour);
      if (!neighbourFrame) continue;
      const toward = neighbourFrame.normal
        .clone()
        .addScaledVector(frame.normal, -neighbourFrame.normal.dot(frame.normal));
      const direction = new THREE.Vector2(
        toward.dot(frame.east),
        toward.dot(frame.north),
      );
      if (direction.lengthSq() > 1e-12) exits.push(direction.normalize());
    }

    // Rivers run to the edge midpoint rather than to CONTAINMENT, so a channel
    // meets its neighbour's exactly on the shared edge instead of leaving a gap
    // at every seam. The inradius *is* the edge midpoint distance, so this is
    // still fully inside the tile.
    const reach = frame.inradius;
    let entry: THREE.Vector2;
    let exit: THREE.Vector2;
    if (exits.length >= 2) {
      entry = exits[0].clone().multiplyScalar(reach);
      exit = exits[1].clone().multiplyScalar(reach);
    } else if (exits.length === 1) {
      entry = exits[0].clone().multiplyScalar(reach);
      exit = exits[0].clone().multiplyScalar(-reach * 0.35);
    } else {
      const angle = mixHash(`${tile.cell}-river-solo`) * Math.PI * 2;
      entry = new THREE.Vector2(Math.cos(angle), Math.sin(angle)).multiplyScalar(reach);
      exit = entry.clone().negate();
    }

    // A gentle meander through the tile centre rather than a straight cut.
    const bend = (mixHash(`${tile.cell}-river-bend`) - 0.5) * frame.inradius * 0.24;
    const perpendicular = new THREE.Vector2(
      -(exit.y - entry.y),
      exit.x - entry.x,
    ).normalize();
    const curve = new THREE.SplineCurve([
      entry,
      entry.clone().lerp(exit, 0.32).addScaledVector(perpendicular, bend),
      entry.clone().lerp(exit, 0.68).addScaledVector(perpendicular, -bend),
      exit,
    ]);

    const segments = 16;
    const halfWidth = frame.inradius * BUDGET.river.width * 0.5;
    const radius = PLANET_RADIUS + tile.elevation + 0.004;
    const baseIndex = positions.length / 3;

    for (let step = 0; step <= segments; step += 1) {
      const t = step / segments;
      const point = curve.getPoint(t);
      const tangent = curve.getTangent(t);
      const side = new THREE.Vector2(-tangent.y, tangent.x).multiplyScalar(
        // Slight taper keeps the ends from reading as cut-off rectangles.
        halfWidth * (0.62 + Math.sin(t * Math.PI) * 0.38),
      );
      for (const sign of [-1, 1]) {
        const x = point.x + side.x * sign;
        const y = point.y + side.y * sign;
        const direction = directionAt(frame, x, y);
        const world = direction.clone().multiplyScalar(radius);
        positions.push(world.x, world.y, world.z);
        normals.push(direction.x, direction.y, direction.z);
        const shade = sign < 0 ? deep : bright;
        colors.push(shade.r, shade.g, shade.b);
      }
    }
    for (let step = 0; step < segments; step += 1) {
      const a = baseIndex + step * 2;
      indices.push(a, a + 1, a + 3, a, a + 3, a + 2);
    }
  }

  if (positions.length === 0) return null;

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();

  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.18,
      metalness: 0.05,
      clearcoat: 0.8,
      clearcoatRoughness: 0.16,
      side: THREE.DoubleSide,
    }),
  );
  mesh.name = "v2-river-channels";
  return mesh;
}

// ---------------------------------------------------------------------------
// Cities — all settlements merged into one structure mesh + one window mesh.
// ---------------------------------------------------------------------------

function buildCityMeshes(
  cityTiles: TileDatum[],
  frames: Map<string, TileFrame>,
) {
  const structure: THREE.BufferGeometry[] = [];
  const windows: THREE.BufferGeometry[] = [];

  for (const tile of cityTiles) {
    const frame = frames.get(tile.cell);
    if (!frame) continue;
    const name = tile.feature?.kind === "city" ? tile.feature.name : tile.cell;
    const block = makeCityBlock(name);
    const footprint = frame.inradius * BUDGET.city.footprint;
    const height = frame.inradius * BUDGET.city.height;
    const matrix = placeOn(
      frame,
      tile,
      0,
      0,
      0.001,
      footprint,
      height,
      mixHash(`${tile.cell}-city-yaw`) * Math.PI * 2,
    );
    block.structure.applyMatrix4(matrix);
    block.windows.applyMatrix4(matrix);
    structure.push(block.structure);
    windows.push(block.windows);
  }

  if (structure.length === 0) return [];

  const merged: THREE.Mesh[] = [];
  const structureGeometry = mergeAll(structure);
  if (structureGeometry) {
    const mesh = new THREE.Mesh(
      structureGeometry,
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.55,
        metalness: 0.34,
      }),
    );
    mesh.name = "v2-settlement-structure";
    merged.push(mesh);
  }
  const windowGeometry = mergeAll(windows);
  if (windowGeometry) {
    const mesh = new THREE.Mesh(
      windowGeometry,
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        emissive: 0x2fbfb0,
        emissiveIntensity: 1.9,
        roughness: 0.25,
        metalness: 0.3,
      }),
    );
    mesh.name = "v2-settlement-windows";
    merged.push(mesh);
  }
  return merged;
}

function mergeAll(parts: THREE.BufferGeometry[]) {
  if (parts.length === 0) return null;
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  let offset = 0;
  for (const part of parts) {
    const position = part.attributes.position;
    const normal = part.attributes.normal;
    const color = part.attributes.color;
    for (let i = 0; i < position.count; i += 1) {
      positions.push(position.getX(i), position.getY(i), position.getZ(i));
      normals.push(normal.getX(i), normal.getY(i), normal.getZ(i));
      colors.push(color.getX(i), color.getY(i), color.getZ(i));
    }
    const index = part.index;
    if (index) {
      for (let i = 0; i < index.count; i += 1) indices.push(index.getX(i) + offset);
    } else {
      for (let i = 0; i < position.count; i += 1) indices.push(i + offset);
    }
    offset += position.count;
    part.dispose();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

// ---------------------------------------------------------------------------

export function createScaledEnvironmentSystem(
  tiles: TileDatum[],
  frames: Map<string, TileFrame>,
  /**
   * Cells carrying a hand-placed landmark. Their scattered terrain props are
   * skipped so a volcano is not sharing its tile with a field of boulders, but
   * cities and rivers still build — those are features in their own right.
   */
  landmarkCells: Set<string> = new Set(),
) {
  const group = new THREE.Group();
  group.name = "v2-in-scale-environment";

  const foliage = organicMaterial();
  const rock = organicMaterial(true);
  const sand = organicMaterial();
  const iceMaterial = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.3,
    transmission: 0.12,
    thickness: 0.02,
    flatShading: true,
  });

  const pinePrototypes = [0, 1, 2].map((index) => makePineTree(`pine-${index}`));
  const broadleafPrototypes = [0, 1, 2].map((index) =>
    makeBroadleafTree(`leaf-${index}`),
  );
  const rockMassifs = [0, 1, 2].map((index) => makeMassif(`massif-${index}`, false));
  const snowMassifs = [0, 1, 2].map((index) => makeMassif(`massif-${index}`, true));
  const dunePrototypes = [0, 1].map((index) => makeDuneField(`dunes-${index}`));
  const saguaroPrototypes = [0, 1].map((index) => makeSaguaro(`saguaro-${index}`));
  const joshuaPrototypes = [0, 1].map((index) => makeJoshuaTree(`joshua-${index}`));
  const grassPrototypes = [0, 1].map((index) => makeGrassTuft(`grass-${index}`));
  const icePrototypes = [0, 1].map((index) => makeIceRidge(`ice-${index}`));
  const screeGeometry = makeBoulder("scree", 0x4a4048);
  const butteGeometry = makeBoulder("butte", 0xa55d36);

  const records = {
    pine: pinePrototypes.map<InstanceRecord[]>(() => []),
    broadleaf: broadleafPrototypes.map<InstanceRecord[]>(() => []),
    rockMassif: rockMassifs.map<InstanceRecord[]>(() => []),
    snowMassif: snowMassifs.map<InstanceRecord[]>(() => []),
    dunes: dunePrototypes.map<InstanceRecord[]>(() => []),
    saguaro: saguaroPrototypes.map<InstanceRecord[]>(() => []),
    joshua: joshuaPrototypes.map<InstanceRecord[]>(() => []),
    grass: grassPrototypes.map<InstanceRecord[]>(() => []),
    ice: icePrototypes.map<InstanceRecord[]>(() => []),
    scree: [] as InstanceRecord[],
    butte: [] as InstanceRecord[],
    shadow: [] as InstanceRecord[],
  };

  const cityTiles: TileDatum[] = [];
  const riverTiles: TileDatum[] = [];
  const riverCells = new Set(
    tiles.filter((tile) => tile.terrain === "river").map((tile) => tile.cell),
  );

  let containmentViolations = 0;
  const checkContainment = (frame: TileFrame, offsetX: number, offsetY: number, footprint: number) => {
    if (Math.hypot(offsetX, offsetY) + footprint > frame.inradius + 1e-6) {
      containmentViolations += 1;
    }
  };

  for (const tile of tiles) {
    const frame = frames.get(tile.cell);
    if (!frame) continue;
    const seed = tile.cell;
    const tileSeed = mixHash(`${seed}-v2-env`);
    const inradius = frame.inradius;

    if (tile.terrain === "city") {
      cityTiles.push(tile);
      continue;
    }
    if (tile.terrain === "river") {
      riverTiles.push(tile);
      continue;
    }

    if (landmarkCells.has(tile.cell)) continue;

    if (tile.terrain === "pine forest" || tile.terrain === "broadleaf forest") {
      const pine = tile.terrain === "pine forest";
      const budget = pine ? BUDGET.pine : BUDGET.broadleaf;
      // Many small trees read as canopy; v1's three-to-seven oversized trees
      // read as scattered lollipops.
      const count = 7 + Math.floor(mixHash(`${seed}-tree-count`) * 5);
      const pool = pine ? records.pine : records.broadleaf;
      for (let i = 0; i < count; i += 1) {
        const size = 0.78 + mixHash(`${seed}-ts-${i}`) * 0.5;
        const footprint = inradius * budget.footprint * size;
        const { x, y } = scatter(frame, seed, i, footprint);
        checkContainment(frame, x, y, footprint);
        pool[i % pool.length].push({
          matrix: placeOn(
            frame,
            tile,
            x,
            y,
            0,
            footprint,
            inradius * budget.height * size,
            mixHash(`${seed}-ty-${i}`) * Math.PI * 2,
          ),
        });
      }
      continue;
    }

    if (tile.terrain === "mountain" || tile.terrain === "snow mountain") {
      const snow = tile.terrain === "snow mountain";
      const pool = snow ? records.snowMassif : records.rockMassif;
      const variant = Math.floor(mixHash(`${seed}-massif`) * pool.length) % pool.length;
      const footprint = inradius * BUDGET.massif.footprint;
      checkContainment(frame, 0, 0, footprint);
      pool[variant].push({
        matrix: placeOn(
          frame,
          tile,
          0,
          0,
          0,
          footprint,
          inradius * BUDGET.massif.height * (0.82 + mixHash(`${seed}-mh`) * 0.4),
          mixHash(`${seed}-my`) * Math.PI * 2,
        ),
      });
      for (let i = 0; i < 5; i += 1) {
        const footprintScree = inradius * BUDGET.scree.footprint;
        const { x, y } = scatter(frame, `${seed}-scree`, i, footprintScree);
        checkContainment(frame, x, y, footprintScree);
        records.scree.push({
          matrix: placeOn(
            frame,
            tile,
            x,
            y,
            0,
            footprintScree,
            inradius * BUDGET.scree.height,
            mixHash(`${seed}-sy-${i}`) * Math.PI * 2,
          ),
        });
      }
      continue;
    }

    if (tile.terrain === "dune desert") {
      const variant = Math.floor(mixHash(`${seed}-dune`) * dunePrototypes.length) %
        dunePrototypes.length;
      const footprint = inradius * BUDGET.dunes.footprint;
      checkContainment(frame, 0, 0, footprint);
      records.dunes[variant].push({
        matrix: placeOn(
          frame,
          tile,
          0,
          0,
          0,
          footprint,
          inradius * BUDGET.dunes.height * (0.8 + mixHash(`${seed}-dh`) * 0.5),
          mixHash(`${seed}-dy`) * Math.PI * 2,
        ),
      });
      continue;
    }

    if (tile.terrain === "cactus desert" || tile.terrain === "joshua desert") {
      const joshua = tile.terrain === "joshua desert";
      const budget = joshua ? BUDGET.joshua : BUDGET.saguaro;
      const pool = joshua ? records.joshua : records.saguaro;
      const count = 4 + Math.floor(mixHash(`${seed}-plants`) * 4);
      for (let i = 0; i < count; i += 1) {
        const size = 0.72 + mixHash(`${seed}-ps-${i}`) * 0.56;
        const footprint = inradius * budget.footprint * size;
        const { x, y } = scatter(frame, `${seed}-plant`, i, footprint);
        checkContainment(frame, x, y, footprint);
        pool[i % pool.length].push({
          matrix: placeOn(
            frame,
            tile,
            x,
            y,
            0,
            footprint,
            inradius * budget.height * size,
            mixHash(`${seed}-py-${i}`) * Math.PI * 2,
          ),
        });
      }
      for (let i = 0; i < 3; i += 1) {
        const footprint = inradius * BUDGET.scree.footprint * 0.9;
        const { x, y } = scatter(frame, `${seed}-drystone`, i, footprint);
        records.butte.push({
          matrix: placeOn(
            frame,
            tile,
            x,
            y,
            0,
            footprint,
            inradius * BUDGET.scree.height,
            mixHash(`${seed}-dsy-${i}`) * Math.PI * 2,
          ),
        });
      }
      continue;
    }

    if (tile.terrain === "rock desert") {
      const count = 3 + Math.floor(mixHash(`${seed}-buttes`) * 3);
      for (let i = 0; i < count; i += 1) {
        const size = 0.7 + mixHash(`${seed}-bs-${i}`) * 0.6;
        const footprint = inradius * BUDGET.butte.footprint * size;
        const { x, y } = scatter(frame, `${seed}-butte`, i, footprint);
        checkContainment(frame, x, y, footprint);
        records.butte.push({
          matrix: placeOn(
            frame,
            tile,
            x,
            y,
            0,
            footprint,
            inradius * BUDGET.butte.height * size,
            mixHash(`${seed}-by-${i}`) * Math.PI * 2,
          ),
        });
      }
      continue;
    }

    if (tile.terrain === "grassland" && tileSeed > 0.16) {
      const count = 10 + Math.floor(mixHash(`${seed}-tufts`) * 7);
      for (let i = 0; i < count; i += 1) {
        const size = 0.7 + mixHash(`${seed}-gs-${i}`) * 0.6;
        const footprint = inradius * BUDGET.grass.footprint * size;
        const { x, y } = scatter(frame, `${seed}-grass`, i, footprint);
        checkContainment(frame, x, y, footprint);
        records.grass[i % records.grass.length].push({
          matrix: placeOn(
            frame,
            tile,
            x,
            y,
            0,
            footprint,
            inradius * BUDGET.grass.height * size,
            mixHash(`${seed}-gy-${i}`) * Math.PI * 2,
          ),
        });
      }
      continue;
    }

    if (tile.terrain === "ice" && tileSeed > 0.12) {
      const count = 1 + Math.floor(mixHash(`${seed}-ridges`) * 2);
      for (let i = 0; i < count; i += 1) {
        const size = 0.8 + mixHash(`${seed}-is-${i}`) * 0.4;
        const footprint = inradius * BUDGET.ice.footprint * size;
        const { x, y } = scatter(frame, `${seed}-ice`, i, footprint);
        checkContainment(frame, x, y, footprint);
        records.ice[i % records.ice.length].push({
          matrix: placeOn(
            frame,
            tile,
            x,
            y,
            0,
            footprint,
            inradius * BUDGET.ice.height * size,
            mixHash(`${seed}-iy-${i}`) * Math.PI * 2,
          ),
        });
      }
    }
  }

  const shadowMaterial = new THREE.MeshBasicMaterial({
    color: 0x010507,
    transparent: true,
    opacity: 0.2,
    depthWrite: false,
  });

  const batches: Batch[] = [
    {
      name: "v2-canopy-shadows",
      geometry: makeContactPatch(),
      material: shadowMaterial,
      records: records.shadow,
    },
    ...pinePrototypes.map((geometry, index) => ({
      name: `v2-pine-${index}`,
      geometry,
      material: foliage,
      records: records.pine[index],
    })),
    ...broadleafPrototypes.map((geometry, index) => ({
      name: `v2-broadleaf-${index}`,
      geometry,
      material: foliage,
      records: records.broadleaf[index],
    })),
    ...rockMassifs.map((geometry, index) => ({
      name: `v2-massif-rock-${index}`,
      geometry,
      material: rock,
      records: records.rockMassif[index],
    })),
    ...snowMassifs.map((geometry, index) => ({
      name: `v2-massif-snow-${index}`,
      geometry,
      material: rock,
      records: records.snowMassif[index],
    })),
    {
      name: "v2-alpine-scree",
      geometry: screeGeometry,
      material: rock,
      records: records.scree,
    },
    ...dunePrototypes.map((geometry, index) => ({
      name: `v2-dunefield-${index}`,
      geometry,
      material: sand,
      records: records.dunes[index],
    })),
    {
      name: "v2-desert-outcrops",
      geometry: butteGeometry,
      material: rock,
      records: records.butte,
    },
    ...saguaroPrototypes.map((geometry, index) => ({
      name: `v2-saguaro-${index}`,
      geometry,
      material: foliage,
      records: records.saguaro[index],
    })),
    ...joshuaPrototypes.map((geometry, index) => ({
      name: `v2-joshua-${index}`,
      geometry,
      material: foliage,
      records: records.joshua[index],
    })),
    ...grassPrototypes.map((geometry, index) => ({
      name: `v2-grass-${index}`,
      geometry,
      material: foliage,
      records: records.grass[index],
    })),
    ...icePrototypes.map((geometry, index) => ({
      name: `v2-ice-ridge-${index}`,
      geometry,
      material: iceMaterial,
      records: records.ice[index],
    })),
  ];

  const meshes = batches
    .filter((batch) => batch.records.length > 0)
    .map((batch) => buildInstances(batch));
  batches
    .filter((batch) => batch.records.length === 0)
    .forEach((batch) => batch.geometry.dispose());
  if (meshes.length > 0) group.add(...meshes);

  const cityMeshes = buildCityMeshes(cityTiles, frames);
  cityMeshes.forEach((mesh) => group.add(mesh));
  const riverMesh = buildRiverMesh(riverTiles, frames, riverCells);
  if (riverMesh) group.add(riverMesh);

  const instancedTriangles = meshes.reduce((total, mesh) => {
    const geometryTriangles = mesh.geometry.index
      ? mesh.geometry.index.count / 3
      : mesh.geometry.attributes.position.count / 3;
    return total + geometryTriangles * mesh.count;
  }, 0);
  const uniqueTriangles = [...cityMeshes, riverMesh].reduce((total, mesh) => {
    if (!mesh) return total;
    return total + (mesh.geometry.index?.count ?? 0) / 3;
  }, 0);

  group.userData.sculptRuntime = {
    nodes: { environmentRoot: group },
    meshes: Object.fromEntries(meshes.map((mesh) => [mesh.name, mesh])),
    sockets: { planetSurface: { radius: PLANET_RADIUS } },
    colliders: {},
    destructionGroups: {},
  };
  group.userData.performanceBudget = {
    instancedBatches: meshes.length,
    uniqueSettlements: cityTiles.length,
    estimatedDrawCalls: meshes.length + cityMeshes.length + (riverMesh ? 1 : 0),
    submittedTriangles: Math.round(instancedTriangles + uniqueTriangles),
    containmentViolations,
    strategy:
      "props sized from each tile's measured inradius; settlements and rivers merged into shared meshes",
  };
  return group;
}

export function disposeScaledEnvironmentSystem(group: THREE.Group) {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  group.traverse((object) => {
    if (object instanceof THREE.Mesh || object instanceof THREE.InstancedMesh) {
      geometries.add(object.geometry);
      const material = object.material;
      if (Array.isArray(material)) material.forEach((item) => materials.add(item));
      else materials.add(material);
    }
  });
  geometries.forEach((geometry) => geometry.dispose());
  materials.forEach((material) => material.dispose());
}
