"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { cellToLatLng, latLngToCell } from "h3-js";
import {
  createTileDatum,
  H3_RESOLUTION,
  terrainColors,
  terrainLabels,
  TerrainKind,
  TILE_COUNT,
  tileCoordinates,
  TileDatum,
  vectorAt,
} from "./three/planetCore";
import {
  buildAzerothWorld,
  buildSurveyedWorld,
} from "./three/worldPresets";
import {
  azerothPlaces,
  createAzerothTileDatum,
} from "./three/azerothAtlas";
import { createAtmosphere } from "./three/atmosphere";
import { createMilkyWayBackdrop, createMoon, MOON_DISTANCE } from "./three/moon";
import TileInspector from "./TileInspector";

type HoverData = TileDatum & { x: number; y: number };
type WorldMode = "earth" | "azeroth";

const AUTO_RESUME_MS = 30_000;
const DISPLAY_ROTATION_SECONDS = 120;
const BASE_AUTO_ROTATION = (Math.PI * 2) / DISPLAY_ROTATION_SECONDS;
/** Slightly above the equator, so the northern hemisphere reads on load. */
const DEFAULT_PITCH = 0.13;
const DEFAULT_DISTANCE = 31.5;
/** Show Kalimdor and the Eastern Kingdoms together across the atlas seam. */
const AZEROTH_OVERVIEW_SPIN = Math.PI;
const AZEROTH_OVERVIEW_DISTANCE = 32.5;
/** ~83 degrees: far enough to look down on a pole, never far enough to flip. */
const MAX_PITCH = 1.45;

/** Shortest signed distance from `from` to `to` around the circle. */
function shortestAngle(from: number, to: number) {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

type SubsolarPoint = {
  latitude: number;
  longitude: number;
  equationOfTimeMinutes: number;
  utcLabel: string;
};

/**
 * Approximate geocentric subsolar point from the NOAA fractional-year,
 * equation-of-time and declination equations. Longitude is east-positive,
 * matching H3 and `vectorAt`.
 */
function subsolarPointAt(date: Date): SubsolarPoint {
  const year = date.getUTCFullYear();
  const leapYear =
    year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInYear = leapYear ? 366 : 365;
  const yearStart = Date.UTC(year, 0, 1);
  const dayOfYear =
    Math.floor(
      (Date.UTC(
        year,
        date.getUTCMonth(),
        date.getUTCDate(),
      ) -
        yearStart) /
        86_400_000,
    ) + 1;
  const utcHours =
    date.getUTCHours() +
    date.getUTCMinutes() / 60 +
    date.getUTCSeconds() / 3600 +
    date.getUTCMilliseconds() / 3_600_000;
  const gamma =
    ((Math.PI * 2) / daysInYear) *
    (dayOfYear - 1 + (utcHours - 12) / 24);
  const equationOfTimeMinutes =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma));
  const declination =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);
  const utcMinutes = utcHours * 60;
  const rawLongitude =
    (720 - utcMinutes - equationOfTimeMinutes) / 4;
  const longitude =
    ((rawLongitude + 540) % 360) - 180;
  return {
    latitude: THREE.MathUtils.radToDeg(declination),
    longitude,
    equationOfTimeMinutes,
    utcLabel: `${String(date.getUTCHours()).padStart(2, "0")}:${String(
      date.getUTCMinutes(),
    ).padStart(2, "0")} UTC`,
  };
}

const earthPlaces = [
  { name: "Reykjavík", lat: 64.1466, lng: -21.9426 },
  { name: "Cairo", lat: 30.0444, lng: 31.2357 },
  { name: "Tokyo", lat: 35.6762, lng: 139.6503 },
  { name: "Sydney", lat: -33.8688, lng: 151.2093 },
  { name: "San Francisco", lat: 37.7749, lng: -122.4194 },
];

function formatCoord(value: number, positive: string, negative: string) {
  return `${Math.abs(value).toFixed(4)}° ${value >= 0 ? positive : negative}`;
}

function fallbackTile(worldMode: WorldMode, lat: number, lng: number): TileDatum {
  const cell = latLngToCell(lat, lng, H3_RESOLUTION);
  const [cellLat, cellLng] = cellToLatLng(cell);
  return worldMode === "azeroth"
    ? createAzerothTileDatum(cell, cellLat, cellLng)
    : createTileDatum(cell, cellLat, cellLng);
}

function tileTitle(tile: TileDatum, worldMode: WorldMode) {
  if (tile.feature?.kind === "city") {
    return `${tile.feature.name} · ${worldMode === "azeroth" ? "Settlement" : "Major city"}`;
  }
  if (tile.feature?.kind === "river") {
    return `${tile.feature.name} · River corridor`;
  }
  return terrainLabels[tile.terrain];
}

