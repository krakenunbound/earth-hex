import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { mixHash } from "./tileFrames";

/**
 * Prop geometry for the v2 environment.
 *
 * Every builder returns a geometry in *canonical prop space*: footprint fits
 * inside radius 1 on XZ, base sits on y = 0, tip reaches y = 1. Callers scale
 * by (footprint, height, footprint) derived from the host tile's real inradius,
 * so containment is guaranteed by construction rather than by eyeballed
 * constants. Geometries carry baked vertex colours and no UVs so they merge
 * cleanly and render in a single instanced draw call.
 */

function seeded(seed: string, channel: string) {
  return mixHash(`${seed}::${channel}`);
}

/** Strips UVs and bakes a flat vertex colour so geometries stay mergeable. */
export function tint(geometry: THREE.BufferGeometry, color: number | THREE.Color) {
  geometry.deleteAttribute("uv");
  geometry.deleteAttribute("uv1");
  const source = new THREE.Color(color);
  const count = geometry.attributes.position.count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    colors[i * 3] = source.r;
    colors[i * 3 + 1] = source.g;
    colors[i * 3 + 2] = source.b;
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/** Vertical colour ramp — used for foliage and rock so forms read in silhouette. */
export function tintByHeight(
  geometry: THREE.BufferGeometry,
  low: number | THREE.Color,
  high: number | THREE.Color,
  minY: number,
  maxY: number,
  curve = 1,
) {
  geometry.deleteAttribute("uv");
  geometry.deleteAttribute("uv1");
  const lowColor = new THREE.Color(low);
  const highColor = new THREE.Color(high);
  const position = geometry.attributes.position;
  const colors = new Float32Array(position.count * 3);
  const mixed = new THREE.Color();
  for (let i = 0; i < position.count; i += 1) {
    const t = THREE.MathUtils.clamp(
      (position.getY(i) - minY) / Math.max(1e-6, maxY - minY),
      0,
      1,
    );
    mixed.copy(lowColor).lerp(highColor, curve === 1 ? t : Math.pow(t, curve));
    colors[i * 3] = mixed.r;
    colors[i * 3 + 1] = mixed.g;
    colors[i * 3 + 2] = mixed.b;
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/**
 * Three's polyhedra (Icosahedron, Octahedron) are non-indexed while its lathed
 * primitives (Cylinder, Cone, Sphere) are indexed, and `mergeGeometries` refuses
 * a mix. Flattening everything to non-indexed is cheap at prop sizes.
 */
export function merge(parts: THREE.BufferGeometry[]) {
  const flattened = parts.map((part) => {
    if (!part.index) return part;
    const converted = part.toNonIndexed();
    part.dispose();
    return converted;
  });
  const merged = mergeGeometries(flattened, false);
  flattened.forEach((part) => part.dispose());
  if (!merged) throw new Error("prop merge failed");
  return merged;
}

// ---------------------------------------------------------------------------
// Trees
// ---------------------------------------------------------------------------

/**
 * Conifer: tapered trunk plus four open-ended skirts. Open cones cost 6
 * triangles each instead of 12 and the missing base is never visible because
 * the tier below always occludes it.
 */
export function makePineTree(seed: string) {
  const parts: THREE.BufferGeometry[] = [];
  const lean = seeded(seed, "pine-lean");
  const bushiness = 0.86 + seeded(seed, "pine-bushy") * 0.28;

  const trunk = new THREE.CylinderGeometry(0.055, 0.1, 0.34, 6);
  trunk.translate(0, 0.17, 0);
  parts.push(tint(trunk, 0x40301f));

  const tiers = 4;
  for (let tier = 0; tier < tiers; tier += 1) {
    const t = tier / (tiers - 1);
    const radius = (0.98 - t * 0.66) * bushiness;
    const height = 0.34 - t * 0.09;
    const y = 0.2 + t * 0.5;
    const cone = new THREE.ConeGeometry(radius, height, 7, 1, true);
    cone.translate(0, y + height * 0.5, 0);
    cone.rotateY(tier * 0.8 + lean * 3);
    parts.push(
      tintByHeight(cone, 0x1d4a33, tier % 2 ? 0x4c8760 : 0x3a6f4c, y, y + height),
    );
  }

  const spire = new THREE.ConeGeometry(0.16 * bushiness, 0.2, 6, 1, true);
  spire.translate(0, 0.9, 0);
  parts.push(tint(spire, 0x54916a));

  return merge(parts);
}

/** Broadleaf: trunk, two forked limbs, three overlapping crown lobes. */
export function makeBroadleafTree(seed: string) {
  const parts: THREE.BufferGeometry[] = [];
  const spread = 0.82 + seeded(seed, "leaf-spread") * 0.3;

  const trunk = new THREE.CylinderGeometry(0.07, 0.13, 0.46, 6);
  trunk.translate(0, 0.23, 0);
  parts.push(tint(trunk, 0x4a3524));

  for (let limb = 0; limb < 2; limb += 1) {
    const angle = limb * Math.PI + seeded(seed, `limb-${limb}`) * 1.4;
    const branch = new THREE.CylinderGeometry(0.035, 0.055, 0.3, 5);
    branch.rotateZ(limb ? 0.55 : -0.55);
    branch.rotateY(angle);
    branch.translate(
      Math.cos(angle) * 0.1 * (limb ? 1 : -1),
      0.5,
      Math.sin(angle) * 0.1 * (limb ? 1 : -1),
    );
    parts.push(tint(branch, 0x453120));
  }

  const lobes: [number, number, number, number][] = [
    [0, 0.72, 0, 0.52],
    [-0.3, 0.62, 0.16, 0.38],
    [0.27, 0.66, -0.19, 0.36],
  ];
  lobes.forEach(([x, y, z, radius], index) => {
    const jitter = 0.86 + seeded(seed, `lobe-${index}`) * 0.3;
    const lobe = new THREE.IcosahedronGeometry(radius * spread * jitter, 0);
    lobe.scale(1, 0.78, 1);
    lobe.rotateY(seeded(seed, `lobe-yaw-${index}`) * Math.PI);
    lobe.translate(x * spread, y, z * spread);
    parts.push(
      tintByHeight(
        lobe,
        index % 2 ? 0x2b6438 : 0x2f6b45,
        index % 2 ? 0x6da353 : 0x5f9a52,
        y - radius,
        y + radius,
      ),
    );
  });

  return merge(parts);
}

// ---------------------------------------------------------------------------
// Mountains
// ---------------------------------------------------------------------------

/**
 * A mountain range built from faceted pyramidal summits arranged along a ridge
 * line, seated on a low broken plinth.
 *
 * A smooth radial height field was tried first and read as a chocolate drop at
 * tile scale: at 30-40 pixels the eye needs hard facet edges and a jagged
 * skyline, not soft curvature. Five-sided cones with unequal X/Z scaling and a
 * small tilt give both. Summit positions are normalised so the widest point of
 * the range reaches at most 0.94, keeping the landform inside its tile.
 */
export function makeMassif(seed: string, snowCapped: boolean) {
  const parts: THREE.BufferGeometry[] = [];
  const rock = new THREE.Color(0x2c2a34);
  const rockHigh = new THREE.Color(0x6d6a7c);
  const snow = new THREE.Color(0xe4efec);

  const crestAngle = seeded(seed, "crest") * Math.PI;
  const cosCrest = Math.cos(crestAngle);
  const sinCrest = Math.sin(crestAngle);
  const ridgeCount = 3 + Math.floor(seeded(seed, "summits") * 3);
  const flankCount = 4 + Math.floor(seeded(seed, "flanks") * 3);

  type Summit = {
    x: number;
    z: number;
    radius: number;
    height: number;
    sides: number;
  };

  const summits: Summit[] = [];

  // Main ridge: the tall spine that gives the range its direction.
  for (let index = 0; index < ridgeCount; index += 1) {
    const t = ridgeCount === 1 ? 0 : index / (ridgeCount - 1) - 0.5;
    const drift = (seeded(seed, `drift-${index}`) - 0.5) * 0.26;
    const along = t * 1.1;
    const centrality = 1 - Math.abs(t) * 1.3;
    summits.push({
      x: along * cosCrest - drift * sinCrest,
      z: along * sinCrest + drift * cosCrest,
      radius: 0.44 + seeded(seed, `sr-${index}`) * 0.16,
      height:
        0.52 +
        Math.max(0, centrality) * 0.4 +
        seeded(seed, `sh-${index}`) * 0.18,
      sides: seeded(seed, `ss-${index}`) > 0.5 ? 5 : 6,
    });
  }

  // Flanking summits scattered off the spine. These overlap the ridge and each
  // other, so the range covers its own base and no flat plinth face is visible.
  for (let index = 0; index < flankCount; index += 1) {
    const angle = seeded(seed, `flank-a-${index}`) * Math.PI * 2;
    const distance = 0.28 + seeded(seed, `flank-d-${index}`) * 0.36;
    summits.push({
      x: Math.cos(angle) * distance,
      z: Math.sin(angle) * distance,
      radius: 0.34 + seeded(seed, `flank-r-${index}`) * 0.18,
      height: 0.3 + seeded(seed, `flank-h-${index}`) * 0.36,
      sides: 5,
    });
  }

  // Scale the whole arrangement so its outermost edge lands at 0.94.
  const reach = summits.reduce(
    (worst, summit) => Math.max(worst, Math.hypot(summit.x, summit.z) + summit.radius),
    0.001,
  );
  const fit = Math.min(1, 0.94 / reach);
  summits.forEach((summit) => {
    summit.x *= fit;
    summit.z *= fit;
    summit.radius *= Math.min(1, fit * 1.15);
  });

  const tallest = summits.reduce((best, s) => Math.max(best, s.height), 1);

  // Low tapering skirt rather than a flat-topped plinth. A cylinder here left a
  // wide brown disc visible between the summits, which read as a jawbone.
  const skirt = new THREE.ConeGeometry(0.72, 0.18, 10, 1);
  const skirtPosition = skirt.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < skirtPosition.count; i += 1) {
    const key = `${skirtPosition.getX(i).toFixed(3)}|${skirtPosition.getZ(i).toFixed(3)}`;
    const wobble = 0.86 + seeded(seed, `skirt-${key}`) * 0.28;
    skirtPosition.setX(i, skirtPosition.getX(i) * wobble);
    skirtPosition.setZ(i, skirtPosition.getZ(i) * wobble);
  }
  skirtPosition.needsUpdate = true;
  skirt.computeVertexNormals();
  skirt.translate(0, 0.09, 0);
  parts.push(tintByHeight(skirt, rock, rockHigh.clone().lerp(rock, 0.45), 0, 0.18));

  summits.forEach((summit, index) => {
    const cone = new THREE.ConeGeometry(
      summit.radius,
      summit.height,
      summit.sides,
      1,
    );
    // Unequal horizontal scaling turns a circular cone into a ridged wedge.
    cone.scale(1, 1, 0.62 + seeded(seed, `squash-${index}`) * 0.3);
    cone.rotateY(seeded(seed, `yaw-${index}`) * Math.PI * 2);
    cone.rotateZ((seeded(seed, `lean-${index}`) - 0.5) * 0.24);
    cone.translate(summit.x, 0.06 + summit.height * 0.5, summit.z);

    const top = 0.06 + summit.height;
    const geometry = cone;
    const attribute = geometry.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(attribute.count * 3);
    const mixed = new THREE.Color();
    for (let i = 0; i < attribute.count; i += 1) {
      const y = attribute.getY(i);
      const relative = THREE.MathUtils.clamp(y / Math.max(1e-6, top), 0, 1);
      mixed.copy(rock).lerp(rockHigh, Math.pow(relative, 0.8));
      if (snowCapped) {
        // Snow only where this summit is genuinely high within the range, so
        // shorter flanking peaks stay bare.
        const line = 0.66 + (seeded(seed, `snowline-${index}`) - 0.5) * 0.12;
        const worldHeight = y / tallest;
        const amount = THREE.MathUtils.smoothstep(
          worldHeight,
          line * (top / tallest),
          top / tallest,
        );
        mixed.lerp(snow, amount * 0.95);
      }
      colors[i * 3] = mixed.r;
      colors[i * 3 + 1] = mixed.g;
      colors[i * 3 + 2] = mixed.b;
    }
    geometry.deleteAttribute("uv");
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    parts.push(geometry);
  });

  // Foothills: a few low wedges that soften the plinth-to-summit transition.
  for (let index = 0; index < 4; index += 1) {
    const angle = seeded(seed, `foot-a-${index}`) * Math.PI * 2;
    const distance = 0.42 + seeded(seed, `foot-d-${index}`) * 0.3;
    const radius = 0.16 + seeded(seed, `foot-r-${index}`) * 0.1;
    const height = 0.16 + seeded(seed, `foot-h-${index}`) * 0.16;
    const hill = new THREE.ConeGeometry(radius, height, 5, 1);
    hill.scale(1, 1, 0.7);
    hill.rotateY(angle);
    hill.rotateZ((seeded(seed, `foot-l-${index}`) - 0.5) * 0.3);
    hill.translate(
      Math.cos(angle) * distance * fit,
      0.06 + height * 0.5,
      Math.sin(angle) * distance * fit,
    );
    parts.push(tintByHeight(hill, rock, rockHigh, 0.06, 0.06 + height));
  }

  const merged = merge(parts);

  // Normalise so the highest summit lands exactly at y = 1.
  const attribute = merged.attributes.position as THREE.BufferAttribute;
  let peak = 0;
  for (let i = 0; i < attribute.count; i += 1) {
    peak = Math.max(peak, attribute.getY(i));
  }
  if (peak > 0) {
    for (let i = 0; i < attribute.count; i += 1) {
      attribute.setY(i, attribute.getY(i) / peak);
    }
    attribute.needsUpdate = true;
    merged.computeVertexNormals();
  }
  merged.computeBoundingSphere();
  return merged;
}

/** Low rubble used to break the base of a massif or fill a rock desert. */
export function makeBoulder(seed: string, color: number) {
  const geometry = new THREE.IcosahedronGeometry(0.85, 0);
  const attribute = geometry.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < attribute.count; i += 1) {
    const x = attribute.getX(i);
    const y = attribute.getY(i);
    const z = attribute.getZ(i);
    // Polyhedron geometry is non-indexed, so key the displacement on the
    // quantised position — otherwise shared corners split and the rock shatters.
    const key = `${x.toFixed(3)}|${y.toFixed(3)}|${z.toFixed(3)}`;
    const wobble = 0.72 + seeded(seed, `boulder-${key}`) * 0.55;
    attribute.setXYZ(
      i,
      x * wobble,
      Math.max(0, y * wobble * 0.62 + 0.42),
      z * wobble,
    );
  }
  attribute.needsUpdate = true;
  geometry.computeVertexNormals();
  return tintByHeight(geometry, new THREE.Color(color).multiplyScalar(0.6), color, 0, 1);
}

// ---------------------------------------------------------------------------
// Deserts
// ---------------------------------------------------------------------------

/**
 * A whole barchan dune field for one tile, as a single disc that fades to zero
 * at its rim. v1 scattered four crescent patches per tile, each wider than the
 * tile itself, which is what produced the overlapping "sausage" read.
 */
export function makeDuneField(seed: string) {
  // Dense enough that the sharp slip face lands on real geometry; at 11x26 the
  // break fell between samples and serrated.
  const rings = 14;
  const sectors = 34;
  const windAngle = seeded(seed, "wind") * Math.PI * 2;
  const cosWind = Math.cos(windAngle);
  const sinWind = Math.sin(windAngle);

  // Two crescents with open sand between them. Gaussian crests were tried first
  // and produced a bun: the windward lobe was so wide that the whole disc sat
  // near maximum height. A piecewise ramp — long windward rise, hard break at
  // the crest, short steep slip face — is the profile that actually reads as a
  // dune, and it returns to flat sand between ridges.
  const rows = [
    {
      offset: -0.3 + (seeded(seed, "row-0") - 0.5) * 0.18,
      bow: 0.3 + seeded(seed, "bow-0") * 0.16,
      windward: 0.34,
      lee: 0.155,
      amplitude: 1,
      span: 0.98,
    },
    {
      offset: 0.46 + (seeded(seed, "row-1") - 0.5) * 0.18,
      bow: 0.24 + seeded(seed, "bow-1") * 0.14,
      windward: 0.34,
      lee: 0.13,
      amplitude: 0.68,
      span: 0.8,
    },
  ];

  const smoothstep = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

  const height = (x: number, z: number) => {
    const radius = Math.hypot(x, z);
    if (radius >= 1) return 0;
    const along = x * cosWind + z * sinWind;
    const across = -x * sinWind + z * cosWind;

    let best = 0;
    for (const row of rows) {
      const crest = row.offset + row.bow * along * along;
      const d = across - crest;
      const profile =
        d <= 0
          ? smoothstep(1 + d / row.windward)
          : smoothstep(1 - d / row.lee);
      // Horns: a barchan tapers to points at each end of its arc.
      const horns = Math.sqrt(
        Math.max(0, 1 - (along * along) / (row.span * row.span)),
      );
      best = Math.max(best, profile * row.amplitude * horns);
    }

    const ripple = Math.sin(across * 9 + along * 3) * 0.022 * best;
    return Math.max(0, (best + ripple) * (1 - Math.pow(radius, 6)));
  };

  const positions: number[] = [];
  const indices: number[] = [];
  const grid: number[][] = [];
  positions.push(0, height(0, 0), 0);
  let cursor = 1;
  for (let ring = 1; ring <= rings; ring += 1) {
    const radius = ring / rings;
    const row: number[] = [];
    for (let sector = 0; sector < sectors; sector += 1) {
      const angle = (sector / sectors) * Math.PI * 2;
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius;
      positions.push(x, height(x, z), z);
      row.push(cursor);
      cursor += 1;
    }
    grid.push(row);
  }
  for (let sector = 0; sector < sectors; sector += 1) {
    indices.push(0, grid[0][(sector + 1) % sectors], grid[0][sector]);
  }
  for (let ring = 0; ring < rings - 1; ring += 1) {
    for (let sector = 0; sector < sectors; sector += 1) {
      const next = (sector + 1) % sectors;
      indices.push(
        grid[ring][sector],
        grid[ring][next],
        grid[ring + 1][next],
        grid[ring][sector],
        grid[ring + 1][next],
        grid[ring + 1][sector],
      );
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3),
  );
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  const attribute = geometry.attributes.position as THREE.BufferAttribute;
  let peak = 0;
  for (let i = 0; i < attribute.count; i += 1) {
    peak = Math.max(peak, attribute.getY(i));
  }
  if (peak > 0) {
    for (let i = 0; i < attribute.count; i += 1) {
      attribute.setY(i, attribute.getY(i) / peak);
    }
    attribute.needsUpdate = true;
    geometry.computeVertexNormals();
  }
  // The flat sand between crests must be the exact colour of the dune-desert
  // tile beneath it, or the disc reads as a plate sitting on the hexagon and the
  // whole prop looks like a bun. Brightness is held back until close to the
  // crest so only the lit ridge stands out.
  return tintByHeight(geometry, 0xa9763d, 0xf2d79c, 0, 1, 2.4);
}

/** Saguaro: ribbed column with two raised arms. */
export function makeSaguaro(seed: string) {
  const parts: THREE.BufferGeometry[] = [];
  const trunk = new THREE.CylinderGeometry(0.2, 0.26, 0.86, 8);
  trunk.translate(0, 0.43, 0);
  parts.push(tint(trunk, 0x3f6b3b));
  const crown = new THREE.SphereGeometry(0.2, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2);
  crown.translate(0, 0.86, 0);
  parts.push(tint(crown, 0x477540));

  const armCount = 1 + Math.floor(seeded(seed, "arms") * 2);
  for (let arm = 0; arm < armCount; arm += 1) {
    const side = arm % 2 === 0 ? 1 : -1;
    const y = 0.34 + seeded(seed, `arm-y-${arm}`) * 0.2;
    const elbow = new THREE.CylinderGeometry(0.12, 0.13, 0.3, 6);
    elbow.rotateZ(side * Math.PI * 0.5);
    elbow.translate(side * 0.22, y, 0);
    parts.push(tint(elbow, 0x3f6b3b));
    const upper = new THREE.CylinderGeometry(0.11, 0.12, 0.34, 6);
    upper.translate(side * 0.36, y + 0.17, 0);
    parts.push(tint(upper, 0x477540));
    const tip = new THREE.SphereGeometry(0.11, 6, 4, 0, Math.PI * 2, 0, Math.PI / 2);
    tip.translate(side * 0.36, y + 0.34, 0);
    parts.push(tint(tip, 0x4f8046));
  }
  return merge(parts);
}

/** Joshua tree: forked trunk with spiked crowns at each fork. */
export function makeJoshuaTree(seed: string) {
  const parts: THREE.BufferGeometry[] = [];
  const trunk = new THREE.CylinderGeometry(0.13, 0.19, 0.5, 7);
  trunk.translate(0, 0.25, 0);
  parts.push(tint(trunk, 0x584029));

  const forks = 3;
  for (let fork = 0; fork < forks; fork += 1) {
    const angle = (fork / forks) * Math.PI * 2 + seeded(seed, "fork") * 2;
    const reach = 0.34 + seeded(seed, `fork-reach-${fork}`) * 0.16;
    const lift = 0.62 + seeded(seed, `fork-lift-${fork}`) * 0.18;
    const limb = new THREE.CylinderGeometry(0.06, 0.1, 0.36, 5);
    limb.rotateZ(0.7);
    limb.rotateY(-angle);
    limb.translate(Math.cos(angle) * reach * 0.55, lift - 0.08, Math.sin(angle) * reach * 0.55);
    parts.push(tint(limb, 0x584029));

    const crownX = Math.cos(angle) * reach;
    const crownZ = Math.sin(angle) * reach;
    for (let frond = 0; frond < 6; frond += 1) {
      const frondAngle = (frond / 6) * Math.PI * 2 + angle;
      const spike = new THREE.ConeGeometry(0.045, 0.24, 4);
      spike.rotateZ(0.85);
      spike.rotateY(-frondAngle);
      spike.translate(
        crownX + Math.cos(frondAngle) * 0.09,
        lift + 0.1,
        crownZ + Math.sin(frondAngle) * 0.09,
      );
      parts.push(tint(spike, frond % 2 ? 0x40613b : 0x314d31));
    }
  }
  return merge(parts);
}

// ---------------------------------------------------------------------------
// Grass, ice, water
// ---------------------------------------------------------------------------

/**
 * Seven-blade tuft merged into one prop so a meadow is one instanced batch.
 * Blades reach the edge of prop space; an earlier version only filled radius
 * 0.46, which silently halved every tuft the caller placed.
 */
export function makeGrassTuft(seed: string) {
  const parts: THREE.BufferGeometry[] = [];
  for (let blade = 0; blade < 7; blade += 1) {
    const angle = (blade / 7) * Math.PI * 2 + seeded(seed, "tuft") * 3;
    const height = 0.66 + seeded(seed, `blade-${blade}`) * 0.34;
    const cone = new THREE.ConeGeometry(0.3, height, 3, 1, true);
    cone.rotateZ((seeded(seed, `lean-${blade}`) - 0.5) * 0.8);
    cone.rotateY(-angle);
    cone.translate(
      Math.cos(angle) * 0.55,
      height * 0.5,
      Math.sin(angle) * 0.55,
    );
    parts.push(
      tintByHeight(
        cone,
        0x3f5226,
        blade % 3 === 0 ? 0xa8903f : 0x69803c,
        0,
        height,
      ),
    );
  }
  return merge(parts);
}

/** Wind-cut pressure ridge for polar tiles. */
export function makeIceRidge(seed: string) {
  const parts: THREE.BufferGeometry[] = [];
  for (let slab = 0; slab < 3; slab += 1) {
    const geometry = new THREE.BoxGeometry(1.5, 0.5, 0.42);
    geometry.rotateY((seeded(seed, `slab-yaw-${slab}`) - 0.5) * 0.5);
    geometry.rotateZ((seeded(seed, `slab-tilt-${slab}`) - 0.5) * 0.34);
    geometry.translate(
      (seeded(seed, `slab-x-${slab}`) - 0.5) * 0.34,
      0.2 + slab * 0.16,
      (slab - 1) * 0.28,
    );
    parts.push(tintByHeight(geometry, 0x7fb6c6, 0xe2f0ef, 0, 0.8));
  }
  for (let shard = 0; shard < 4; shard += 1) {
    const angle = (shard / 4) * Math.PI * 2 + seeded(seed, "shard") * 4;
    const geometry = new THREE.OctahedronGeometry(0.26, 0);
    geometry.scale(0.55, 1.5 + seeded(seed, `shard-h-${shard}`), 0.55);
    geometry.rotateY(angle);
    geometry.rotateZ((seeded(seed, `shard-lean-${shard}`) - 0.5) * 0.4);
    geometry.translate(Math.cos(angle) * 0.5, 0.4, Math.sin(angle) * 0.5);
    parts.push(tintByHeight(geometry, 0x6ba9bd, 0xd8ecf1, 0, 1));
  }
  return merge(parts);
}

/**
 * City block: a quantised street grid with a central business district falloff.
 * Replaces v1's pressure dome, which was 2.19x its own tile's inradius wide.
 * Returns structure and window geometry separately so the caller can drive two
 * materials without splitting the mesh.
 */
export function makeCityBlock(seed: string) {
  const structure: THREE.BufferGeometry[] = [];
  const windows: THREE.BufferGeometry[] = [];

  // No base plate and no ring road. A disc plate on a hexagonal tile read as a
  // plug dropped into a socket; the city terrain colour is the ground.
  for (let avenue = 0; avenue < 3; avenue += 1) {
    const strip = new THREE.BoxGeometry(1.75, 0.01, 0.06);
    strip.rotateY((avenue / 3) * Math.PI + seeded(seed, "grid") * 0.6);
    strip.translate(0, 0.006, 0);
    structure.push(tint(strip, 0x1c262b));
  }

  const blocks = 26;
  for (let block = 0; block < blocks; block += 1) {
    // Golden-angle spiral keeps blocks evenly spread without clustering.
    const angle = block * 2.399963 + seeded(seed, "spiral") * 6;
    const radius = Math.sqrt((block + 0.5) / blocks) * 0.84;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;

    // Central business district: tallest at the core, low at the edge.
    const core = Math.pow(1 - radius / 0.9, 1.6);
    const height =
      0.16 + core * 0.68 + seeded(seed, `block-h-${block}`) * 0.22;
    const width = 0.13 + seeded(seed, `block-w-${block}`) * 0.08;
    const depth = 0.12 + seeded(seed, `block-d-${block}`) * 0.08;

    const tower = new THREE.BoxGeometry(width, height, depth);
    tower.rotateY(angle);
    tower.translate(x, height * 0.5, z);
    structure.push(
      tintByHeight(
        tower,
        0x4a5860,
        block % 5 === 0 ? 0xa8814f : 0x8695a0,
        0,
        height,
      ),
    );

    if (height > 0.34) {
      const cap = new THREE.BoxGeometry(width * 0.4, 0.025, depth * 0.4);
      cap.rotateY(angle);
      cap.translate(x, height + 0.012, z);
      windows.push(tint(cap, 0xb6fff0));
    }
    const bands = height > 0.55 ? 3 : 2;
    for (let band = 0; band < bands; band += 1) {
      const strip = new THREE.BoxGeometry(width * 1.05, 0.022, depth * 1.05);
      strip.rotateY(angle);
      strip.translate(x, height * (0.26 + band * 0.26), z);
      windows.push(tint(strip, 0x8ff2e2));
    }
  }

  return {
    structure: merge(structure),
    windows: merge(windows),
  };
}

/** Flat-ish disc used as a soft contact shadow beneath a prop cluster. */
export function makeContactPatch() {
  const geometry = new THREE.CircleGeometry(1, 18);
  geometry.rotateX(-Math.PI / 2);
  geometry.deleteAttribute("uv");
  return geometry;
}
