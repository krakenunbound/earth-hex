import * as THREE from "three";
import { gridDisk } from "h3-js";
import { PLANET_RADIUS, TileDatum, vectorAt } from "./planetCore";
import { mixHash, TileFrame } from "./tileFrames";

type TrafficKind = "ship" | "plane";

type RouteSpec = {
  name: string;
  kind: TrafficKind;
  from: [number, number];
  to: [number, number];
  via?: [number, number][];
  duration: number;
  offset: number;
  palette: "navy" | "slate" | "red";
};

type TrafficEntry = {
  spec: RouteSpec;
  root: THREE.Group;
  path: THREE.Vector3[];
  routeCells: string[];
  failedSegments: number;
  propellers: THREE.Group[];
  up: THREE.Vector3;
  next: THREE.Vector3;
  forward: THREE.Vector3;
  right: THREE.Vector3;
  basis: THREE.Matrix4;
};

export type TrafficSystem = {
  group: THREE.Group;
  update: (elapsed: number) => void;
  dispose: () => void;
};

type TrafficOptions = {
  demo?: boolean;
};

type OceanRoute = {
  path: THREE.Vector3[];
  cells: string[];
  failedSegments: number;
};

const routes: RouteSpec[] = [
  {
    name: "South Atlantic packet",
    kind: "ship",
    from: [14.7, -17.5],
    to: [-8.1, -34.9],
    via: [[6, -24], [0, -29]],
    duration: 196,
    offset: 0.08,
    palette: "navy",
  },
  {
    name: "Pacific mail ship",
    kind: "ship",
    from: [37.8, -122.7],
    to: [35.4, 139.8],
    via: [[40, -151], [43, 177], [38, 149]],
    duration: 286,
    offset: 0.42,
    palette: "slate",
  },
  {
    name: "Cape spice route",
    kind: "ship",
    from: [-5.5, 94],
    to: [-33.9, 18.3],
    via: [[-14, 84], [-24, 64], [-33, 43]],
    duration: 318,
    offset: 0.71,
    palette: "red",
  },
  {
    name: "Transcontinental air mail",
    kind: "plane",
    from: [34.1, -118.4],
    to: [40.7, -74.1],
    duration: 118,
    offset: 0.15,
    palette: "navy",
  },
  {
    name: "Imperial West African air route",
    kind: "plane",
    from: [30.1, 31.4],
    to: [6.5, 3.4],
    duration: 118,
    offset: 0.56,
    palette: "slate",
  },
  {
    name: "Eastern air route",
    kind: "plane",
    from: [35.6, 139.8],
    to: [22.3, 114.2],
    duration: 106,
    offset: 0.82,
    palette: "red",
  },
];

function toyMaterial(
  color: number,
  roughness = 0.34,
  clearcoat = 0.42,
) {
  return new THREE.MeshPhysicalMaterial({
    color,
    roughness,
    metalness: 0.04,
    clearcoat,
    clearcoatRoughness: 0.28,
  });
}

function box(
  width: number,
  height: number,
  length: number,
  material: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
) {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(width, height, length, 1, 1, 1),
    material,
  );
  mesh.position.set(x, y, z);
  return mesh;
}

function cylinderBetween(
  start: THREE.Vector3,
  end: THREE.Vector3,
  radius: number,
  material: THREE.Material,
  radialSegments = 7,
) {
  const direction = end.clone().sub(start);
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(
      radius * 0.88,
      radius,
      direction.length(),
      radialSegments,
      1,
    ),
    material,
  );
  mesh.position.copy(start).add(end).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    direction.normalize(),
  );
  return mesh;
}

