import { useVideoConfig, useCurrentFrame, AbsoluteFill, Sequence } from 'remotion';
import { ThreeCanvas } from '@remotion/three';
import { Scene } from './Scene';

type Caption = { word: string; start_time: number; end_time: number };
type VideoProps = { episode: any };

export function Video({ episode }: VideoProps) {
  const { width, height, fps, durationInFrames } = useVideoConfig();
  const frame = useCurrentFrame();
  const t = frame / fps;
  const caps: Caption[] = Array.isArray(episode?.captions) ? episode.captions : [];
  const idx = caps.findIndex((c) => t >= c.start_time && t < c.end_time);
  const window = idx >= 0 ? caps.slice(Math.max(0, idx - 1), idx + 3) : [];

  return (
    <div style={{ width, height, background: '#0b0d12', position: 'relative', overflow: 'hidden' }}>
      <AbsoluteFill>
        <Sequence style={{ width, height }} durationInFrames={durationInFrames} width={width} height={height}>
          <ThreeCanvas width={width} height={height} gl={{ antialias: true }} camera={{ position: [6, 5, 8], fov: 45 }}>
            <Scene episode={episode} frame={frame} fps={fps} />
          </ThreeCanvas>
        </Sequence>
      </AbsoluteFill>
      {idx >= 0 && (
        <div style={{ position: 'absolute', left: '6%', right: '6%', bottom: '16%', display: 'flex', justifyContent: 'center', gap: 10, flexWrap: 'wrap', fontFamily: 'system-ui, sans-serif' }}>
          {window.map((c, wi) => {
            const isActive = wi === Math.min(1, idx) || (idx === 0 && wi === 0);
            return (
              <span key={`${c.start_time}-${wi}`} style={{ background: isActive ? '#4f8cff' : 'rgba(15,23,42,0.82)', color: '#ffffff', fontSize: isActive ? 46 : 34, fontWeight: 800, padding: '4px 12px', borderRadius: 10, transform: isActive ? 'scale(1.12)' : 'scale(1)' }}>
                {c.word}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}
