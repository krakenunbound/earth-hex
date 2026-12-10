import * as THREE from "three";
import { createTileDatum, vectorAt } from "./planetCore";
import { createAccuratePlanetGrid } from "./planetGridV2";

export const MOON_RADIUS = 1.22;
/** Compressed orbital scale keeps the Earth–Moon system legible in one view. */
export const MOON_DISTANCE = 21.5;

type Mare = { name: string; lat: number; lng: number; radius: number; rotation?: number };

const maria: Mare[] = [
  { name: "Oceanus Procellarum", lat: 8, lng: -24, radius: 0.42, rotation: 0.25 },
  { name: "Mare Imbrium", lat: 33, lng: -15, radius: 0.25, rotation: -0.3 },
  { name: "Mare Serenitatis", lat: 28, lng: 18, radius: 0.19, rotation: 0.35 },
  { name: "Mare Tranquillitatis", lat: 8, lng: 28, radius: 0.22, rotation: -0.15 },
  { name: "Mare Fecunditatis", lat: -8, lng: 53, radius: 0.18, rotation: 0.2 },
  { name: "Mare Nectaris", lat: -16, lng: 18, radius: 0.14, rotation: -0.4 },
  { name: "Mare Nubium", lat: -18, lng: -20, radius: 0.2, rotation: 0.1 },
  { name: "Mare Humorum", lat: -24, lng: -42, radius: 0.16, rotation: 0.2 },
];

const craterSeeds = [
  [-52, -62, 0.13], [-38, -32, 0.1], [-47, 5, 0.08], [-37, 72, 0.12],
  [-18, 82, 0.08], [18, 72, 0.09], [48, 52, 0.12], [56, 8, 0.1],
  [52, -42, 0.08], [28, -64, 0.09], [2, -68, 0.1], [-8, 62, 0.07],
];

function surfacePoint(lat: number, lng: number, radius: number) {
  return vectorAt(lat, lng, radius);
}

function orientToSurface(object: THREE.Object3D, normal: THREE.Vector3) {
  object.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal.clone().normalize());
}

function addMare(group: THREE.Group, mare: Mare, material: THREE.Material) {
  const normal = surfacePoint(mare.lat, mare.lng, 1).normalize();
  const patch = new THREE.Mesh(new THREE.CircleGeometry(mare.radius, 18), material);
  patch.name = mare.name;
  patch.position.copy(normal).multiplyScalar(MOON_RADIUS + 0.055);
  orientToSurface(patch, normal);
  patch.scale.set(1, 0.78, 1);
  patch.rotateZ(mare.rotation ?? 0);
  group.add(patch);

  const rim = new THREE.Mesh(
    new THREE.RingGeometry(mare.radius * 0.96, mare.radius * 1.08, 18),
    new THREE.MeshStandardMaterial({ color: 0x766e68, roughness: 1, transparent: true, opacity: 0.42, side: THREE.DoubleSide }),
  );
  rim.position.copy(normal).multiplyScalar(MOON_RADIUS + 0.06);
  orientToSurface(rim, normal);
  rim.scale.set(1, 0.78, 1);
  rim.rotateZ(mare.rotation ?? 0);
  group.add(rim);
}

function addCrater(group: THREE.Group, lat: number, lng: number, radius: number, index: number) {
  const normal = surfacePoint(lat, lng, 1).normalize();
  const crater = new THREE.Mesh(
    new THREE.CircleGeometry(radius * 0.78, 12),
    new THREE.MeshStandardMaterial({ color: index % 3 === 0 ? 0x4c4a49 : 0x5b5754, roughness: 1, side: THREE.DoubleSide }),
  );
  crater.position.copy(normal).multiplyScalar(MOON_RADIUS + 0.06);
  orientToSurface(crater, normal);
  group.add(crater);

  const rim = new THREE.Mesh(
    new THREE.TorusGeometry(radius, radius * 0.16, 4, 12),
    new THREE.MeshStandardMaterial({ color: 0x8c8781, roughness: 1 }),
  );
  rim.position.copy(normal).multiplyScalar(MOON_RADIUS + 0.07);
  orientToSurface(rim, normal);
  group.add(rim);
}