export default function HexEarth() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const tileLookupRef = useRef(new Map<string, TileDatum>());
  /**
   * The planet has exactly two degrees of freedom, and neither can roll it.
   *
   * `globeSpin` turns the planet about its own polar axis (+Y, longitude) and
   * `cameraPitch` raises the camera above or below the equator (latitude). The
   * camera always uses world +Y as its up vector, so north stays up no matter
   * what. The previous model slerped `globe.quaternion` to a shortest-arc
   * rotation from `setFromUnitVectors`, which injects roll on every focus, and
   * then spun the result about world +Y — an axis the globe no longer aligned
   * with. That is what tumbled the map and let the poles wander.
   */
  const globeSpinRef = useRef(0);
  const cameraPitchRef = useRef(DEFAULT_PITCH);
  const spinVelocityRef = useRef(BASE_AUTO_ROTATION);
  const pitchVelocityRef = useRef(0);
  const focusSpinRef = useRef<number | null>(null);
  const focusPitchRef = useRef<number | null>(null);
  const targetCameraZ = useRef(DEFAULT_DISTANCE);
  const cameraTargetRef = useRef(new THREE.Vector3());
  const focusTargetRef = useRef<THREE.Vector3 | null>(null);
  const cameraYawRef = useRef(0);
  const autoRotateRef = useRef(true);
  const autoResumeAtRef = useRef(0);
  const resetViewRef = useRef<(() => void) | null>(null);
  const focusMoonRef = useRef<(() => void) | null>(null);
  const solarStatusRef = useRef<HTMLSpanElement | null>(null);
  const [worldMode, setWorldMode] = useState<WorldMode>("earth");
  const [ready, setReady] = useState(false);
  const [hover, setHover] = useState<HoverData | null>(null);
  const [selected, setSelected] = useState<TileDatum | null>(null);
  const [latInput, setLatInput] = useState("");
  const [lngInput, setLngInput] = useState("");
  const [autoRotate, setAutoRotate] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  /**
   * The selection card is passive HUD: it should report what you just did, then
   * get out of the way. It wakes on any interaction and stands down once the
   * planet is spinning on its own again. It also carries the coordinate search,
   * so a reveal strip keeps it reachable while it is dormant.
   */
  const [panelAwake, setPanelAwake] = useState(false);

  const pauseAutoRotation = () => {
    autoRotateRef.current = false;
    autoResumeAtRef.current = performance.now() + AUTO_RESUME_MS;
    spinVelocityRef.current = 0;
    pitchVelocityRef.current = 0;
    setAutoRotate(false);
  };

  const resumeAutoRotation = () => {
    autoRotateRef.current = true;
    autoResumeAtRef.current = 0;
    spinVelocityRef.current = BASE_AUTO_ROTATION;
    setAutoRotate(true);
    setPanelAwake(false);
  };

  /**
   * Aims a coordinate at the viewer.
   *
   * The camera sits at spin-independent yaw 0, so a point is centred when the
   * planet's spin cancels its longitude and the camera's pitch matches its
   * latitude. Both are scalars, so focusing can never introduce roll.
   */
  const focusOn = (lat: number, lng: number) => {
    focusPitchRef.current = THREE.MathUtils.clamp(
      THREE.MathUtils.degToRad(lat),
      -MAX_PITCH,
      MAX_PITCH,
    );
    focusSpinRef.current = -THREE.MathUtils.degToRad(lng);
  };

  const locate = (lat: number, lng: number) => {
    const safeLat = THREE.MathUtils.clamp(lat, -90, 90);
    const safeLng = ((((lng + 180) % 360) + 360) % 360) - 180;
    const cell = latLngToCell(safeLat, safeLng, H3_RESOLUTION);
    const tile =
      tileLookupRef.current.get(cell) ?? fallbackTile(worldMode, safeLat, safeLng);
    setSelected(tile);
    setLatInput(safeLat.toFixed(4));
    setLngInput(safeLng.toFixed(4));
    focusOn(safeLat, safeLng);
    targetCameraZ.current = 28;
    pauseAutoRotation();
    setPanelAwake(true);
    setInspectorOpen(true);
  };

  /** Returns the planet upright, at the default framing, still spinning. */
  const resetView = () => {
    focusTargetRef.current = null;
    cameraTargetRef.current.set(0, 0, 0);
    cameraYawRef.current = 0;
    focusSpinRef.current =
      worldMode === "azeroth" ? AZEROTH_OVERVIEW_SPIN : null;
    focusPitchRef.current = DEFAULT_PITCH;
    pitchVelocityRef.current = 0;
    targetCameraZ.current =
      worldMode === "azeroth" ? AZEROTH_OVERVIEW_DISTANCE : DEFAULT_DISTANCE;
    resumeAutoRotation();
  };

  // Keeps the keyboard handler inside the mount-once effect pointed at the
  // current closure without making the whole scene depend on it.
  useEffect(() => {
    resetViewRef.current = resetView;
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    setReady(false);

    const scene = new THREE.Scene();
    const origin = new THREE.Vector3();
    scene.fog = new THREE.FogExp2(0x020609, 0.026);
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 220);
    camera.position.set(0, 0.12, DEFAULT_DISTANCE);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.65));
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;

    const globe = new THREE.Group();
    globe.name = `${worldMode}-hex-runtime-root`;
    scene.add(globe);

    const searchParams = new URLSearchParams(window.location.search);
    const buildStartedAt = performance.now();
    const activeBuild =
      worldMode === "azeroth"
        ? buildAzerothWorld()
        : buildSurveyedWorld({
            wildlifeDemo: searchParams.get("wildlife") === "demo",
            trafficDemo: searchParams.get("traffic") === "demo",
          });
    globe.add(activeBuild.root);
    tileLookupRef.current = activeBuild.lookup;
    canvas.dataset.worldPreset = worldMode;
    canvas.dataset.runtimeBudget = JSON.stringify({
      preset: worldMode,
      ...activeBuild.budget,
      devicePixelRatioCap: 1.65,
      targetFps: 45,
    });
    canvas.dataset.startupBuildMs = (
      performance.now() - buildStartedAt
    ).toFixed(1);

    // Design-review hook, opt-in via ?capture=1. Lets the still-capture tooling
    // in design/ drive the same scene the browser is showing.
    if (searchParams.has("capture")) {
      (window as unknown as Record<string, unknown>).__earthHex = {
        scene,
        camera,
        renderer,
        globe,
        // Lets the still-capture tooling pin an animation time, so a volcano
        // can be photographed mid-eruption rather than whenever it happens.
        step: (elapsed: number) => activeBuild.update?.(elapsed, 1 / 60),
      };
    }

    // Sits in world space, not on the globe: the halo is lit by a fixed sun and
    // must not spin with the terrain.
    const atmosphere = createAtmosphere();
    scene.add(atmosphere.group);

    const moon = createMoon();
    scene.add(moon.group);
    const moonCenter = moon.group.position.clone();
    const moonPickSphere = new THREE.Sphere(moonCenter, 1.55);
    const milkyWay = createMilkyWayBackdrop();
    scene.add(milkyWay.mesh);

    const starsGeometry = new THREE.BufferGeometry();
    const starPositions: number[] = [];
    for (let i = 0; i < 2400; i += 1) {
      const r = 62 + ((i * 16807) % 1000) / 1000 * 70;
      const theta = ((i * 48271) % 1000) / 1000 * Math.PI * 2;
      const phi = Math.acos(2 * (((i * 69621) % 1000) / 1000) - 1);
      starPositions.push(
        r * Math.sin(phi) * Math.cos(theta),
        r * Math.cos(phi),
        r * Math.sin(phi) * Math.sin(theta),
      );
    }
    starsGeometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(starPositions, 3),
    );
    const stars = new THREE.Points(
      starsGeometry,
      new THREE.PointsMaterial({
        color: 0xb9d9dc,
        size: 0.035,
        transparent: true,
        opacity: 0.6,
      }),
    );
    scene.add(stars);

    const reviewLighting = searchParams.get("review") ?? "reference";
    const cycleMode = searchParams.get("cycle") ?? "live";
    const trafficReview = searchParams.get("traffic") === "demo";
    const trafficReviewNames = [
      "ship-South Atlantic packet",
      "plane-Imperial West African air route",
    ];
    const trafficReviewPoint = new THREE.Vector3();
    const earthSunDirection = new THREE.Vector3();
    const worldSunDirection = new THREE.Vector3();
    const polarAxis = new THREE.Vector3(0, 1, 0);
    let subsolarPoint = subsolarPointAt(new Date());
    let nextSolarUpdateAt = 0;
    const refreshSubsolarPoint = (timestamp: number) => {
      if (timestamp < nextSolarUpdateAt) return;
      const now = new Date();
      subsolarPoint = subsolarPointAt(now);
      earthSunDirection
        .copy(
          vectorAt(
            subsolarPoint.latitude,
            subsolarPoint.longitude,
          ),
        )
        .normalize();
      if (solarStatusRef.current) {
        const latitude = `${Math.abs(subsolarPoint.latitude).toFixed(1)}°${
          subsolarPoint.latitude >= 0 ? "N" : "S"
        }`;
        const longitude = `${Math.abs(subsolarPoint.longitude).toFixed(1)}°${
          subsolarPoint.longitude >= 0 ? "E" : "W"
        }`;
        solarStatusRef.current.textContent =
          worldMode === "azeroth"
            ? `AZEROTH SUN ARC · ${subsolarPoint.utcLabel}`
            : `SUN ${latitude} · ${longitude} · ${subsolarPoint.utcLabel}`;
      }
      nextSolarUpdateAt = timestamp + 1_000;
    };
    refreshSubsolarPoint(Date.now());
    const hemisphere = new THREE.HemisphereLight(
      reviewLighting === "neutral" ? 0xdde7e6 : 0x6b8499,
      reviewLighting === "neutral" ? 0x22272a : 0x172330,
      reviewLighting === "neutral" ? 1.5 : 0.65,
    );
    scene.add(hemisphere);
    const keyLight = new THREE.DirectionalLight(
      reviewLighting === "neutral" ? 0xfffbef : 0xffd29a,
      reviewLighting === "grazing"
        ? 3.2
        : reviewLighting === "neutral"
          ? 2.6
          : 4.6,
    );
    keyLight.position.set(
      reviewLighting === "neutral" ? -8 : -10.5,
      reviewLighting === "grazing" ? 0.5 : 3.5,
      reviewLighting === "neutral" ? 9 : 7.5,
    );
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(
      reviewLighting === "neutral" ? 0x879aa0 : 0x18385d,
      reviewLighting === "neutral"
        ? 1.1
        : reviewLighting === "grazing"
          ? 0.09
          : 0.12,
    );
    fillLight.position.copy(keyLight.position).multiplyScalar(-1);
    scene.add(fillLight);
    const rimLight = new THREE.DirectionalLight(
      reviewLighting === "neutral" ? 0xaec9cf : 0x45e7f0,
      reviewLighting === "neutral" ? 1.1 : 0.12,
    );
    rimLight.position.set(6, -1, -6);
    scene.add(rimLight);
    const nightAmbient = new THREE.AmbientLight(
      reviewLighting === "neutral" ? 0x334047 : 0x6c7f91,
      reviewLighting === "neutral" ? 0.18 : 0.65,
    );
    scene.add(nightAmbient);

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let dragging = false;
    let moved = false;
    let previousX = 0;
    let previousY = 0;
    let previousMoveTime = performance.now();
    let animationFrame = 0;

    const suspendOrbit = () => {
      autoRotateRef.current = false;
      autoResumeAtRef.current = performance.now() + AUTO_RESUME_MS;
      setAutoRotate(false);
    };

    const startOrbit = () => {
      autoRotateRef.current = true;
      autoResumeAtRef.current = 0;
      spinVelocityRef.current = Math.max(
        spinVelocityRef.current,
        BASE_AUTO_ROTATION,
      );
      setAutoRotate(true);
      setPanelAwake(false);
    };

    const resize = () => {
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };

    const hitTest = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      return activeBuild.pick(raycaster);
    };

    const hitsMoon = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      return raycaster.ray.intersectsSphere(moonPickSphere);
    };

    focusMoonRef.current = () => {
      focusTargetRef.current = moonCenter.clone();
      cameraTargetRef.current.copy(moonCenter);
      cameraPitchRef.current = 0.04;
      cameraYawRef.current = 0;
      targetCameraZ.current = 4.8;
      focusSpinRef.current = null;
      focusPitchRef.current = null;
      suspendOrbit();
    };

    const onPointerDown = (event: PointerEvent) => {
      dragging = true;
      moved = false;
      previousX = event.clientX;
      previousY = event.clientY;
      previousMoveTime = performance.now();
      spinVelocityRef.current = 0;
      pitchVelocityRef.current = 0;
      focusSpinRef.current = null;
      focusPitchRef.current = null;
      suspendOrbit();
      canvas.setPointerCapture(event.pointerId);
    };

    const onPointerMove = (event: PointerEvent) => {
      if (dragging) {
        const dx = event.clientX - previousX;
        const dy = event.clientY - previousY;
        const now = performance.now();
        const moveDeltaSeconds = THREE.MathUtils.clamp(
          (now - previousMoveTime) / 1000,
          0.008,
          0.08,
        );
        if (Math.abs(dx) + Math.abs(dy) > 1) moved = true;
        // Horizontal drag turns the planet on its own axis; vertical drag
        // raises the camera. Neither can tilt the spin axis, so the map cannot
        // end up sideways however far you drag.
        cameraYawRef.current += dx * 0.0045;
        cameraPitchRef.current = THREE.MathUtils.clamp(
          cameraPitchRef.current + dy * 0.0035,
          -MAX_PITCH,
          MAX_PITCH,
        );
        focusSpinRef.current = null;
        focusPitchRef.current = null;
        spinVelocityRef.current = THREE.MathUtils.clamp(
          (dx * 0.0045) / moveDeltaSeconds,
          -1.8,
          1.8,
        );
        pitchVelocityRef.current = THREE.MathUtils.clamp(
          (dy * 0.0035) / moveDeltaSeconds,
          -1.2,
          1.2,
        );
        autoResumeAtRef.current = now + AUTO_RESUME_MS;
        previousX = event.clientX;
        previousY = event.clientY;
        previousMoveTime = now;
        setHover(null);
        return;
      }
      const tile = hitTest(event);
      setHover(tile ? { ...tile, x: event.clientX, y: event.clientY } : null);
    };

    const onPointerUp = (event: PointerEvent) => {
      if (!moved) {
        const tile = hitTest(event);
        if (tile) {
          setHover(null);
          setSelected(tile);
          const focus = tileCoordinates(tile);
          setLatInput(focus.lat.toFixed(4));
          setLngInput(focus.lng.toFixed(4));
          focusOn(focus.lat, focus.lng);
          targetCameraZ.current = 27;
          suspendOrbit();
          setPanelAwake(true);
          setInspectorOpen(true);
        } else if (hitsMoon(event)) {
          focusTargetRef.current = moonCenter.clone();
          cameraTargetRef.current.copy(moonCenter);
          cameraPitchRef.current = 0.04;
          cameraYawRef.current = 0;
          targetCameraZ.current = 4.8;
          focusSpinRef.current = null;
          focusPitchRef.current = null;
          suspendOrbit();
        }
      } else {
        const flingSpeed = Math.hypot(
          spinVelocityRef.current,
          pitchVelocityRef.current,
        );
        if (flingSpeed > 0.28) {
          startOrbit();
        } else {
          spinVelocityRef.current = 0;
          pitchVelocityRef.current = 0;
          suspendOrbit();
        }
      }
      dragging = false;
      if (canvas.hasPointerCapture(event.pointerId)) {
        canvas.releasePointerCapture(event.pointerId);
      }
    };

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const wheelScale = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 0.7 : 0.025;
      targetCameraZ.current = THREE.MathUtils.clamp(
        targetCameraZ.current + event.deltaY * wheelScale,
        2.6,
        MOON_DISTANCE + 15,
      );
      suspendOrbit();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      const amount = 0.075;
      if (event.key === "r" || event.key === "R") {
        resetViewRef.current?.();
        return;
      }
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        globeSpinRef.current += amount * (event.key === "ArrowLeft" ? -1 : 1);
      } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        cameraPitchRef.current = THREE.MathUtils.clamp(
          cameraPitchRef.current + amount * (event.key === "ArrowUp" ? 1 : -1),
          -MAX_PITCH,
          MAX_PITCH,
        );
      } else {
        return;
      }
      spinVelocityRef.current = 0;
      pitchVelocityRef.current = 0;
      focusSpinRef.current = null;
      focusPitchRef.current = null;
      suspendOrbit();
    };

    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointerleave", () => setHover(null));
    canvas.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", resize);
    const canvasResizeObserver = new ResizeObserver(resize);
    canvasResizeObserver.observe(canvas);
    resize();

    const clock = new THREE.Clock();
    const animate = () => {
      const dt = Math.min(clock.getDelta(), 0.05);
      const now = performance.now();
      if (
        !autoRotateRef.current &&
        !dragging &&
        autoResumeAtRef.current > 0 &&
        now >= autoResumeAtRef.current
      ) {
        spinVelocityRef.current = BASE_AUTO_ROTATION;
        startOrbit();
      }

      const focusing =
        focusSpinRef.current !== null || focusPitchRef.current !== null;

      // Auto-rotation only ever adds eastward spin. It can never tilt the axis.
      if (autoRotateRef.current && !dragging && !focusing) {
        globeSpinRef.current += Math.max(0, spinVelocityRef.current) * dt;
        spinVelocityRef.current = THREE.MathUtils.damp(
          Math.max(0, spinVelocityRef.current),
          BASE_AUTO_ROTATION,
          1.45,
          dt,
        );
      }

      if (!dragging && !focusing) {
        globeSpinRef.current += spinVelocityRef.current * dt;
        cameraPitchRef.current = THREE.MathUtils.clamp(
          cameraPitchRef.current + pitchVelocityRef.current * dt,
          -MAX_PITCH,
          MAX_PITCH,
        );
        spinVelocityRef.current = THREE.MathUtils.damp(
          spinVelocityRef.current,
          autoRotateRef.current ? BASE_AUTO_ROTATION : 0,
          3.2,
          dt,
        );
        pitchVelocityRef.current = THREE.MathUtils.damp(
          pitchVelocityRef.current,
          0,
          3.2,
          dt,
        );
      }

      // Focus eases the two scalars toward their targets. Taking the shortest
      // way around the circle stops the planet unwinding the long way.
      if (focusSpinRef.current !== null) {
        const delta = shortestAngle(globeSpinRef.current, focusSpinRef.current);
        globeSpinRef.current += delta * (1 - Math.pow(0.015, dt));
        if (Math.abs(delta) < 0.002) {
          globeSpinRef.current = focusSpinRef.current;
          focusSpinRef.current = null;
        }
      }
      if (focusPitchRef.current !== null) {
        const delta = focusPitchRef.current - cameraPitchRef.current;
        cameraPitchRef.current += delta * (1 - Math.pow(0.015, dt));
        if (Math.abs(delta) < 0.002) {
          cameraPitchRef.current = focusPitchRef.current;
          focusPitchRef.current = null;
        }
      }

      globe.rotation.set(0, globeSpinRef.current, 0);

      const cameraDistance = THREE.MathUtils.damp(
        camera.position.length(),
        targetCameraZ.current,
        5,
        dt,
      );
      const cosPitch = Math.cos(cameraPitchRef.current);
      const cosYaw = Math.cos(cameraYawRef.current);
      const sinYaw = Math.sin(cameraYawRef.current);
      const focusTarget = focusTargetRef.current;
      const cameraTarget = cameraTargetRef.current;
      if (focusTarget) {
        cameraTarget.lerp(focusTarget, 1 - Math.pow(0.02, dt));
      } else {
        cameraTarget.lerp(origin, 1 - Math.pow(0.02, dt));
      }
      camera.position.set(
        cameraTarget.x + sinYaw * cosPitch * cameraDistance,
        cameraTarget.y + Math.sin(cameraPitchRef.current) * cameraDistance,
        cameraTarget.z + cosYaw * cosPitch * cameraDistance,
      );
      camera.up.set(0, 1, 0);
      camera.lookAt(cameraTarget);
      activeBuild.update?.(clock.elapsedTime, dt);
      moon.update(clock.elapsedTime);
      milkyWay.update(clock.elapsedTime);
      stars.rotation.y += dt * 0.0015;

      if (reviewLighting !== "neutral" && reviewLighting !== "grazing") {
        if (cycleMode === "live") {
          refreshSubsolarPoint(Date.now());
          worldSunDirection
            .copy(earthSunDirection)
            .applyAxisAngle(polarAxis, globeSpinRef.current);
          keyLight.position
            .copy(worldSunDirection)
            .multiplyScalar(12);
        } else if (cycleMode === "day") keyLight.position.set(0, 3.8, 12);
        else if (cycleMode === "night") keyLight.position.set(0, 3.8, -12);
        else if (cycleMode === "terminator") keyLight.position.set(-12, 3.8, 0);
        fillLight.position.copy(keyLight.position).multiplyScalar(-1);
      }
      atmosphere.setSunDirection(keyLight.position);
      const utcDayFraction =
        ((Date.now() % 86_400_000) + 86_400_000) % 86_400_000;
      canvas.dataset.dayNightPhase = (
        (utcDayFraction / 86_400_000) *
        Math.PI *
        2
      ).toFixed(3);
      canvas.dataset.subsolarLatitude =
        subsolarPoint.latitude.toFixed(4);
      canvas.dataset.subsolarLongitude =
        subsolarPoint.longitude.toFixed(4);
      canvas.dataset.solarUtc = subsolarPoint.utcLabel;
      canvas.dataset.sunPosition = keyLight.position
        .toArray()
        .map((value) => value.toFixed(2))
        .join(",");
      canvas.dataset.rotationDirection = "eastward";
      canvas.dataset.globeSpin = globeSpinRef.current.toFixed(3);
      canvas.dataset.cameraPitch = cameraPitchRef.current.toFixed(3);
      canvas.dataset.cameraRoll = "0.000";
      canvas.dataset.orbitMode = dragging
        ? "dragging"
        : autoRotateRef.current
          ? "auto"
          : "paused";
      renderer.render(scene, camera);
      if (trafficReview) {
        canvas.dataset.trafficReview = JSON.stringify(
          trafficReviewNames.map((name) => {
            const object = scene.getObjectByName(name);
            if (!object) return { name, missing: true };
            object.getWorldPosition(trafficReviewPoint);
            trafficReviewPoint.project(camera);
            return {
              name,
              x: Number(trafficReviewPoint.x.toFixed(3)),
              y: Number(trafficReviewPoint.y.toFixed(3)),
              z: Number(trafficReviewPoint.z.toFixed(3)),
            };
          }),
        );
      }
      animationFrame = requestAnimationFrame(animate);
    };
    animate();
    setReady(true);

    return () => {
      cancelAnimationFrame(animationFrame);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", resize);
      canvasResizeObserver.disconnect();
      renderer.dispose();
      activeBuild.dispose();
      starsGeometry.dispose();
      (stars.material as THREE.Material).dispose();
      atmosphere.dispose();
      moon.dispose();
      milkyWay.dispose();
      focusMoonRef.current = null;
    };
  }, [worldMode]);

  const submitCoordinates = (event: FormEvent) => {
    event.preventDefault();
    const lat = Number.parseFloat(latInput);
    const lng = Number.parseFloat(lngInput);
    if (Number.isFinite(lat) && Number.isFinite(lng)) locate(lat, lng);
  };

  const toggleRotation = () => {
    focusSpinRef.current = null;
    focusPitchRef.current = null;
    if (autoRotateRef.current) pauseAutoRotation();
    else resumeAutoRotation();
  };

  const selectedCoordinates = selected ? tileCoordinates(selected) : null;
  const places = worldMode === "azeroth" ? azerothPlaces : earthPlaces;
  const legendTerrains: TerrainKind[] =
    worldMode === "azeroth"
      ? [
          "deep ocean",
          "shallow sea",
          "river",
          "grassland",
          "pine forest",
          "broadleaf forest",
          "dune desert",
          "rock desert",
          "mountain",
          "snow mountain",
          "ice",
          "city",
        ]
      : [
          "deep ocean",
          "shallow sea",
          "river",
          "grassland",
          "pine forest",
          "broadleaf forest",
          "dune desert",
          "cactus desert",
          "mountain",
          "snow mountain",
          "ice",
          "city",
        ];

  const switchWorld = (next: WorldMode) => {
    if (next === worldMode) return;
    setReady(false);
    setHover(null);
    setSelected(null);
    setInspectorOpen(false);
    setPanelAwake(false);
    setLatInput("");
    setLngInput("");
    globeSpinRef.current =
      next === "azeroth" ? AZEROTH_OVERVIEW_SPIN : 0;
    cameraPitchRef.current = DEFAULT_PITCH;
    targetCameraZ.current =
      next === "azeroth" ? AZEROTH_OVERVIEW_DISTANCE : DEFAULT_DISTANCE;
    setWorldMode(next);
  };

  const zoom = (delta: number) => {
    targetCameraZ.current = THREE.MathUtils.clamp(
      targetCameraZ.current + delta,
      2.6,
      MOON_DISTANCE + 15,
    );
    pauseAutoRotation();
  };

  return (
    <main className={`earth-shell world-${worldMode}`}>
      <canvas
        ref={canvasRef}
        className="globe-canvas"
        aria-label={`Interactive rounded H3 tile globe of ${worldMode === "azeroth" ? "Azeroth" : "Earth"}. Drag to rotate, scroll to zoom, click any sector, and use arrow keys to navigate.`}
      />

      <div className={`loading-screen ${ready ? "done" : ""}`}>
        <div className="loader">
          Building {TILE_COUNT.toLocaleString()} rounded sectors
          <div className="loader-bar" />
        </div>
      </div>

      <header className="brand">
        <div className="brand-mark">{worldMode === "azeroth" ? "A" : "E"}</div>
        <div>
          <strong>{worldMode === "azeroth" ? "Azeroth / Hex" : "Earth / Hex"}</strong>
          <span>{worldMode === "azeroth" ? "Fantasy world atlas" : "Planetary field atlas"} · H3 resolution {H3_RESOLUTION}</span>
        </div>
      </header>

      <nav className="world-switch" aria-label="Select globe map">
        <button
          className={worldMode === "earth" ? "active" : ""}
          aria-pressed={worldMode === "earth"}
          onClick={() => switchWorld("earth")}
        >
          Earth
        </button>
        <button
          className={worldMode === "azeroth" ? "active" : ""}
          aria-pressed={worldMode === "azeroth"}
          onClick={() => switchWorld("azeroth")}
        >
          Azeroth
        </button>
      </nav>

      <div className="mission-strip">
        <span className="live-dot" />
        <span>{TILE_COUNT.toLocaleString()} indexed sectors</span>
        <span>{worldMode === "azeroth" ? "Atlas coordinates" : "WGS84 coordinates"}</span>
        <span ref={solarStatusRef}>{worldMode === "azeroth" ? "Azeroth solar cycle" : "Live UTC solar position"}</span>
      </div>

      <aside className="hud-panel legend-panel" aria-label="Terrain legend">
        <p className="legend-title">SURFACE LAYERS</p>
        {legendTerrains.map((terrain) => (
          <div className="legend-item" key={terrain}>
            <i
              className="swatch"
              style={{
                background: `#${terrainColors[terrain].toString(16).padStart(6, "0")}`,
              }}
            />
            {worldMode === "azeroth" && terrain === "city"
              ? "Named settlement"
              : terrainLabels[terrain]}
          </div>
        ))}
      </aside>

      {selected && !panelAwake && (
        <button
          className="panel-recall"
          onClick={() => setPanelAwake(true)}
          aria-label={`Show selected sector: ${tileTitle(selected, worldMode)}`}
        >
          <span className="panel-recall-mark" />
          {tileTitle(selected, worldMode)}
        </button>
      )}

      {selected && selectedCoordinates && (
        <section
          className={`hud-panel coordinate-panel ${panelAwake ? "" : "dormant"}`}
          aria-hidden={!panelAwake}
        >
          <p className="panel-kicker">
            Selected sector · {tileTitle(selected, worldMode)} · click to inspect
          </p>
          <h1 className="coordinate-value">
            {formatCoord(selectedCoordinates.lat, "N", "S")}
            <br />
            <span>{formatCoord(selectedCoordinates.lng, "E", "W")}</span>
          </h1>
          {selectedCoordinates.exact && (
            <p className="coordinate-note">
              {selected.feature?.kind === "city"
                ? selected.feature.name
                : "Landmark"}
              {" · sector centre "}
              {selected.lat.toFixed(4)}°, {selected.lng.toFixed(4)}°
            </p>
          )}
          <form className="coordinate-form" onSubmit={submitCoordinates}>
            <label>
              <span>LATITUDE</span>
              <input
                aria-label="Latitude"
                inputMode="decimal"
                value={latInput}
                onChange={(event) => setLatInput(event.target.value)}
              />
            </label>
            <label>
              <span>LONGITUDE</span>
              <input
                aria-label="Longitude"
                inputMode="decimal"
                value={lngInput}
                onChange={(event) => setLngInput(event.target.value)}
              />
            </label>
            <button className="locate-button" aria-label="Locate coordinates">
              ⌖
            </button>
          </form>
          <div className="location-row" aria-label="Preset locations">
            {places.map((place) => (
              <button
                key={place.name}
                onClick={() => locate(place.lat, place.lng)}
              >
                {place.name}
              </button>
            ))}
          </div>
        </section>
      )}

      <div className="controls" aria-label="Globe controls">
        <button onClick={() => zoom(-0.75)} aria-label="Zoom in">＋</button>
        <button onClick={() => zoom(0.75)} aria-label="Zoom out">−</button>
        <button onClick={() => focusMoonRef.current?.()} aria-label="Focus Moon">MOON</button>
        <button onClick={toggleRotation} aria-pressed={autoRotate}>
          {autoRotate ? "PAUSE" : "RESUME"}
        </button>
        <button onClick={resetView} aria-label="Reset view" title="Reset view (R)">
          RESET
        </button>
      </div>

      {hover && (
        <div className="tile-tooltip" style={{ left: hover.x, top: hover.y }}>
          <strong>{tileTitle(hover, worldMode)}</strong>
          <span>{hover.lat.toFixed(4)}°, {hover.lng.toFixed(4)}°</span>
        </div>
      )}

      <span className="corner-label">
        DRAG TO TURN · UP/DOWN TO TILT · R TO RESET · IDLE AUTO-RESUME 30S
      </span>

      {inspectorOpen && selected && (
        <TileInspector
          tile={selected}
          worldMode={worldMode}
          onClose={() => {
            setInspectorOpen(false);
            targetCameraZ.current = DEFAULT_DISTANCE;
          }}
        />
      )}
    </main>
  );
}
