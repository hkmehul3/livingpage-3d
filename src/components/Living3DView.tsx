import React, { useEffect, useMemo, useRef, useState } from 'react';
import { LayoutChangeEvent, PanResponder, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { GLView, ExpoWebGLRenderingContext } from 'expo-gl';
import { Renderer, TextureLoader } from 'expo-three';
import { Gyroscope } from 'expo-sensors';
import * as THREE from 'three';
import { ArVisualMode, BlueprintShape, GeneratedPart, ProjectedLabel, ScannedPage3D, SpatialMode } from '../types';

interface Living3DViewProps {
  page: ScannedPage3D;
  visualMode: ArVisualMode;
  spatialMode: SpatialMode;
  selectedPartId: string | null;
  onTapPart: (partId: string) => void;
  exploded: boolean;
  autoSpin: boolean;
  showLabels: boolean;
  simSpeed: number;
  simIntensity: number;
  actionPulse: number;
  isSpeaking: boolean;
  moodColor: string;
  beatIndex: number;
}

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, Number.isFinite(v) ? v : 0));
}

function createGeometry(sh: BlueprintShape): THREE.BufferGeometry {
  switch (sh.type) {
    case 'box':
      return new THREE.BoxGeometry(1, 1, 1, 2, 2, 2);
    case 'cylinder':
      return new THREE.CylinderGeometry(0.5, 0.5, 1, 36);
    case 'cone':
      return new THREE.ConeGeometry(0.5, 1, 36);
    case 'torus':
      return new THREE.TorusGeometry(0.5, 0.15, 22, 56);
    case 'capsule':
      return new THREE.CapsuleGeometry(0.32, 0.55, 16, 28);
    case 'ring':
      return new THREE.RingGeometry(0.34, 0.54, 56);
    case 'octahedron':
      return new THREE.OctahedronGeometry(0.5, 0);
    case 'dodecahedron':
      return new THREE.DodecahedronGeometry(0.5, 0);
    case 'tube': {
      const rawPts = Array.isArray(sh.points) && sh.points.length >= 2
        ? sh.points
        : [
            [-0.4, 0, 0],
            [0, 0.45, 0.15],
            [0.4, 0.1, -0.1],
          ];
      const vecs = rawPts.map(
        (p) => new THREE.Vector3(clamp(p[0], -2.5, 2.5), clamp(p[1], -2.5, 2.5), clamp(p[2], -2.5, 2.5))
      );
      const curve = new THREE.CatmullRomCurve3(vecs);
      return new THREE.TubeGeometry(curve, 44, clamp(sh.radius ?? 0.085, 0.03, 0.32), 18, false);
    }
    case 'sphere':
    default:
      return new THREE.SphereGeometry(0.5, 36, 28);
  }
}