function hullGeometry(length: number, width: number, height: number) {
  const sections = [
    { z: -length * 0.5, width: width * 0.68 },
    { z: -length * 0.34, width: width * 0.9 },
    { z: length * 0.08, width },
    { z: length * 0.34, width: width * 0.72 },
    { z: length * 0.5, width: width * 0.06 },
  ];
  const positions: number[] = [];
  const indices: number[] = [];
  for (const section of sections) {
    const halfWidth = section.width / 2;
    positions.push(
      -halfWidth, height * 0.5, section.z,
      halfWidth, height * 0.5, section.z,
      -halfWidth * 0.72, -height * 0.5, section.z,
      halfWidth * 0.72, -height * 0.5, section.z,
    );
  }
  for (let i = 0; i < sections.length - 1; i += 1) {
    const a = i * 4;
    const b = (i + 1) * 4;
    indices.push(
      a, b, b + 1, a, b + 1, a + 1,
      a + 2, a + 3, b + 3, a + 2, b + 3, b + 2,
      a, a + 2, b + 2, a, b + 2, b,
      a + 1, b + 1, b + 3, a + 1, b + 3, a + 3,
    );
  }
  indices.push(0, 1, 3, 0, 3, 2);
  const end = (sections.length - 1) * 4;
  indices.push(end, end + 2, end + 3, end, end + 3, end + 1);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function makeWake() {
  const group = new THREE.Group();
  group.name = "ship-wake";
  const material = new THREE.MeshBasicMaterial({
    color: 0xbdefff,
    transparent: true,
    opacity: 0.24,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  for (const side of [-1, 1]) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(
        [
          side * 0.015, 0, -0.06,
          side * 0.03, 0, -0.16,
          side * 0.008, 0, -0.09,
        ],
        3,
      ),
    );
    geometry.setIndex([0, 1, 2]);
    geometry.computeVertexNormals();
    group.add(new THREE.Mesh(geometry, material));
  }
  group.position.y = -0.012;
  return group;
}

function makeToyShip(palette: RouteSpec["palette"]) {
  const root = new THREE.Group();
  root.name = `toy-cargo-steamer-${palette}`;

  const hullColor =
    palette === "navy" ? 0x17374f : palette === "red" ? 0x573131 : 0x3f4d55;
  const upperHull = toyMaterial(hullColor, 0.4, 0.34);
  const lowerHull = toyMaterial(0x7d3028, 0.5, 0.22);
  const cream = toyMaterial(0xe8dfc5, 0.38, 0.36);
  const deckMaterial = toyMaterial(0x9e8460, 0.56, 0.18);
  const yellow = toyMaterial(0xd3a536, 0.32, 0.46);
  const dark = toyMaterial(0x172026, 0.3, 0.36);
  const windowMaterial = toyMaterial(0x103d58, 0.22, 0.58);
  const metal = toyMaterial(0x8b9697, 0.4, 0.28);

  const hull = new THREE.Mesh(hullGeometry(0.19, 0.056, 0.035), upperHull);
  hull.name = "upper-hull";
  root.add(hull);

  const redKeel = new THREE.Mesh(
    hullGeometry(0.184, 0.049, 0.019),
    lowerHull,
  );
  redKeel.name = "red-lower-hull";
  redKeel.position.y = -0.019;
  root.add(redKeel);

  const mainDeck = box(0.049, 0.008, 0.137, deckMaterial, 0, 0.021, -0.004);
  mainDeck.name = "main-deck";
  root.add(mainDeck);

  const bridgeLower = box(0.044, 0.025, 0.046, cream, 0, 0.039, -0.044);
  bridgeLower.name = "lower-superstructure";
  const bridgeUpper = box(0.038, 0.021, 0.034, cream, 0, 0.061, -0.049);
  bridgeUpper.name = "bridge";
  const wheelhouse = box(0.032, 0.015, 0.024, cream, 0, 0.079, -0.051);
  wheelhouse.name = "wheelhouse";
  root.add(bridgeLower, bridgeUpper, wheelhouse);

  for (const side of [-1, 1]) {
    for (let i = 0; i < 5; i += 1) {
      const window = box(
        0.002,
        0.006,
        0.006,
        windowMaterial,
        side * 0.0205,
        0.065,
        -0.062 + i * 0.009,
      );
      window.name = "bridge-window";
      root.add(window);
    }
    const boat = new THREE.Mesh(
      new THREE.SphereGeometry(1, 10, 6),
      cream,
    );
    boat.name = side < 0 ? "port-lifeboat" : "starboard-lifeboat";
    boat.scale.set(0.008, 0.005, 0.023);
    boat.position.set(side * 0.028, 0.052, -0.022);
    root.add(boat);
  }

  const funnelBase = new THREE.Mesh(
    new THREE.CylinderGeometry(0.009, 0.011, 0.035, 10),
    yellow,
  );
  funnelBase.name = "yellow-funnel";
  funnelBase.position.set(0, 0.095, -0.046);
  root.add(funnelBase);
  const funnelCap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0095, 0.0095, 0.011, 10),
    dark,
  );
  funnelCap.name = "black-funnel-cap";
  funnelCap.position.set(0, 0.117, -0.046);
  root.add(funnelCap);

  for (let i = 0; i < 3; i += 1) {
    const hatch = box(
      0.037,
      0.006,
      0.026,
      dark,
      0,
      0.03,
      0.002 + i * 0.03,
    );
    hatch.name = "cargo-hatch";
    root.add(hatch);
  }

  const mastSockets: THREE.Group[] = [];
  for (const z of [-0.005, 0.064]) {
    const socket = new THREE.Group();
    socket.name = z < 0 ? "foremast-root" : "aft-mast-root";
    socket.position.set(0, 0.028, z);
    const mast = cylinderBetween(
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0.092, 0),
      0.0022,
      metal,
    );
    const yard = cylinderBetween(
      new THREE.Vector3(-0.021, 0.07, 0),
      new THREE.Vector3(0.021, 0.07, 0),
      0.0015,
      metal,
      6,
    );
    socket.add(mast, yard);
    root.add(socket);
    mastSockets.push(socket);
  }

  for (const side of [-1, 1]) {
    const crane = cylinderBetween(
      new THREE.Vector3(side * 0.009, 0.035, 0.016),
      new THREE.Vector3(side * 0.029, 0.08, 0.046),
      0.0017,
      yellow,
      6,
    );
    crane.name = side < 0 ? "port-cargo-crane" : "starboard-cargo-crane";
    root.add(crane);
  }

  const wake = makeWake();
  root.add(wake);
  root.userData.sculptRuntime = {
    nodes: { hull, bridgeLower, bridgeUpper, wheelhouse, funnelBase, funnelCap },
    meshes: { hull, redKeel, mainDeck },
    sockets: {
      foremast: mastSockets[0],
      aftMast: mastSockets[1],
      bow: { position: [0, 0, 0.095] },
      wake: { position: [0, -0.012, -0.095] },
    },
    colliders: {
      hull: { type: "box", size: [0.056, 0.045, 0.19] },
    },
    destructionGroups: {},
  };
  return root;
}

