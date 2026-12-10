import * as THREE from "three";
import { PLANET_RADIUS, TileDatum, vectorAt } from "./planetCore";
import { mixHash, TileFrame } from "./tileFrames";
import { makeClusteredPlume } from "./landmarkLibrary";

const TILE_DEPTH = 0.016;
const FRONT_CLEARANCE = 0.009;
const OPEN_SECONDS = 1.8;
const HOLD_SECONDS = 24;
const CLOSE_SECONDS = 1.8;
const MIN_QUIET_SECONDS = 3;
const EXTRA_QUIET_SECONDS = 5;
const MAX_CONCURRENT_EVENTS = 3;

type EventPhase = "waiting" | "opening" | "holding" | "closing";

type WildlifeEventSlot = {
  phase: EventPhase;
  phaseStartedAt: number;
  eventIndex: number;
  activeIndex: number;
  nextEventAt: number;
};

type WildlifeTile = {
  tile: TileDatum;
  frame: TileFrame;
  hinge: THREE.Group;
  whale: THREE.Group;
  spray: THREE.Group;
  splash: THREE.Group;
  flipAxis: THREE.Vector3;
  kind: "breach" | "blow";
};

export type SeaLifeSystem = {
  group: THREE.Group;
  update: (elapsed: number) => void;
  dispose: () => void;
};

type SeaLifeOptions = {
  /** Starts a visible event immediately for visual-review screenshots. */
  demo?: boolean;
};

const candidateCoordinates = [
  [2, -24],
  [31, -43],
  [-29, -31],
  [5, -154],
  [34, -166],
  [-24, 165],
  [-34, 84],
  [-47, -118],
] as const;

function smoothStep(value: number) {
  const clamped = THREE.MathUtils.clamp(value, 0, 1);
  return clamped * clamped * (3 - 2 * clamped);
}

function disposeHierarchy(root: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    geometries.add(object.geometry);
    const material = object.material;
    if (Array.isArray(material)) material.forEach((item) => materials.add(item));
    else materials.add(material);
  });
  geometries.forEach((geometry) => geometry.dispose());
  materials.forEach((material) => material.dispose());
}

function shapeFromFrame(frame: TileFrame) {
  const shape = new THREE.Shape();
  frame.polygon.forEach((point, index) => {
    if (index === 0) shape.moveTo(point.x, point.y);
    else shape.lineTo(point.x, point.y);
  });
  shape.closePath();
  return shape;
}

function makeTwoSidedWaterTile(tile: TileDatum, frame: TileFrame) {
  const geometry = new THREE.ExtrudeGeometry(shapeFromFrame(frame), {
    depth: TILE_DEPTH,
    bevelEnabled: true,
    bevelSegments: 2,
    bevelSize: Math.min(0.0038, frame.inradius * 0.035),
    bevelThickness: Math.min(0.0038, frame.inradius * 0.035),
    curveSegments: 1,
    steps: 1,
  });
  geometry.translate(0, 0, -TILE_DEPTH / 2);
  geometry.computeVertexNormals();

  const variation = 0.87 + mixHash(`${tile.cell}-v2-color`) * 0.2;
  const waterColor = new THREE.Color(0x0756a3).multiplyScalar(variation);
  const faceMaterial = new THREE.MeshPhysicalMaterial({
    color: waterColor,
    roughness: 0.18,
    metalness: 0.1,
    clearcoat: 0.88,
    clearcoatRoughness: 0.14,
    side: THREE.DoubleSide,
  });
  const edgeMaterial = new THREE.MeshStandardMaterial({
    color: waterColor.clone().multiplyScalar(0.42),
    roughness: 0.68,
    metalness: 0.04,
  });
  const mesh = new THREE.Mesh(geometry, [faceMaterial, edgeMaterial]);
  mesh.name = `wildlife-water-face-${tile.cell}`;
  return mesh;
}

