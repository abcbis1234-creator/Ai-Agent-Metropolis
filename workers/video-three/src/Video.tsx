import {reviewFrames} from './arcade/motion.mjs';
import {useMemo} from 'react';
import {useVideoConfig, useCurrentFrame, AbsoluteFill} from 'remotion';
import {ThreeCanvas} from '@remotion/three';
import {Scene} from './Scene';
import {buildCaptionGroups, captionStateAt} from './captions.mjs';
import type {Episode, Shot, ShotCard} from './types';

export type VideoProps = {review?:boolean; episode: Episode; showCaptions?: boolean; showCards?: boolean};

function shotAt(scenes: Shot[] | undefined, frame: number): {shot: Shot | null; local: number} {
  let cumulative = 0;
  for (const scene of scenes ?? []) {
    const start = scene.start_frame ?? cumulative;
    cumulative = start + scene.duration_frames;
    if (frame >= start && frame < cumulative) return {shot: scene, local: frame - start};
  }
  return {shot: null, local: 0};
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
const easeOutCubic = (t: number) => 1 - Math.pow(1 - clamp01(t), 3);

function CardOverlay({card, local, duration, fps}: {
  card: ShotCard; local: number; duration: number; fps: number;
}) {
  const accent = card.accent ?? '#ffb15c';
  const centered = card.position === 'center';
  const enter = easeOutCubic(local / Math.max(1, Math.round(fps * 0.35)));
  const exit = clamp01((duration - local - 1) / Math.max(1, Math.round(fps * 0.18)));
  const opacity = Math.min(enter, exit);
  if (opacity <= 0) return null;
  return (
    <div style={{
      position: 'absolute', top: centered ? '16%' : '6%', left: centered ? 0 : '6%', right: centered ? 0 : '6%',
      display: 'flex', justifyContent: centered ? 'center' : 'flex-start',
      opacity, transform: `translateY(${(1 - enter) * 28}px) scale(${0.93 + 0.07 * enter})`,
    }}>
      <div style={{
        display: 'flex', flexDirection: 'column', gap: 6, maxWidth: '92%',
        padding: centered ? '22px 38px' : '20px 34px 20px 26px',
        borderRadius: 22,
        background: 'linear-gradient(135deg, rgba(9,13,36,0.94), rgba(20,26,68,0.86))',
        border: `3px solid ${accent}`,
        borderLeft: `14px solid ${accent}`,
        boxShadow: `0 0 38px ${accent}66, 0 20px 46px rgba(0,0,0,0.5)`,
      }}>
        <div style={{
          fontFamily: 'Impact, "Arial Black", "Helvetica Neue", sans-serif',
          fontWeight: 900, fontSize: centered ? 78 : 68, lineHeight: 1.0, letterSpacing: 0.5,
          textTransform: 'uppercase', color: '#ffffff',
          WebkitTextStroke: '2px #070a1e', paintOrder: 'stroke fill',
        }}>{card.title}</div>
        {card.subtitle ? (
          <div style={{
            fontFamily: '"Arial Black", "Helvetica Neue", sans-serif', fontWeight: 800,
            fontSize: 28, letterSpacing: 4, textTransform: 'uppercase', color: accent,
          }}>{card.subtitle}</div>
        ) : null}
      </div>
    </div>
  );
}

export function Video({episode, review=false, showCaptions = true, showCards = true}: VideoProps) {
  const {width, height, fps} = useVideoConfig();
  const current = useCurrentFrame();
  const frames = useMemo(()=>review?reviewFrames(episode.scenes):null,[review,episode.scenes]);
  const frame = frames ? frames[current] : current;
  const t = frame / fps;
  const caps = episode.captions ?? [];
  const groups = useMemo(() => buildCaptionGroups(caps), [caps]);
  const state = showCaptions ? captionStateAt(groups, t) : null;
  const {shot, local} = shotAt(episode.scenes, frame);
  const card = showCards ? shot?.card : undefined;

  const activeWord = state ? state.group.words[state.activeIndex] : null;
  const wordSpan = activeWord ? Math.max(1 / fps, activeWord.end_time - activeWord.start_time) : 1;
  const wordT = activeWord ? clamp01((t - activeWord.start_time) / wordSpan) : 0;
  // Pop the word being spoken; hold steady during short pauses so captions don't flicker.
  const pop = state && !state.holding ? 1 + 0.09 * Math.sin(Math.PI * wordT) : 1;

  return (
    <AbsoluteFill style={{background: '#050818'}}>
      <ThreeCanvas width={width} height={height} gl={{antialias: true}} camera={{position: [0, 2, 9], fov: 40}}>
        <Scene episode={episode} frame={frame}/>
      </ThreeCanvas>

      {card && shot ? (
        <CardOverlay card={card} local={local} duration={shot.duration_frames} fps={fps}/>
      ) : null}

      {state ? (
        <>
          {/* Readability scrim behind the lower-third captions. */}
          <div style={{
            position: 'absolute', left: 0, right: 0, bottom: 0, height: '40%', pointerEvents: 'none',
            background: 'linear-gradient(to top, rgba(4,6,20,0.88) 0%, rgba(4,6,20,0.5) 46%, rgba(4,6,20,0) 100%)',
          }}/>
          <div style={{
            position: 'absolute', left: episode.style==='prize'?'7%':'5%', right: episode.style==='prize'?'14%':'5%', bottom: episode.style==='prize'?'21%':'16%',
            display: 'flex', flexWrap: 'wrap', justifyContent: 'center', alignContent: 'flex-end',
            columnGap: 22, rowGap: 0,
            fontFamily: 'Impact, "Arial Black", "Helvetica Neue", sans-serif', fontWeight: 900,
            fontSize: episode.style==='prize'?74:96, lineHeight: 1.0, letterSpacing: -1, textAlign: 'center', textTransform: 'uppercase',
            WebkitTextStroke: '14px #070a1e', paintOrder: 'stroke fill',
            textShadow: '0 10px 0 #070a1e, 0 0 36px rgba(255,150,70,0.38)',
          }}>
            {state.group.words.map((word, wi) => {
              const isActive = !state.holding && wi === state.activeIndex;
              const isSpoken = wi < state.activeIndex || (state.holding && wi === state.activeIndex);
              return (
                <span key={word.index} style={{
                  color: isActive || (state.holding && wi === state.activeIndex) ? '#ffd447' : isSpoken ? '#eef1ff' : '#ffffff',
                  display: 'inline-block', maxWidth: '100%', overflowWrap: 'anywhere',
                  transform: isActive ? `scale(${pop})` : 'scale(1)',
                  transformOrigin: '50% 80%',
                }}>{word.word}</span>
              );
            })}
          </div>
        </>
      ) : null}
    </AbsoluteFill>
  );
}
