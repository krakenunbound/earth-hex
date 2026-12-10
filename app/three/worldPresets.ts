import * as THREE from "three";
import { latLngToCell } from "h3-js";
import {
  H3_RESOLUTION,
  PLANET_RADIUS,
  TileDatum,
} from "./planetCore";
import {
  createAccuratePlanetGrid,
  disposeAccuratePlanetGrid,
} from "./planetGridV2";
import {
  createScaledEnvironmentSystem,
  disposeScaledEnvironmentSystem,
} from "./environmentV2";
import { createLandmarkSystem, landmarkCells } from "./landmarks";
import { createSeaLifeSystem } from "./seaLifeV2";
import { createTrafficSystem } from "./trafficV2";
import { createAzerothTileDatum } from "./azerothAtlas";

export type WorldBuild = {
  root: THREE.Group;
  tiles: TileDatum[];
  lookup: Map<string, TileDatum>;
  pick: (raycaster: THREE.Raycaster) => TileDatum | undefined;
  budget: Record<string, unknown>;
  update?: (elapsed: number, dt: number) => void;
  dispose: () => void;
};

export type WorldBuildOptions = {
  wildlifeDemo?: boolean;
  trafficDemo?: boolean;
};

/** Mean picking shell: planet radius plus the common land tile elevation. */
const PICK_RADIUS = PLANET_RADIUS + 0.105;

const scratchInverse = new THREE.Matrix4();
const scratchSphere = new THREE.Sphere(
  new THREE.Vector3(0, 0, 0),
  PICK_RADIUS,
);
const scratchPoint = new THREE.Vector3();

/**
 * The surveyed grid is merged geometry, so a mesh raycast would test every
 * triangle. A shell intersection followed by H3 lookup is exact and constant
 * time.
 */
function analyticPick(
  root: THREE.Object3D,
  lookup: Map<string, TileDatum>,
  raycaster: THREE.Raycaster,
) {
  root.updateWorldMatrix(true, false);
  scratchInverse.copy(root.matrixWorld).invert();
  const ray = raycaster.ray.clone().applyMatrix4(scratchInverse);
  if (!ray.intersectSphere(scratchSphere, scratchPoint)) return undefined;
  const radius = scratchPoint.length();
  if (radius < 1e-6) return undefined;
  const lat = THREE.MathUtils.radToDeg(Math.asin(scratchPoint.y / radius));
  const lng = THREE.MathUtils.radToDeg(
    Math.atan2(scratchPoint.x, scratchPoint.z),
  );
  return lookup.get(latLngToCell(lat, lng, H3_RESOLUTION));
}

export function buildSurveyedWorld(
  options: WorldBuildOptions = {},
): WorldBuild {
  const root = new THREE.Group();
  root.name = "world-v2-surveyed";
  const { group: grid, tiles, frames } = createAccuratePlanetGrid();
  const environment = createScaledEnvironmentSystem(
    tiles,
    frames,
    landmarkCells(),
  );
  root.add(grid, environment);

  const lookup = new Map(tiles.map((tile) => [tile.cell, tile]));
  const landmarkSystem = createLandmarkSystem(lookup);
  const seaLifeSystem = createSeaLifeSystem(tiles, frames, {
    demo: options.wildlifeDemo,
  });
  const trafficSystem = createTrafficSystem(
    tiles,
    frames,
    {
      demo: options.trafficDemo,
    },
  );
  root.add(
    landmarkSystem.group,
    seaLifeSystem.group,
    trafficSystem.group,
  );

  return {
    root,
    tiles,
    lookup,
    pick: (raycaster) => analyticPick(root, lookup, raycaster),
    budget: {
      tiles: grid.userData.performanceBudget,
      environment: environment.userData.performanceBudget,
      landmarks: (landmarkSystem.group.userData.placed as unknown[]).length,
      seaLife: seaLifeSystem.group.userData.performanceBudget,
      traffic: trafficSystem.group.userData.performanceBudget,
    },
    update: (elapsed) => {
      landmarkSystem.update(elapsed);
      seaLifeSystem.update(elapsed);
      trafficSystem.update(elapsed);
    },
    dispose: () => {
      landmarkSystem.dispose();
      seaLifeSystem.dispose();
      trafficSystem.dispose();
      disposeScaledEnvironmentSystem(environment);
      disposeAccuratePlanetGrid(grid);
    },
  };
}

/** First atlas pass: shared rendering and environmental assets, Azeroth data. */
export function buildAzerothWorld(): WorldBuild {
  const root = new THREE.Group();
  root.name = "world-azeroth-atlas";
  const { group: grid, tiles, frames } = createAccuratePlanetGrid(
    createAzerothTileDatum,
  );
  const environment = createScaledEnvironmentSystem(tiles, frames);
  root.add(grid, environment);

  const lookup = new Map(tiles.map((tile) => [tile.cell, tile]));
  return {
    root,
    tiles,
    lookup,
    pick: (raycaster) => analyticPick(root, lookup, raycaster),
    budget: {
      atlas: "azeroth-first-pass",
      tiles: grid.userData.performanceBudget,
      environment: environment.userData.performanceBudget,
      landmarks: "settlement anchors; dedicated assets pending",
    },
    dispose: () => {
      disposeScaledEnvironmentSystem(environment);
      disposeAccuratePlanetGrid(grid);
    },
  };
}
