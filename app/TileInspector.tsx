"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import {
  TerrainKind,
  terrainLabels,
  tileCoordinates,
  TileDatum,
} from "./three/planetCore";
import {
  createInspectorTileV2,
  disposeInspectorTileV2,
} from "./three/inspectorSceneV2";

const terrainCopy: Record<TerrainKind, string> = {
  "deep ocean": "A deep-water sector rendered in layered ocean blues with long, low swell traces.",
  "shallow sea": "A bright continental-shelf sector with clear blue water and broken foam lines.",
  river: "A major inland river corridor with a winding water channel, vegetated banks, and surface current traces.",
  grassland: "Open temperate terrain with dense blade fans, weathered stones, and seasonal dry-gold growth.",
  "pine forest": "A conifer forest with tiered pine crowns, visible trunks, stone ground cover, and a cool-climate understory.",
  "broadleaf forest": "A broadleaf forest with branching trunks, irregular overlapping crowns, shrubs, and canopy gaps.",
  "dune desert": "A dry erg shaped by repeated crescent dune ridges, bright windward crests, and darker slip faces.",
  "cactus desert": "Hot North American dryland with branching saguaro forms, sparse stone, and low desert scrub.",
  "joshua desert": "California high desert with forked Joshua tree silhouettes, spiked crowns, and scattered Mojave stone.",
  "rock desert": "An arid stone desert with layered sandstone towers, eroded ledges, and scattered dark rock.",
  mountain: "A steep exposed mountain range with multiple faceted peaks, ridgelines, and a broad scree field.",
  "snow mountain": "A cold high-elevation range with readable peaks, snow caps, and broken alpine scree.",
  ice: "A polar cryosphere sector with broken shelves, translucent cavities, and wind-cut crystal spires.",
  city: "A dense metropolitan sector with a central skyline, radial buildings, utilities, illuminated roof details, and a pressure dome.",
};

export default function TileInspector({
  tile,
  worldMode = "earth",
  onClose,
}: {
  tile: TileDatum;
  worldMode?: "earth" | "azeroth";
  onClose: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    renderer.setClearColor(0x000000, 0);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x071014, 0.055);
    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 30);
    camera.position.set(3.9, 3.15, 4.6);
    camera.lookAt(0, 0.62, 0);

    const tileModel = createInspectorTileV2(tile);
    tileModel.position.y = -0.55;
    tileModel.rotation.y = -0.35;
    scene.add(tileModel);

    scene.add(new THREE.HemisphereLight(0xb6e8e4, 0x1a1017, 1.65));
    const key = new THREE.DirectionalLight(0xffd09b, 4);
    key.position.set(-4, 6, 5);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0x497b8c, 1.1);
    fill.position.set(4, 1, 3);
    scene.add(fill);
    const rim = new THREE.DirectionalLight(0x53f5e2, 2.8);
    rim.position.set(2, 2, -5);
    scene.add(rim);

    const resize = () => {
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };
    window.addEventListener("resize", resize);
    resize();

    const clock = new THREE.Clock();
    let animationFrame = 0;
    const animate = () => {
      const dt = Math.min(clock.getDelta(), 0.05);
      tileModel.rotation.y += dt * 0.12;
      tileModel.position.y = -0.55 + Math.sin(clock.elapsedTime * 0.8) * 0.018;
      renderer.render(scene, camera);
      animationFrame = requestAnimationFrame(animate);
    };
    animate();

    return () => {
      cancelAnimationFrame(animationFrame);
      window.removeEventListener("resize", resize);
      disposeInspectorTileV2(tileModel);
      renderer.dispose();
    };
  }, [tile]);

  const coordinates = tileCoordinates(tile);
  const elevationLabel =
    tile.elevationMeters < 0
      ? `${Math.abs(tile.elevationMeters).toLocaleString()} m depth`
      : `${tile.elevationMeters.toLocaleString()} m`;
  const title =
    tile.feature?.kind === "city"
      ? tile.feature.name
      : tile.feature?.kind === "river"
        ? `${tile.feature.name} River`
        : terrainLabels[tile.terrain];

  return (
    <aside className="tile-inspector" aria-label="Expanded sector inspection">
      <header className="inspector-header">
        <div>
          <p>Expanded sector inspection</p>
          <h2>{title}</h2>
        </div>
        <button onClick={onClose} aria-label="Close sector inspection">×</button>
      </header>

      <div className="inspector-viewport">
        <canvas
          ref={canvasRef}
          aria-label={`Rotating three-dimensional ${title} sector model`}
        />
        <span className="inspector-index">H3 · {tile.cell.toUpperCase()}</span>
        <span className="inspector-scanline" />
      </div>

      <div className="inspector-stats">
        <div>
          <span>{coordinates.exact ? "Latitude (site)" : "Latitude"}</span>
          <strong>{coordinates.lat.toFixed(5)}°</strong>
        </div>
        <div>
          <span>{coordinates.exact ? "Longitude (site)" : "Longitude"}</span>
          <strong>{coordinates.lng.toFixed(5)}°</strong>
        </div>
        <div>
          <span>Elevation</span>
          <strong>{elevationLabel}</strong>
        </div>
        <div>
          <span>Mean temp.</span>
          <strong>{tile.temperature.toFixed(1)}°C</strong>
        </div>
        <div>
          <span>Precipitation</span>
          <strong>{tile.precipitation.toLocaleString()} mm</strong>
        </div>
        <div>
          <span>Topology</span>
          <strong>{tile.sides === 5 ? "Pentagon" : "Hexagon"}</strong>
        </div>
      </div>

      <p className="inspector-description">
        {worldMode === "azeroth" && tile.terrain === "city"
          ? "A named Azeroth settlement anchor. Its race-specific walls, towers, roofs, banners, and surrounding structures are reserved for the dedicated landmark-asset pass."
          : terrainCopy[tile.terrain]}
      </p>
      <footer className="inspector-footer">
        <span>{worldMode === "azeroth" ? "AZEROTH ATLAS / H3 R2" : "WGS84 / H3 R2"}</span>
        <span>LIVE TERRAIN MODEL</span>
      </footer>
    </aside>
  );
}
