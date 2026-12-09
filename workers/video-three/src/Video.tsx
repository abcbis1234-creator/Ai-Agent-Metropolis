import { useVideoConfig, useCurrentFrame, AbsoluteFill, Sequence } from '@remotion/renderer';
import { Canvas } from '@react-three/fiber';
import { Scene } from './Scene';
import { AnimatedCaptions, markEmphasis, getPreset, smartWrap } from 'remotion-captioneer';

// Safe zone constants for 9:16 vertical video (TikTok/Reels/Shorts).
// Based on short-form-captions guidelines: avoid top 10%, bottom 20%, right 15%.
const SAFE_ZONE = {
  left: 0.055,   // 5.5% from left
  top: 0.10,     // 10% from top
  right: 0.85,   // 15% from right (0.85 = 85% = leave 15% on right)
  bottom: 0.80,  // 20% from bottom
};

// Convert word timestamps to remotion-captioneer CaptionData format.
function wordsToCaptionData(words: Array<{ text: string; start: number; end: number }>, fps = 30) {
  return words.map((w) => ({
    word: w.text.trim(),
    startTime: w.start,
    endTime: w.end,
  }));
}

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
            animation="pop" // pop, karaoke, typewriter, bounce, wave, glow, etc.
            activeStyle="pop"
            // Safe zone is handled by container positioning above.
            // For per-word emphasis styling:
            emphasisStyle="scale" // scale, color, background, underline
            // Preset from remotion-captioneer:
            // preset={getPreset('Karaoke')}
          />
        </div>
      )}
    </div>
  );
}