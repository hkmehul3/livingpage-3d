import React, { useEffect, useMemo, useRef, useState } from 'react';
import { LayoutChangeEvent, PanResponder, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { GLView, ExpoWebGLRenderingContext } from 'expo-gl';
import { Renderer, TextureLoader } from 'expo-three';
import * as THREE from 'three';
import { ArVisualMode, BlueprintShape, GeneratedPart, ProjectedLabel, ScannedPage3D } from '../types';

interface Living3DViewProps {
  page: ScannedPage3D;
  visualMode: ArVisualMode;
  selectedPartId: string | null;
  onTapPart: (partId: string) => void;
  exploded: boolean;
  autoSpin: boolean;
  transparentBg: boolean;
  showLabels: boolean;
  simSpeed: number;
  simIntensity: number;
  actionPulse: number;
}

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, Number.isFinite(v) ? v : 0));
}

function createGeometry(sh: BlueprintShape): THREE.BufferGeometry {
  switch (sh.type) {
    case 'box':
      return new THREE.BoxGeometry(1, 1, 1);
    case 'cylinder':
      return new THREE.CylinderGeometry(0.5, 0.5, 1, 26);
    case 'cone':
      return new THREE.ConeGeometry(0.5, 1, 26);
    case 'torus':
      return new THREE.TorusGeometry(0.5, 0.16, 16, 40);
    case 'capsule':
      return new THREE.CapsuleGeometry(0.32, 0.55, 10, 18);
    case 'ring':
      return new THREE.RingGeometry(0.35, 0.55, 40);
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
      return new THREE.TubeGeometry(curve, 32, clamp(sh.radius ?? 0.09, 0.03, 0.35), 14, false);
    }
    case 'sphere':
    default:
      return new THREE.SphereGeometry(0.5, 28, 22);
  }
}

