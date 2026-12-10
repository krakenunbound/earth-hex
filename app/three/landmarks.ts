import * as THREE from "three";
import { latLngToCell } from "h3-js";
import { H3_RESOLUTION, PLANET_RADIUS, TileDatum } from "./planetCore";
import { createTileFrame, directionAt, mixHash, TileFrame } from "./tileFrames";
import {
  makeEiffelTower,
  makeFuji,
  makeLavaFragment,
  makeMoai,
  makePyramids,
  makeUluru,
  makeVolcano,
} from "./landmarkLibrary";

/**
 * Named landmarks, placed by hand at real coordinates.
 *
 * Everything here is sized as a fraction of its host tile's measured inradius,
 * exactly like the terrain props, so a landmark cannot overflow its cell. The
 * one addition is that volcanoes animate: the vent pulses and the ash plume
 * rises and falls on its own cycle.
 */

export type LandmarkKind =
  | "volcano"
  | "fuji"
  | "pyramids"
  | "uluru"
  | "moai"
  | "eiffel";

type LandmarkSpec = {
  name: string;
  kind: LandmarkKind;
  lat: number;
  lng: number;
  /** Footprint and height as fractions of the host tile's inradius. */
  footprint: number;
  height: number;
  /**
   * Optional in-tile offset, as a fraction of the inradius. Giza needs it: at
   * resolution 2 the pyramids fall in the same cell as Cairo, so without an
   * offset they are drawn straight through the city's street grid.
   */
  offsetX?: number;
  offsetY?: number;
};

/**
 * Volcanoes erupt on staggered cycles so the globe always has one or two going
 * rather than all of them firing in unison.
 */
export const landmarks: LandmarkSpec[] = [
  // Volcanoes
  { name: "Kīlauea", kind: "volcano", lat: 19.42, lng: -155.29, footprint: 0.7, height: 0.9 },
  { name: "Mount Etna", kind: "volcano", lat: 37.75, lng: 14.99, footprint: 0.66, height: 0.86 },
  { name: "Krakatoa", kind: "volcano", lat: -6.1, lng: 105.42, footprint: 0.64, height: 0.8 },
  { name: "Popocatépetl", kind: "volcano", lat: 19.02, lng: -98.62, footprint: 0.68, height: 0.94 },
  { name: "Eyjafjallajökull", kind: "volcano", lat: 63.63, lng: -19.6, footprint: 0.66, height: 0.82 },
  { name: "Mount Erebus", kind: "volcano", lat: -77.53, lng: 167.15, footprint: 0.64, height: 0.8 },
  { name: "Mount St. Helens", kind: "volcano", lat: 46.19, lng: -122.19, footprint: 0.64, height: 0.82 },
  { name: "Mount Vesuvius", kind: "volcano", lat: 40.82, lng: 14.43, footprint: 0.6, height: 0.76 },

  // Set pieces
  { name: "Mount Fuji", kind: "fuji", lat: 35.36, lng: 138.73, footprint: 0.82, height: 1.05 },
  {
    name: "Pyramids of Giza",
    kind: "pyramids",
    lat: 29.98,
    lng: 31.13,
    footprint: 0.42,
    height: 0.34,
    offsetX: -0.46,
    offsetY: -0.2,
  },
  { name: "Uluru", kind: "uluru", lat: -25.34, lng: 131.04, footprint: 0.62, height: 0.28 },
  { name: "Moai", kind: "moai", lat: -27.11, lng: -109.35, footprint: 0.66, height: 0.45 },
  { name: "Eiffel Tower", kind: "eiffel", lat: 48.86, lng: 2.29, footprint: 0.5, height: 0.72 },
];

type VolcanoRuntime = {
  vent: THREE.Mesh;
  plume: THREE.Mesh;
  ventMaterial: THREE.MeshStandardMaterial;
  plumeMaterial: THREE.MeshStandardMaterial;
  /** Seconds between eruptions, and where in that cycle this one starts. */
  period: number;
  offset: number;
  restHeight: number;
  /** Placement matrix, reused to put ejecta into the same local frame. */
  matrix: THREE.Matrix4;
  /** Live eruption strength, read by the ejecta pass. */
  intensity: number;
};

/**
 * One lump of thrown lava, on a ballistic arc in the volcano's own prop space.
 *
 * Launch parameters are fixed at build time and the position is a pure function
 * of time, so nothing accumulates and the whole field is one instanced draw.
 */
type Ejecta = {
  volcano: number;
  /** Unit launch direction, biased upward. */
  dirX: number;
  dirY: number;
  dirZ: number;
  speed: number;
  /** Seconds for the whole arc, and where in it this fragment starts. */
  flight: number;
  phase: number;
  size: number;
  spin: number;
};

/** Local units per second squared. Tuned so an arc peaks just above the cone. */
const EJECTA_GRAVITY = 3.0;
/** Vent lip in prop space; fragments launch from here. */
const VENT_HEIGHT = 0.76;

