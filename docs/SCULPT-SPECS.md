# Animated Ocean Toy Sculpt Specifications

These models are procedural, real-time Three.js interpretations designed to
read clearly at globe scale. They are not photogrammetric copies of the source
miniatures.

## Reference suitability

### Twin-engine 1930s transport

- Verdict: pass for a stylized browser prop.
- Scores (0–3): object isolation 3, silhouette readability 3, depth inference
  3, primitive decomposition 3, material procedurality 3, occlusion risk 2,
  interaction fit 3.
- Complexity: moderate compound hard-surface object with articulated
  propellers.
- Identity-critical systems: tapered fuselage, broad low wings, paired radial
  engine nacelles, three-blade propellers, stepped cockpit, tailplane and
  cream/navy livery.

### Interwar cargo steamer

- Verdict: pass with deliberately simplified fine rigging and railings.
- Scores (0–3): object isolation 3, silhouette readability 3, depth inference
  3, primitive decomposition 3, material procedurality 3, occlusion risk 2,
  interaction fit 3.
- Complexity: complex compound hard-surface object, reduced to a moderate
  globe-scale prop.
- Identity-critical systems: pointed high-sided hull, red lower hull, stepped
  cream superstructure, black-and-yellow funnel, fore/aft masts, cargo hatches,
  cranes and lifeboats.

### Breaching whale tile

- Verdict: pass as an original stylized design.
- Scores (0–3): object isolation 2, silhouette readability 1 in the rejected
  first pass / 3 in the revised broadside pass, depth inference 2, primitive
  decomposition 3, material procedurality 3, occlusion risk 1, interaction fit
  3.
- Complexity: moderate organic/effect-emitter assembly.
- Identity-critical systems: long tapered body, broad rostrum, paired
  blowholes and tubercles, large curved tail flukes, two attached long pectoral
  fins, muted throat/fin markings, broken tail foam and a clustered blowhole
  plume.

## Quality contract

The models are complete when their silhouettes remain recognizable at normal
globe zoom, all animated parts have stable pivots, attachments visibly overlap
their parent bodies, and the combined systems remain a small addition to the
scene budget.

- Macro forms: hull/fuselage/whale body must read before surface detail.
- Meso forms: ship decks and funnel, aircraft wings and engines, whale flukes,
  broad snout, pectoral fin and blow plume must remain visible.
- Micro groups: aircraft windows, ship portholes/cargo covers and water droplets
  are limited to details that survive at globe scale.
- Materials: toy plastic uses cream, navy, oxide red and yellow albedo zones,
  medium roughness, low metalness and restrained clearcoat. Whale skin is
  smooth wet blue-grey with muted blue-grey fin and throat markings; spray is
  a translucent white/cyan version of the shared six-puff volcano plume.
- Action readiness: each vehicle has a whole-object route pivot; aircraft
  propellers have individual axle pivots; the whale tile has an edge hinge,
  whale/splash effect nodes and a spherical planet collider contract.
- Review viewpoints: globe overview, close ocean wildlife event and close
  traffic silhouette.

Failure modes that block acceptance:

- a whale appears as an icon floating above an unchanged tile instead of being
  revealed by the tile flip;
- the whale's silhouette can be mistaken for an insect, aircraft, submarine or
  flower because the body is too short, the paired fins look like wings, or
  splash/spray effects obscure its flukes and snout;
- either pectoral fin is missing, hidden or visibly detached at its shoulder;
- any circular torus/ring is used as tail foam instead of irregular broken
  spray, droplets and clustered jets;
- a blow effect uses thin rods, radial spokes or endpoint beads instead of a
  widening, overlapping puff column;
- a ship reads as a plain box or an aircraft lacks the twin-engine silhouette;
- a propeller hub is not concentric with its nacelle, any blade rotates around
  its own displaced mesh origin, or the propeller disc orbits the engine shaft;
- routes cut through the planet, vehicles point sideways, or child parts float;
- more than three wildlife tiles perform at once during normal operation;
- an event slot waits longer than eight seconds before choosing its next tile.

## Animation specification

### Wildlife tile

Several deterministic deep-ocean candidate tiles receive a thin two-sided
overlay. The front matches normal water. The reverse carries either a breaching
whale or a whale-and-blow plume. A named axle rotates through 180 degrees around
a line calculated from a real pair of opposite hex vertices, rather than an
arbitrary local scene axis. This keeps the pointed ends visually pinned while
the two half-hex silhouettes turn around them. The tile
holds the wildlife face outward for 24 seconds, then returns. Three independent
event slots are staggered across the eight candidate tiles, avoid selecting the
same tile simultaneously, and rest for only 3–8 seconds before choosing their
next tile. A review query starts all three events within roughly two seconds.

### Traffic

Three ships follow slow paths across a buffered graph of ocean H3 cells. A ship
cell is eligible only when all of its immediate neighbours are also ocean, so
the full hull and wake remain offshore. Three aircraft follow higher
great-circle routes between continental cities. Routes ping-pong so vehicles
remain in the world indefinitely. Orientation is rebuilt from the local surface
normal and route tangent each frame, with gentle ship bob, aircraft bank and
rotating propellers.

## Performance budget

- Wildlife: eight dormant tile assemblies, up to three animated concurrently,
  with a 24-second reveal window and short staggered gaps.
- Traffic: three ships and three aircraft.
- No external textures or runtime model downloads.
- Static toy parts remain separate only where hierarchy or material readability
  requires it; repeated windows and portholes share geometry/materials.
- Target: preserve the existing 45 FPS scene goal and avoid per-frame geometry
  allocation.

## Propeller shaft

- The nacelle and propeller now share a named engine pivot. Each propeller axle
  is parented to a shaft socket at the exact local center of the nacelle front.
- Each of the three blades has its own radial root group at the axle origin;
  the blade mesh is offset outward inside that group. The animated axle can
  therefore spin without the hub orbiting the engine or the blades bunching on
  one side.
