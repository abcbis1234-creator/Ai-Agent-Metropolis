import {useLayoutEffect} from 'react';
import {useThree} from '@react-three/fiber';
import type {Episode, Shot} from './types';
import {Town, Citizen, Lantern} from './Town';

function Camera({shot, x, progress, count}: {shot: Shot; x: number; progress: number; count: number}) {
  const camera = useThree(state => state.camera);
  useLayoutEffect(() => {
    const move = shot.camera_move;
    const framing = shot.framing ?? (move === 'static' ? 'wide' : 'medium');
    const zoom = move === 'crash_zoom' ? 1 + .68 * progress ** 2 :
      move === 'dolly' ? 1 + .24 * progress : move === 'push_in' ? 1 + .15 * progress : 1;
    const wide = framing === 'wide';
    const distance = wide ? Math.max(8, count * 5.75) : framing === 'close' ? 5.3 : 7.3;
    const target = wide ? 0 : x;
    const y = wide ? 1.55 : framing === 'close' ? 2.06 : 1.74;
    const pan = move === 'whip_pan' ? (1 - Math.min(1, progress * 3)) ** 3 * -x : 0;
    camera.position.set(target - x * (wide ? 0 : .45) + pan, wide ? 2.6 : 1.89, distance / zoom);
    camera.lookAt(target + pan, y, 0);
    if (move === 'dutch_creep') camera.rotateZ((progress - .5) * .12);
    camera.updateMatrixWorld();
  }, [camera, count, progress, shot, x]);
  return null;
}

export function Scene({episode, frame}: {episode: Episode; frame: number}) {
  let cumulative = 0;
  let shot: Shot | undefined;
  let local = 0;
  for (const scene of episode.scenes ?? []) {
    const start = scene.start_frame ?? cumulative;
    cumulative = start + scene.duration_frames;
    if (frame >= start && frame < cumulative) {
      shot = scene;
      local = frame - start;
      break;
    }
  }
  if (!shot) return <color attach="background" args={['#05070b']}/>;
  const progress = local / Math.max(1, shot.duration_frames - 1);
  const cast = episode.characters ?? [];
  const position = (i: number) => (i - (cast.length - 1) / 2) * 2.24;
  const speaker = cast.findIndex(c => c.id === shot?.character_id);
  return <>
    <Camera shot={shot} x={speaker < 0 ? 0 : position(speaker)} progress={progress} count={cast.length}/>
    <Town/>
    {cast.map((actor,i) => <Citizen key={actor.id} actor={actor} x={position(i)}
      active={speaker===i} frame={frame} progress={progress} shot={shot}/>)}
    {episode.lights?.map((light,i) => <Lantern key={i} light={light} frame={frame}/>)}
  </>;
}
