import React, { useEffect, useMemo, useRef } from 'react';
import { LayoutChangeEvent, PanResponder, StyleSheet, View } from 'react-native';
import { GLView, ExpoWebGLRenderingContext } from 'expo-gl';
import { Renderer } from 'expo-three';
import * as THREE from 'three';
import { BlueprintShape, GeneratedPart, ScannedPage3D } from '../types';

interface Living3DViewProps {
  page: ScannedPage3D;
  selectedPartId: string | null;
  onTapPart: (partId: string) => void;
  exploded: boolean;
  autoSpin: boolean;
  transparentBg: boolean;
  /** Simulation speed multiplier (0.2 to 2.5) */
  simSpeed: number;
  /** Simulation particle/energy intensity (0 to 1) */
  simIntensity: number;
  /** Incrementing counter that triggers a live AR simulation action burst */
  actionPulse: number;
}

function createGeometry(type: BlueprintShape['type']): THREE.BufferGeometry {
  switch (type) {
    case 'box':
      return new THREE.BoxGeometry(1, 1, 1);
    case 'cylinder':
      return new THREE.CylinderGeometry(0.5, 0.5, 1, 24);
    case 'cone':
      return new THREE.ConeGeometry(0.5, 1, 24);
    case 'torus':
      return new THREE.TorusGeometry(0.5, 0.16, 16, 36);
    case 'capsule':
      return new THREE.CapsuleGeometry(0.32, 0.55, 10, 18);
    case 'sphere':
    default:
      return new THREE.SphereGeometry(0.5, 28, 22);
  }
}

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, Number.isFinite(v) ? v : 0));
}