const scratchEast = new THREE.Vector3();
const scratchZ = new THREE.Vector3();
const scratchBasis = new THREE.Matrix4();
const scratchQuaternion = new THREE.Quaternion();

/** Orients a landmark upright on the curved tile surface, as the props do. */
function placeOn(
  frame: TileFrame,
  tile: TileDatum,
  footprint: number,
  height: number,
  yaw: number,
  offsetX: number,
  offsetY: number,
) {
  const up = directionAt(frame, offsetX, offsetY);
  const position = up.clone().multiplyScalar(PLANET_RADIUS + tile.elevation);

  scratchEast
    .copy(frame.east)
    .addScaledVector(up, -frame.east.dot(up))
    .normalize();
  scratchZ.crossVectors(scratchEast, up);
  scratchBasis.makeBasis(scratchEast, up, scratchZ);
  scratchQuaternion.setFromRotationMatrix(scratchBasis);
  scratchQuaternion.multiply(
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
  );

  return new THREE.Matrix4().compose(
    position,
    scratchQuaternion,
    new THREE.Vector3(footprint, height, footprint),
  );
}

function stoneMaterial() {
  return new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.03,
    flatShading: true,
  });
}

/**
 * Cells that carry a landmark. The environment system skips its scattered
 * terrain props on these, so a volcano is not sharing its tile with a field of
 * desert boulders.
 */
export function landmarkCells() {
  return new Set(
    landmarks.map((spec) => latLngToCell(spec.lat, spec.lng, H3_RESOLUTION)),
  );
}