export const Living3DView: React.FC<Living3DViewProps> = ({
  page,
  visualMode,
  spatialMode,
  selectedPartId,
  onTapPart,
  exploded,
  autoSpin,
  showLabels,
  simSpeed,
  simIntensity,
  actionPulse,
  isSpeaking,
  moodColor,
  beatIndex,
}) => {
  const [labels, setLabels] = useState<ProjectedLabel[]>([]);
  const rafRef = useRef<number>(0);
  const viewSizeRef = useRef({ width: 390, height: 844 });

  // Multi-touch + Gyroscope VR look state
  const rotationRef = useRef({ x: 0.18, y: 0.35 });
  const gyroLookRef = useRef({ pitch: 0, yaw: 0 });
  const dragStartRef = useRef({ x: 0, y: 0 });
  const userScaleRef = useRef(1.0);
  const panOffsetRef = useRef({ x: 0, y: 0 });
  const pinchStartRef = useRef<{
    dist: number;
    scale: number;
    midX: number;
    midY: number;
    panX: number;
    panY: number;
  } | null>(null);

  const wobbleRef = useRef(0);
  const burstEnergyRef = useRef(0);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const modelRootRef = useRef<THREE.Group | null>(null);

  const targetMoodRef = useRef(new THREE.Color(page.accentColor || '#38bdf8'));
  const beatTurnRef = useRef(0);

  const stateRef = useRef({
    selectedPartId,
    exploded,
    autoSpin,
    spatialMode,
    showLabels,
    simSpeed,
    simIntensity,
    visualMode,
    isSpeaking,
    onTapPart,
  });
  stateRef.current = {
    selectedPartId,
    exploded,
    autoSpin,
    spatialMode,
    showLabels,
    simSpeed,
    simIntensity,
    visualMode,
    isSpeaking,
    onTapPart,
  };

  // Real-time Gyroscope head-tracking in VR / Stereo VR mode!
  useEffect(() => {
    if (spatialMode === 'ar') {
      gyroLookRef.current = { pitch: 0, yaw: 0 };
      return;
    }
    Gyroscope.setUpdateInterval(32);
    const sub = Gyroscope.addListener(({ x, y }) => {
      gyroLookRef.current.yaw = clamp(gyroLookRef.current.yaw + y * 0.025, -0.85, 0.85);
      gyroLookRef.current.pitch = clamp(gyroLookRef.current.pitch + x * 0.025, -0.45, 0.45);
    });
    return () => {
      sub.remove();
    };
  }, [spatialMode]);

  useEffect(() => {
    try {
      targetMoodRef.current.set(moodColor || page.accentColor || '#38bdf8');
    } catch {
      // ignore invalid hex
    }
  }, [moodColor, page.accentColor]);

  useEffect(() => {
    if (beatIndex > 0) {
      // Smoothly turn the 3D scene to reveal a fresh angle on each new voice beat!
      beatTurnRef.current += 0.9;
      wobbleRef.current = Math.max(wobbleRef.current, 0.45);
    }
  }, [beatIndex]);

  useEffect(() => {
    if (actionPulse > 0) {
      burstEnergyRef.current = 1.0;
      wobbleRef.current = 0.85;
    }
  }, [actionPulse]);

  const handleRayTap = (localX: number, localY: number) => {
    const cam = cameraRef.current;
    const root = modelRootRef.current;
    const { width, height } = viewSizeRef.current;
    if (!cam || !root || width <= 0 || height <= 0) return;

    const ndc = new THREE.Vector2((localX / width) * 2 - 1, -(localY / height) * 2 + 1);
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, cam);
    const hits = raycaster.intersectObjects(root.children, true);
    const partHit = hits.find((h) => h.object.userData?.partId);
    if (partHit) {
      wobbleRef.current = 0.7;
      stateRef.current.onTapPart(partHit.object.userData.partId as string);
    }
  };

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (evt) => {
          dragStartRef.current = { ...rotationRef.current };
          pinchStartRef.current = null;
          if (evt.nativeEvent.touches.length === 2) {
            const [t1, t2] = evt.nativeEvent.touches;
            pinchStartRef.current = {
              dist: Math.hypot(t1.pageX - t2.pageX, t1.pageY - t2.pageY),
              scale: userScaleRef.current,
              midX: (t1.pageX + t2.pageX) / 2,
              midY: (t1.pageY + t2.pageY) / 2,
              panX: panOffsetRef.current.x,
              panY: panOffsetRef.current.y,
            };
          }
        },
        onPanResponderMove: (evt, gs) => {
          const touches = evt.nativeEvent.touches;
          if (touches.length === 2) {
            const [t1, t2] = touches;
            const dist = Math.hypot(t1.pageX - t2.pageX, t1.pageY - t2.pageY);
            const midX = (t1.pageX + t2.pageX) / 2;
            const midY = (t1.pageY + t2.pageY) / 2;
            if (!pinchStartRef.current) {
              pinchStartRef.current = {
                dist,
                scale: userScaleRef.current,
                midX,
                midY,
                panX: panOffsetRef.current.x,
                panY: panOffsetRef.current.y,
              };
            } else if (pinchStartRef.current.dist > 10) {
              userScaleRef.current = clamp(
                pinchStartRef.current.scale * (dist / pinchStartRef.current.dist),
                0.5,
                2.2
              );
              panOffsetRef.current.x = clamp(
                pinchStartRef.current.panX + (midX - pinchStartRef.current.midX) * 0.006,
                -1.6,
                1.6
              );
              panOffsetRef.current.y = clamp(
                pinchStartRef.current.panY - (midY - pinchStartRef.current.midY) * 0.006,
                -0.8,
                1.4
              );
            }
          } else if (touches.length === 1) {
            rotationRef.current.y = dragStartRef.current.y + gs.dx * 0.011;
            rotationRef.current.x = clamp(dragStartRef.current.x + gs.dy * 0.008, -0.8, 1.1);
          }
        },
        onPanResponderRelease: (evt, gs) => {
          pinchStartRef.current = null;
          if (Math.hypot(gs.dx, gs.dy) < 8) {
            handleRayTap(evt.nativeEvent.locationX, evt.nativeEvent.locationY);
          }
        },
      }),
    []
  );

  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const handleLayout = (e: LayoutChangeEvent) => {
    viewSizeRef.current = {
      width: e.nativeEvent.layout.width,
      height: e.nativeEvent.layout.height,
    };
  };

  const handleContextCreate = async (gl: ExpoWebGLRenderingContext) => {
    // Silence noisy expo-gl warning for unsupported WebGL-only pixelStorei params
    const origPixelStorei = gl.pixelStorei.bind(gl);
    gl.pixelStorei = (pname: number, param: number | boolean) => {
      if (pname === gl.UNPACK_ALIGNMENT || pname === gl.PACK_ALIGNMENT) {
        origPixelStorei(pname, param);
      }
    };

    let bufW = gl.drawingBufferWidth;
    let bufH = gl.drawingBufferHeight;
    const renderer = new Renderer({ gl, alpha: true, antialias: true });
    // drawingBufferWidth/Height are already native physical Retina pixels -> keep pixelRatio = 1 for 1:1 sharpness!
    renderer.setPixelRatio(1);
    renderer.setSize(bufW, bufH, false);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    renderer.setClearColor(0x000000, 0);

    const scene = new THREE.Scene();
    const aspect = bufW / Math.max(1, bufH);
    // Auto-adapt FOV and camera distance to any phone/tablet aspect ratio (tall portrait vs landscape)
    const fov = aspect < 0.65 ? 46 : 42;
    const fitDistance = aspect < 0.75 ? clamp(3.35 / aspect, 4.4, 6.2) : 4.2;
    const camera = new THREE.PerspectiveCamera(fov, aspect, 0.1, 100);
    // Look slightly lower in world space so the 3D AR model floats comfortably UPWARD above the bottom caption & dock!
    camera.position.set(0, 1.55, fitDistance);
    camera.lookAt(0, 0.78, 0);
    cameraRef.current = camera;

    // Crisp 3-Point + Hemisphere Studio Lighting (bright, clean, zero muddy shadows!)
    const hemi = new THREE.HemisphereLight(0xf8fafc, 0x334155, 1.15);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfffaf0, 1.65);
    keyLight.position.set(4, 7, 5);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xbae6fd, 0.95);
    fillLight.position.set(-4.5, 3.5, 2.5);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xfde68a, 0.85);
    rimLight.position.set(0, 4, -5);
    scene.add(rimLight);

    const accentColor = new THREE.Color(page.accentColor || '#38bdf8');
    const underGlow = new THREE.PointLight(accentColor, 1.2, 6);
    underGlow.position.set(0, 0.35, 0);
    scene.add(underGlow);

    const pivot = new THREE.Group();
    scene.add(pivot);

    // =========================================================================
    // GENRE-THEMED 360° VR WORLDS (Visible in 'vr' & 'stereo' modes!)
    // =========================================================================
    const vrTheme =
      page.vrWorldTheme ||
      (page.voicePersona === 'poet'
        ? 'twilight_forest'
        : page.voicePersona === 'storyteller' || page.voicePersona === 'dramatic'
        ? 'candlelit_library'
        : page.voicePersona === 'playful'
        ? 'enchanted_meadow'
        : 'cosmos');

    const vrBgHex =
      vrTheme === 'twilight_forest'
        ? 0x070b1a
        : vrTheme === 'candlelit_library'
        ? 0x140c08
        : vrTheme === 'enchanted_meadow'
        ? 0x110c24
        : 0x040712;

    const vrWorld = new THREE.Group();
    scene.add(vrWorld);

    // 1. 360° Starfield / Ambient Sky Dome
    const starCount = 260;
    const starPositions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const r = 14 + Math.random() * 14;
      starPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPositions[i * 3 + 1] = Math.abs(r * Math.cos(phi)) - 1.5;
      starPositions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    const starMat = new THREE.PointsMaterial({
      color: vrTheme === 'candlelit_library' ? 0xfde68a : 0xe0f2fe,
      size: vrTheme === 'candlelit_library' ? 0.11 : 0.15,
      transparent: true,
      opacity: 0.88,
    });
    const starField = new THREE.Points(starGeo, starMat);
    vrWorld.add(starField);

    // 2. Horizon Ring & Volumetric Beam
    const horizonRing = new THREE.Mesh(
      new THREE.RingGeometry(4.2, 4.38, 72),
      new THREE.MeshBasicMaterial({
        color: accentColor,
        transparent: true,
        opacity: 0.34,
        side: THREE.DoubleSide,
      })
    );
    horizonRing.rotation.x = -Math.PI / 2;
    horizonRing.position.y = -0.32;
    vrWorld.add(horizonRing);

    const beamCone = new THREE.Mesh(
      new THREE.CylinderGeometry(1.55, 0.85, 3.6, 32, 1, true),
      new THREE.MeshBasicMaterial({
        color: accentColor,
        transparent: true,
        opacity: 0.08,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    beamCone.position.y = 1.65;
    vrWorld.add(beamCone);

    // 3. Theme-Specific 360° Architecture & Landmarks!
    if (vrTheme === 'twilight_forest') {
      // Pine silhouettes ringing the forest clearing + glowing full moon
      const treeMat = new THREE.MeshPhongMaterial({ color: 0x0f1f2e, shininess: 10 });
      for (let i = 0; i < 18; i++) {
        const a = (i / 18) * Math.PI * 2;
        const dist = 5.4 + (i % 3) * 1.1;
        const h = 2.8 + (i % 4) * 0.7;
        const tree = new THREE.Mesh(new THREE.ConeGeometry(0.68, h, 8), treeMat);
        tree.position.set(Math.cos(a) * dist, h * 0.5 - 0.5, Math.sin(a) * dist);
        vrWorld.add(tree);
      }
      const moon = new THREE.Mesh(
        new THREE.SphereGeometry(0.95, 24, 24),
        new THREE.MeshBasicMaterial({ color: 0xfef3c7 })
      );
      moon.position.set(-4.5, 5.2, -10.5);
      vrWorld.add(moon);
    } else if (vrTheme === 'candlelit_library') {
      // Warm arched library columns & bookshelves encircling the reader + floating candles
      const pillarMat = new THREE.MeshPhongMaterial({ color: 0x2c1a12, shininess: 22 });
      const goldTrim = new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.35 });
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        const dist = 5.8;
        const shelf = new THREE.Mesh(new THREE.BoxGeometry(1.5, 5.2, 0.45), pillarMat);
        shelf.position.set(Math.cos(a) * dist, 1.8, Math.sin(a) * dist);
        shelf.lookAt(0, 1.8, 0);
        vrWorld.add(shelf);
        const trim = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.06, 0.48), goldTrim);
        trim.position.set(Math.cos(a) * dist, 3.8, Math.sin(a) * dist);
        trim.lookAt(0, 3.8, 0);
        vrWorld.add(trim);
      }
      // Subtle warm wooden floor disc
      const floor = new THREE.Mesh(
        new THREE.CircleGeometry(7.2, 48),
        new THREE.MeshPhongMaterial({ color: 0x1c110c, shininess: 18 })
      );
      floor.rotation.x = -Math.PI / 2;
      floor.position.y = -0.36;
      vrWorld.add(floor);
    } else if (vrTheme === 'enchanted_meadow') {
      // Floating glowing crystal islands around the horizon
      const crystalMat = new THREE.MeshPhongMaterial({
        color: 0xa855f7,
        emissive: 0x6b21a8,
        emissiveIntensity: 0.45,
        shininess: 85,
      });
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const dist = 4.8 + (i % 3) * 1.2;
        const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.42 + (i % 2) * 0.2, 0), crystalMat);
        crystal.position.set(Math.cos(a) * dist, 0.6 + (i % 4) * 0.7, Math.sin(a) * dist);
        vrWorld.add(crystal);
      }
    } else {
      // Cosmos: glowing holodeck floor grid + distant ringed planet
      const floorGrid = new THREE.GridHelper(28, 36, accentColor.getHex(), 0x1e293b);
      floorGrid.position.y = -0.35;
      vrWorld.add(floorGrid);

      const planet = new THREE.Mesh(
        new THREE.SphereGeometry(1.1, 24, 24),
        new THREE.MeshPhongMaterial({ color: 0x38bdf8, emissive: 0x0c4a6e, emissiveIntensity: 0.4, shininess: 40 })
      );
      planet.position.set(5.2, 4.4, -11.0);
      const pRing = new THREE.Mesh(
        new THREE.RingGeometry(1.5, 2.2, 48),
        new THREE.MeshBasicMaterial({ color: 0xbae6fd, transparent: true, opacity: 0.45, side: THREE.DoubleSide })
      );
      pRing.position.copy(planet.position);
      pRing.rotation.set(1.1, 0.4, 0.2);
      vrWorld.add(planet, pRing);
    }

    // 4. Floating Depth Orbs / Fireflies / Candle Flames for rich 3D parallax
    const ambientOrbs: { mesh: THREE.Mesh; angle: number; radius: number; y: number; speed: number }[] = [];
    const orbGeo = new THREE.SphereGeometry(vrTheme === 'twilight_forest' ? 0.065 : 0.095, 12, 12);
    const orbMat = new THREE.MeshBasicMaterial({
      color: vrTheme === 'twilight_forest' || vrTheme === 'candlelit_library' ? 0xfbbf24 : accentColor,
      transparent: true,
      opacity: 0.68,
    });
    for (let i = 0; i < 20; i++) {
      const orb = new THREE.Mesh(orbGeo, orbMat);
      const a = (i / 20) * Math.PI * 2;
      const rad = 2.8 + (i % 4) * 1.25;
      const oy = 0.35 + (i % 5) * 0.68;
      orb.position.set(Math.cos(a) * rad, oy, Math.sin(a) * rad);
      vrWorld.add(orb);
      ambientOrbs.push({ mesh: orb, angle: a, radius: rad, y: oy, speed: 0.1 + (i % 3) * 0.06 });
    }

    const stereoCam = new THREE.StereoCamera();
    stereoCam.eyeSep = 0.064;

    // Sleek layered glowing AR pedestal rings + subtle contact shadow disc
    const pedestal = new THREE.Group();
    const shadowDisc = new THREE.Mesh(
      new THREE.CircleGeometry(1.05, 48),
      new THREE.MeshBasicMaterial({
        color: 0x000000,
        transparent: true,
        opacity: 0.28,
        side: THREE.DoubleSide,
      })
    );
    shadowDisc.rotation.x = -Math.PI / 2;
    shadowDisc.position.y = 0.01;

    const outerRing = new THREE.Mesh(
      new THREE.RingGeometry(1.06, 1.11, 64),
      new THREE.MeshBasicMaterial({
        color: accentColor,
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
      })
    );
    outerRing.rotation.x = -Math.PI / 2;
    outerRing.position.y = 0.02;

    const innerRing = new THREE.Mesh(
      new THREE.RingGeometry(0.76, 0.78, 64),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.25,
        side: THREE.DoubleSide,
      })
    );
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.position.y = 0.022;
    pedestal.add(shadowDisc, outerRing, innerRing);
    pivot.add(pedestal);

    // 1. GENERATED 3D MODEL GROUP (using crisp MeshPhongMaterial for vivid, glossy specular highlights!)
    const modelRoot = new THREE.Group();
    modelRootRef.current = modelRoot;
    const partsMap = new Map<string, THREE.Group>();
    const animatedParts: {
      group: THREE.Group;
      part: GeneratedPart;
      basePos: THREE.Vector3;
      explodeVec: THREE.Vector3;
      localCenter: THREE.Vector3;
    }[] = [];

    const hasShapes = page.parts.some((p) => Array.isArray(p.shapes) && p.shapes.length > 0);
    if (hasShapes) {
      page.parts.forEach((part, idx) => {
        const group = new THREE.Group();
        group.userData.partId = part.id;
        (part.shapes || []).forEach((sh) => {
          const geo = createGeometry(sh);
          const opacity = clamp(sh.opacity ?? 1, 0.2, 1);
          const baseColor = new THREE.Color(sh.color || page.accentColor || '#38bdf8');
          const mat = new THREE.MeshPhongMaterial({
            color: baseColor,
            specular: new THREE.Color(0xffffff),
            shininess: sh.roughness !== undefined ? clamp((1 - sh.roughness) * 110, 18, 120) : 72,
            emissive: sh.emissive ? new THREE.Color(sh.emissive) : baseColor.clone().multiplyScalar(0.08),
            emissiveIntensity: sh.emissive ? clamp(sh.emissiveIntensity ?? 0.85, 0, 2.2) : 0.35,
            transparent: opacity < 0.99,
            opacity,
            side: THREE.DoubleSide,
          });
          const mesh = new THREE.Mesh(geo, mat);
          mesh.userData.partId = part.id;
          if (sh.type !== 'tube') {
            const [px, py, pz] = sh.pos || [0, 1.2, 0];
            const [sx, sy, sz] = sh.scale || [0.5, 0.5, 0.5];
            const [rx, ry, rz] = sh.rot || [0, 0, 0];
            mesh.position.set(clamp(px, -3, 3), clamp(py, 0.05, 3.8), clamp(pz, -3, 3));
            mesh.scale.set(
              clamp(Math.abs(sx) || 0.4, 0.05, 3),
              clamp(Math.abs(sy) || 0.4, 0.05, 3),
              clamp(Math.abs(sz) || 0.4, 0.05, 3)
            );
            mesh.rotation.set(rx || 0, ry || 0, rz || 0);
          }
          group.add(mesh);
        });

        const partBox = new THREE.Box3().setFromObject(group);
        const localCenter = new THREE.Vector3(0, 1.2, 0);
        if (!partBox.isEmpty()) partBox.getCenter(localCenter);

        const ex = part.explodeOffset || [
          Math.cos(idx * 1.4) * 0.65,
          0.3 + (idx % 2) * 0.25,
          Math.sin(idx * 1.4) * 0.65,
        ];
        modelRoot.add(group);
        partsMap.set(part.id, group);
        animatedParts.push({
          group,
          part,
          basePos: group.position.clone(),
          explodeVec: new THREE.Vector3(
            clamp(ex[0], -1.5, 1.5),
            clamp(ex[1], -1, 1.5),
            clamp(ex[2], -1.5, 1.5)
          ),
          localCenter,
        });
      });

      const box = new THREE.Box3().setFromObject(modelRoot);
      if (!box.isEmpty()) {
        const size = new THREE.Vector3();
        box.getSize(size);
        const maxDim = Math.max(size.x, size.y, size.z, 0.5);
        modelRoot.scale.setScalar(clamp(2.15 / maxDim, 0.5, 1.7));
        const scaledBox = new THREE.Box3().setFromObject(modelRoot);
        const center = new THREE.Vector3();
        scaledBox.getCenter(center);
        modelRoot.position.x -= center.x;
        modelRoot.position.z -= center.z;
        modelRoot.position.y += 0.36 - scaledBox.min.y;
      }
    }
    pivot.add(modelRoot);

    // 2. 3D FLOATING POETRY / NOVEL BOOK (hardcover binding, stacked cream pages, gold ribbon & scanned page!)
    const artPopGroup = new THREE.Group();
    const isPoetBook = page.voicePersona === 'poet';
    const coverHex = isPoetBook ? 0x3b1d2a : 0x1e293b; // Deep burgundy leather for poetry, midnight navy for novels

    // Hardcover back board
    const hardCover = new THREE.Mesh(
      new THREE.BoxGeometry(1.92, 2.42, 0.08),
      new THREE.MeshPhongMaterial({
        color: coverHex,
        specular: 0xfde68a,
        shininess: 48,
      })
    );
    hardCover.position.z = -0.09;

    // Rounded leather spine on the left edge
    const spine = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.11, 2.42, 20),
      new THREE.MeshPhongMaterial({
        color: coverHex,
        specular: 0xfde68a,
        shininess: 55,
      })
    );
    spine.position.set(-0.95, 0, -0.02);

    // Warm stacked parchment page block
    const pageBlock = new THREE.Mesh(
      new THREE.BoxGeometry(1.78, 2.28, 0.14),
      new THREE.MeshPhongMaterial({
        color: 0xf5ebd6,
        specular: 0xffffff,
        shininess: 22,
      })
    );
    pageBlock.position.set(0.02, 0, 0.0);

    // Gold-foil trim accent frame
    const borderGlow = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1.94, 2.44, 0.22)),
      new THREE.LineBasicMaterial({
        color: isPoetBook ? 0xfbbf24 : accentColor,
        transparent: true,
        opacity: 0.78,
      })
    );
    borderGlow.position.z = -0.01;

    // Crimson/gold silk bookmark ribbon hanging gracefully below the book
    const ribbon = new THREE.Mesh(
      new THREE.BoxGeometry(0.11, 0.48, 0.015),
      new THREE.MeshPhongMaterial({
        color: isPoetBook ? 0xe11d48 : 0xf59e0b,
        emissive: isPoetBook ? 0x881337 : 0x78350f,
        emissiveIntensity: 0.35,
      })
    );
    ribbon.position.set(0.35, -1.32, 0.05);
    ribbon.rotation.z = 0.08;

    // The user's actual scanned poetry/novel page printed crisply on the front face!
    const artPlaneMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
    const artPlane = new THREE.Mesh(new THREE.PlaneGeometry(1.72, 2.22), artPlaneMat);
    artPlane.position.set(0.02, 0, 0.075);

    artPopGroup.add(hardCover, spine, pageBlock, borderGlow, ribbon, artPlane);
    artPopGroup.position.y = 1.38;
    artPopGroup.visible = false;
    pivot.add(artPopGroup);

    if (page.photoUri) {
      try {
        const loader = new TextureLoader();
        loader.load(page.photoUri, (tex) => {
          tex.minFilter = THREE.LinearFilter;
          tex.magFilter = THREE.LinearFilter;
          artPlaneMat.map = tex;
          artPlaneMat.needsUpdate = true;
        });
      } catch {
        // ignore texture load errors
      }
    }

    // 3. CRISP LUMINOUS PARTICLE SIMULATION
    const particleCount = 36;
    const pGeo = new THREE.OctahedronGeometry(0.042, 1);
    const pColor = new THREE.Color(page.simulation?.particleColor || page.accentColor || '#38bdf8');
    const pMat = new THREE.MeshBasicMaterial({
      color: pColor,
      transparent: true,
      opacity: 0.88,
    });
    const particles: { mesh: THREE.Mesh; phase: number; angle: number; radius: number; speed: number }[] = [];
    for (let i = 0; i < particleCount; i++) {
      const m = new THREE.Mesh(pGeo, pMat);
      pivot.add(m);
      particles.push({
        mesh: m,
        phase: i / particleCount,
        angle: (i * 2.39996) % (Math.PI * 2),
        radius: 0.42 + (i % 7) * 0.16,
        speed: 0.65 + (i % 5) * 0.18,
      });
    }

    const targetY = modelRoot.position.y;
    const baseScale = modelRoot.scale.x;
    modelRoot.position.y = 0.06;
    modelRoot.scale.setScalar(0.05);

    let rise = 0;
    let smoothExplode = 0;
    let simTime = 0;
    let lastTime = Date.now();
    let frameCount = 0;
    const pStyle = page.simulation?.particleStyle || 'sparkle';
    const worldVec = new THREE.Vector3();

    const renderLoop = () => {
      rafRef.current = requestAnimationFrame(renderLoop);
      const now = Date.now();
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;
      frameCount++;
      const st = stateRef.current;

      burstEnergyRef.current = Math.max(0, burstEnergyRef.current - dt * 0.85);
      wobbleRef.current = Math.max(0, wobbleRef.current - dt * 2.0);

      const voiceBoost = st.isSpeaking ? 1.35 : 0.85;
      const effectiveSpeed = st.simSpeed * voiceBoost * (1 + burstEnergyRef.current * 2.2);
      const effectiveIntensity = clamp(
        st.simIntensity * (st.isSpeaking ? 1.25 : 0.85) + burstEnergyRef.current * 0.75,
        0.05,
        1.9
      );
      simTime += dt * effectiveSpeed;

      // Smoothly morph AR & VR lighting, pedestal ring, art border, and particles to match the voice's mood!
      const lerpAlpha = Math.min(1, dt * 3.5);
      underGlow.color.lerp(targetMoodRef.current, lerpAlpha);
      (outerRing.material as THREE.MeshBasicMaterial).color.lerp(targetMoodRef.current, lerpAlpha);
      (borderGlow.material as THREE.LineBasicMaterial).color.lerp(targetMoodRef.current, lerpAlpha);
      (horizonRing.material as THREE.MeshBasicMaterial).color.lerp(targetMoodRef.current, lerpAlpha);
      (beamCone.material as THREE.MeshBasicMaterial).color.lerp(targetMoodRef.current, lerpAlpha);
      orbMat.color.lerp(targetMoodRef.current, lerpAlpha);
      pMat.color.lerp(targetMoodRef.current, lerpAlpha);

      // Smoothly turn scene as new voice beats arrive
      if (beatTurnRef.current > 0.005) {
        const step = beatTurnRef.current * Math.min(1, dt * 3.2);
        rotationRef.current.y += step;
        beatTurnRef.current -= step;
      }

      // Auto-adapt live if screen resolution or orientation changes
      if (gl.drawingBufferWidth !== bufW || gl.drawingBufferHeight !== bufH) {
        bufW = gl.drawingBufferWidth;
        bufH = gl.drawingBufferHeight;
        const nextAspect = bufW / Math.max(1, bufH);
        camera.aspect = nextAspect;
        camera.fov = nextAspect < 0.65 ? 46 : 42;
        camera.position.z = nextAspect < 0.75 ? clamp(3.35 / nextAspect, 4.4, 6.2) : 4.2;
        camera.updateProjectionMatrix();
        renderer.setSize(bufW, bufH, false);
      }

      const isVr = st.spatialMode === 'vr' || st.spatialMode === 'stereo';
      vrWorld.visible = isVr;
      renderer.setClearColor(isVr ? vrBgHex : 0x000000, isVr ? 1 : 0);

      // Animate 360° VR world & apply Gyroscope head-tracking parallax
      if (isVr) {
        starField.rotation.y = simTime * 0.015;
        ambientOrbs.forEach((o, i) => {
          const a = o.angle + simTime * o.speed;
          o.mesh.position.set(
            Math.cos(a) * o.radius,
            o.y + Math.sin(simTime * 1.2 + i) * 0.22,
            Math.sin(a) * o.radius
          );
        });
        const baseZ = bufW / Math.max(1, bufH) < 0.75 ? clamp(3.35 / (bufW / Math.max(1, bufH)), 4.4, 6.2) : 4.2;
        camera.position.x = Math.sin(gyroLookRef.current.yaw) * 1.45;
        camera.position.y = 1.55 + Math.sin(gyroLookRef.current.pitch) * 0.85;
        camera.position.z = baseZ;
        camera.lookAt(0, 0.82, 0);
      } else {
        camera.position.x = 0;
        camera.position.y = 1.55;
        camera.lookAt(0, 0.78, 0);
      }

      modelRoot.visible = st.visualMode === 'model3d';
      artPopGroup.visible = st.visualMode === 'artpop';
      // Lift the default AR anchor slightly upward so it sits cleanly in the upper-middle sweet spot
      pivot.position.set(panOffsetRef.current.x, 0.32 + panOffsetRef.current.y, 0);

      if (rise < 1) {
        rise = Math.min(1, rise + dt * 1.3);
        const ease = 1 - Math.pow(1 - rise, 3);
        modelRoot.position.y = 0.06 + (targetY - 0.06) * ease;
        modelRoot.scale.setScalar((0.05 + (baseScale - 0.05) * ease) * userScaleRef.current);
      } else {
        const wobble = Math.sin(simTime * 16) * wobbleRef.current * 0.07;
        modelRoot.position.y = targetY + Math.sin(simTime * 1.4) * 0.04;
        modelRoot.scale.setScalar(baseScale * userScaleRef.current * (1 + wobble));
      }

      artPopGroup.position.y = 1.38 + Math.sin(simTime * 1.4) * 0.055;
      artPopGroup.scale.setScalar(userScaleRef.current);
      ribbon.rotation.z = 0.08 + Math.sin(simTime * 2.2) * 0.07;

      if (st.autoSpin) {
        rotationRef.current.y += dt * 0.38 * st.simSpeed;
      }
      pivot.rotation.y = rotationRef.current.y;
      pivot.rotation.x = rotationRef.current.x * 0.35;

      const targetExplode = st.exploded ? 1 : 0;
      smoothExplode += (targetExplode - smoothExplode) * Math.min(1, dt * 7);

      animatedParts.forEach(({ group, part, basePos, explodeVec }, idx) => {
        group.position.copy(basePos).addScaledVector(explodeVec, smoothExplode);
        if (part.animation === 'pulse') {
          group.scale.setScalar(1 + Math.sin(simTime * 4.2 + idx) * 0.055 * effectiveIntensity);
        } else if (part.animation === 'float' || part.animation === 'bob') {
          group.position.y += Math.sin(simTime * 2.3 + idx) * 0.06 * effectiveIntensity;
        } else if (part.animation === 'spin' || part.animation === 'orbit') {
          group.rotation.y = simTime * 0.7;
        }
      });

      pMat.opacity = clamp(effectiveIntensity * 0.85, 0.1, 0.95);
      particles.forEach((p, idx) => {
        const life = (simTime * 0.42 * p.speed + p.phase) % 1;
        const spread = p.radius * (0.65 + effectiveIntensity * 0.65);
        if (pStyle === 'rise') {
          p.mesh.position.set(
            Math.cos(p.angle + life * 2) * spread * (0.3 + life),
            0.35 + life * 2.35,
            Math.sin(p.angle + life * 2) * spread * (0.3 + life)
          );
          p.mesh.scale.setScalar((1 - life * 0.5) * (0.6 + effectiveIntensity * 0.55));
        } else if (pStyle === 'burst') {
          const r = life * (1.2 + effectiveIntensity * 1.1);
          p.mesh.position.set(
            Math.cos(p.angle) * r,
            1.2 + Math.sin(p.phase * Math.PI * 2) * r * 0.75 + life * 0.5,
            Math.sin(p.angle) * r
          );
          p.mesh.scale.setScalar((1 - life) * (0.7 + effectiveIntensity * 0.75));
        } else if (pStyle === 'flow') {
          const theta = life * Math.PI * 2;
          p.mesh.position.set(
            Math.cos(theta + idx * 0.2) * spread,
            1.15 + Math.sin(theta * 2) * 0.55,
            Math.sin(theta + idx * 0.2) * spread * 0.7
          );
          p.mesh.scale.setScalar(0.65 + effectiveIntensity * 0.4);
        } else if (pStyle === 'orbit') {
          const a = p.angle + simTime * p.speed;
          p.mesh.position.set(
            Math.cos(a) * spread * 1.25,
            1.15 + Math.sin(a * 2 + p.phase * 6) * 0.32,
            Math.sin(a) * spread * 1.25
          );
          p.mesh.scale.setScalar(0.6 + effectiveIntensity * 0.35);
        } else {
          p.mesh.position.set(
            Math.cos(p.angle + simTime * 0.4) * spread,
            0.4 + ((life * 2.0) % 2.0),
            Math.sin(p.angle + simTime * 0.4) * spread
          );
          p.mesh.scale.setScalar((0.5 + Math.sin(simTime * 5 + idx) * 0.35) * effectiveIntensity);
        }
      });

      partsMap.forEach((group, id) => {
        const isSel = st.selectedPartId === id;
        group.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            const mat = (child as THREE.Mesh).material as THREE.MeshPhongMaterial;
            if (mat && 'emissive' in mat) {
              if (mat.userData.origEmissive === undefined) {
                mat.userData.origEmissive = mat.emissive.getHex();
                mat.userData.origIntensity = mat.emissiveIntensity ?? 0.3;
              }
              if (isSel) {
                mat.emissive.setHex(0x38bdf8);
                mat.emissiveIntensity = 0.7 + Math.sin(simTime * 6) * 0.25;
              } else {
                mat.emissive.setHex(mat.userData.origEmissive);
                mat.emissiveIntensity = mat.userData.origIntensity;
              }
            }
          }
        });
      });

      const ringPulse = (1 + Math.sin(simTime * 2.4) * 0.025 + burstEnergyRef.current * 0.16) * userScaleRef.current;
      outerRing.scale.setScalar(ringPulse);
      innerRing.scale.setScalar(userScaleRef.current);

      if (st.spatialMode === 'stereo') {
        // True side-by-side binocular Stereoscopic VR rendering for headsets!
        scene.updateMatrixWorld();
        camera.updateMatrixWorld();
        stereoCam.aspect = (bufW / 2) / Math.max(1, bufH);
        stereoCam.update(camera);
        renderer.setScissorTest(true);

        renderer.setScissor(0, 0, Math.floor(bufW / 2), bufH);
        renderer.setViewport(0, 0, Math.floor(bufW / 2), bufH);
        renderer.render(scene, stereoCam.cameraL);

        renderer.setScissor(Math.floor(bufW / 2), 0, Math.ceil(bufW / 2), bufH);
        renderer.setViewport(Math.floor(bufW / 2), 0, Math.ceil(bufW / 2), bufH);
        renderer.render(scene, stereoCam.cameraR);

        renderer.setScissorTest(false);
        renderer.setViewport(0, 0, bufW, bufH);
      } else {
        renderer.setScissorTest(false);
        renderer.setViewport(0, 0, bufW, bufH);
        renderer.render(scene, camera);
      }
      gl.endFrameEXP();

      // Project crisp non-overlapping AR labels every 5 frames
      if (st.showLabels && st.visualMode === 'model3d' && frameCount % 5 === 0) {
        const vw = viewSizeRef.current.width;
        const vh = viewSizeRef.current.height;
        const placed: ProjectedLabel[] = [];
        animatedParts.forEach(({ group, part, localCenter }) => {
          worldVec.copy(localCenter);
          group.localToWorld(worldVec);
          worldVec.project(camera);
          const x = (worldVec.x * 0.5 + 0.5) * vw;
          const y = (-worldVec.y * 0.5 + 0.5) * vh;
          const inBounds = worldVec.z < 1 && x > 48 && x < vw - 48 && y > 105 && y < vh - 210;
          // Skip overlapping pins so labels stay ultra-clean
          const overlaps = placed.some((p) => Math.abs(p.x - x) < 92 && Math.abs(p.y - y) < 30);
          if (inBounds && (!overlaps || st.selectedPartId === part.id)) {
            placed.push({ id: part.id, name: part.name, x, y, visible: true });
          }
        });
        setLabels(placed);
      }
    };

    renderLoop();
  };

  return (
    <View style={StyleSheet.absoluteFill} onLayout={handleLayout} {...panResponder.panHandlers}>
      <GLView
        style={StyleSheet.absoluteFill}
        msaaSamples={4}
        onContextCreate={handleContextCreate}
      />

      {showLabels && visualMode === 'model3d' && (
        <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
          {labels.map((lbl) => (
            <TouchableOpacity
              key={lbl.id}
              onPress={() => onTapPart(lbl.id)}
              activeOpacity={0.85}
              style={[
                styles.arPin,
                selectedPartId === lbl.id ? styles.arPinActive : null,
                { left: lbl.x - 48, top: lbl.y - 14 },
              ]}
            >
              <View
                style={[
                  styles.arPinDot,
                  selectedPartId === lbl.id ? { backgroundColor: '#fff' } : null,
                ]}
              />
              <Text style={styles.arPinText} numberOfLines={1}>
                {lbl.name}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  arPin: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(10, 14, 23, 0.74)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.28)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
    maxWidth: 132,
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
  },
  arPinActive: {
    backgroundColor: 'rgba(14, 165, 233, 0.92)',
    borderColor: '#e0f2fe',
  },
  arPinDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#38bdf8',
  },
  arPinText: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.1,
  },
});
