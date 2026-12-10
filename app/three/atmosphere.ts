import * as THREE from "three";
import { PLANET_RADIUS } from "./planetCore";

/**
 * Atmospheric shell.
 *
 * The original used two basic-material spheres at flat opacity. A constant
 * colour over a sphere reads as a hard-edged disc, so both showed up as grey
 * bands with a visible seam where each one ended — no falloff anywhere.
 *
 * A surface-normal Fresnel (`1 - |dot(view, normal)|`) is the usual fix, but it
 * fails the same way here: it reaches its *maximum* exactly at the shell's own
 * silhouette and then the geometry simply ends, so it draws a bright ring with
 * a hard outer edge. Stacking shells multiplies the rings.
 *
 * Instead, brightness is driven by the view ray's impact parameter — how close
 * that ray passes to the planet's centre. That is a property of the ray, not of
 * the surface it happened to hit, so it can be made to fall to zero precisely
 * at the shell boundary and peak where the ray grazes the ground. One shell
 * then carries both the broad scattering halo and a narrow bright band at the
 * surface for the glass edge, with no seam anywhere.
 *
 * Back faces are drawn with additive blending so the shell behind the planet
 * accumulates too, which is what wraps the halo all the way around the limb.
 */

const vertexShader = /* glsl */ `
  varying vec3 vWorldPosition;

  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPosition = worldPosition.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uLimbColor;
  uniform vec3 uSunDirection;
  uniform float uPlanetRadius;
  uniform float uShellRadius;
  uniform float uPower;
  uniform float uStrength;
  uniform float uLimbStrength;
  uniform float uLimbWidth;
  uniform float uNightFloor;

  varying vec3 vWorldPosition;

  void main() {
    vec3 rayOrigin = cameraPosition;
    vec3 rayDirection = normalize(vWorldPosition - rayOrigin);

    // Impact parameter: how close this view ray passes to the planet centre.
    // Everything is driven off this rather than the surface normal, because a
    // normal-based Fresnel peaks exactly at the shell's own silhouette and then
    // stops dead — which is what drew a hard ring around each shell.
    vec3 toCentre = -rayOrigin;
    float along = dot(toCentre, rayDirection);
    float impact = length(toCentre - rayDirection * along);

    // 1 grazing the surface, 0 at the outer boundary, so the halo fades to
    // nothing exactly where the geometry ends. No edge to see.
    float depth = smoothstep(uShellRadius, uPlanetRadius, impact);
    float halo = pow(depth, uPower) * uStrength;

    // A narrow band just above the surface reads as the shell's glass edge.
    float offset = (impact - uPlanetRadius) / uLimbWidth;
    float limb = exp(-offset * offset) * uLimbStrength;

    // Direction of the point where the ray passes closest to the planet: the
    // patch of air actually being looked through. Lit air scatters, night air
    // barely does, which is what gives the terminator its soft blue edge.
    vec3 limbPoint = normalize(rayOrigin + rayDirection * along);
    float facing = dot(limbPoint, normalize(uSunDirection)) * 0.5 + 0.5;
    float daylight = mix(uNightFloor, 1.0, smoothstep(0.05, 0.75, facing));

    vec3 colour = uColor * halo + uLimbColor * limb;
    float intensity = (halo + limb) * daylight;
    gl_FragColor = vec4(colour * daylight, intensity);
  }
`;

/**
 * The glass bubble.
 *
 * The halo above is light *scattered by air* — it can only ever add glow. A
 * bubble needs the opposite cue: a hard surface that reflects. Three things
 * sell it, and all three are missing from a glow:
 *
 *  - a tight specular highlight where the sun reflects off the shell, which is
 *    the single strongest "this is a solid shiny object" signal;
 *  - Fresnel, so the shell turns reflective at grazing angles and reads as an
 *    edge rather than fading out;
 *  - a faint tint over the disc, so it glazes what is behind it instead of
 *    being purely additive.
 *
 * So this one renders front faces with normal alpha blending, not back faces
 * with additive. It sits outside the halo and draws last.
 */
