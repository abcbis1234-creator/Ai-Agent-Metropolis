import { useVideoConfig, useCurrentFrame, AbsoluteFill, Sequence } from 'remotion';
import { Scene } from './Scene';

type VideoProps = {
  episode: any;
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
