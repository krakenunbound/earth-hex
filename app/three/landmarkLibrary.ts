import * as THREE from "three";
import { merge, tint, tintByHeight } from "./propLibrary";
import { mixHash } from "./tileFrames";

/**
 * Hand-placed landmarks.
 *
 * These follow the same canonical prop space as `propLibrary`: the footprint
 * fits inside radius 1 on XZ, the base sits at y = 0, the tip reaches y = 1.
 * The caller scales by the host tile's measured inradius, so a landmark obeys
 * the same containment rule as a tree.
 *
 * Selection is driven by what survives at 40-75 px on screen. Tall or repeated
 * vertical forms read; low horizontal mass does not. That is why volcanoes,
 * Fuji, the pyramids and the tower are here and, say, a canyon is not.
 */

function seeded(seed: string, channel: string) {
  return mixHash(`${seed}::${channel}`);
}

/**
 * Shared clustered plume used by volcanoes and whale blow effects. It starts
 * narrow, widens with height, and uses overlapping low-poly puffs rather than
 * rods, so it reads as a continuous cloud/spray column at globe scale.
 */
export function makeClusteredPlume(
  seed: string,
  baseColor = 0xffb268,
  tipColor = 0xa8a19b,
) {
  const plumeParts: THREE.BufferGeometry[] = [];
  const puffs = 6;
  for (let puff = 0; puff < puffs; puff += 1) {
    const t = puff / (puffs - 1);
    const radius =
      0.07 + t * 0.16 + seeded(seed, `puff-${puff}`) * 0.04;
    const blob = new THREE.IcosahedronGeometry(radius, 1);
    blob.scale(1, 0.82, 1);
    blob.translate(
      (seeded(seed, `puff-x-${puff}`) - 0.5) * 0.22 * t,
      0.92 + t * 1.05,
      (seeded(seed, `puff-z-${puff}`) - 0.5) * 0.22 * t,
    );
    plumeParts.push(
      tintByHeight(blob, baseColor, tipColor, 0.92, 1.97),
    );
  }
  return merge(plumeParts);
}

/**
 * A volcano, returned in three pieces so the caller can animate an eruption:
 * the cone, the glowing vent, and the ash plume.
 */
export function makeVolcano(seed: string) {
  const parts: THREE.BufferGeometry[] = [];
  const rock = new THREE.Color(0x463c42);
  const rockHigh = new THREE.Color(0x8a7a84);

  const sides = 11;
  const craterRadius = 0.24 + seeded(seed, "crater") * 0.06;

  // Truncated cone: a volcano's silhouette is defined by the flat crater at the
  // top, not by a point. A plain cone reads as a mountain instead.
  const flank = new THREE.CylinderGeometry(craterRadius, 0.95, 0.78, sides, 1);
  const flankPosition = flank.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < flankPosition.count; i += 1) {
    const key = `${flankPosition.getX(i).toFixed(3)}|${flankPosition.getZ(i).toFixed(3)}`;
    const wobble = 0.93 + seeded(seed, `flank-${key}`) * 0.14;
    flankPosition.setX(i, flankPosition.getX(i) * wobble);
    flankPosition.setZ(i, flankPosition.getZ(i) * wobble);
  }
  flankPosition.needsUpdate = true;
  flank.computeVertexNormals();
  flank.translate(0, 0.39, 0);
  parts.push(tintByHeight(flank, rock, rockHigh, 0, 0.78));

  // Crater floor, recessed so the vent glow sits in a bowl rather than on a lid.
  const bowl = new THREE.CylinderGeometry(
    craterRadius * 0.86,
    craterRadius * 0.5,
    0.12,
    sides,
    1,
  );
  bowl.translate(0, 0.7, 0);
  parts.push(tint(bowl, 0x17100f));

  // Cooled lava tongues down the flank. Three is enough to break the cone's
  // silhouette without turning it into noise.
  for (let flow = 0; flow < 3; flow += 1) {
    const angle = seeded(seed, `flow-${flow}`) * Math.PI * 2;
    const width = 0.09 + seeded(seed, `flow-w-${flow}`) * 0.05;
    const tongue = new THREE.CylinderGeometry(width * 0.5, width, 0.66, 4, 1);
    tongue.scale(1, 1, 0.45);
    tongue.rotateZ(Math.sin(angle) * 0.16);
    tongue.rotateX(-Math.cos(angle) * 0.16);
    tongue.rotateY(-angle);
    tongue.translate(Math.cos(angle) * 0.44, 0.36, Math.sin(angle) * 0.44);
    parts.push(tintByHeight(tongue, 0x1d1512, 0x6b2a16, 0.05, 0.7));
  }

  const cone = merge(parts);

  // The vent. Emissive, and pulsed by the caller.
  const vent = new THREE.CylinderGeometry(
    craterRadius * 0.82,
    craterRadius * 0.55,
    0.04,
    sides,
    1,
  );
  vent.translate(0, 0.74, 0);
  vent.deleteAttribute("uv");

  // Ash column. Widens and softens with height, so scaling it vertically reads
  // as the plume rising rather than as the whole shape inflating.
  return { cone, vent, plume: makeClusteredPlume(seed) };
}