function taperedWingGeometry(
  side: -1 | 1,
  span: number,
  rootChord: number,
  tipChord: number,
  thickness: number,
) {
  const rootX = side * 0.009;
  const tipX = side * span;
  const vertices = [
    rootX, thickness, rootChord * 0.5,
    rootX, thickness, -rootChord * 0.5,
    tipX, thickness, tipChord * 0.5,
    tipX, thickness, -tipChord * 0.5,
    rootX, -thickness, rootChord * 0.5,
    rootX, -thickness, -rootChord * 0.5,
    tipX, -thickness, tipChord * 0.5,
    tipX, -thickness, -tipChord * 0.5,
  ];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(vertices, 3),
  );
  geometry.setIndex([
    0, 2, 3, 0, 3, 1,
    4, 5, 7, 4, 7, 6,
    0, 4, 6, 0, 6, 2,
    1, 3, 7, 1, 7, 5,
    2, 6, 7, 2, 7, 3,
    0, 1, 5, 0, 5, 4,
  ]);
  geometry.computeVertexNormals();
  return geometry;
}

function makePropeller(dark: THREE.Material, metal: THREE.Material) {
  const pivot = new THREE.Group();
  pivot.name = "propeller-axle";
  for (let i = 0; i < 3; i += 1) {
    const bladeRoot = new THREE.Group();
    bladeRoot.name = `propeller-blade-root-${i + 1}`;
    bladeRoot.rotation.z = (i / 3) * Math.PI * 2;
    const blade = box(0.004, 0.036, 0.0024, dark, 0, 0.016, 0);
    blade.name = "propeller-blade";
    bladeRoot.add(blade);
    pivot.add(bladeRoot);
  }
  const hub = new THREE.Mesh(new THREE.SphereGeometry(0.006, 9, 6), metal);
  hub.name = "propeller-hub";
  pivot.add(hub);
  return pivot;
}

