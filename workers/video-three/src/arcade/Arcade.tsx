import { useLayoutEffect } from 'react';
import { useThree } from '@react-three/fiber';
import type { Episode, Shot } from '../types';
import { Figure } from './Figure';
import { Brick, Oval, Star, Tube } from './Vinyl';

import { Crane, Token } from './Crane';
import { sample } from './motion.mjs';
import type { Mood } from './Face';
function Room({ set }: { set: string }) {
  return (
    <>
      <color attach="background" args={['#9b379d']} />
      <Brick at={[0, 3, -5]} size={[22, 13, 0.4]} color="#7f389f" r={0.2} />
      {[-3, -2, -1, 0, 1, 2, 3].map((x) => (
        <group key={x}>
          <Brick
            at={[x * 1.41, 3, -4.59]}
            size={[1.32, 12, 0.32]}
            color={x % 2 ? '#51288d' : '#6234a3'}
            r={0.16}
            gloss={0.18}
          />
          {x !== 0 && <Star at={[x * 1.41, 3.8 + (x % 2) * 1.45, -4.08]} r={0.29} color="#ffcc5d" turn={x} />}
        </group>
      ))}
      {[-1, 1].map((s) => (
        <group key={s}>
          <Brick at={[s * 3.43, 3, -2.36]} size={[0.55, 12, 0.55]} color="#ff3980" r={0.21} />
          <Brick at={[s * 3.21, 3, -2.1]} size={[0.1, 12, 0.14]} color="#fff4e8" r={0.05} />
        </group>
      ))}
      {set === 'tray' && (
        <>
          <Brick at={[0, 2.1, -2.61]} size={[13, 6.1, 0.466]} r={0.22} color="#ff4f67" />
          <Brick at={[0, 1.52, -2.31]} size={[6.38, 4.27, 0.45]} r={0.22} color="#ffc952" />
          <Brick at={[0, 1.5, -2.06]} size={[6, 3.98, 0.49]} r={0.24} color="#2a173f" />
          <Brick at={[0, 0.008, 1.64]} size={[8, 0.47, 0.47]} r={0.2} color="#ffa32e" />
        </>
      )}
      {set === 'console' && (
        <>
          <Brick at={[0, 2, -1.05]} size={[10, 7, 0.6]} color="#1652ab" />
          <Brick at={[0, 2, -0.54]} size={[2.04, 2.27, 0.47]} color="#17305f" r={0.2} />
          <Brick at={[0, 2, -0.28]} size={[1.68, 1.85, 0.185]} color="#ff9f20" />
          <Brick at={[0, 2, -0.16]} size={[0.24, 1.51, 0.145]} color="#251633" />
          {[-1, 1].map((s) => (
            <group key={s}>
              <Tube at={[1.76 * s, 0.29, 0]} h={0.34} r={0.52} color="#23203e" />
              <Tube at={[1.76 * s, 0.5, 0]} h={0.22} r={0.44} color="#fa4463" />
              <Star at={[1.73 * s, 2.03, -0.51]} r={0.34} color="#ffde52" />
            </group>
          ))}
        </>
      )}
      <Brick
        at={[0, -0.35, 0]}
        size={[19, 0.67, 11]}
        color={set === 'pit' ? '#d44280' : '#273c87'}
        r={0.24}
      />
      {set === 'pit' &&
        Array.from({ length: 28 }, (_, j) => (
          <Oval
            key={j}
            at={[
              ((j % 14) - 6.5) * 0.8 + (j % 3) * 0.17,
              0.24 + Math.sin(j * 21) * 0.25 + Math.floor(j / 14) * 0.24,
              -1 - Math.floor(j / 14) * 0.78,
            ]}
            size={[0.48, 0.5, 0.5]}
            gloss={0.56}
            color={['#ff7ab6', '#56e9ef', '#ffb82f', '#e99aff', '#ff4b57'][j % 5]}
          />
        ))}
    </>
  );
}
function Shadow({ x, z, height }: { x: number; z: number; height: number }) {
  return (
    <mesh position={[x, 0.001, z]} rotation-x={-Math.PI / 2}>
      <planeGeometry args={[3, 1.75]} />
      <shaderMaterial
        transparent
        depthWrite={false}
        uniforms={{ amount: { value: 0.56 / (1 + Math.max(height, 0) * 2) } }}
        vertexShader={`varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`}
        fragmentShader={`varying vec2 v;uniform float amount;void main(){float a=1.-smoothstep(.0,.48,length(v-.5));gl_FragColor=vec4(.11,.01,.23,amount*a);}`}
      />
    </mesh>
  );
}
function Puppy({ pose, f }: { pose: number[]; f: number }) {
  const [x, y, z, lean] = pose;
  return (
    <group position={[x, y, z]} rotation-z={lean + 0.044 * Math.sin(f * 0.18)}>
      <Brick at={[0, 0.41, 0]} size={[0.76, 0.7, 0.8]} r={0.28} color="#f4a351" />
      <Brick at={[0, 0.93, 0]} size={[1.18, 0.98, 0.89]} r={0.31} color="#ffc177" />
      {[-1, 1].map((s) => (
        <group key={s}>
          <Oval
            at={[s * 0.56, 1.08, 0.04]}
            size={[0.235, 0.438, 0.25]}
            tilt={[0, 0, s * 0.44]}
            color="#743639"
          />
          <Oval at={[s * 0.224, 0.993, 0.436]} size={[0.072, 0.106, 0.056]} color="#19132b" />
          <Oval at={[s * 0.215, 1.036, 0.49]} size={[0.019, 0.025, 0.019]} color="#ffffff" />
          <Oval at={[s * 0.25, 0.193, 0.24]} size={[0.21, 0.19, 0.23]} color="#fff4e3" />
        </group>
      ))}
      <Oval at={[0, 0.79, 0.43]} size={[0.262, 0.18, 0.11]} color="#fff4e3" />
      <Oval at={[0, 0.852, 0.55]} size={[0.109, 0.071, 0.061]} color="#281c31" />
      <Oval at={[0, 0.645, 0.49]} size={[0.07, 0.086, 0.049]} color="#ff5471" />
    </group>
  );
}
export function Arcade({
  episode,
  frame,
  shot,
  progress,
}: {
  episode: Episode;
  frame: number;
  shot: Shot;
  progress: number;
}) {
  const c = useThree((s) => s.camera);
  const stage = shot.stage!;
  useLayoutEffect(() => {
    const [x, y, z, tx, ty, tz, roll] = sample(stage.camera, progress);
    c.position.set(x, y, z);
    c.lookAt(tx, ty, tz);
    c.rotateZ(roll);
    c.updateMatrixWorld();
  }, [c, progress, stage]);
  const syllable = episode.captions.find((w) => w.start_time <= frame / 30 && w.end_time > frame / 30);
  const talk = syllable?.word
    ? Math.sin((Math.PI * (frame / 30 - syllable.start_time)) / (syllable.end_time - syllable.start_time))
    : 0;
  return (
    <>
      <Room set={stage.set ?? 'pit'} />
      {episode.characters.map((actor, i) => {
        if (!Object.hasOwn(stage.poses, actor.id)) return null;
        const track = stage.poses[actor.id];
        const [x, y, z, turn, tilt, nod, reach, walk, gaze, hug] = sample(track, progress);
        const mood =
          (actor.id === shot.character_id ? shot.character_expression : shot.reactions?.[actor.id]) ??
          'neutral';
        return (
          <group key={actor.id}>
            <Shadow x={x} height={y} z={z} />
            <group
              position={[x, y, z]}
              rotation-z={Math.sin(frame * 0.129) * Math.min(0.048, Math.max(0, y * 0.038))}
            >
              <Figure
                actor={actor}
                girl={actor.hair ? actor.hair === 'buns' : actor.hat === 'phones' || (!actor.hat && i === 0)}
                frame={frame}
                mood={mood as Mood}
                turn={turn}
                tilt={tilt}
                nod={nod}
                reach={reach}
                lift={Math.max(0, Math.min(1, y))}
                stride={walk * Math.sin(frame * 0.32)}
                gaze={gaze}
                hug={hug}
                talk={stage.speaker === actor.id ? talk : 0}
              />
            </group>
          </group>
        );
      })}
      {stage.link === 1 && (
        <group position={[0, 1.235 + sample(stage.poses[episode.characters[0].id], progress)[1], 0.851]}>
          <Star at={[0, 0, 0]} r={0.277 + 0.022 * Math.sin(frame * 0.21)} color="#ffca27" />
          {[-1, 1].map((s) => (
            <Brick key={s} at={[s * 0.478, 0, -0.138]} size={[0.84, 0.086, 0.129]} color="#ffcb4e" />
          ))}
        </group>
      )}
      {stage.claw && <Crane values={sample(stage.claw, progress)} wide={stage.link === 1} />}
      {stage.puppy && <Shadow x={sample(stage.puppy, progress)[0]} height={0} z={0.29} />}
      {stage.puppy && <Puppy pose={sample(stage.puppy, progress)} f={frame} />}
      {stage.coin && <Token values={sample(stage.coin, progress)} />}
    </>
  );
}