/**
 * A single lump of ejecta. Angular rather than round: molten rock thrown out of
 * a vent is torn, and a sphere at this size reads as a bubble.
 */
export function makeLavaFragment() {
  const geometry = new THREE.OctahedronGeometry(1, 0);
  geometry.scale(1, 1.35, 1);
  geometry.deleteAttribute("uv");
  const count = geometry.attributes.position.count;
  const colors = new Float32Array(count * 3);
  const hot = new THREE.Color(0xfff0b0);
  const cool = new THREE.Color(0xff5a12);
  const mixed = new THREE.Color();
  const position = geometry.attributes.position;
  for (let i = 0; i < count; i += 1) {
    mixed.copy(cool).lerp(hot, position.getY(i) * 0.5 + 0.5);
    colors[i * 3] = mixed.r;
    colors[i * 3 + 1] = mixed.g;
    colors[i * 3 + 2] = mixed.b;
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/**
 * Mount Fuji. A lathe, not a cone: the concave flare of the flanks is the whole
 * reason the silhouette is recognisable.
 */
export function makeFuji() {
  const profile = [
    new THREE.Vector2(0.98, 0),
    new THREE.Vector2(0.78, 0.16),
    new THREE.Vector2(0.6, 0.33),
    new THREE.Vector2(0.44, 0.51),
    new THREE.Vector2(0.3, 0.69),
    new THREE.Vector2(0.19, 0.86),
    new THREE.Vector2(0.12, 0.97),
    new THREE.Vector2(0.0, 0.97),
  ];
  const geometry = new THREE.LatheGeometry(profile, 24);
  geometry.computeVertexNormals();

  // Snow starts partway up and is jittered so the line is not a perfect circle.
  const position = geometry.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(position.count * 3);
  const rock = new THREE.Color(0x3c3742);
  const rockHigh = new THREE.Color(0x6c6472);
  const snow = new THREE.Color(0xf2f7f6);
  const mixed = new THREE.Color();
  for (let i = 0; i < position.count; i += 1) {
    const y = position.getY(i);
    const angle = Math.atan2(position.getZ(i), position.getX(i));
    const jitter = Math.sin(angle * 7.0) * 0.03 + Math.sin(angle * 3.0) * 0.02;
    mixed.copy(rock).lerp(rockHigh, THREE.MathUtils.clamp(y * 1.2, 0, 1));
    const line = 0.62 + jitter;
    mixed.lerp(snow, THREE.MathUtils.smoothstep(y, line, line + 0.1));
    colors[i * 3] = mixed.r;
    colors[i * 3 + 1] = mixed.g;
    colors[i * 3 + 2] = mixed.b;
  }
  geometry.deleteAttribute("uv");
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.computeBoundingSphere();
  return geometry;
}

/** The Giza pyramids: three four-sided pyramids on the classic diagonal. */
export function makePyramids() {
  const parts: THREE.BufferGeometry[] = [];
  const sand = 0xc9a165;
  const sandLit = 0xe8cd9a;

  const plan: [number, number, number][] = [
    [-0.28, -0.2, 1.0],
    [0.2, 0.12, 0.78],
    [0.5, 0.42, 0.46],
  ];
  for (const [x, z, scale] of plan) {
    // Four sides and a quarter turn: pyramids are square, and reading the
    // square base is what separates them from a generic cone.
    const pyramid = new THREE.ConeGeometry(0.4 * scale, 0.62 * scale, 4, 1);
    pyramid.rotateY(Math.PI / 4);
    pyramid.translate(x, 0.31 * scale, z);
    parts.push(
      tintByHeight(pyramid, sand, sandLit, 0, 0.62 * scale),
    );
  }

  // A low sphinx block in front, enough to break the row of triangles.
  const body = new THREE.BoxGeometry(0.3, 0.09, 0.12);
  body.translate(-0.42, 0.045, 0.5);
  parts.push(tint(body, 0xb08b55));
  const head = new THREE.BoxGeometry(0.08, 0.1, 0.09);
  head.translate(-0.56, 0.13, 0.5);
  parts.push(tint(head, 0xc09a60));

  return merge(parts);
}

/** Uluru: a single low monolith with the characteristic long, rounded back. */
export function makeUluru() {
  const geometry = new THREE.SphereGeometry(1, 20, 12);
  const position = geometry.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    // Flatten the underside onto the ground and squash the profile.
    const ridged = 1 + Math.sin(Math.atan2(z, x) * 6) * 0.04;
    position.setXYZ(i, x * ridged, Math.max(0, y) * 0.52, z * 0.56 * ridged);
  }
  position.needsUpdate = true;
  geometry.computeVertexNormals();
  geometry.scale(1, 1 / 0.52, 1);
  return tintByHeight(geometry, 0x8a3a1c, 0xc4632c, 0, 1);
}

/** Easter Island moai: a short row of heads, which reads as repeated verticals. */
export function makeMoai() {
  const parts: THREE.BufferGeometry[] = [];
  const stone = 0x554f4a;
  const stoneLit = 0x837a70;
  for (let figure = 0; figure < 4; figure += 1) {
    const x = (figure - 1.5) * 0.42;
    const scale = 0.82 + (figure % 2) * 0.18;
    const body = new THREE.BoxGeometry(0.22, 0.5 * scale, 0.16);
    body.translate(x, 0.25 * scale, 0);
    parts.push(tintByHeight(body, stone, stoneLit, 0, 0.5 * scale));
    const head = new THREE.BoxGeometry(0.2, 0.34 * scale, 0.18);
    head.translate(x, 0.66 * scale, -0.01);
    parts.push(tintByHeight(head, stone, stoneLit, 0.5 * scale, 0.86 * scale));
    // The heavy brow is the moai's signature.
    const brow = new THREE.BoxGeometry(0.22, 0.06, 0.05);
    brow.translate(x, 0.74 * scale, -0.09);
    parts.push(tint(brow, 0x3f3a36));
  }
  return merge(parts);
}

/** The Eiffel Tower: four flared legs, two decks, and a spire. */
export function makeEiffelTower() {
  const parts: THREE.BufferGeometry[] = [];
  const iron = 0x6b5847;
  const ironLit = 0xa8916f;

  // Legs flare out at the base and lean in to meet the shaft — the curve is
  // what makes the silhouette read as the tower rather than a pylon.
  for (let leg = 0; leg < 4; leg += 1) {
    const angle = (leg / 4) * Math.PI * 2 + Math.PI / 4;
    const foot = 0.55;
    const strut = new THREE.CylinderGeometry(0.045, 0.09, 0.46, 4);
    strut.rotateZ(0.42);
    strut.rotateY(-angle);
    strut.translate(
      Math.cos(angle) * foot * 0.62,
      0.23,
      Math.sin(angle) * foot * 0.62,
    );
    parts.push(tintByHeight(strut, iron, ironLit, 0, 0.46));
  }

  const firstDeck = new THREE.BoxGeometry(0.62, 0.05, 0.62);
  firstDeck.translate(0, 0.42, 0);
  parts.push(tint(firstDeck, ironLit));

  const midShaft = new THREE.CylinderGeometry(0.1, 0.24, 0.34, 4);
  midShaft.translate(0, 0.6, 0);
  parts.push(tintByHeight(midShaft, iron, ironLit, 0.42, 0.78));

  const secondDeck = new THREE.BoxGeometry(0.3, 0.04, 0.3);
  secondDeck.translate(0, 0.78, 0);
  parts.push(tint(secondDeck, ironLit));

  const upperShaft = new THREE.CylinderGeometry(0.035, 0.1, 0.16, 4);
  upperShaft.translate(0, 0.87, 0);
  parts.push(tintByHeight(upperShaft, iron, ironLit, 0.78, 0.95));

  const spire = new THREE.ConeGeometry(0.035, 0.12, 4);
  spire.translate(0, 0.99, 0);
  parts.push(tint(spire, 0xc4b48f));

  return merge(parts);
}