export const Living3DView: React.FC<Living3DViewProps> = ({
  page,
  visualMode,
  selectedPartId,
  onTapPart,
  exploded,
  autoSpin,
  transparentBg,
  showLabels,
  simSpeed,
  simIntensity,
  actionPulse,
}) => {
  const [labels, setLabels] = useState<ProjectedLabel[]>([]);
  const rafRef = useRef<number>(0);
  const viewSizeRef = useRef({ width: 390, height: 844 });

  // Multi-touch AR transform state (1-finger rotate, 2-finger pinch scale & pan reposition!)
  const rotationRef = useRef({ x: 0.22, y: 0.35 });
  const dragStartRef = useRef({ x: 0, y: 0 });
  const userScaleRef = useRef(1.0);
  const panOffsetRef = useRef({ x: 0, y: 0 });
  const pinchStartRef = useRef<{ dist: number; scale: number; midX: number; midY: number; panX: number; panY: number } | null>(null);

  const wobbleRef = useRef(0);
  const burstEnergyRef = useRef(0);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const modelRootRef = useRef<THREE.Group | null>(null);

  const stateRef = useRef({
    selectedPartId,
    exploded,
    autoSpin,
    transparentBg,
    showLabels,
    simSpeed,
    simIntensity,
    visualMode,
    onTapPart,
  });
  stateRef.current = {
    selectedPartId,
    exploded,
    autoSpin,
    transparentBg,
    showLabels,
    simSpeed,
    simIntensity,
    visualMode,
    onTapPart,
  };

  useEffect(() => {
    if (actionPulse > 0) {
      burstEnergyRef.current = 1.0;
      wobbleRef.current = 1.0;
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
                0.45,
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
            rotationRef.current.x = clamp(dragStartRef.current.x + gs.dy * 0.008, -0.85, 1.15);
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
    const { drawingBufferWidth: width, drawingBufferHeight: height } = gl;
    const renderer = new Renderer({ gl, alpha: true });
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, width / Math.max(1, height), 0.1, 100);
    camera.position.set(0, 1.85, 4.4);
    camera.lookAt(0, 1.15, 0);
    cameraRef.current = camera;

    scene.add(new THREE.AmbientLight(0xffffff, 0.92));
    const keyLight = new THREE.DirectionalLight(0xfff7ed, 2.0);
    keyLight.position.set(3.5, 6, 4.5);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x93c5fd, 1.2);
    rimLight.position.set(-4, 3, -3);
    scene.add(rimLight);

    const pivot = new THREE.Group();
    scene.add(pivot);

    // Glowing AR anchor ring
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(1.02, 1.11, 56),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(page.accentColor || '#38bdf8'),
        transparent: true,
        opacity: 0.68,
        side: THREE.DoubleSide,
      })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.02;
    pivot.add(ring);

    // 1. GENERATED 3D MODEL GROUP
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
          const opacity = clamp(sh.opacity ?? 1, 0.18, 1);
          const mat = new THREE.MeshStandardMaterial({
            color: new THREE.Color(sh.color || page.accentColor || '#38bdf8'),
            roughness: clamp(sh.roughness ?? 0.38, 0.05, 1),
            metalness: clamp(sh.metalness ?? 0.14, 0, 1),
            emissive: sh.emissive ? new THREE.Color(sh.emissive) : new THREE.Color(0x000000),
            emissiveIntensity: sh.emissive ? clamp(sh.emissiveIntensity ?? 0.9, 0, 2.5) : 0,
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
          explodeVec: new THREE.Vector3(clamp(ex[0], -1.5, 1.5), clamp(ex[1], -1, 1.5), clamp(ex[2], -1.5, 1.5)),
          localCenter,
        });
      });

      const box = new THREE.Box3().setFromObject(modelRoot);
      if (!box.isEmpty()) {
        const size = new THREE.Vector3();
        box.getSize(size);
        const maxDim = Math.max(size.x, size.y, size.z, 0.5);
        modelRoot.scale.setScalar(clamp(2.05 / maxDim, 0.45, 1.65));
        const scaledBox = new THREE.Box3().setFromObject(modelRoot);
        const center = new THREE.Vector3();
        scaledBox.getCenter(center);
        modelRoot.position.x -= center.x;
        modelRoot.position.z -= center.z;
        modelRoot.position.y += 0.34 - scaledBox.min.y;
      }
    }
    pivot.add(modelRoot);

    // 2. FLOATING BOOK-ART HOLOGRAPHIC POP-OUT CARD (textured with actual photographed page!)
    const artPopGroup = new THREE.Group();
    const cardFrame = new THREE.Mesh(
      new THREE.BoxGeometry(1.75, 2.2, 0.08),
      new THREE.MeshStandardMaterial({
        color: 0x111827,
        roughness: 0.35,
        metalness: 0.35,
        emissive: new THREE.Color(page.accentColor || '#38bdf8'),
        emissiveIntensity: 0.22,
      })
    );
    const artPlaneMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
    const artPlane = new THREE.Mesh(new THREE.PlaneGeometry(1.64, 2.08), artPlaneMat);
    artPlane.position.z = 0.045;
    artPopGroup.add(cardFrame, artPlane);
    artPopGroup.position.y = 1.35;
    artPopGroup.visible = false;
    pivot.add(artPopGroup);

    if (page.photoUri) {
      try {
        const loader = new TextureLoader();
        loader.load(page.photoUri, (tex) => {
          artPlaneMat.map = tex;
          artPlaneMat.needsUpdate = true;
        });
      } catch {
        // ignore texture load errors
      }
    }

    // 3. LIVE 3D PARTICLE SIMULATION SYSTEM
    const particleCount = 38;
    const pGeo = new THREE.SphereGeometry(0.045, 8, 8);
    const pColor = new THREE.Color(page.simulation?.particleColor || page.accentColor || '#38bdf8');
    const pMat = new THREE.MeshStandardMaterial({
      color: pColor,
      emissive: pColor,
      emissiveIntensity: 1.4,
      transparent: true,
      opacity: 0.9,
    });
    const particles: { mesh: THREE.Mesh; phase: number; angle: number; radius: number; speed: number }[] = [];
    for (let i = 0; i < particleCount; i++) {
      const m = new THREE.Mesh(pGeo, pMat);
      pivot.add(m);
      particles.push({
        mesh: m,
        phase: i / particleCount,
        angle: (i * 2.39996) % (Math.PI * 2),
        radius: 0.38 + (i % 7) * 0.16,
        speed: 0.65 + (i % 5) * 0.18,
      });
    }

    const targetY = modelRoot.position.y;
    const baseScale = modelRoot.scale.x;
    modelRoot.position.y = 0.05;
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
      wobbleRef.current = Math.max(0, wobbleRef.current - dt * 1.9);

      const effectiveSpeed = st.simSpeed * (1 + burstEnergyRef.current * 2.2);
      const effectiveIntensity = clamp(st.simIntensity + burstEnergyRef.current * 0.75, 0.05, 1.8);
      simTime += dt * effectiveSpeed;

      renderer.setClearColor(st.transparentBg ? 0x000000 : 0x090d16, st.transparentBg ? 0 : 1);

      modelRoot.visible = st.visualMode === 'model3d';
      artPopGroup.visible = st.visualMode === 'artpop';

      pivot.position.set(panOffsetRef.current.x, panOffsetRef.current.y, 0);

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

      artPopGroup.position.y = 1.35 + Math.sin(simTime * 1.4) * 0.06;
      artPopGroup.scale.setScalar(userScaleRef.current);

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
          p.mesh.position.set(
            Math.cos(p.angle + simTime * 0.4) * spread,
            0.4 + ((life * 2.0) % 2.0),
            Math.sin(p.angle + simTime * 0.4) * spread
          );
          p.mesh.scale.setScalar((0.5 + Math.sin(simTime * 5 + idx) * 0.4) * effectiveIntensity);
        }
      });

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

      // Project 3D part centers to 2D floating AR labels every 5 frames (~12fps)
      if (st.showLabels && st.visualMode === 'model3d' && frameCount % 5 === 0) {
        const vw = viewSizeRef.current.width;
        const vh = viewSizeRef.current.height;
        const projected: ProjectedLabel[] = animatedParts.map(({ group, part, localCenter }) => {
          worldVec.copy(localCenter);
          group.localToWorld(worldVec);
          worldVec.project(camera);
          const x = (worldVec.x * 0.5 + 0.5) * vw;
          const y = (-worldVec.y * 0.5 + 0.5) * vh;
          const visible = worldVec.z < 1 && x > 24 && x < vw - 24 && y > 88 && y < vh - 260;
          return { id: part.id, name: part.name, x, y, visible };
        });
        setLabels(projected);
      }
    };

    renderLoop();
  };

  return (
    <View style={StyleSheet.absoluteFill} onLayout={handleLayout} {...panResponder.panHandlers}>
      <GLView style={StyleSheet.absoluteFill} onContextCreate={handleContextCreate} />

      {/* Floating 3D-tracked AR Callout Pins */}
      {showLabels && visualMode === 'model3d' && (
        <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
          {labels.map((lbl) =>
            lbl.visible ? (
              <TouchableOpacity
                key={lbl.id}
                onPress={() => onTapPart(lbl.id)}
                style={[
                  styles.arPin,
                  selectedPartId === lbl.id ? styles.arPinActive : null,
                  { left: lbl.x - 46, top: lbl.y - 14 },
                ]}
              >
                <View style={styles.arPinDot} />
                <Text style={styles.arPinText} numberOfLines={1}>
                  {lbl.name}
                </Text>
              </TouchableOpacity>
            ) : null
          )}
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
    backgroundColor: 'rgba(11, 15, 24, 0.78)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.25)',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 99,
    maxWidth: 130,
  },
  arPinActive: {
    backgroundColor: 'rgba(14, 165, 233, 0.88)',
    borderColor: '#e0f2fe',
  },
  arPinDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#38bdf8',
  },
  arPinText: {
    color: '#f8fafc',
    fontSize: 11,
    fontWeight: '700',
  },
});