function makeVerticalTail(material: THREE.Material) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(
      [
        -0.003, 0, 0.016,
        0.003, 0, 0.016,
        -0.003, 0, -0.026,
        0.003, 0, -0.026,
        -0.002, 0.055, -0.022,
        0.002, 0.055, -0.022,
      ],
      3,
    ),
  );
  geometry.setIndex([
    0, 1, 5, 0, 5, 4,
    0, 4, 2, 1, 3, 5,
    2, 4, 5, 2, 5, 3,
    0, 2, 3, 0, 3, 1,
  ]);
  geometry.computeVertexNormals();
  return new THREE.Mesh(geometry, material);
}

function makeToyPlane(palette: RouteSpec["palette"]) {
  const root = new THREE.Group();
  root.name = `toy-twin-engine-transport-${palette}`;
  const cream = toyMaterial(0xe7ddbd, 0.3, 0.58);
  const navy = toyMaterial(
    palette === "red" ? 0x6a2f32 : palette === "slate" ? 0x3e515c : 0x163b61,
    0.3,
    0.58,
  );
  const dark = toyMaterial(0x161c21, 0.24, 0.34);
  const metal = toyMaterial(0x838b8a, 0.28, 0.38);
  const windowMaterial = toyMaterial(0x193847, 0.18, 0.7);

  const fuselagePivot = new THREE.Group();
  fuselagePivot.name = "fuselage-root";
  root.add(fuselagePivot);
  const fuselage = new THREE.Mesh(
    new THREE.SphereGeometry(1, 18, 11),
    cream,
  );
  fuselage.name = "cream-fuselage";
  fuselage.scale.set(0.025, 0.027, 0.098);
  fuselagePivot.add(fuselage);

  const belly = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 9), navy);
  belly.name = "navy-belly";
  belly.scale.set(0.023, 0.014, 0.094);
  belly.position.y = -0.015;
  fuselagePivot.add(belly);

  const propellers: THREE.Group[] = [];
  const enginePivots: THREE.Group[] = [];
  const propellerSockets: THREE.Group[] = [];
  for (const side of [-1, 1] as const) {
    const wing = new THREE.Mesh(
      taperedWingGeometry(side, 0.11, 0.058, 0.025, 0.0038),
      cream,
    );
    wing.name = side < 0 ? "left-main-wing" : "right-main-wing";
    wing.position.z = 0.005;
    root.add(wing);

    const tailplane = new THREE.Mesh(
      taperedWingGeometry(side, 0.052, 0.032, 0.014, 0.0026),
      cream,
    );
    tailplane.name = side < 0 ? "left-tailplane" : "right-tailplane";
    tailplane.position.z = -0.075;
    tailplane.position.y = 0.013;
    root.add(tailplane);

    const enginePivot = new THREE.Group();
    enginePivot.name =
      side < 0 ? "left-engine-pivot" : "right-engine-pivot";
    enginePivot.position.set(side * 0.055, -0.004, 0.018);
    root.add(enginePivot);
    enginePivots.push(enginePivot);

    const nacelle = new THREE.Mesh(
      new THREE.SphereGeometry(1, 14, 8),
      navy,
    );
    nacelle.name = side < 0 ? "left-engine-nacelle" : "right-engine-nacelle";
    nacelle.scale.set(0.017, 0.017, 0.034);
    enginePivot.add(nacelle);

    const propellerSocket = new THREE.Group();
    propellerSocket.name =
      side < 0
        ? "left-propeller-shaft-socket"
        : "right-propeller-shaft-socket";
    propellerSocket.position.set(0, 0, 0.035);
    enginePivot.add(propellerSocket);
    propellerSockets.push(propellerSocket);

    const propeller = makePropeller(dark, metal);
    propellerSocket.add(propeller);
    propellers.push(propeller);
  }

  const verticalTail = makeVerticalTail(cream);
  verticalTail.name = "vertical-tail";
  verticalTail.position.set(0, 0.015, -0.075);
  root.add(verticalTail);

  const cockpit = box(0.04, 0.012, 0.012, windowMaterial, 0, 0.01, 0.086);
  cockpit.name = "cockpit-window-band";
  root.add(cockpit);

  for (const side of [-1, 1]) {
    for (let i = 0; i < 5; i += 1) {
      const window = new THREE.Mesh(
        new THREE.SphereGeometry(0.004, 7, 5),
        windowMaterial,
      );
      window.name = "passenger-window";
      window.scale.set(0.45, 1, 1.1);
      window.position.set(side * 0.024, 0.004, -0.045 + i * 0.019);
      root.add(window);
    }
  }

  root.userData.propellers = propellers;
  root.userData.sculptRuntime = {
    nodes: {
      fuselagePivot,
      verticalTail,
      leftEnginePivot: enginePivots[0],
      rightEnginePivot: enginePivots[1],
    },
    meshes: { fuselage, belly, cockpit },
    sockets: {
      leftPropeller: propellerSockets[0],
      rightPropeller: propellerSockets[1],
      nose: { position: [0, 0, 0.098] },
    },
    colliders: {
      fuselage: { type: "capsule", radius: 0.027, length: 0.196 },
      wings: { type: "box", size: [0.22, 0.008, 0.058] },
    },
    destructionGroups: {},
  };
  return { root, propellers };
}

