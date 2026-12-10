import * as THREE from "three";
import { latLngToCell } from "h3-js";
import { H3_RESOLUTION, TerrainKind, TileDatum } from "./planetCore";
import { createTileFrame, insetPolygon, mixHash } from "./tileFrames";
import {
  makeBoulder,
  makeBroadleafTree,
  makeCityBlock,
  makeDuneField,
  makeGrassTuft,
  makeIceRidge,
  makeJoshuaTree,
  makeMassif,
  makePineTree,
  makeSaguaro,
} from "./propLibrary";

/**
 * v2 inspector — the same prop geometry and the same relative proportions as
 * the globe, just enlarged.
 *
 * The v1 inspector models the terrain a second time with independent, much
 * larger constants, so what the panel shows never matched what the globe shows.
 * Here the tile is drawn from the cell's real boundary and every prop uses the
 * shared `BUDGET` ratios, so the inspector is an honest zoom.
 */

/** Inspector tile radius in local units. Props scale off this, as on the globe. */
const TILE_RADIUS = 1.75;
const TILE_DEPTH = 0.46;

const INSPECTOR_BUDGET = {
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
} as const;

const V2_TERRAIN_TINT: Partial<Record<TerrainKind, number>> = {
  mountain: 0x40404b,
  "snow mountain": 0x555f68,
  "rock desert": 0x8a5233,
  "dune desert": 0xa9763d,
  "cactus desert": 0x8a6237,
  "joshua desert": 0x8a7146,
  grassland: 0x5f7440,
  "pine forest": 0x1b3327,
  "broadleaf forest": 0x27401f,
  "deep ocean": 0x0756a3,
  "shallow sea": 0x1597d1,
  river: 0x526b3d,
  ice: 0xc7e6ed,
  city: 0x55656e,
};

function isWater(terrain: TerrainKind) {
  return terrain === "deep ocean" || terrain === "shallow sea";
}

/** The tile body, extruded from the cell's real H3 outline. */
function buildTileBody(tile: TileDatum) {
  const frame = createTileFrame(tile.cell, tile.lat, tile.lng);
  // Normalise the real polygon to the inspector's working radius.
  const scale = TILE_RADIUS / frame.inradius;
  const outline = frame.polygon.map(
    (point) => new THREE.Vector2(point.x * scale, point.y * scale),
  );
  const rim = insetPolygon(outline, TILE_RADIUS * 0.045);

  const shape = new THREE.Shape();
  rim.forEach((point, index) => {
    if (index === 0) shape.moveTo(point.x, point.y);
    else shape.lineTo(point.x, point.y);
  });
  shape.closePath();

  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: TILE_DEPTH,
    steps: 1,
    bevelEnabled: true,
    bevelSegments: 3,
    bevelSize: TILE_RADIUS * 0.035,
    bevelThickness: TILE_RADIUS * 0.03,
    curveSegments: 1,
  });
  geometry.rotateX(-Math.PI / 2);
  geometry.computeVertexNormals();

  const base = new THREE.Color(V2_TERRAIN_TINT[tile.terrain] ?? 0x6b7a6a);
  const water = isWater(tile.terrain);
  const top = new THREE.MeshPhysicalMaterial({
    color: base,
    roughness: water ? 0.2 : tile.terrain === "ice" ? 0.36 : 0.78,
    metalness: water ? 0.12 : 0.02,
    clearcoat: water ? 0.8 : 0.06,
    clearcoatRoughness: water ? 0.18 : 0.6,
  });
  const side = new THREE.MeshStandardMaterial({
    color: base.clone().multiplyScalar(0.32),
    roughness: 0.9,
  });

  const mesh = new THREE.Mesh(geometry, [top, side]);
  mesh.name = "v2-inspector-tile-body";
  return { mesh, frame, scale };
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

type Placement = {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  count: number;
  footprint: number;
  height: number;
  sizeJitter: number;
};

/** Scatters `count` copies inside the tile, honouring the same containment rule. */
function scatterInto(
  root: THREE.Group,
  seed: string,
  placement: Placement,
) {
  for (let index = 0; index < placement.count; index += 1) {
    const size =
      1 - placement.sizeJitter / 2 + mixHash(`${seed}-size-${index}`) * placement.sizeJitter;
    const footprint = TILE_RADIUS * placement.footprint * size;
    const usable = Math.max(0, TILE_RADIUS * 0.94 - footprint);
    const radial = Math.sqrt(mixHash(`${seed}-r-${index}`)) * usable;
    const angle = mixHash(`${seed}-a-${index}`) * Math.PI * 2;
    const mesh = new THREE.Mesh(placement.geometry, placement.material);
    mesh.position.set(
      Math.cos(angle) * radial,
      TILE_DEPTH,
      Math.sin(angle) * radial,
    );
    mesh.rotation.y = mixHash(`${seed}-y-${index}`) * Math.PI * 2;
    mesh.scale.set(footprint, TILE_RADIUS * placement.height * size, footprint);
    root.add(mesh);
  }
}

