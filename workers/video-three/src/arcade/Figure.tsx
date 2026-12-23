import { Brick, Oval, Star } from './Vinyl';
import { Face, type Mood } from './Face';
import type { Actor } from '../types';

const ink = '#29203c',
  cream = '#fff4db';
function Hair({ girl }: { girl: boolean }) {
  const dark = girl ? '#321c47' : '#502239',
    light = girl ? '#55245b' : '#74323c';
  return (
    <>
      <Brick at={[0, 0.18, -0.21]} size={[1.81, 1.51, 1.19]} color={dark} r={0.49} />
      {[-1, 1].map((s) => (
        <group key={s}>
          <Oval
            at={[s * 0.739, 0.155, 0.237]}
            size={[0.171, 0.511, 0.354]}
            color={dark}
            tilt={[0, 0, s * 0.14]}
          />
          {girl && (
            <>
              <Oval at={[s * 0.815, 0.704, -0.17]} size={[0.429, 0.46, 0.467]} color={dark} />
              {[-1, 0, 1].map((j) => (
                <Oval
                  key={j}
                  at={[s * (0.868 + 0.155 * j), 0.724, 0.056]}
                  size={[0.247, 0.389, 0.286]}
                  color={j === 0 ? light : dark}
                  tilt={[0, 0, -s * 0.55]}
                />
              ))}
              <Oval
                at={[s * 0.653, 0.652, 0.176]}
                size={[0.2, 0.36, 0.33]}
                color="#ff486e"
                tilt={[0, 0, 0.7 * s]}
              />
            </>
          )}
        </group>
      ))}
      {girl ? (
        <group>
          <Oval at={[0, 0.605, 0.057]} size={[0.89, 0.38, 0.76]} color={dark} />
          <Oval at={[-0.255, 0.546, 0.522]} size={[0.63, 0.24, 0.254]} color={light} tilt={[0, 0, 0.365]} />
          <Oval at={[0.518, 0.525, 0.472]} size={[0.42, 0.235, 0.256]} color={dark} tilt={[0, 0, -0.508]} />
          <Oval at={[-0.496, 0.38, 0.552]} size={[0.3, 0.103, 0.119]} color={dark} tilt={[0, 0, 0.65]} />
          <Oval at={[0.5, 0.424, 0.558]} size={[0.27, 0.125, 0.18]} color={light} tilt={[0, 0, -0.72]} />
          <Star at={[-0.638, 0.42, 0.717]} r={0.181} color="#ffce39" turn={0.12} />
          <Star at={[-0.421, 0.552, 0.762]} r={0.092} color="#fff4ba" />
        </group>
      ) : (
        <>
          {[-2, -1, 0, 1, 2].map((j) => (
            <Oval
              key={j}
              at={[j * 0.289, 0.451 + Math.abs(j) * 0.017, 0.54]}
              size={[0.244, 0.236, 0.195]}
              color={j % 2 ? light : dark}
              tilt={[0, 0, -0.4]}
            />
          ))}
          <group position={[0, 0.73, 0]} rotation-z={-0.11} rotation-y={-0.18}>
            <Oval at={[0, 0.05, 0]} size={[0.966, 0.52, 0.814]} color="#2159bd" />
            <Brick at={[0, -0.042, 0]} size={[1.921, 0.28, 1.65]} color="#3064d8" r={0.131} />
            <Oval at={[0.012, -0.149, 0.593]} size={[0.96, 0.085, 0.613]} color="#1951bc" />
            <Oval at={[0.012, -0.129, 0.607]} size={[0.96, 0.069, 0.609]} color="#387aff" />
            <Star at={[0.15, 0.087, 0.808]} r={0.183} color="#ffcb34" />
            <Oval at={[0, 0.553, 0]} size={[0.103, 0.061, 0.099]} color="#ffcc57" />
          </group>
        </>
      )}
    </>
  );
}