function slerpDirection(
  start: THREE.Vector3,
  end: THREE.Vector3,
  amount: number,
  target: THREE.Vector3,
) {
  const dot = THREE.MathUtils.clamp(start.dot(end), -1, 1);
  const angle = Math.acos(dot);
  if (angle < 1e-5) return target.copy(start);
  const sinAngle = Math.sin(angle);
  return target
    .copy(start)
    .multiplyScalar(Math.sin((1 - amount) * angle) / sinAngle)
    .addScaledVector(end, Math.sin(amount * angle) / sinAngle)
    .normalize();
}

function slerpPath(
  path: THREE.Vector3[],
  amount: number,
  target: THREE.Vector3,
) {
  const scaled = amount * (path.length - 1);
  const segment = Math.min(path.length - 2, Math.floor(scaled));
  const localAmount = scaled - segment;
  return slerpDirection(
    path[segment],
    path[segment + 1],
    localAmount,
    target,
  );
}

function isOceanTile(tile: TileDatum) {
  return tile.terrain === "deep ocean" || tile.terrain === "shallow sea";
}

/**
 * A ship is longer than the open centre of one resolution-2 cell. Keeping its
 * route one complete H3 ring away from land prevents the bow, stern, and wake
 * from overlapping a neighbouring forest or coastal land tile.
 */
function bufferedOceanCells(tiles: TileDatum[]) {
  const tileLookup = new Map(tiles.map((tile) => [tile.cell, tile]));
  const water = new Set(
    tiles.filter(isOceanTile).map((tile) => tile.cell),
  );
  const buffered = new Set<string>();
  for (const cell of water) {
    const neighbours = gridDisk(cell, 1).filter((item) => item !== cell);
    if (
      neighbours.length > 0 &&
      neighbours.every(
        (neighbour) =>
          tileLookup.has(neighbour) && water.has(neighbour),
      )
    ) {
      buffered.add(cell);
    }
  }
  return { water, buffered };
}