function curvedExtrusion(
  shape: THREE.Shape,
  thickness: number,
  material: THREE.Material,
) {
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelSegments: 3,
    bevelSize: thickness * 0.28,
    bevelThickness: thickness * 0.2,
    curveSegments: 8,
    steps: 1,
  });
  geometry.translate(0, 0, -thickness / 2);
  geometry.computeVertexNormals();
  return new THREE.Mesh(geometry, material);
}

function whaleBodyShape(r: number) {
  const shape = new THREE.Shape();
  shape.moveTo(0, -r * 0.69);
  shape.bezierCurveTo(
    r * 0.045,
    -r * 0.67,
    r * 0.065,
    -r * 0.58,
    r * 0.09,
    -r * 0.48,
  );
  shape.bezierCurveTo(
    r * 0.14,
    -r * 0.34,
    r * 0.25,
    -r * 0.12,
    r * 0.3,
    r * 0.08,
  );
  shape.bezierCurveTo(
    r * 0.32,
    r * 0.29,
    r * 0.34,
    r * 0.5,
    r * 0.27,
    r * 0.61,
  );
  shape.bezierCurveTo(
    r * 0.2,
    r * 0.72,
    r * 0.08,
    r * 0.74,
    0,
    r * 0.74,
  );
  shape.bezierCurveTo(
    -r * 0.08,
    r * 0.74,
    -r * 0.2,
    r * 0.72,
    -r * 0.27,
    r * 0.61,
  );
  shape.bezierCurveTo(
    -r * 0.34,
    r * 0.5,
    -r * 0.32,
    r * 0.29,
    -r * 0.3,
    r * 0.08,
  );
  shape.bezierCurveTo(
    -r * 0.25,
    -r * 0.12,
    -r * 0.14,
    -r * 0.34,
    -r * 0.09,
    -r * 0.48,
  );
  shape.bezierCurveTo(
    -r * 0.065,
    -r * 0.58,
    -r * 0.045,
    -r * 0.67,
    0,
    -r * 0.69,
  );
  shape.closePath();
  return shape;
}

function pectoralFinShape(r: number) {
  const shape = new THREE.Shape();
  shape.moveTo(0, r * 0.07);
  shape.bezierCurveTo(
    r * 0.12,
    r * 0.09,
    r * 0.4,
    -r * 0.02,
    r * 0.53,
    -r * 0.15,
  );
  shape.bezierCurveTo(
    r * 0.57,
    -r * 0.21,
    r * 0.49,
    -r * 0.3,
    r * 0.38,
    -r * 0.3,
  );
  shape.bezierCurveTo(
    r * 0.22,
    -r * 0.27,
    r * 0.07,
    -r * 0.13,
    0,
    -r * 0.05,
  );
  shape.closePath();
  return shape;
}

function pectoralMarkingShape(r: number) {
  const shape = new THREE.Shape();
  shape.moveTo(r * 0.06, r * 0.025);
  shape.bezierCurveTo(
    r * 0.18,
    -r * 0.015,
    r * 0.38,
    -r * 0.1,
    r * 0.46,
    -r * 0.17,
  );
  shape.bezierCurveTo(
    r * 0.45,
    -r * 0.22,
    r * 0.38,
    -r * 0.25,
    r * 0.31,
    -r * 0.23,
  );
  shape.bezierCurveTo(
    r * 0.19,
    -r * 0.19,
    r * 0.1,
    -r * 0.1,
    r * 0.06,
    r * 0.025,
  );
  shape.closePath();
  return shape;
}

function tailFlukeShape(r: number) {
  const shape = new THREE.Shape();
  shape.moveTo(0, r * 0.035);
  shape.bezierCurveTo(
    r * 0.16,
    r * 0.11,
    r * 0.48,
    r * 0.12,
    r * 0.65,
    r * 0.025,
  );
  shape.bezierCurveTo(
    r * 0.71,
    -r * 0.035,
    r * 0.63,
    -r * 0.15,
    r * 0.45,
    -r * 0.18,
  );
  shape.bezierCurveTo(
    r * 0.24,
    -r * 0.2,
    r * 0.09,
    -r * 0.1,
    r * 0.025,
    -r * 0.025,
  );
  shape.closePath();
  return shape;
}

