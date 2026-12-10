import { useVideoConfig, useCurrentFrame, AbsoluteFill, Sequence } from '@remotion/renderer';
import { Canvas } from '@react-three/fiber';
import { Scene } from './Scene';

// Main Remotion composition. Renders one frame at a time based on episode data.
// Props are passed via --props when running `remotion render`.
type VideoProps = {
  episode: {
    title: string;
    characters: Array<{ id: string; color: string; face_texture: string }>;
    scenes: Array<{ scene_id: string; text: string; camera_move: string; duration_frames: number }>;
    audioWords?: Array<{ text: string; start: number; end: number }>; // From Edge TTS
  };
};

// Simple safe zone constants (TikTok/Reels/Shorts 9:16)
const SAFE_ZONE = {
  left: 0.1,
  right: 0.9,
  top: 0.1,
  bottom: 0.9,
};

export function Video({ episode }: VideoProps) {
  const { width, height, fps, durationInFrames } = useVideoConfig();
  const frame = useCurrentFrame();

  return (
    <div style={{ width, height, background: '#0b0d12', position: 'relative', overflow: 'hidden' }}>
      <AbsoluteFill>
        <Sequence
          style={{ width, height }}
          framesInSequence={durationInFrames}
          fps={fps}
          width={width}
          height={height}
        >
          <Scene episode={episode} frame={frame} durationFrames={durationInFrames} />
        </Sequence>
      </AbsoluteFill>
    </div>
  );
}