function nearestBufferedOceanCell(
  lat: number,
  lng: number,
  buffered: Set<string>,
  frames: Map<string, TileFrame>,
) {
  const target = vectorAt(lat, lng);
  let bestCell: string | undefined;
  let bestDot = -Infinity;
  for (const cell of buffered) {
    const frame = frames.get(cell);
    if (!frame) continue;
    const dot = frame.normal.dot(target);
    if (dot > bestDot) {
      bestDot = dot;
      bestCell = cell;
    }
  }
  return bestCell;
}

function oceanCellPath(
  start: string,
  goal: string,
  buffered: Set<string>,
) {
  if (start === goal) return [start];
  const queue = [start];
  const previous = new Map<string, string | null>([[start, null]]);
  let cursor = 0;

  while (cursor < queue.length) {
    const cell = queue[cursor];
    cursor += 1;
    for (const neighbour of gridDisk(cell, 1)) {
      if (
        neighbour === cell ||
        !buffered.has(neighbour) ||
        previous.has(neighbour)
      ) {
        continue;
      }
      previous.set(neighbour, cell);
      if (neighbour === goal) {
        const result = [goal];
        let step: string | null = cell;
        while (step) {
          result.push(step);
          step = previous.get(step) ?? null;
        }
        return result.reverse();
      }
      queue.push(neighbour);
    }
  }
  return [];
}

function buildOceanRoute(
  spec: RouteSpec,
  buffered: Set<string>,
  frames: Map<string, TileFrame>,
): OceanRoute {
  const coordinates = [spec.from, ...(spec.via ?? []), spec.to];
  const anchors = coordinates
    .map(([lat, lng]) =>
      nearestBufferedOceanCell(lat, lng, buffered, frames),
    )
    .filter((cell): cell is string => Boolean(cell));

  const cells: string[] = [];
  let failedSegments = 0;
  for (let i = 0; i < anchors.length - 1; i += 1) {
    const segment = oceanCellPath(anchors[i], anchors[i + 1], buffered);
    if (segment.length === 0) {
      failedSegments += 1;
      continue;
    }
    cells.push(...segment.slice(cells.length === 0 ? 0 : 1));
  }

  if (cells.length === 0 && anchors[0]) cells.push(anchors[0]);
  if (cells.length === 1) cells.push(cells[0]);
  return {
    cells,
    path: cells.map((cell) => {
      const frame = frames.get(cell);
      return frame ? frame.normal.clone() : new THREE.Vector3(0, 0, 1);
    }),
    failedSegments,
  };
}