export function createLandmarkSystem(lookup: Map<string, TileDatum>) {
  const group = new THREE.Group();
  group.name = "landmark-system";

  const rock = stoneMaterial();
  const smooth = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.82,
    metalness: 0.03,
  });

  const volcanoes: VolcanoRuntime[] = [];
  const ejecta: Ejecta[] = [];
  const placed: { name: string; kind: LandmarkKind; lat: number; lng: number }[] = [];

  for (const spec of landmarks) {
    const cell = latLngToCell(spec.lat, spec.lng, H3_RESOLUTION);
    const tile = lookup.get(cell);
    if (!tile) continue;

    const frame = createTileFrame(cell, tile.lat, tile.lng);
    const inradius = frame.inradius;
    const footprint = inradius * spec.footprint;
    const height = inradius * spec.height;
    const yaw = mixHash(`${spec.name}-yaw`) * Math.PI * 2;
    const matrix = placeOn(
      frame,
      tile,
      footprint,
      height,
      yaw,
      inradius * (spec.offsetX ?? 0),
      inradius * (spec.offsetY ?? 0),
    );

    if (spec.kind === "volcano") {
      const { cone, vent, plume } = makeVolcano(spec.name);

      const coneMesh = new THREE.Mesh(cone, rock);
      coneMesh.name = `volcano-${spec.name}`;
      coneMesh.applyMatrix4(matrix);
      group.add(coneMesh);

      const ventMaterial = new THREE.MeshStandardMaterial({
        color: 0xff7a2f,
        emissive: 0xff5a1a,
        emissiveIntensity: 2.2,
        roughness: 0.5,
      });
      const ventMesh = new THREE.Mesh(vent, ventMaterial);
      ventMesh.name = `vent-${spec.name}`;
      ventMesh.applyMatrix4(matrix);
      group.add(ventMesh);

      const plumeMaterial = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.95,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const plumeMesh = new THREE.Mesh(plume, plumeMaterial);
      plumeMesh.name = `plume-${spec.name}`;
      plumeMesh.applyMatrix4(matrix);
      // Scaled about the crater, so the column grows upward out of the vent
      // instead of ballooning around its own centre.
      plumeMesh.userData.baseMatrix = matrix.clone();
      group.add(plumeMesh);

      const volcanoIndex = volcanoes.length;
      volcanoes.push({
        vent: ventMesh,
        plume: plumeMesh,
        ventMaterial,
        plumeMaterial,
        // Short cycles: a vent that sits quiet for half a minute reads as
        // broken rather than as dormant.
        period: 5.5 + mixHash(`${spec.name}-period`) * 4.5,
        offset: mixHash(`${spec.name}-offset`) * 12,
        restHeight: height,
        matrix,
        intensity: 0,
      });

      const fragments = 16;
      for (let i = 0; i < fragments; i += 1) {
        // Cone spread around straight up. Kept narrow enough that the far end
        // of an arc still lands inside the tile.
        const angle = mixHash(`${spec.name}-ej-a-${i}`) * Math.PI * 2;
        const spread = 0.16 + mixHash(`${spec.name}-ej-s-${i}`) * 0.34;
        ejecta.push({
          volcano: volcanoIndex,
          dirX: Math.cos(angle) * spread,
          dirY: 1,
          dirZ: Math.sin(angle) * spread,
          speed: 1.7 + mixHash(`${spec.name}-ej-v-${i}`) * 0.9,
          flight: 1.1 + mixHash(`${spec.name}-ej-f-${i}`) * 0.9,
          phase: mixHash(`${spec.name}-ej-p-${i}`),
          size: 0.055 + mixHash(`${spec.name}-ej-z-${i}`) * 0.055,
          spin: 2 + mixHash(`${spec.name}-ej-r-${i}`) * 6,
        });
      }
    } else {
      const geometry =
        spec.kind === "fuji"
          ? makeFuji()
          : spec.kind === "pyramids"
            ? makePyramids()
            : spec.kind === "uluru"
              ? makeUluru()
              : spec.kind === "moai"
                ? makeMoai()
                : makeEiffelTower();
      const mesh = new THREE.Mesh(
        geometry,
        spec.kind === "fuji" || spec.kind === "uluru" ? smooth : rock,
      );
      mesh.name = `landmark-${spec.name}`;
      mesh.applyMatrix4(matrix);
      group.add(mesh);
    }

    placed.push({ name: spec.name, kind: spec.kind, lat: spec.lat, lng: spec.lng });
  }

  group.userData.placed = placed;

  // Every fragment from every volcano in one instanced draw.
  const lavaMesh = new THREE.InstancedMesh(
    makeLavaFragment(),
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      emissive: 0xff6a1e,
      emissiveIntensity: 2.6,
      roughness: 0.62,
      toneMapped: false,
    }),
    Math.max(1, ejecta.length),
  );
  lavaMesh.name = "volcano-ejecta";
  lavaMesh.frustumCulled = false;
  lavaMesh.count = ejecta.length;
  group.add(lavaMesh);

  const lavaMatrix = new THREE.Matrix4();
  const lavaOffset = new THREE.Matrix4();
  const lavaQuaternion = new THREE.Quaternion();
  const lavaAxis = new THREE.Vector3(0.4, 1, 0.2).normalize();
  const lavaPosition = new THREE.Vector3();
  const lavaScale = new THREE.Vector3();

  return {
    group,
    /**
     * Eruption cycle plus ejecta.
     *
     * Bursts are frequent and overlapping rather than rare: a vent that sits
     * dark for most of a minute reads as broken. Each volcano still keeps its
     * own period and phase so they do not pulse in unison.
     */
    update(elapsed: number) {
      for (const volcano of volcanoes) {
        const phase = ((elapsed + volcano.offset) % volcano.period) / volcano.period;

        // A held burst rather than a sine: an eruption is an event with a fast
        // onset and a slower fade, not a smooth in-and-out breath.
        const window = 0.62;
        const burst =
          phase < window
            ? Math.sin((phase / window) * Math.PI) ** 0.7
            : 0;

        volcano.intensity = burst;
        volcano.ventMaterial.emissiveIntensity = 2.0 + burst * 6.0;

        volcano.plumeMaterial.opacity = 0.08 + burst * 0.5;
        const rise = 0.35 + burst * 1.0;
        const spread = 0.55 + burst * 0.7;
        volcano.plume.matrix
          .copy(volcano.plume.userData.baseMatrix as THREE.Matrix4)
          .scale(new THREE.Vector3(spread, rise, spread));
        volcano.plume.matrixAutoUpdate = false;
        volcano.plume.matrixWorldNeedsUpdate = true;
      }

      for (let i = 0; i < ejecta.length; i += 1) {
        const fragment = ejecta[i];
        const volcano = volcanoes[fragment.volcano];

        // Position is a pure function of time, so nothing drifts and the arc is
        // identical every cycle.
        const t =
          (((elapsed / fragment.flight + fragment.phase) % 1) + 1) % 1;
        const flightTime = t * fragment.flight;
        const rise =
          fragment.speed * flightTime -
          0.5 * EJECTA_GRAVITY * flightTime * flightTime;

        // A little spatter even when quiet, a lot mid-burst.
        const strength = 0.25 + volcano.intensity * 0.75;

        if (rise <= 0) {
          // Fallen back below the lip: park it at zero scale rather than
          // letting it sink through the cone.
          lavaMatrix.makeScale(0, 0, 0);
        } else {
          lavaPosition.set(
            fragment.dirX * fragment.speed * flightTime,
            VENT_HEIGHT + rise,
            fragment.dirZ * fragment.speed * flightTime,
          );
          lavaQuaternion.setFromAxisAngle(lavaAxis, elapsed * fragment.spin);
          const size = fragment.size * strength;
          lavaScale.set(size, size / 1.35, size);
          lavaOffset.compose(lavaPosition, lavaQuaternion, lavaScale);
          lavaMatrix.multiplyMatrices(volcano.matrix, lavaOffset);
        }
        lavaMesh.setMatrixAt(i, lavaMatrix);
      }
      if (ejecta.length > 0) lavaMesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      const geometries = new Set<THREE.BufferGeometry>();
      const materials = new Set<THREE.Material>();
      group.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          geometries.add(object.geometry);
          const material = object.material;
          if (Array.isArray(material)) material.forEach((m) => materials.add(m));
          else materials.add(material);
        }
      });
      geometries.forEach((geometry) => geometry.dispose());
      materials.forEach((material) => material.dispose());
    },
  };
}
