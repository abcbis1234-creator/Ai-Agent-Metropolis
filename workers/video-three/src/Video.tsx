// Video.tsx — Remotion composition mapping episode scenes into <Series>.
// Renders each scene as a <Scene> frame-range, then stitches into one MP4.

import { useCurrentFrame, Series, Sequence, useVideoConfig } from '@remotion/react';
import { Scene } from './Scene.tsx';

interface VideoProps {
  episode: {
    title: string;
    scenes: Array<{
      scene_id: string;
      text: string;
      camera_move: string;
      character_expression: string;
      duration_frames: number;
      location_id: string;
    }>;
    characters: Array<{
      character_id: string;
      body_color: string;
      face_texture: string;
    }>;
  };
  world: {
    lighting: { ambient: number; directional: number; shadow: boolean };
    color_palette: Record<string, string>;
  };
}

// Calculate cumulative frame offsets for each scene
const sceneOffsets = (scenes: VideoProps['episode']['scenes']): number[] => {
  const offsets: number[] = [];
  let offset = 0;
  for (const s of scenes) {
    offsets.push(offset);
    offset += s.duration_frames;
  }
  return offsets;
};

export const Video = ({ episode, world }: VideoProps) => {
  const { duration } = useVideoConfig();
  const offsets = sceneOffsets(episode.scenes);
  const totalFrames = offsets.reduce(
    (acc, _, i) => acc + episode.scenes[i]?.duration_frames ?? 0,
    0
  );

  return (
    <Series>
      {episode.scenes.map((scene, i) => {
        const offset = offsets[i];
        const char = episode.characters?.[i % episode.characters.length] ?? episode.characters[0];

        return (
          <Sequence
            key={scene.scene_id}
            from={offset}
            durationInFrames={scene.duration_frames}
          >
            <Scene
              scene={scene}
              character={char}
              world={world}
            />
          </Sequence>
        );
      })}
    </Series>
  );
};

export default Video;