function routeAmount(
  elapsed: number,
  spec: RouteSpec,
  index: number,
  demo: boolean,
) {
  if (demo && index === 0) return { amount: 0.55, direction: 1 };
  if (demo && index === 4) return { amount: 0.55, direction: 1 };
  const phase = (elapsed / spec.duration + spec.offset) % 1;
  return phase < 0.5
    ? { amount: phase * 2, direction: 1 }
    : { amount: (1 - phase) * 2, direction: -1 };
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

export function createTrafficSystem(
  tiles: TileDatum[],
  frames: Map<string, TileFrame>,
  options: TrafficOptions = {},
): TrafficSystem {
  const group = new THREE.Group();
  group.name = "v2-1930s-world-traffic";
  const ocean = bufferedOceanCells(tiles);
  let failedShipSegments = 0;
  const entries: TrafficEntry[] = routes.map((spec) => {
    const built =
      spec.kind === "ship"
        ? { root: makeToyShip(spec.palette), propellers: [] as THREE.Group[] }
        : makeToyPlane(spec.palette);
    built.root.scale.setScalar(spec.kind === "ship" ? 1.36 : 1.24);
    built.root.name = `${spec.kind}-${spec.name}`;
    group.add(built.root);
    const route =
      spec.kind === "ship"
        ? buildOceanRoute(spec, ocean.buffered, frames)
        : {
            cells: [],
            path: [spec.from, ...(spec.via ?? []), spec.to].map(([lat, lng]) =>
              vectorAt(lat, lng).normalize(),
            ),
            failedSegments: 0,
          };
    failedShipSegments += route.failedSegments;
    return {
      spec,
      root: built.root,
      propellers: built.propellers,
      path: route.path,
      routeCells: route.cells,
      failedSegments: route.failedSegments,
      up: new THREE.Vector3(),
      next: new THREE.Vector3(),
      forward: new THREE.Vector3(),
      right: new THREE.Vector3(),
      basis: new THREE.Matrix4(),
    };
  });

  const update = (elapsed: number) => {
    entries.forEach((entry, index) => {
      const route = routeAmount(
        elapsed,
        entry.spec,
        index,
        options.demo === true,
      );
      slerpPath(entry.path, route.amount, entry.up);
      const lookAmount = THREE.MathUtils.clamp(
        route.amount + route.direction * 0.002,
        0,
        1,
      );
      slerpPath(entry.path, lookAmount, entry.next);
      entry.forward
        .copy(entry.next)
        .addScaledVector(entry.up, -entry.next.dot(entry.up))
        .normalize();
      entry.right.crossVectors(entry.up, entry.forward).normalize();
      entry.basis.makeBasis(entry.right, entry.up, entry.forward);
      entry.root.quaternion.setFromRotationMatrix(entry.basis);

      const bob =
        entry.spec.kind === "ship"
          ? Math.sin(elapsed * 0.52 + mixHash(entry.spec.name) * 8) * 0.0025
          : 0;
      const radius =
        entry.spec.kind === "ship"
          ? PLANET_RADIUS + 0.083 + bob
          : PLANET_RADIUS + 0.34;
      entry.root.position.copy(entry.up).multiplyScalar(radius);

      if (entry.spec.kind === "ship") {
        entry.root.rotateZ(
          Math.sin(elapsed * 0.4 + index * 1.7) * 0.016,
        );
      } else {
        entry.root.rotateZ(
          -route.direction *
            (0.045 + Math.sin(elapsed * 0.19 + index) * 0.018),
        );
        entry.propellers.forEach((propeller, propellerIndex) => {
          propeller.rotation.z =
            elapsed * (9.5 + propellerIndex * 0.7) + index;
        });
      }
    });
  };

  group.userData.sculptRuntime = {
    nodes: Object.fromEntries(entries.map((entry) => [entry.spec.name, entry.root])),
    meshes: {},
    sockets: {
      planetSurface: { radius: PLANET_RADIUS },
      flightAltitude: { radius: PLANET_RADIUS + 0.34 },
    },
    colliders: {},
    destructionGroups: {},
  };
  group.userData.performanceBudget = {
    ships: entries.filter((entry) => entry.spec.kind === "ship").length,
    aircraft: entries.filter((entry) => entry.spec.kind === "plane").length,
    bufferedOceanCells: ocean.buffered.size,
    shipRouteCells: entries
      .filter((entry) => entry.spec.kind === "ship")
      .reduce((total, entry) => total + entry.routeCells.length, 0),
    shipRouteLandViolations: entries
      .filter((entry) => entry.spec.kind === "ship")
      .reduce(
        (total, entry) =>
          total +
          entry.routeCells.filter((cell) => !ocean.water.has(cell)).length,
        0,
      ),
    shipRouteBufferViolations: entries
      .filter((entry) => entry.spec.kind === "ship")
      .reduce(
        (total, entry) =>
          total +
          entry.routeCells.filter((cell) => !ocean.buffered.has(cell)).length,
        0,
      ),
    failedShipSegments,
    shipRouteAudit: entries
      .filter((entry) => entry.spec.kind === "ship")
      .map((entry) => ({
        name: entry.spec.name,
        cells: entry.routeCells.length,
        failedSegments: entry.failedSegments,
      })),
    coastBufferRings: 1,
    routeGeometryAllocationsPerFrame: 0,
  };

  return {
    group,
    update,
    dispose: () => disposeHierarchy(group),
  };
}