export function Figure({
  actor,
  girl,
  mood,
  frame,
  turn = 0,
  tilt = 0,
  nod = 0,
  lift = 0,
  reach = 0,
  stride = 0,
  gaze = 0,
  talk = 0,
  hug = 0,
}: {
  actor: Actor;
  girl: boolean;
  mood: Mood;
  frame: number;
  turn?: number;
  tilt?: number;
  nod?: number;
  lift?: number;
  reach?: number;
  stride?: number;
  gaze?: number;
  talk?: number;
  hug?: number;
}) {
  const skin = actor.skin || '#ffbc82',
    coat = actor.color,
    trim = girl ? '#ad1348' : '#d96518';
  const cycle = (frame + (girl ? 23 : 71)) % 109,
    blink = Math.max(0, 1 - Math.abs(cycle - 3) / 2.6);
  const breath = 0.021 * Math.sin(frame * 0.126 + (girl ? 1 : 0));
  return (
    <group rotation-y={turn} position={[0, 0.081 * Math.abs(stride), 0]}>
      {[-1, 1].map((s) => (
        <group
          key={s}
          position={[s * 0.251, 0.93, 0]}
          rotation-x={s * stride * 0.77 - 0.13 - 0.34 * lift}
          rotation-z={s * (0.035 + 0.14 * lift)}
        >
          <Brick at={[0, -0.297, 0]} size={[0.451, 0.638, 0.52]} color={ink} r={0.13} />
          <Brick at={[0, -0.669, 0.067]} size={[0.484, 0.329, 0.762]} color={coat} r={0.147} />
          <Brick at={[0, -0.791, 0.077]} size={[0.5, 0.158, 0.785]} color={cream} r={0.064} />
          <Brick at={[0, -0.668, 0.303]} size={[0.474, 0.214, 0.358]} color={cream} r={0.101} />
          {[-1, 1].map((j) => (
            <Brick
              key={j}
              at={[0, -0.541, 0.174 + j * 0.059]}
              size={[0.296, 0.036, 0.049]}
              color={cream}
              r={0.018}
            />
          ))}
        </group>
      ))}
      <group position={[0, breath, 0]} rotation-z={tilt * 0.23}>
        <Brick at={[0, 1.333, 0]} size={[1.055, 0.964, 0.79]} color={coat} r={0.205} gloss={0.43} />
        <Brick at={[0, 0.932, 0]} size={[1.011, 0.172, 0.747]} color={trim} r={0.07} />
        <Brick at={[0, 1.157, 0.391]} size={[0.673, 0.303, 0.104]} color={coat} r={0.051} />
        <Oval at={[0, 1.771, -0.079]} size={[0.72, 0.301, 0.591]} color={trim} gloss={0.5} />
        <Oval at={[0, 1.783, 0.018]} size={[0.67, 0.224, 0.583]} color={coat} gloss={0.48} />
        <Star at={[0, 1.2, 0.46]} r={0.116} color={cream} />
        {[-1, 1].map((s) => {
          const arm = Math.max(0, reach * (s === (girl ? -1 : 1) ? 1 : 0.22));
          return (
            <group key={s}>
              <Brick
                at={[s * 0.161, 1.5, 0.419]}
                size={[0.037, 0.328, 0.04]}
                color={cream}
                r={0.018}
                tilt={[0, 0, 0.114 * s]}
              />
              <Oval at={[s * 0.181, 1.353, 0.439]} size={[0.039, 0.061, 0.034]} color="#ffde9a" />
              <group
                position={[s * 0.515, 1.613, 0]}
                rotation-y={-s * hug * 1.14}
                rotation-x={-0.11 - s * stride * 0.69 - 0.67 * arm - 0.8 * hug}
                rotation-z={
                  s * (0.249 + lift * 0.62 + arm * 1.56 + hug * 1.15 + 0.048 * Math.sin(frame * 0.15 + s))
                }
              >
                <Brick at={[0, -0.245, 0]} size={[0.394, 0.788, 0.597]} color={coat} r={0.184} gloss={0.57} />
                <Brick at={[0, -0.581, 0]} size={[0.408, 0.174, 0.555]} color={trim} r={0.074} />
                <Oval at={[0, -0.774, 0.028]} size={[0.207, 0.229, 0.234]} color={skin} />
                <Oval at={[-s * 0.144, -0.733, 0.164]} size={[0.091, 0.119, 0.097]} color={skin} />
              </group>
            </group>
          );
        })}
        <group
          position={[0, 2.528, 0]}
          rotation-z={tilt}
          rotation-x={nod + 0.022 * Math.sin(frame * 0.098)}
          rotation-y={gaze * 0.17}
        >
          <Brick at={[0, 0, 0]} size={[1.664, 1.399, 1.3]} r={0.338} color={skin} gloss={0.42} />
          {[-1, 1].map((s) => (
            <group key={s}>
              <Oval at={[s * 0.818, -0.126, 0.165]} size={[0.13, 0.185, 0.136]} color={skin} />
              {girl && <Oval at={[s * 0.84, -0.263, 0.247]} size={[0.071, 0.078, 0.073]} color="#ffca37" />}
            </group>
          ))}
          <Hair girl={girl} />
          <Face mood={mood} girl={girl} blink={blink} gaze={gaze} talk={talk} />
          {mood === 'crying' && (
            <Oval
              at={[0.36, -0.278 - 0.221 * ((frame % 45) / 45), 0.658]}
              size={[0.047, 0.063, 0.029]}
              color="#80e7ff"
            />
          )}
        </group>
      </group>
    </group>
  );
}