export const Living3DView: React.FC<Living3DViewProps> = ({
  page,
  selectedPartId,
  onTapPart,
  exploded,
  autoSpin,
  transparentBg,
  simSpeed,
  simIntensity,
  actionPulse,
}) => {
  const rafRef = useRef<number>(0);
  const viewSizeRef = useRef({ width: 390, height: 844 });
  const rotationRef = useRef({ x: 0.24, y: 0.35 });
  const dragStartRef = useRef({ x: 0, y: 0 });
  const userScaleRef = useRef(1.0);
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartScaleRef = useRef(1.0);

  // Spring-physics wobble energy (reacts to taps & action bursts!)
  const wobbleRef = useRef(0);
  const burstEnergyRef = useRef(0);

  // Refs for 3D touch raycasting
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const modelRootRef = useRef<THREE.Group | null>(null);

  const stateRef = useRef({
    selectedPartId,
    exploded,
    autoSpin,
    transparentBg,
    simSpeed,
    simIntensity,
    onTapPart,
  });
  stateRef.current = {
    selectedPartId,
    exploded,
    autoSpin,
    transparentBg,
    simSpeed,
    simIntensity,
    onTapPart,
  };

  // Trigger dramatic simulation burst whenever actionPulse increments
  useEffect(() => {
    if (actionPulse > 0) {
      burstEnergyRef.current = 1.0;
      wobbleRef.current = 1.0;
    }
  }, [actionPulse]);

  const handleRayTap = (pageX: number, pageY: number) => {
    const cam = cameraRef.current;
    const root = modelRootRef.current;
    const { width, height } = viewSizeRef.current;
    if (!cam || !root || width <= 0 || height <= 0) return;

    const ndc = new THREE.Vector2((pageX / width) * 2 - 1, -(pageY / height) * 2 + 1);
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, cam);
    const hits = raycaster.intersectObjects(root.children, true);
    const partHit = hits.find((h) => h.object.userData?.partId);
    if (partHit) {
      wobbleRef.current = 0.75;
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
          pinchStartDistRef.current = null;
          if (evt.nativeEvent.touches.length === 2) {
            const [t1, t2] = evt.nativeEvent.touches;
            pinchStartDistRef.current = Math.hypot(t1.pageX - t2.pageX, t1.pageY - t2.pageY);
            pinchStartScaleRef.current = userScaleRef.current;
          }
        },
        onPanResponderMove: (evt, gs) => {
          const touches = evt.nativeEvent.touches;
          if (touches.length === 2) {
            const [t1, t2] = touches;
            const dist = Math.hypot(t1.pageX - t2.pageX, t1.pageY - t2.pageY);
            if (pinchStartDistRef.current === null) {
              pinchStartDistRef.current = dist;
              pinchStartScaleRef.current = userScaleRef.current;
            } else if (pinchStartDistRef.current > 10) {
              userScaleRef.current = clamp(
                pinchStartScaleRef.current * (dist / pinchStartDistRef.current),
                0.45,
                2.2
              );
            }
          } else if (touches.length === 1) {
            rotationRef.current.y = dragStartRef.current.y + gs.dx * 0.011;
            rotationRef.current.x = clamp(dragStartRef.current.x + gs.dy * 0.008, -0.85, 1.15);
          }
        },
        onPanResponderRelease: (evt, gs) => {
          pinchStartDistRef.current = null;
          // Treat crisp tap (<8px movement) as a 3D part touch!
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
    const { drawingBufferWidth: width, drawingBufferHeight: height } = gl;
    const renderer = new Renderer({ gl, alpha: true });
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, width / Math.max(1, height), 0.1, 100);
    camera.position.set(0, 1.85, 4.4);
    camera.lookAt(0, 1.15, 0);
    cameraRef.current = camera;

    scene.add(new THREE.AmbientLight(0xffffff, 0.88));
    const keyLight = new THREE.DirectionalLight(0xfff7ed, 2.0);
    keyLight.position.set(3.5, 6, 4.5);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x93c5fd, 1.15);
    rimLight.position.set(-4, 3, -3);
    scene.add(rimLight);

    const pivot = new THREE.Group();
    scene.add(pivot);

    // Glowing AR anchor ring on the surface
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(1.02, 1.11, 56),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(page.accentColor || '#38bdf8'),
        transparent: true,
        opacity: 0.65,
        side: THREE.DoubleSide,
      })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.02;
    pivot.add(ring);

    // Build dynamic 3D parts from Gemini blueprint
    const modelRoot = new THREE.Group();
    modelRootRef.current = modelRoot;
    const partsMap = new Map<string, THREE.Group>();
    const animatedParts: {
      group: THREE.Group;
      part: GeneratedPart;
      basePos: THREE.Vector3;
      explodeVec: THREE.Vector3;
    }[] = [];

    const hasShapes = page.parts.some((p) => Array.isArray(p.shapes) && p.shapes.length > 0);

    if (hasShapes) {
      page.parts.forEach((part, idx) => {
        const group = new THREE.Group();
        group.userData.partId = part.id;
        (part.shapes || []).forEach((sh) => {
          const geo = createGeometry(sh.type);
          const opacity = clamp(sh.opacity ?? 1, 0.18, 1);
          const mat = new THREE.MeshStandardMaterial({
            color: new THREE.Color(sh.color || page.accentColor || '#38bdf8'),
            roughness: clamp(sh.roughness ?? 0.4, 0.05, 1),
            metalness: clamp(sh.metalness ?? 0.12, 0, 1),
            emissive: sh.emissive ? new THREE.Color(sh.emissive) : new THREE.Color(0x000000),
            emissiveIntensity: sh.emissive ? clamp(sh.emissiveIntensity ?? 0.9, 0, 2.5) : 0,
            transparent: opacity < 0.99,
            opacity,
            side: THREE.DoubleSide,
          });
          const mesh = new THREE.Mesh(geo, mat);
          mesh.userData.partId = part.id;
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
          group.add(mesh);
        });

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
          explodeVec: new THREE.Vector3(clamp(ex[0], -1.5, 1.5), clamp(ex[1], -1, 1.5), clamp(ex[2], -1.5, 1.5)),
        });
      });

      const box = new THREE.Box3().setFromObject(modelRoot);
      if (!box.isEmpty()) {
        const size = new THREE.Vector3();
        box.getSize(size);
        const maxDim = Math.max(size.x, size.y, size.z, 0.5);
        modelRoot.scale.setScalar(clamp(2.0 / maxDim, 0.45, 1.6));
        const scaledBox = new THREE.Box3().setFromObject(modelRoot);
        const center = new THREE.Vector3();
        scaledBox.getCenter(center);
        modelRoot.position.x -= center.x;
        modelRoot.position.z -= center.z;
        modelRoot.position.y += 0.32 - scaledBox.min.y;
      }
    }

    pivot.add(modelRoot);

    // =========================================================================
    // LIVE 3D PARTICLE SIMULATION SYSTEM (driven by simSpeed, simIntensity & actionPulse)
    // =========================================================================
    const particleCount = 36;
    const pGeo = new THREE.SphereGeometry(0.045, 8, 8);
    const pColor = new THREE.Color(page.simulation?.particleColor || page.accentColor || '#38bdf8');
    const pMat = new THREE.MeshStandardMaterial({
      color: pColor,
      emissive: pColor,
      emissiveIntensity: 1.4,
      transparent: true,
      opacity: 0.9,
    });
    const particles: {
      mesh: THREE.Mesh;
      phase: number;
      angle: number;
      radius: number;
      speed: number;
    }[] = [];

    for (let i = 0; i < particleCount; i++) {
      const m = new THREE.Mesh(pGeo, pMat);
      pivot.add(m);
      particles.push({
        mesh: m,
        phase: i / particleCount,
        angle: (i * 2.39996) % (Math.PI * 2),
        radius: 0.35 + (i % 7) * 0.16,
        speed: 0.65 + (i % 5) * 0.18,
      });
    }

    // Smooth "Rise off the paper" animation
    const targetY = modelRoot.position.y;
    const baseScale = modelRoot.scale.x;
    modelRoot.position.y = 0.05;
    modelRoot.scale.setScalar(0.05);

    let rise = 0;
    let smoothExplode = 0;
    let simTime = 0;
    let lastTime = Date.now();
    const pStyle = page.simulation?.particleStyle || 'sparkle';

    const renderLoop = () => {
      rafRef.current = requestAnimationFrame(renderLoop);
      const now = Date.now();
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;
      const st = stateRef.current;

      // Decay action burst & spring wobble
      burstEnergyRef.current = Math.max(0, burstEnergyRef.current - dt * 0.85);
      wobbleRef.current = Math.max(0, wobbleRef.current - dt * 1.9);

      const effectiveSpeed = st.simSpeed * (1 + burstEnergyRef.current * 2.2);
      const effectiveIntensity = clamp(st.simIntensity + burstEnergyRef.current * 0.75, 0.05, 1.8);
      simTime += dt * effectiveSpeed;

      renderer.setClearColor(st.transparentBg ? 0x000000 : 0x090d16, st.transparentBg ? 0 : 1);

      if (rise < 1) {
        rise = Math.min(1, rise + dt * 1.25);
        const ease = 1 - Math.pow(1 - rise, 3);
        modelRoot.position.y = 0.05 + (targetY - 0.05) * ease;
        modelRoot.scale.setScalar((0.05 + (baseScale - 0.05) * ease) * userScaleRef.current);
      } else {
        const wobble = Math.sin(simTime * 16) * wobbleRef.current * 0.08;
        modelRoot.position.y = targetY + Math.sin(simTime * 1.4) * 0.045;
        modelRoot.scale.setScalar(baseScale * userScaleRef.current * (1 + wobble));
      }

      if (st.autoSpin) {
        rotationRef.current.y += dt * 0.42 * st.simSpeed;
      }
      pivot.rotation.y = rotationRef.current.y;
      pivot.rotation.x = rotationRef.current.x * 0.35;

      const targetExplode = st.exploded ? 1 : 0;
      smoothExplode += (targetExplode - smoothExplode) * Math.min(1, dt * 7);

      animatedParts.forEach(({ group, part, basePos, explodeVec }, idx) => {
        group.position.copy(basePos).addScaledVector(explodeVec, smoothExplode);
        if (part.animation === 'pulse') {
          group.scale.setScalar(1 + Math.sin(simTime * 4.2 + idx) * 0.06 * effectiveIntensity);
        } else if (part.animation === 'float' || part.animation === 'bob') {
          group.position.y += Math.sin(simTime * 2.4 + idx) * 0.065 * effectiveIntensity;
        } else if (part.animation === 'spin' || part.animation === 'orbit') {
          group.rotation.y = simTime * 0.75;
        }
      });

      // Update live 3D particle simulation
      pMat.opacity = clamp(effectiveIntensity * 0.85, 0.08, 1);
      particles.forEach((p, idx) => {
        const life = (simTime * 0.42 * p.speed + p.phase) % 1;
        const spread = p.radius * (0.65 + effectiveIntensity * 0.65);
        if (pStyle === 'rise') {
          p.mesh.position.set(
            Math.cos(p.angle + life * 2) * spread * (0.3 + life),
            0.35 + life * 2.35,
            Math.sin(p.angle + life * 2) * spread * (0.3 + life)
          );
          p.mesh.scale.setScalar((1 - life * 0.5) * (0.6 + effectiveIntensity * 0.6));
        } else if (pStyle === 'burst') {
          const r = life * (1.2 + effectiveIntensity * 1.1);
          p.mesh.position.set(
            Math.cos(p.angle) * r,
            1.2 + Math.sin(p.phase * Math.PI * 2) * r * 0.75 + life * 0.5,
            Math.sin(p.angle) * r
          );
          p.mesh.scale.setScalar((1 - life) * (0.7 + effectiveIntensity * 0.8));
        } else if (pStyle === 'flow') {
          const theta = life * Math.PI * 2;
          p.mesh.position.set(
            Math.cos(theta + idx * 0.2) * spread,
            1.15 + Math.sin(theta * 2) * 0.55,
            Math.sin(theta + idx * 0.2) * spread * 0.7
          );
          p.mesh.scale.setScalar(0.65 + effectiveIntensity * 0.45);
        } else if (pStyle === 'orbit') {
          const a = p.angle + simTime * p.speed;
          p.mesh.position.set(
            Math.cos(a) * spread * 1.25,
            1.15 + Math.sin(a * 2 + p.phase * 6) * 0.32,
            Math.sin(a) * spread * 1.25
          );
          p.mesh.scale.setScalar(0.6 + effectiveIntensity * 0.4);
        } else {
          // sparkle
          p.mesh.position.set(
            Math.cos(p.angle + simTime * 0.4) * spread,
            0.4 + ((life * 2.0) % 2.0),
            Math.sin(p.angle + simTime * 0.4) * spread
          );
          p.mesh.scale.setScalar((0.5 + Math.sin(simTime * 5 + idx) * 0.4) * effectiveIntensity);
        }
      });

      // Highlight selected part
      partsMap.forEach((group, id) => {
        const isSel = st.selectedPartId === id;
        group.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            const mat = (child as THREE.Mesh).material as THREE.MeshStandardMaterial;
            if (mat && 'emissive' in mat) {
              if (mat.userData.origEmissive === undefined) {
                mat.userData.origEmissive = mat.emissive.getHex();
                mat.userData.origIntensity = mat.emissiveIntensity ?? 0;
              }
              if (isSel) {
                mat.emissive.setHex(0x38bdf8);
                mat.emissiveIntensity = 0.65 + Math.sin(simTime * 6) * 0.25;
              } else {
                mat.emissive.setHex(mat.userData.origEmissive);
                mat.emissiveIntensity = mat.userData.origIntensity;
              }
            }
          }
        });
      });

      ring.scale.setScalar((1 + Math.sin(simTime * 2.5) * 0.03 + burstEnergyRef.current * 0.18) * userScaleRef.current);
      renderer.render(scene, camera);
      gl.endFrameEXP();
    };

    renderLoop();
  };

  return (
    <View style={StyleSheet.absoluteFill} onLayout={handleLayout} {...panResponder.panHandlers}>
      <GLView style={StyleSheet.absoluteFill} onContextCreate={handleContextCreate} />
    </View>
  );
};