export function createMoon() {
  const group = new THREE.Group();
  group.name = "moon-hex-sphere";
  group.position.set(18.4, 0.15, -11.1);

  const hexGrid = createAccuratePlanetGrid((cell, lat, lng, knownSides) => ({
    ...createTileDatum(cell, lat, lng, knownSides),
    biome: "desert",
    terrain: "mountain",
    feature: undefined,
    elevation: 0.1,
    elevationMeters: 0,
  }));
  hexGrid.group.name = "moon-h3-hex-grid";
  hexGrid.group.scale.setScalar(MOON_RADIUS / 4.45);
  hexGrid.group.traverse((object) => {
    if (object instanceof THREE.Mesh) {
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      materials.forEach((material) => {
        if (material instanceof THREE.MeshStandardMaterial || material instanceof THREE.MeshPhysicalMaterial) {
          material.vertexColors = false;
          material.color.set(0x85878a);
          material.roughness = 0.94;
        }
      });
    }
  });
  group.add(hexGrid.group);

  const shell = new THREE.Mesh(
    new THREE.IcosahedronGeometry(MOON_RADIUS, 4),
    new THREE.MeshStandardMaterial({ color: 0x817d78, roughness: 0.96, metalness: 0.02, flatShading: true }),
  );
  shell.name = "moon-hex-shell";
  group.add(shell);

  const tileLines = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(MOON_RADIUS * 1.003, 3)),
    new THREE.LineBasicMaterial({ color: 0xb0aba3, transparent: true, opacity: 0.16 }),
  );
  tileLines.name = "moon-hex-facets";
  group.add(tileLines);

  const mareMaterial = new THREE.MeshStandardMaterial({ color: 0x373738, roughness: 1, side: THREE.DoubleSide });
  maria.forEach((mare) => addMare(group, mare, mareMaterial));
  craterSeeds.forEach(([lat, lng, radius], index) => addCrater(group, lat, lng, radius, index));

  const halo = new THREE.Mesh(
    new THREE.SphereGeometry(MOON_RADIUS * 1.035, 24, 16),
    new THREE.MeshBasicMaterial({ color: 0xd7d0c4, transparent: true, opacity: 0.06, side: THREE.BackSide }),
  );
  group.add(halo);

  return {
    group,
    update: (elapsed: number) => { group.rotation.y = elapsed * 0.018; tileLines.rotation.y = elapsed * 0.018; },
    dispose: () => {
      group.traverse((object) => {
        if (object instanceof THREE.Mesh || object instanceof THREE.LineSegments) {
          object.geometry.dispose();
          if (Array.isArray(object.material)) object.material.forEach((material) => material.dispose());
          else object.material.dispose();
        }
      });
    },
  };
}

export function createMilkyWayBackdrop() {
  const canvas = document.createElement("canvas");
  canvas.width = 2048;
  canvas.height = 1024;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Milky Way canvas unavailable");
  context.fillStyle = "#01030b";
  context.fillRect(0, 0, canvas.width, canvas.height);

  const band = context.createLinearGradient(0, 170, canvas.width, 850);
  band.addColorStop(0, "rgba(20, 24, 70, 0)");
  band.addColorStop(0.42, "rgba(76, 60, 142, 0.18)");
  band.addColorStop(0.52, "rgba(168, 108, 164, 0.30)");
  band.addColorStop(0.62, "rgba(48, 49, 126, 0.18)");
  band.addColorStop(1, "rgba(20, 24, 70, 0)");
  context.save();
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate(-0.28);
  context.translate(-canvas.width / 2, -canvas.height / 2);
  context.filter = "blur(52px)";
  context.fillStyle = band;
  context.fillRect(-200, 250, canvas.width + 400, 520);
  context.restore();

  let seed = 1291;
  for (let index = 0; index < 2200; index += 1) {
    seed = (seed * 16807) % 2147483647;
    const x = (seed / 2147483647) * canvas.width;
    seed = (seed * 16807) % 2147483647;
    const y = (seed / 2147483647) * canvas.height;
    const size = 0.35 + (seed % 100) / 100 * 1.8;
    context.fillStyle = index % 13 === 0 ? "rgba(170, 208, 255, .9)" : "rgba(235, 239, 255, .72)";
    context.fillRect(x, y, size, size);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const geometry = new THREE.SphereGeometry(150, 64, 32);
  const material = new THREE.MeshBasicMaterial({ map: texture, side: THREE.BackSide, depthWrite: false });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "milky-way-backdrop";
  return {
    mesh,
    update: (...args: number[]) => { void args; },
    dispose: () => { geometry.dispose(); material.dispose(); texture.dispose(); },
  };
}