export function createInspectorTileV2(tile: TileDatum) {
  const root = new THREE.Group();
  root.name = `v2-inspector-${tile.cell}`;

  const { mesh: body } = buildTileBody(tile);
  root.add(body);

  const environment = new THREE.Group();
  environment.name = `${tile.terrain}-v2-environment`;
  const seed = tile.cell;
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

  switch (tile.terrain) {
    case "pine forest":
    case "broadleaf forest": {
      const pine = tile.terrain === "pine forest";
      const budget = pine ? INSPECTOR_BUDGET.pine : INSPECTOR_BUDGET.broadleaf;
      const build = pine ? makePineTree : makeBroadleafTree;
      // Three prototypes, same as the globe, so the stand is not all one tree.
      for (let variant = 0; variant < 3; variant += 1) {
        scatterInto(environment, `${seed}-tree-${variant}`, {
          geometry: build(`${pine ? "pine" : "leaf"}-${variant}`),
          material: foliage,
          count: 3,
          footprint: budget.footprint,
          height: budget.height,
          sizeJitter: 0.5,
        });
      }
      break;
    }
    case "mountain":
    case "snow mountain": {
      const snow = tile.terrain === "snow mountain";
      const variant = Math.floor(mixHash(`${seed}-massif`) * 3) % 3;
      const massif = new THREE.Mesh(makeMassif(`massif-${variant}`, snow), rock);
      massif.position.y = TILE_DEPTH;
      massif.rotation.y = mixHash(`${seed}-my`) * Math.PI * 2;
      const footprint = TILE_RADIUS * INSPECTOR_BUDGET.massif.footprint;
      massif.scale.set(
        footprint,
        TILE_RADIUS * INSPECTOR_BUDGET.massif.height,
        footprint,
      );
      environment.add(massif);
      scatterInto(environment, `${seed}-scree`, {
        geometry: makeBoulder("scree", 0x4a4048),
        material: rock,
        count: 5,
        footprint: INSPECTOR_BUDGET.scree.footprint,
        height: INSPECTOR_BUDGET.scree.height,
        sizeJitter: 0.6,
      });
      break;
    }
    case "dune desert": {
      const variant = Math.floor(mixHash(`${seed}-dune`) * 2) % 2;
      const field = new THREE.Mesh(makeDuneField(`dunes-${variant}`), sand);
      field.position.y = TILE_DEPTH;
      field.rotation.y = mixHash(`${seed}-dy`) * Math.PI * 2;
      const footprint = TILE_RADIUS * INSPECTOR_BUDGET.dunes.footprint;
      environment.add(field);
      field.scale.set(
        footprint,
        TILE_RADIUS * INSPECTOR_BUDGET.dunes.height,
        footprint,
      );
      break;
    }
    case "cactus desert":
    case "joshua desert": {
      const joshua = tile.terrain === "joshua desert";
      const budget = joshua
        ? INSPECTOR_BUDGET.joshua
        : INSPECTOR_BUDGET.saguaro;
      for (let variant = 0; variant < 2; variant += 1) {
        scatterInto(environment, `${seed}-plant-${variant}`, {
          geometry: joshua
            ? makeJoshuaTree(`joshua-${variant}`)
            : makeSaguaro(`saguaro-${variant}`),
          material: foliage,
          count: 3,
          footprint: budget.footprint,
          height: budget.height,
          sizeJitter: 0.56,
        });
      }
      scatterInto(environment, `${seed}-drystone`, {
        geometry: makeBoulder("butte", 0xa55d36),
        material: rock,
        count: 4,
        footprint: INSPECTOR_BUDGET.scree.footprint,
        height: INSPECTOR_BUDGET.scree.height,
        sizeJitter: 0.5,
      });
      break;
    }
    case "rock desert": {
      scatterInto(environment, `${seed}-butte`, {
        geometry: makeBoulder("butte", 0xa55d36),
        material: rock,
        count: 5,
        footprint: INSPECTOR_BUDGET.butte.footprint,
        height: INSPECTOR_BUDGET.butte.height,
        sizeJitter: 0.6,
      });
      break;
    }
    case "grassland": {
      for (let variant = 0; variant < 2; variant += 1) {
        scatterInto(environment, `${seed}-grass-${variant}`, {
          geometry: makeGrassTuft(`grass-${variant}`),
          material: foliage,
          count: 8,
          footprint: INSPECTOR_BUDGET.grass.footprint,
          height: INSPECTOR_BUDGET.grass.height,
          sizeJitter: 0.6,
        });
      }
      break;
    }
    case "ice": {
      for (let variant = 0; variant < 2; variant += 1) {
        scatterInto(environment, `${seed}-ice-${variant}`, {
          geometry: makeIceRidge(`ice-${variant}`),
          material: iceMaterial,
          count: 1,
          footprint: INSPECTOR_BUDGET.ice.footprint,
          height: INSPECTOR_BUDGET.ice.height,
          sizeJitter: 0.4,
        });
      }
      break;
    }
    case "city": {
      const name = tile.feature?.kind === "city" ? tile.feature.name : tile.cell;
      const block = makeCityBlock(name);
      const footprint = TILE_RADIUS * INSPECTOR_BUDGET.city.footprint;
      const height = TILE_RADIUS * INSPECTOR_BUDGET.city.height;
      const structure = new THREE.Mesh(block.structure, organicMaterial());
      const windows = new THREE.Mesh(
        block.windows,
        new THREE.MeshStandardMaterial({
          color: 0xffffff,
          vertexColors: true,
          emissive: 0x2fbfb0,
          emissiveIntensity: 1.9,
          roughness: 0.25,
          metalness: 0.3,
        }),
      );
      [structure, windows].forEach((mesh) => {
        mesh.position.y = TILE_DEPTH;
        mesh.scale.set(footprint, height, footprint);
        environment.add(mesh);
      });
      break;
    }
    case "river": {
      const water = new THREE.MeshPhysicalMaterial({
        color: 0x4aa9dd,
        roughness: 0.16,
        clearcoat: 0.9,
        clearcoatRoughness: 0.14,
      });
      const half = TILE_RADIUS * 0.11;
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-TILE_RADIUS, TILE_DEPTH + 0.01, -TILE_RADIUS * 0.35),
        new THREE.Vector3(-TILE_RADIUS * 0.3, TILE_DEPTH + 0.01, TILE_RADIUS * 0.2),
        new THREE.Vector3(TILE_RADIUS * 0.3, TILE_DEPTH + 0.01, -TILE_RADIUS * 0.2),
        new THREE.Vector3(TILE_RADIUS, TILE_DEPTH + 0.01, TILE_RADIUS * 0.35),
      ]);
      const channel = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 40, half, 8, false),
        water,
      );
      channel.scale.y = 0.18;
      environment.add(channel);
      for (let variant = 0; variant < 2; variant += 1) {
        scatterInto(environment, `${seed}-bank-${variant}`, {
          geometry: makeGrassTuft(`grass-${variant}`),
          material: foliage,
          count: 6,
          footprint: INSPECTOR_BUDGET.grass.footprint,
          height: INSPECTOR_BUDGET.grass.height,
          sizeJitter: 0.5,
        });
      }
      break;
    }
    default:
      break;
  }

  root.add(environment);
  root.userData.sculptRuntime = {
    nodes: { root, tile: body, environment },
    meshes: { tile: body },
    sockets: {
      tileSurface: { position: [0, TILE_DEPTH, 0] },
      cameraFocus: { position: [0, TILE_DEPTH + 0.4, 0] },
    },
    colliders: {
      tile: { type: "cylinder", radius: TILE_RADIUS, height: TILE_DEPTH },
    },
    destructionGroups: {},
  };
  return root;
}

export function disposeInspectorTileV2(root: THREE.Group) {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  root.traverse((object) => {
    if (object instanceof THREE.Mesh) {
      geometries.add(object.geometry);
      const material = object.material;
      if (Array.isArray(material)) material.forEach((item) => materials.add(item));
      else materials.add(material);
    }
  });
  geometries.forEach((geometry) => geometry.dispose());
  materials.forEach((material) => material.dispose());
}

/** Re-derives an H3 cell for a tile datum that came from a fallback lookup. */
export function inspectorCellFor(tile: TileDatum) {
  return tile.cell || latLngToCell(tile.lat, tile.lng, H3_RESOLUTION);
}
