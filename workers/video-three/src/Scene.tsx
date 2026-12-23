import {Arcade} from './arcade/Arcade';
import {useLayoutEffect} from 'react';
import {useThree} from '@react-three/fiber';
import type {Episode, Shot} from './types';
import {Town, Citizen, Lantern, type CitizenFocus} from './Town';

// World-space spacing between cast members. Mirrored in the shot planner's
// prop-light cues so lanterns flank the speaker.
const CAST_SPACING = 2.2;
const castX = (index: number, count: number) => (index - (count - 1) / 2) * CAST_SPACING;

export function framingOf(shot: Shot): 'wide' | 'medium' | 'close' {
  return shot.framing ?? (shot.camera_move === 'static' ? 'wide' : 'medium');
}

function Camera({shot, x, progress, count}: {shot: Shot; x: number; progress: number; count: number}) {
  const camera = useThree(state => state.camera);
  const framing = framingOf(shot);
  const move = shot.camera_move;

  useLayoutEffect(() => {
    const wide = framing === 'wide';
    const close = framing === 'close';
    const baseDistance = wide ? Math.max(11.2, count * 5.1) : close ? 5.65 : 7.5;
    const targetX = wide ? 0 : close ? x : x * 0.5;
    const targetY = wide ? 1.42 : close ? 1.88 : 1.68;
    const p = Math.max(0, Math.min(1, progress));

    let distance = baseDistance;
    let camX = targetX;
    let camY = wide ? 2.62 : 1.92;
    let lookX = targetX;
    let roll = 0;

    switch (move) {
      case 'crash_zoom': {
        // Accelerating push + handheld shake near impact.
        const z = p * p * p;
        distance = baseDistance * (1.24 - 0.42 * z);
        camY = (wide ? 2.45 : 1.9) + 0.1 * z;
        const shake = Math.max(0, p - 0.55) / 0.45;
        camX += Math.sin(p * 95) * 0.045 * shake;
        camY += Math.sin(p * 127) * 0.03 * shake;
        roll = Math.sin(p * 61) * 0.025 * shake;
        break;
      }
      case 'dolly': {
        // Smooth push with a slight orbit around the subject.
        distance = baseDistance * (1.2 - 0.3 * p);
        camX = targetX + Math.sin(p * Math.PI) * (x >= 0 ? 0.65 : -0.65);
        camY = 2.04 - 0.14 * p;
        break;
      }
      case 'push_in': {
        // Start off-axis and glide in toward the speaker.
        distance = baseDistance * (1.15 - 0.22 * p);
        camX = targetX + (1 - p) * (x >= 0 ? -0.95 : 0.95);
        camY = 2.02 - 0.16 * p;
        break;
      }
      case 'whip_pan': {
        // Fast lateral swipe that settles on the speaker.
        const ease = 1 - Math.pow(1 - Math.min(1, p * 3.2), 3);
        camX = targetX - 4.2 * (1 - ease);
        lookX = targetX - 1.5 * (1 - ease);
        roll = 0.07 * (1 - ease);
        distance = baseDistance * 0.98;
        break;
      }
      case 'dutch_creep': {
        // Slow sideways drift with a growing dutch tilt.
        roll = -0.075 + 0.17 * p;
        camX = targetX + Math.sin(p * 1.8) * 0.4;
        camY = 2.0 - 0.12 * p;
        distance = baseDistance * (1.03 - 0.08 * p);
        break;
      }
      default: {
        // static: subtle handheld breathing so the frame never feels frozen.
        camX = targetX + Math.sin(progress * Math.PI * 2) * 0.06;
        camY += Math.sin(progress * Math.PI) * 0.04;
      }
    }

    camera.up.set(0, 1, 0);
    camera.position.set(camX, camY, distance);
    camera.lookAt(lookX, targetY, 0);
    if (roll) camera.rotateZ(roll);
    camera.updateMatrixWorld();
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
  if (!shot) return <color attach="background" args={['#050818']}/>;
  const progress = local / Math.max(1, shot.duration_frames - 1);
  if (episode.style === "prize") return <Arcade episode={episode} frame={frame} shot={shot} progress={progress}/>;
  const cast = episode.characters ?? [];
  const speaker = cast.findIndex(c => c.id === shot?.character_id);
  const speakerX = speaker < 0 ? 0 : castX(speaker, cast.length);
  const framing = framingOf(shot);

  return <>
    <Camera shot={shot} x={speakerX} progress={progress} count={cast.length}/>
    <Town/>
    {cast.map((actor, i) => {
      const active = speaker === i;
      // Speaker-focused blocking: wide keeps the full cast at full light,
      // medium dims non-speakers, close drops them so attention stays on the speaker.
      const focus: CitizenFocus = active || speaker < 0 || framing === 'wide'
        ? 'lead'
        : framing === 'close' ? 'hidden' : 'support';
      return <Citizen key={actor.id} actor={actor} x={castX(i, cast.length)}
        active={active} frame={frame} progress={progress} shot={shot} focus={focus}/>;
    })}
    {episode.lights?.map((light, i) => <Lantern key={i} light={light} frame={frame}
      size={framing === 'close' ? 0.68 : framing === 'medium' ? 0.85 : 1}/>)}
  </>;
}