function makeWhale(frame: TileFrame, kind: "breach" | "blow") {
  const root = new THREE.Group();
  root.name = `wildlife-whale-${kind}`;
  const r = frame.inradius;

  const skin = new THREE.MeshPhysicalMaterial({
    color: 0x21536f,
    roughness: 0.38,
    metalness: 0.02,
    clearcoat: 0.34,
    clearcoatRoughness: 0.32,
    side: THREE.DoubleSide,
  });
  const markings = new THREE.MeshStandardMaterial({
    color: 0x83aeb5,
    roughness: 0.64,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  const finSkin = new THREE.MeshPhysicalMaterial({
    color: 0x3b7894,
    roughness: 0.42,
    metalness: 0.01,
    clearcoat: 0.24,
    clearcoatRoughness: 0.38,
    side: THREE.DoubleSide,
  });
  const eyeMaterial = new THREE.MeshStandardMaterial({
    color: 0x05080a,
    roughness: 0.28,
  });

  const bodyPivot = new THREE.Group();
  bodyPivot.name = "whale-body-pivot";
  root.add(bodyPivot);

  const body = curvedExtrusion(
    whaleBodyShape(r),
    r * 0.24,
    skin,
  );
  body.name = "whale-continuous-tapered-body";
  body.position.z = -r * 0.45;
  bodyPivot.add(body);

  const throatPatchShape = new THREE.Shape();
  throatPatchShape.moveTo(-r * 0.13, r * 0.5);
  throatPatchShape.quadraticCurveTo(0, r * 0.62, r * 0.13, r * 0.5);
  throatPatchShape.quadraticCurveTo(0, r * 0.42, -r * 0.13, r * 0.5);
  const throatPatch = curvedExtrusion(
    throatPatchShape,
    r * 0.018,
    markings,
  );
  throatPatch.name = "whale-throat-patch";
  throatPatch.position.z = -r * 0.585;
  bodyPivot.add(throatPatch);

  for (const side of [-1, 1]) {
    const finPivot = new THREE.Group();
    finPivot.name =
      side < 0 ? "left-pectoral-fin-pivot" : "right-pectoral-fin-pivot";
    finPivot.position.set(side * r * 0.2, r * 0.12, -r * 0.48);
    finPivot.scale.x = side;
    bodyPivot.add(finPivot);
    const fin = curvedExtrusion(
      pectoralFinShape(r),
      r * 0.055,
      finSkin,
    );
    fin.name = side < 0 ? "left-pectoral-fin" : "right-pectoral-fin";
    finPivot.add(fin);
    const finMarking = curvedExtrusion(
      pectoralMarkingShape(r),
      r * 0.018,
      markings,
    );
    finMarking.name =
      side < 0
        ? "left-pectoral-fin-marking"
        : "right-pectoral-fin-marking";
    finMarking.position.z = -r * 0.038;
    finPivot.add(finMarking);

    const eye = new THREE.Mesh(
      new THREE.SphereGeometry(r * 0.027, 8, 6),
      eyeMaterial,
    );
    eye.name = side < 0 ? "left-eye" : "right-eye";
    eye.position.set(side * r * 0.265, r * 0.47, -r * 0.61);
    bodyPivot.add(eye);
  }

  const tailSocket = new THREE.Group();
  tailSocket.name = "tail-root-socket";
  tailSocket.position.set(0, -r * 0.67, -r * 0.47);
  bodyPivot.add(tailSocket);
  for (const side of [-1, 1]) {
    const flukePivot = new THREE.Group();
    flukePivot.name =
      side < 0 ? "left-tail-fluke-pivot" : "right-tail-fluke-pivot";
    flukePivot.scale.x = side;
    flukePivot.rotation.z = side * 0.055;
    tailSocket.add(flukePivot);
    const fluke = curvedExtrusion(
      tailFlukeShape(r),
      r * 0.06,
      finSkin,
    );
    fluke.name = side < 0 ? "left-tail-fluke" : "right-tail-fluke";
    flukePivot.add(fluke);
  }

  const mouthMaterial = new THREE.MeshStandardMaterial({
    color: 0x061119,
    roughness: 0.74,
  });
  const mouthCurve = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(-r * 0.19, r * 0.58, -r * 0.615),
    new THREE.Vector3(0, r * 0.53, -r * 0.625),
    new THREE.Vector3(r * 0.19, r * 0.58, -r * 0.615),
  );
  const mouth = new THREE.Mesh(
    new THREE.TubeGeometry(mouthCurve, 12, r * 0.012, 6, false),
    mouthMaterial,
  );
  mouth.name = "whale-curved-mouth";
  bodyPivot.add(mouth);

  const blowholeMaterial = new THREE.MeshStandardMaterial({
    color: 0x02070b,
    roughness: 0.74,
  });
  for (const side of [-1, 1]) {
    const blowhole = new THREE.Mesh(
      new THREE.SphereGeometry(r * 0.022, 8, 5),
      blowholeMaterial,
    );
    blowhole.name = side < 0 ? "left-blowhole" : "right-blowhole";
    blowhole.scale.set(1.35, 0.62, 0.32);
    blowhole.position.set(
      side * r * 0.038,
      r * 0.5,
      -r * 0.62,
    );
    bodyPivot.add(blowhole);
  }

  const rostrumMaterial = new THREE.MeshStandardMaterial({
    color: 0x2b5a71,
    roughness: 0.62,
  });
  const rostrumBumps: THREE.Mesh[] = [];
  [
    [-0.16, 0.55],
    [0, 0.58],
    [0.16, 0.55],
    [-0.09, 0.48],
    [0.09, 0.48],
  ].forEach(([x, y], index) => {
    const bump = new THREE.Mesh(
      new THREE.SphereGeometry(r * 0.026, 7, 5),
      rostrumMaterial,
    );
    bump.name = `rostrum-tubercle-${index + 1}`;
    bump.position.set(x * r, y * r, -r * 0.575);
    bodyPivot.add(bump);
    rostrumBumps.push(bump);
  });

  root.userData.sculptRuntime = {
    nodes: { bodyPivot, tailSocket },
    meshes: {
      body,
      mouth,
      throatPatch,
      rostrumBumps,
    },
    sockets: {
      blowhole: {
        position: [0, r * 0.47, -r * 0.62],
      },
      tailRoot: { position: [0, -r * 0.67, -r * 0.47] },
    },
    colliders: {
      body: {
        type: "capsule",
        radius: r * 0.29,
        length: r * 0.92,
      },
    },
    destructionGroups: {},
  };
  return root;
}

function makeSplash(frame: TileFrame, kind: "breach" | "blow") {
  const root = new THREE.Group();
  root.name = "whale-splash";
  const r = frame.inradius;
  const water = new THREE.MeshPhysicalMaterial({
    color: 0xa8edff,
    emissive: 0x174f70,
    emissiveIntensity: 0.18,
    roughness: 0.16,
    metalness: 0,
    transmission: 0.08,
    transparent: true,
    opacity: 0.82,
  });

  const dropletCount = kind === "breach" ? 14 : 0;
  for (let i = 0; i < dropletCount; i += 1) {
    const spread = mixHash(`splash-x-${i}`) - 0.5;
    const rise = mixHash(`splash-y-${i}`);
    const droplet = new THREE.Mesh(
      new THREE.IcosahedronGeometry(
        r * (0.026 + mixHash(`splash-size-${i}`) * 0.025),
        1,
      ),
      water,
    );
    droplet.name = `broken-tail-foam-${i + 1}`;
    droplet.scale.set(
      0.8 + mixHash(`splash-sx-${i}`) * 0.8,
      0.7 + rise * 1.3,
      0.65 + mixHash(`splash-sz-${i}`) * 0.9,
    );
    droplet.position.set(
      spread * r * (kind === "breach" ? 0.72 : 0.34),
      -r * 0.79 + rise * r * (kind === "breach" ? 0.2 : 0.1),
      -r * (0.34 + mixHash(`splash-depth-${i}`) * 0.09),
    );
    root.add(droplet);
  }

  if (kind === "breach") {
    const jetMaterial = new THREE.MeshPhysicalMaterial({
      color: 0xeafcff,
      emissive: 0x4dbbdc,
      emissiveIntensity: 0.2,
      vertexColors: true,
      roughness: 0.2,
      metalness: 0,
      transparent: true,
      opacity: 0.76,
      depthWrite: false,
    });
    [-1, 1].forEach((side, index) => {
      const geometry = makeClusteredPlume(
        `breach-tail-foam-${index}`,
        0x59cfee,
        0xf4fdff,
      );
      geometry.translate(0, -0.92, 0);
      geometry.scale(r * 0.3, r * 0.3, r * 0.3);
      geometry.rotateX(-Math.PI / 3);
      geometry.rotateZ(side * 0.48);
      const jet = new THREE.Mesh(geometry, jetMaterial);
      jet.name = `breach-foam-jet-${index + 1}`;
      jet.position.set(
        side * r * 0.16,
        -r * 0.8,
        -r * 0.4,
      );
      root.add(jet);
    });
  }
  return root;
}

function makeBlowSpray(frame: TileFrame, enabled: boolean) {
  const root = new THREE.Group();
  root.name = "blowhole-spray";
  root.visible = enabled;
  if (!enabled) return root;

  const r = frame.inradius;
  const sprayMaterial = new THREE.MeshPhysicalMaterial({
    color: 0xf1fdff,
    emissive: 0x4dbbdc,
    emissiveIntensity: 0.28,
    vertexColors: true,
    roughness: 0.22,
    metalness: 0,
    transmission: 0.06,
    transparent: true,
    opacity: 0.84,
    depthWrite: false,
  });
  const plumeGeometry = makeClusteredPlume(
    "humpback-blow",
    0x53d9ff,
    0xf4fdff,
  );
  // Volcano plume space rises along +Y from y=.92. Move its root to zero,
  // scale it to the whale, then tip it halfway toward the tile plane so both
  // its outward rise and widening puff silhouette remain visible from above.
  // A near-normal column projected into one white ball at the globe camera.
  plumeGeometry.translate(0, -0.92, 0);
  plumeGeometry.scale(r * 0.72, r * 0.72, r * 0.72);
  plumeGeometry.rotateX(-Math.PI / 4);
  const plume = new THREE.Mesh(plumeGeometry, sprayMaterial);
  plume.name = "clustered-whale-blow-plume";
  plume.position.set(0, r * 0.48, -r * 0.62);
  root.add(plume);
  return root;
}

function flipAxisThroughOppositeVertices(frame: TileFrame) {
  const axis = new THREE.Vector3(1, 0, 0);
  let bestHorizontalScore = -Infinity;
  const pairCount = Math.floor(frame.polygon.length / 2);
  for (let index = 0; index < pairCount; index += 1) {
    const opposite = (index + pairCount) % frame.polygon.length;
    const delta = frame.polygon[opposite]
      .clone()
      .sub(frame.polygon[index]);
    const horizontalScore = Math.abs(delta.x);
    if (horizontalScore <= bestHorizontalScore) continue;
    bestHorizontalScore = horizontalScore;
    axis.set(delta.x, delta.y, 0).normalize();
  }
  return axis;
}

function nearestDeepOceanTile(
  targetLat: number,
  targetLng: number,
  deepOcean: TileDatum[],
  frames: Map<string, TileFrame>,
  used: Set<string>,
) {
  const target = vectorAt(targetLat, targetLng);
  let best: TileDatum | undefined;
  let bestDot = -Infinity;
  for (const tile of deepOcean) {
    if (used.has(tile.cell)) continue;
    const frame = frames.get(tile.cell);
    if (!frame) continue;
    const dot = frame.normal.dot(target);
    if (dot > bestDot) {
      bestDot = dot;
      best = tile;
    }
  }
  return best;
}

function makeWildlifeTile(
  tile: TileDatum,
  frame: TileFrame,
  index: number,
) {
  const surfaceRoot = new THREE.Group();
  surfaceRoot.name = `wildlife-tile-${tile.cell}`;
  surfaceRoot.position
    .copy(frame.normal)
    .multiplyScalar(PLANET_RADIUS + tile.elevation + FRONT_CLEARANCE);
  const basis = new THREE.Matrix4().makeBasis(
    frame.east,
    frame.north,
    frame.normal,
  );
  surfaceRoot.quaternion.setFromRotationMatrix(basis);

  const hinge = new THREE.Group();
  hinge.name = "opposite-vertex-axle-pivot";
  surfaceRoot.add(hinge);
  hinge.add(makeTwoSidedWaterTile(tile, frame));
  const flipAxis = flipAxisThroughOppositeVertices(frame);

  const kind: WildlifeTile["kind"] =
    index % 2 === 0 ? "blow" : "breach";
  const reveal = new THREE.Group();
  reveal.name = "wildlife-reverse-face";
  reveal.scale.set(1.18, 1.48, 1.3);
  // Present the whale broadside across the tile. A vertical, bilaterally
  // symmetrical top view was too easy to mistake for an insect or aircraft at
  // globe scale; the horizontal body/tail/spout silhouette reads immediately.
  reveal.rotation.z =
    kind === "breach" ? Math.PI / 2 - 0.38 : Math.PI / 2 - 0.08;
  hinge.add(reveal);
  const splash = makeSplash(frame, kind);
  const whale = makeWhale(frame, kind);
  const spray = makeBlowSpray(frame, kind === "blow");
  if (kind === "breach") {
    whale.rotation.x = -0.06;
    whale.position.z = -frame.inradius * 0.025;
  }
  reveal.add(splash, whale, spray);

  surfaceRoot.userData.sculptRuntime = {
    nodes: { surfaceRoot, hinge, reveal, whale, splash, spray },
    meshes: {},
    sockets: {
      planetTile: { cell: tile.cell },
      flipAxis: {
        axis: [flipAxis.x, flipAxis.y, flipAxis.z],
        pivot: [0, 0, 0],
        endpoints: "opposite hex vertices",
      },
    },
    colliders: {
      tile: {
        type: "convex",
        sides: frame.polygon.length,
        inradius: frame.inradius,
      },
    },
    destructionGroups: {},
  };

  return {
    root: surfaceRoot,
    wildlife: {
      tile,
      frame,
      hinge,
      whale,
      spray,
      splash,
      flipAxis,
      kind,
    },
  };
}

export function createSeaLifeSystem(
  tiles: TileDatum[],
  frames: Map<string, TileFrame>,
  options: SeaLifeOptions = {},
): SeaLifeSystem {
  const group = new THREE.Group();
  group.name = "v2-ocean-wildlife-system";
  const deepOcean = tiles.filter((tile) => tile.terrain === "deep ocean");
  const used = new Set<string>();
  const wildlife: WildlifeTile[] = [];

  candidateCoordinates.forEach(([lat, lng], index) => {
    const tile = nearestDeepOceanTile(lat, lng, deepOcean, frames, used);
    if (!tile) return;
    const frame = frames.get(tile.cell);
    if (!frame) return;
    used.add(tile.cell);
    const built = makeWildlifeTile(tile, frame, index);
    group.add(built.root);
    wildlife.push(built.wildlife);
  });

  const eventSlots: WildlifeEventSlot[] = Array.from(
    { length: Math.min(MAX_CONCURRENT_EVENTS, wildlife.length) },
    (_, slotIndex) => ({
      phase: "waiting",
      phaseStartedAt: 0,
      eventIndex: 0,
      activeIndex: slotIndex,
      nextEventAt: options.demo
        ? 0.2 + slotIndex * 0.65
        : 1.5 +
          slotIndex * 2 +
          mixHash(`sea-life-initial-delay-${slotIndex}`) * 1.5,
    }),
  );

  const setFlip = (entry: WildlifeTile, amount: number) => {
    entry.hinge.quaternion.setFromAxisAngle(
      entry.flipAxis,
      Math.PI * amount,
    );
    const reveal = smoothStep(
      THREE.MathUtils.clamp((amount - 0.3) / 0.7, 0, 1),
    );
    entry.whale.scale.setScalar(0.82 + reveal * 0.18);
    entry.splash.scale.setScalar(0.72 + reveal * 0.28);
    entry.spray.scale.setScalar(0.55 + reveal * 0.45);
  };

  const chooseTileForSlot = (
    slot: WildlifeEventSlot,
    slotIndex: number,
  ) => {
    const reserved = new Set(
      eventSlots
        .filter((other) => other !== slot && other.phase !== "waiting")
        .map((other) => other.activeIndex),
    );
    const start =
      slot.eventIndex === 0 && options.demo
        ? slotIndex % wildlife.length
        : Math.floor(
            mixHash(`sea-life-event-${slotIndex}-${slot.eventIndex}`) *
              wildlife.length,
          );
    for (let offset = 0; offset < wildlife.length; offset += 1) {
      const candidate = (start + offset) % wildlife.length;
      if (!reserved.has(candidate)) return candidate;
    }
    return start;
  };

  const updateSlot = (
    slot: WildlifeEventSlot,
    slotIndex: number,
    elapsed: number,
  ) => {
    const local = elapsed - slot.phaseStartedAt;

    if (slot.phase === "waiting") {
      if (elapsed < slot.nextEventAt) return;
      slot.activeIndex = chooseTileForSlot(slot, slotIndex);
      slot.phase = "opening";
      slot.phaseStartedAt = elapsed;
      slot.eventIndex += 1;
      return;
    }

    if (slot.phase === "opening") {
      setFlip(
        wildlife[slot.activeIndex],
        smoothStep(local / OPEN_SECONDS),
      );
      if (local >= OPEN_SECONDS) {
        setFlip(wildlife[slot.activeIndex], 1);
        slot.phase = "holding";
        slot.phaseStartedAt = elapsed;
      }
      return;
    }

    if (slot.phase === "holding") {
      const held = wildlife[slot.activeIndex];
      const pulse = Math.sin(local * 3.4 + slotIndex * 1.7);
      held.whale.position.z = pulse * held.frame.inradius * 0.018;
      held.splash.scale.setScalar(0.98 + pulse * 0.025);
      held.spray.scale.setScalar(
        0.92 + Math.sin(local * 4.2 + slotIndex) * 0.08,
      );
      if (local >= HOLD_SECONDS) {
        slot.phase = "closing";
        slot.phaseStartedAt = elapsed;
      }
      return;
    }

    const amount = 1 - smoothStep(local / CLOSE_SECONDS);
    setFlip(wildlife[slot.activeIndex], amount);
    if (local >= CLOSE_SECONDS) {
      const closed = wildlife[slot.activeIndex];
      setFlip(closed, 0);
      closed.whale.position.z = 0;
      slot.phase = "waiting";
      slot.phaseStartedAt = elapsed;
      slot.nextEventAt =
        elapsed +
        MIN_QUIET_SECONDS +
        mixHash(`sea-life-delay-${slotIndex}-${slot.eventIndex}`) *
          EXTRA_QUIET_SECONDS;
    }
  };

  const update = (elapsed: number) => {
    if (wildlife.length === 0) return;
    eventSlots.forEach((slot, slotIndex) => {
      updateSlot(slot, slotIndex, elapsed);
    });
  };

  group.userData.performanceBudget = {
    candidateTiles: wildlife.length,
    concurrentEvents: eventSlots.length,
    holdSeconds: HOLD_SECONDS,
    quietDelaySeconds: [
      MIN_QUIET_SECONDS,
      MIN_QUIET_SECONDS + EXTRA_QUIET_SECONDS,
    ],
    initialRevealSeconds: [1.5, 7],
  };

  return {
    group,
    update,
    dispose: () => disposeHierarchy(group),
  };
}
