// Scene.tsx — React Three Fiber scene for "In This City" shorts.
// Procedural street + blocky R6 avatars from avatar.mjs, animated via useCurrentFrame().

import * as THREE from 'three';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Box, Text } from '@react-three/drei';
import { useCurrentFrame } from '@remotion/react';
import {
  getAvatar,
  VALID_BODY_COLORS,
  VALID_FACE_TEXTURES,
} from '../../lib/video/story/avatar.mjs';

interface SceneProps {
  scene: {
    scene_id: string;
    text: string;
    character_expression: string;
    duration_frames: number;
    location_id: string;
  };
  character: {
    character_id: string;
    body_color: string;
    face_texture: string;
  };
  world: {
    lighting: { ambient: number; directional: number; shadow: boolean };
    color_palette: Record<string, string>;
  };
}

const Street = ({ palette }: { palette: Record<string, string> }) => {
  return (
    <group>
      <Box
        args={[50, 0.5, 50]}
        position={[0, -0.25, 0]}
        color={palette.ground ?? '#8B4513'}
      />
      <Box
        args={[2, 3, 2]}
        position={[-10, 1.25, -10]}
        color={palette.building_wall ?? '#D2B48C'}
      />
      <Box
        args={[2, 0.5, 2]}
        position={[-10, 3, -10]}
        color={palette.building_roof ?? '#A0522D'}
      />
      <Box
        args={[50, 0.1, 50]}
        position={[0, -0.3, 0]}
        color={palette.sidewalk ?? '#A9A9A9'}
        opacity={0.6}
      />
    </group>
  );
};

const BlockyAvatar = ({
  character,
  expression,
  frame,
  totalFrames,
}: {
  character: { character_id: string; body_color: string; face_texture: string };
  expression: string;
  frame: number;
  totalFrames: number;
}) => {
  const { size } = useThree();
  const progress = frame / Math.max(totalFrames, 1);
  const bob = Math.sin(frame * 0.2) * 0.05;
  const lean = Math.sin(progress * Math.PI) * 0.1;

  return (
    <group position={[0, 1, 0]} rotation={[0, lean, 0]}>
      {/* Head */}
      <Box args={[1, 1, 1]} position={[0, 1.25 + bob, 0]}>
        <meshStandardMaterial color={character.body_color} />
      </Box>
      {/* Torso */}
      <Box args={[1, 1.5, 0.8]} position={[0, 0.25 + bob, 0]}>
        <meshStandardMaterial color={character.body_color} />
      </Box>
      {/* Arms */}
      <Box args={[0.4, 1.2, 0.4]} position={[-0.7, 0.8 + bob, 0]}>
        <meshStandardMaterial color={character.body_color} />
      </Box>
      <Box args={[0.4, 1.2, 0.4]} position={[0.7, 0.8 + bob, 0]}>
        <meshStandardMaterial color={character.body_color} />
      </Box>
      {/* Legs */}
      <Box args={[0.4, 1.2, 0.4]} position={[-0.25, -0.85 + bob, 0]}>
        <meshStandardMaterial color={character.body_color} />
      </Box>
      <Box args={[0.4, 1.2, 0.4]} position={[0.25, -0.85 + bob, 0]}>
        <meshStandardMaterial color={character.body_color} />
      </Box>
    </group>
  );
};

export const Scene = ({ scene, character, world }: SceneProps) => {
  const frame = useCurrentFrame();
  const spec = getAvatar(character.character_id);
  const expression = scene.character_expression ?? character.face_texture;

  return (
    <Canvas
      camera={{ position: [0, 6, 12], fov: 45 }}
      shadows
      gl={{ antialias: true }}
    >
      <ambientLight intensity={world.lighting.ambient ?? 0.4} />
      <directionalLight
        position={[10, 10, 5]}
        intensity={world.lighting.directional_intensity ?? 1.0}
        castShadow={world.lighting.shadow ?? true}
      />
      <Street palette={world.color_palette} />
      <BlockyAvatar
        character={spec}
        expression={expression}
        frame={frame}
        totalFrames={scene.duration_frames}
      />
      <Text
        html={{ zIndex: 10, pointerEvents: 'none' }}
        center
        style={{
          color: 'white',
          fontSize: 48,
          fontFamily: 'monospace',
          textAlign: 'center',
          textShadow: '2px 2px 4px rgba(0,0,0,0.8)',
        }}
      >
        {scene.text}
      </Text>
    </Canvas>
  );
};

export default Scene;
