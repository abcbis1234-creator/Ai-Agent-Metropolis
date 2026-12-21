import {useVideoConfig, useCurrentFrame, AbsoluteFill} from 'remotion';
import {ThreeCanvas} from '@remotion/three';
import {Scene} from './Scene';
import type {Episode} from './types';

export type VideoProps = {episode: Episode; showCaptions?: boolean};

export function Video({episode, showCaptions = true}: VideoProps) {
  const {width, height, fps} = useVideoConfig();
  const frame = useCurrentFrame();
  const t = frame / fps;
  const caps = episode.captions ?? [];
  const idx = showCaptions ? caps.findIndex(c => t >= c.start_time && t < c.end_time) : -1;
  const start = Math.floor(idx / 3) * 3;
  return (
    <AbsoluteFill style={{background: '#101733'}}>
      <ThreeCanvas width={width} height={height} gl={{antialias: true}} camera={{position: [0, 2, 8], fov: 40}}>
        <Scene episode={episode} frame={frame} />
      </ThreeCanvas>
      {idx >= 0 && (
        <div style={{position: 'absolute', left: '7%', right: '14%', bottom: '23%', display: 'flex',
          justifyContent: 'center', gap: 18, flexWrap: 'wrap', fontFamily: 'sans-serif',
          fontWeight: 900, fontSize: 68, textTransform: 'uppercase',
          WebkitTextStroke: '13px #13142b', paintOrder: 'stroke fill', textShadow: '0 9px 0 #13142b'}}>
          {caps.slice(start, start + 3).map((c, i) => (
            <span key={start + i} style={{color: start + i === idx ? '#ffe157' : 'white', overflowWrap: 'anywhere', maxWidth: '100%'}}>
              {c.word}
            </span>
          ))}
        </div>
      )}
    </AbsoluteFill>
  );
}