const glassVertexShader = /* glsl */ `
  varying vec3 vWorldNormal;
  varying vec3 vWorldPosition;

  void main() {
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPosition = worldPosition.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const glassFragmentShader = /* glsl */ `
  uniform vec3 uTint;
  uniform vec3 uSpecularColor;
  uniform vec3 uSunDirection;
  uniform float uFresnelPower;
  uniform float uFresnelStrength;
  uniform float uEdgePower;
  uniform float uEdgeStrength;
  uniform float uGlossPower;
  uniform float uGlossStrength;
  uniform float uGlintPower;
  uniform float uGlintStrength;
  uniform float uBounceStrength;
  uniform float uBaseAlpha;

  varying vec3 vWorldNormal;
  varying vec3 vWorldPosition;

  void main() {
    vec3 normal = normalize(vWorldNormal);
    vec3 viewDirection = normalize(cameraPosition - vWorldPosition);
    vec3 sunDirection = normalize(uSunDirection);
    vec3 halfVector = normalize(sunDirection + viewDirection);

    float facing = max(dot(normal, viewDirection), 0.0);
    float specularAngle = max(dot(normal, halfVector), 0.0);

    // The broad window reflection. This is the part that actually says "glass
    // ball" — a big soft patch of light sitting ON the sphere, well inside the
    // silhouette. A pinpoint highlight alone leaves nothing but a rim, which is
    // exactly how the previous attempt failed.
    float gloss = pow(specularAngle, uGlossPower) * uGlossStrength;

    // A hot core inside the soft patch, so it has a definite centre.
    float glint = pow(specularAngle, uGlintPower) * uGlintStrength;

    // Light that entered the shell and bounced back out the far side. Small,
    // but it stops the sphere reading as a flat decal pasted over the planet.
    vec3 bounceHalf = normalize(viewDirection - sunDirection);
    float bounce = pow(max(dot(normal, bounceHalf), 0.0), 6.0) * uBounceStrength;

    // Schlick-style falloff: glass is nearly clear head-on and mirror-like at
    // grazing angles.
    float fresnel = pow(1.0 - facing, uFresnelPower) * uFresnelStrength;

    // A much tighter version of the same term draws the crisp outline of the
    // shell itself, which is what reads as a hard crystal edge.
    float edge = pow(1.0 - facing, uEdgePower) * uEdgeStrength;

    // Only the sunlit half is tinted; the night side stays close to clear.
    float lit = smoothstep(-0.35, 0.55, dot(normal, sunDirection));

    float alpha =
      uBaseAlpha * (0.25 + 0.75 * lit) + fresnel + edge + gloss + glint + bounce;
    vec3 colour =
      uTint * (0.4 + 0.6 * lit) +
      uSpecularColor * (gloss + glint) +
      uTint * bounce * 2.0;

    gl_FragColor = vec4(colour, clamp(alpha, 0.0, 1.0));
  }
`;

export type AtmosphereShell = {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
};

function createShell(options: {
  name: string;
  radius: number;
  color: number;
  limbColor: number;
  power: number;
  strength: number;
  limbStrength: number;
  limbWidth: number;
  nightFloor: number;
}): AtmosphereShell {
  const material = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      uColor: { value: new THREE.Color(options.color) },
      uLimbColor: { value: new THREE.Color(options.limbColor) },
      uSunDirection: { value: new THREE.Vector3(0, 0, 1) },
      uPlanetRadius: { value: PLANET_RADIUS },
      uShellRadius: { value: options.radius },
      uPower: { value: options.power },
      uStrength: { value: options.strength },
      uLimbStrength: { value: options.limbStrength },
      uLimbWidth: { value: options.limbWidth },
      uNightFloor: { value: options.nightFloor },
    },
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(options.radius, 96, 96),
    material,
  );
  mesh.name = options.name;
  // The halo must never occlude or be occluded by tiles at the limb.
  mesh.renderOrder = 2;
  return { mesh, material };
}

function createGlassShell(): AtmosphereShell {
  const material = new THREE.ShaderMaterial({
    vertexShader: glassVertexShader,
    fragmentShader: glassFragmentShader,
    uniforms: {
      uTint: { value: new THREE.Color(0x6fc4f2) },
      uSpecularColor: { value: new THREE.Color(0xd7f2ff) },
      uSunDirection: { value: new THREE.Vector3(0, 0, 1) },
      uFresnelPower: { value: 2.2 },
      uFresnelStrength: { value: 0.3 },
      uEdgePower: { value: 22.0 },
      uEdgeStrength: { value: 0.9 },
      // The shell should catch the sun without painting an opaque white disc
      // over several selectable sectors.
      uGlossPower: { value: 34.0 },
      uGlossStrength: { value: 0.12 },
      uGlintPower: { value: 720.0 },
      uGlintStrength: { value: 0.22 },
      uBounceStrength: { value: 0.3 },
      // Kept very low: a paperweight is clear across the middle. The read comes
      // from the rim and the highlights, not from tinting the whole disc.
      uBaseAlpha: { value: 0.035 },
    },
    side: THREE.FrontSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });

  // Sits just clear of the surface. A wide standoff turns the shell into a
  // separate ball with a dead gap inside it; hugging the planet keeps it
  // reading as the atmosphere's own outer boundary.
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(PLANET_RADIUS + 0.38, 128, 128),
    material,
  );
  mesh.name = "atmosphere-glass";
  // Draws after the scattering halo so the highlight sits on top of the glow.
  mesh.renderOrder = 3;
  return { mesh, material };
}

export function createAtmosphere() {
  const group = new THREE.Group();
  group.name = "atmosphere";

  // One shell does the whole job now: a broad scattering halo plus a tight
  // bright band at the surface for the glass edge. Stacking shells was what
  // produced the concentric grey rings.
  const sky = createShell({
    name: "atmosphere-shell",
    radius: PLANET_RADIUS + 0.32,
    color: 0x2f8fe4,
    limbColor: 0xa8e8ff,
    power: 2.2,
    strength: 0.9,
    limbStrength: 0.55,
    limbWidth: 0.16,
    nightFloor: 0.14,
  });

  const glass = createGlassShell();

  group.add(sky.mesh, glass.mesh);
  const shells = [sky, glass];

  return {
    group,
    /** Sun direction is in world space; the shells do not rotate with the globe. */
    setSunDirection(direction: THREE.Vector3) {
      for (const shell of shells) {
        shell.material.uniforms.uSunDirection.value.copy(direction).normalize();
      }
    },
    dispose() {
      for (const shell of shells) {
        shell.mesh.geometry.dispose();
        shell.material.dispose();
      }
    },
  };
}
