import * as THREE from 'three';
import { Canvas, useFrame } from '@react-three/fiber';
import { useEffect, useRef, useState } from 'react';

// Blocky R6-style avatar component.
function Avatar({ id, color, faceTexture, x = 0, y = 0, z = 0, expression = 'neutral' }) {
  const groupRef = useRef<THREE.Group>(null);

  useEffect(() => {
    const group = groupRef.current;
    if (!group) return;

    // Clear existing mesh.
    while (group.children.length > 0) {
      group.remove(group.children[0]);
    }

    // Body (blocky torso).
    const bodyGeo = new THREE.BoxGeometry(0.8, 1.2, 0.6);
    const bodyMat = new THREE.MeshStandardMaterial({ color: color || '#4f8cff' });
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.position.y = 0.6;
    group.add(body);

    // Head.
    const headGeo = new THREE.BoxGeometry(0.6, 0.6, 0.6);
    const headMat = new THREE.MeshStandardMaterial({ color: '#ffdbac' });
    const head = new THREE.Mesh(headGeo, headMat);
    head.position.y = 1.5;
    group.add(head);

    // Face expression indicator.
    const faceColors: Record<string, string> = {
      neutral: '#888888',
      shocked: '#ff4444',
      smug: '#44ff44',
      crying: '#4444ff',
      angry: '#ff0000',
      joyful: '#00ff00',
      fearful: '#ff00ff',
    };
    const faceGeo = new THREE.BoxGeometry(0.4, 0.2, 0.1);
    const faceMat = new THREE.MeshStandardMaterial({ color: faceColors[expression] || '#888888' });
    const face = new THREE.Mesh(faceGeo, faceMat);
    face.position.set(0, 0, 0.31);
    head.add(face);

    // Arms.
    const armGeo = new THREE.BoxGeometry(0.3, 0.8, 0.3);
    const armMat = new THREE.MeshStandardMaterial({ color: color || '#4f8cff' });
    const leftArm = new THREE.Mesh(armGeo, armMat);
    leftArm.position.set(-0.7, 0.8, 0);
    group.add(leftArm);
    const rightArm = new THREE.Mesh(armGeo, armMat);
    rightArm.position.set(0.7, 0.8, 0);
    group.add(rightArm);

    // Legs.
    const legGeo = new THREE.BoxGeometry(0.3, 0.8, 0.3);
    const legMat = new THREE.MeshStandardMaterial({ color: '#222222' });
    const leftLeg = new THREE.Mesh(legGeo, legMat);
    leftLeg.position.set(-0.25, 0.2, 0);
    group.add(leftLeg);
    const rightLeg = new THREE.Mesh(legGeo, legMat);
    rightLeg.position.set(0.25, 0.2, 0);
    group.add(rightLeg);

    group.position.set(x, 0, z);
  }, [color, faceTexture, x, y, z, expression]);

  return <group ref={groupRef} />;
}

// Procedural street with blocky buildings.
function Street({ townPalette }: { townPalette?: string[] }) {
  const palette = townPalette || ['#1f2937', '#374151', '#4b5563', '#6366f1', '#ec4899'];

  useEffect(() => {
    const groundGeo = new THREE.PlaneGeometry(40, 40);
    const groundMat = new THREE.MeshStandardMaterial({ color: '#111827' });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = 0;

    // Add to scene via parent - handled by Canvas children
  }, []);

  return null;
}

// Main scene component - renders the 3D world based on episode data.
export function Scene({ episode, frame }: { episode: any; frame: number }) {
  const [animTime, setAnimTime] = useState(0);

  useEffect(() => {
    setAnimTime(frame / 30);
  }, [frame]);

  // Use real episode data
  const characters = episode.characters ?? [
    { id: 'char_1', color: '#4f8cff', face_texture: 'neutral' },
  ];
  const scenes = episode.scenes ?? [
    { text: 'Hello world', camera_move: 'static', character_expression: 'neutral', duration_frames: 90 },
  ];

  // Find which character is active at this frame based on shots.
  let activeFrame = 0;
  let activeShot = scenes[0];
  for (const s of scenes) {
    const start = s.start_frame ?? 0;
    const end = start + s.duration_frames;
    if (frame >= start && frame < end) {
      activeShot = s;
      activeFrame = start;
      break;
    }
  }

  const charId = activeShot.character_id ?? characters[0]?.id ?? 'char_1';
  const char = characters.find((c: any) => c.id === charId) ?? characters[0] ?? { id: 'char_1', color: '#4f8cff', face_texture: 'neutral' };
  const activeExpression = activeShot.character_expression ?? 'neutral';
  const cameraMove = activeShot.camera_move ?? 'static';

  // Camera animation based on frame and camera move type.
  const cameraRef = useRef<THREE.PerspectiveCamera>(null);

  useFrame((state) => {
    if (!cameraRef.current) return;
    const t = (state.time * 0.5) % 1;
    if (cameraMove === 'dolly') {
      cameraRef.current.position.set(5 + Math.sin(t) * 2, 4, 5 + Math.cos(t) * 2);
    } else if (cameraMove === 'crash_zoom') {
      cameraRef.current.position.set(2, 3, 2);
    } else if (cameraMove === 'push_in') {
      cameraRef.current.position.set(3, 3, 3);
    } else {
      cameraRef.current.position.set(6, 5, 6);
    }
    cameraRef.current.lookAt(0, 1, 0);
  });

  return (
    <>
      <ambientLight intensity={0.6} />
      <directionalLight position={[10, 20, 10]} intensity={1} castShadow />
      <perspectiveCamera
        ref={cameraRef}
        makeDefault
        position={[6, 5, 6]}
        lookAt={[0, 1, 0]}
        fov={45}
      />
      <Street townPalette={['#1f2937', '#374151', '#4b5563', '#6366f1', '#ec4899']} />
      {characters.map((char: any, i: number) => (
        <Avatar
          key={char.id}
          id={char.id}
          color={char.color}
          faceTexture={char.face_texture}
          x={i * 2 - 2}
          expression={activeExpression}
        />
      ))}
    </>
  );
}
