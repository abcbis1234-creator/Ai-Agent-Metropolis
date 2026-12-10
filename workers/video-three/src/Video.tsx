import { useVideoConfig, useCurrentFrame, AbsoluteFill, Sequence } from '@remotion/renderer';
import { Canvas } from '@react-three/fiber';
import { Scene } from './Scene';
import { AnimatedCaptions, markEmphasis, getPreset, smartWrap } from 'remotion-captioneer';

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

export function Video({ episode }: VideoProps) {
  const { width, height, fps, durationInFrames } = useVideoConfig();
  const frame = useCurrentFrame();

  // Build caption data from Edge TTS word timestamps.
  const captionData = episode.audioWords
    ? markEmphasis(wordsToCaptionData(episode.audioWords, fps))
    : [];

  // Wrap long lines for vertical safe zone.
  const wrappedCaptionData = smartWrap(captionData, {
    maxWidth: width * (SAFE_ZONE.right - SAFE_ZONE.left) * 0.95,
    fontSize: Math.min(width, height) * 0.06,
    fontFamily: 'Inter, system-ui, sans-serif',
  });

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

      {/* Word-synced animated captions with safe zone positioning. */}
      {captionData.length > 0 && (
        <div
          style={{
            position: 'absolute',
            left: width * SAFE_ZONE.left,
            top: height * SAFE_ZONE.top,
            width: width * (SAFE_ZONE.right - SAFE_ZONE.left),
            height: height * (SAFE_ZONE.bottom - SAFE_ZONE.top),
            pointerEvents: 'none',
            zIndex: 10,
          }}
        >
          <AnimatedCaptions
            captions={wrappedCaptionData}
            animation="pop"
            activeStyle="pop"
            emphasisStyle="scale"
            // Preset from remotion-captioneer:
            // preset={getPreset('Karaoke')}
          />
        </div>
      )}
    </div>
  );
}
