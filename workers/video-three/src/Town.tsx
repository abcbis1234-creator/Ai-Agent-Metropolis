import type {Actor, Shot, Episode} from './types';
import {AdditiveBlending} from 'three';

type Vec = [number, number, number];

// Multiply a #rrggbb color to dim background cast without changing materials.
function shade(color: string, factor: number): string {
  if (!/^#[0-9a-f]{6}$/i.test(color)) return color;
  const n = parseInt(color.slice(1), 16);
  const r = Math.max(0, Math.min(255, Math.round(((n >> 16) & 255) * factor)));
  const g = Math.max(0, Math.min(255, Math.round(((n >> 8) & 255) * factor)));
  const b = Math.max(0, Math.min(255, Math.round((n & 255) * factor)));
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

function Block({at, size, color, glow = false, tilt = 0}: {
  at: Vec; size: Vec; color: string; glow?: boolean; tilt?: number;
}) {
  return <mesh position={at} rotation-z={tilt}>
    <boxGeometry args={size}/>
    {glow
      ? <meshBasicMaterial color={color} toneMapped={false}/>
      : <meshLambertMaterial color={color}/>}
  </mesh>;
}

// Additive halo around emissive blocks: fake bloom for neon glow without postprocessing.
function Glow({at, size, color, opacity = 0.22}: {
  at: Vec; size: Vec; color: string; opacity?: number;
}) {
  return <mesh position={at}>
    <boxGeometry args={size}/>
    <meshBasicMaterial color={color} transparent opacity={opacity} blending={AdditiveBlending}
      depthWrite={false} toneMapped={false}/>
  </mesh>;
}

const WINDOW_COLORS = ['#ffb15c', '#ffe27a', '#ff5fa2', '#5ee7ff'];
const NEON_TRIMS = ['#ff5fa2', '#5ee7ff', '#ffb15c', '#ffd447'];

export function Town() {
  return <>
    <color attach="background" args={['#050818']}/>
    {/* Night-city sky: deep navy with a warm neon horizon glow behind the skyline. */}
    <mesh position={[0,5,-20]}>
      <planeGeometry args={[90,42]}/>
      <shaderMaterial
        toneMapped={false}
        vertexShader={`varying vec2 vUv;
          void main(){vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`}
        fragmentShader={`varying vec2 vUv;
          void main(){
            vec3 top = vec3(.015,.022,.085);
            vec3 mid = vec3(.052,.048,.22);
            vec3 horizon = vec3(.30,.10,.32);
            vec3 col = mix(horizon, mid, smoothstep(.02,.32,vUv.y));
            col = mix(col, top, smoothstep(.34,.96,vUv.y));
            float glow = exp(-pow((vUv.x-.5)*2.7,2.0)) * exp(-pow((vUv.y-.27)*8.0,2.0));
            col += vec3(1.0,.36,.16) * glow * .95;
            float haze = exp(-pow((vUv.x-.5)*1.4,2.0)) * exp(-pow((vUv.y-.34)*4.0,2.0));
            col += vec3(.9,.18,.42) * haze * .22;
            gl_FragColor=vec4(col,1.);
            #include <colorspace_fragment>
          }`}/>
    </mesh>
    {/* Stars */}
    {Array.from({length: 70}, (_, i) => {
      const x = ((i * 5.73) % 26) - 13;
      const y = 8.5 + ((i * 3.17) % 10);
      const color = i % 5 === 0 ? '#ffd9a0' : i % 3 === 0 ? '#9fdcff' : '#ffffff';
      return <Block key={`star-${i}`} at={[x, y, -17]} size={[0.05, 0.05, 0.05]} color={color} glow/>;
    })}
    <fog attach="fog" args={['#0a1030', 10, 30]}/>
    <hemisphereLight args={['#5f74ff', '#1a1036', 0.95]}/>
    <directionalLight position={[4, 6, 6]} color="#ffb26b" intensity={2.1}/>
    <directionalLight position={[-5, 3, -4]} color="#47d6ff" intensity={1.7}/>

    {/* Wet asphalt + raised plaza stage with neon edge strips. */}
    <Block at={[0,-0.25,0]} size={[60,.5,34]} color="#0d1230"/>
    <Block at={[0,-0.06,-1.0]} size={[25,.14,8.6]} color="#1b2148"/>
    <Block at={[0,.02,-5.25]} size={[25,.05,.1]} color="#39d5ff" glow/>
    <Block at={[0,.02,3.24]} size={[25,.05,.1]} color="#ff8b4d" glow/>
    {Array.from({length: 9}, (_, i) => (
      <group key={`dash-${i}`}>
        <Block at={[-4.6, .012, -4 + i * 1.1]} size={[.42,.02,.1]} color="#2f3a78" glow/>
        <Block at={[4.6, .012, -4 + i * 1.1]} size={[.42,.02,.1]} color="#2f3a78" glow/>
      </group>
    ))}
    {/* Building reflections on the wet plaza. */}
    {Array.from({length: 5}, (_, i) => (
      <Block key={`reflect-${i}`} at={[(i - 2) * 3.6, .006, 1.2]} size={[2.1, .006, 2.4]}
        color={shade(NEON_TRIMS[i % NEON_TRIMS.length], .22)} glow/>
    ))}

    {/* Neon skyline: dark facades, lit windows, glowing roof trims and vertical signs. */}
    {Array.from({length: 13}, (_, i) => {
      const h = 3.1 + (i * 37 % 11) * .34;
      const x = (i - 6) * 2.65;
      const z = -6.4 - (i % 3) * 1.3;
      const neon = NEON_TRIMS[i % NEON_TRIMS.length];
      return <group key={`building-${i}`} position={[x, 0, z]}>
        <Block at={[0,h/2,0]} size={[2.53,h,2]} color={['#151b43', '#201647', '#0e2543'][i % 3]}/>
        <Block at={[0,h,0]} size={[2.64,.22,2.12]} color="#0b1030"/>
        <Block at={[0,h+.13,0]} size={[2.66,.07,2.14]} color={neon} glow/>
        {/* rooftop antenna */}
        <Block at={[i % 2 ? .6 : -.6, h + .62, 0]} size={[.06,.95,.06]} color="#222a55"/>
        <Block at={[i % 2 ? .6 : -.6, h + 1.1, 0]} size={[.12,.12,.12]} color={i % 2 ? '#ff5fa2' : '#5ee7ff'} glow/>
        {/* lit windows */}
        {Array.from({length: 9}, (_, j) => {
          const dark = (j * 5 + i * 3) % 7 === 0;
          return <Block key={`win-${j}`}
            at={[(j % 3 - 1) * .68, h - .85 - Math.floor(j / 3) * .88, 1.02]}
            size={[.38,.56,.06]}
            color={dark ? '#080d24' : WINDOW_COLORS[(j * 5 + i) % WINDOW_COLORS.length]}
            glow={!dark}/>;
        })}
        {/* ground-floor shopfront awning */}
        <Block at={[0,.42,1.01]} size={[2.18,.5,.06]} color={shade(neon, .3)}/>
        <Block at={[0,.68,1.05]} size={[2.2,.07,.1]} color={neon} glow/>
        {/* vertical neon sign on every third building */}
        {i % 3 === 1 ? <>
          <Block at={[1.08, h * .58, .98]} size={[.14, h * .46, .1]} color={neon} glow/>
          <Glow at={[1.08, h * .58, 1.0]} size={[.52, h * .52, .2]} color={neon} opacity={0.28}/>
        </> : null}
      </group>;
    })}

    {/* Warm street lamps flanking the plaza. */}
    {[-3.6, 3.6].map((x, i) => (
      <group key={`lamp-${i}`} position={[x, 0, -1.9]}>
        <Block at={[0,1.7,0]} size={[.11,3.4,.11]} color="#1a1f47"/>
        <Block at={[0,3.42,.26]} size={[.5,.11,.36]} color="#222a55"/>
        <Block at={[0,3.31,.44]} size={[.36,.2,.32]} color="#ffd58a" glow/>
        <Glow at={[0,3.31,.44]} size={[.95,.8,.9]} color="#ffb15c" opacity={0.24}/>
      </group>
    ))}
  </>;
}

export type CitizenFocus = 'lead' | 'support' | 'hidden';

export function Citizen({actor, x, frame, shot, active, progress, focus = 'lead'}: {
  actor: Actor; x: number; frame: number; shot: Shot; active: boolean; progress: number;
  focus?: CitizenFocus;
}) {
  if (focus === 'hidden') return null;
  const dim = focus === 'support' ? 0.58 : 1;
  const tone = (color: string) => (dim === 1 ? color : shade(color, dim));
  const skin = tone(actor.skin ?? '#f7b185');
  const coat = tone(actor.color || '#14b8a6');
  const hat = actor.hat ?? 'cap';
  const accent = tone(hat === 'phones' ? '#ffd447' : hat === 'none' ? '#c59bff' : '#5ee7ff');
  const hair = tone(hat === 'phones' ? '#3d2549' : hat === 'none' ? '#5a3326' : '#2d1b30');
  const pants = tone('#1b2044');
  const sole = tone('#d9e2ff');

  const expression = (active && shot.character_expression) || shot.reactions?.[actor.id] || actor.face_texture || 'neutral';
  const crying = expression === 'crying';
  const sad = crying || expression === 'fearful';
  const angry = expression === 'angry';
  const surprised = expression === 'shocked' || expression === 'fearful';
  const smug = expression === 'smug';
  const joyful = expression === 'joyful';
  const smile = joyful || smug;
  const blink = !surprised && !smug && !joyful && (frame + (x < 0 ? 37 : 12)) % 97 < 3;
  const eyeHeight = surprised ? .25 : smug || joyful ? .07 : blink ? .03 : .17;

  const breathe = .02 * Math.sin(frame * .105 + x);
  const raise = active ? Math.sin(Math.PI * progress) : 0;
  const reactionBounce = !active && joyful ? Math.abs(Math.sin(frame * .22 + x)) * .05 : 0;
  const baseRotY = x === 0 ? 0 : Math.sign(x) * (active ? .05 : .24);

  return <group position={[x, 0, active ? .12 : 0]} rotation-y={baseRotY}>
    {/* contact shadow + focus ring under the active speaker */}
    <mesh rotation-x={-Math.PI/2} position={[0,.018,0]} scale={[1,.56,1]}>
      <circleGeometry args={[.86,24]}/>
      <meshBasicMaterial color="#040614" transparent opacity={.58} depthWrite={false}/>
    </mesh>
    {active && <mesh rotation-x={-Math.PI/2} position={[0,.02,0]} scale={[1.35,.78,1]}>
      <ringGeometry args={[.62,.78,32]}/>
      <meshBasicMaterial color={accent} transparent opacity={.5} blending={AdditiveBlending}
        depthWrite={false} toneMapped={false}/>
    </mesh>}
    <group position={[0, breathe + reactionBounce, 0]}>
      {/* legs and glowing boots */}
      {[-1, 1].map(side => <group key={`leg-${side}`}>
        <Block at={[side * .245, .52, 0]} size={[.42, .78, .46]} color={pants}/>
        <Block at={[side * .245, .13, .05]} size={[.46, .22, .62]} color="#12162f"/>
        <Block at={[side * .245, .06, .13]} size={[.44, .07, .5]} color={sole} glow/>
        <Block at={[side * .245, .31, .235]} size={[.2, .07, .03]} color={accent} glow/>
      </group>)}

      {/* torso: jacket, collar, pocket, glowing chest core */}
      <Block at={[0, 1.16, 0]} size={[1.0, .92, .62]} color={coat}/>
      <Block at={[0, .84, .325]} size={[.52, .2, .05]} color={shade(coat, .68)}/>
      <Block at={[0, 1.64, 0]} size={[1.06, .2, .72]} color={shade(coat, .8)}/>
      <Block at={[0, 1.28, .33]} size={[.26, .26, .04]} color={accent} glow tilt={Math.PI / 4}/>
      <Glow at={[0, 1.28, .36]} size={[.58, .58, .12]} color={accent} opacity={0.26}/>

      {/* arms: idle sway, wave/reach actions, reaction poses */}
      {[-1, 1].map(side => {
        const waveSide = Math.sign(x) || 1;
        const waving = active && shot.action === 'wave' && side === waveSide;
        const reaching = active && shot.action === 'reach' && side === waveSide;
        const reactArms = !active && (surprised || joyful) ? .36 : 0;
        const armRotationZ = waving ? side * (2.15 + .34 * Math.sin(frame * .38)) : side * (.1 + reactArms);
        const armRotationX = reaching ? -1.25 * raise : -.12 + .06 * Math.sin(frame * .15 + side + x);
        return <group key={`arm-${side}`} position={[side * .66, 1.5, 0]}
          rotation-x={armRotationX} rotation-z={armRotationZ}>
          <Block at={[0, -.26, 0]} size={[.34, .72, .5]} color={coat}/>
          <Block at={[0, -.665, 0]} size={[.355, .11, .52]} color={accent} glow/>
          <Block at={[0, -.86, 0]} size={[.32, .28, .42]} color={skin}/>
        </group>;
      })}

      {/* head + expressions */}
      <group position={[0, 1.74, 0]}
        rotation-x={active && shot.action === 'look_up' ? -.34 * raise : .03 * Math.sin(frame * .11 + x)}
        rotation-z={sad ? .1 : active ? -.05 * raise : 0}>
        <Block at={[0, .42, 0]} size={[1.12, 1.0, .92]} color={skin}/>
        {[-1, 1].map(side => <Block key={`ear-${side}`} at={[side * .58, .4, 0]} size={[.1, .24, .24]} color={skin}/>)}
        <Block at={[0, .88, -.05]} size={[1.2, .26, 1.02]} color={hair}/>
        <Block at={[-.51, .62, .28]} size={[.2, .42, .34]} color={hair}/>

        {hat === 'cap' ? <>
          <Block at={[0, 1.0, 0]} size={[1.22, .3, 1.02]} color={shade(coat, .85)}/>
          <Block at={[0, .9, .62]} size={[1.16, .1, .5]} color={shade(coat, .68)}/>
          <Block at={[0, 1.02, .515]} size={[.22, .16, .04]} color={accent} glow/>
          <Glow at={[0, 1.02, .56]} size={[.5, .42, .12]} color={accent} opacity={0.2}/>
        </> : hat === 'phones' ? <>
          <Block at={[0, 1.06, -.02]} size={[1.32, .13, .44]} color="#20264f"/>
          {[-1, 1].map(side => <group key={`cup-${side}`}>
            <Block at={[side * .64, .58, 0]} size={[.22, .72, .6]} color={shade(coat, .76)}/>
            <Block at={[side * .72, .58, .06]} size={[.08, .46, .4]} color={accent} glow/>
          </group>)}
          <Block at={[0, .98, .3]} size={[.44, .2, .5]} color={hair}/>
        </> : <>
          <Block at={[0, 1.04, -.04]} size={[.62, .3, .62]} color={hair}/>
          <Block at={[-.28, .8, .44]} size={[.44, .22, .14]} color={hair} tilt={.18}/>
          <Block at={[.3, .82, .43]} size={[.32, .18, .12]} color={hair} tilt={-.16}/>
        </>}

        {[-1, 1].map(side => <Block key={`brow-${side}`} at={[side * .25, .625, .476]}
          size={[.21, .05, .025]} color={hair}
          tilt={side * (sad ? -.34 : angry ? .4 : surprised ? -.16 : smug ? .12 : .04)}/>)}
        {[-1, 1].map(side => <group key={`eye-${side}`}>
          <Block at={[side * .24, .43, .468]} size={[.16, eyeHeight, .035]} color={smug ? '#3a2233' : '#1c1630'}/>
          {!blink && !smug && !joyful && <Block at={[side * .24 - .028, .43 + eyeHeight * .22, .49]}
            size={[.052, .06, .02]} color="#ffffff" glow/>}
          {surprised && <Block at={[side * .24, .43, .495]} size={[.065, .065, .02]} color={accent} glow/>}
          {crying && <Block at={[side * .24, .3 - ((frame + (side > 0 ? 11 : 0)) % 26) * .012, .482]}
            size={[.07, .16, .03]} color="#7fe3ff" glow/>}
        </group>)}
        {(joyful || smug) && [-1, 1].map(side => <Block key={`cheek-${side}`}
          at={[side * .36, .29, .466]} size={[.16, .07, .02]} color="#ff8d7a" glow/>)}
        {surprised ? <Block at={[0, .19, .478]} size={[.16, .18, .03]} color="#3b1528"/>
          : smile ? <>
            <Block at={[0, .2, .478]} size={[.2, .05, .03]} color="#3b1528"/>
            <Block at={[-.14, .235, .478]} size={[.08, .05, .026]} color="#3b1528" tilt={-.6}/>
            <Block at={[.14, .235, .478]} size={[.08, .05, .026]} color="#3b1528" tilt={.6}/>
          </>
          : sad || angry ? <>
            <Block at={[0, .22, .478]} size={[.2, .05, .03]} color="#3b1528"/>
            <Block at={[-.13, .18, .478]} size={[.075, .045, .026]} color="#3b1528" tilt={.55}/>
            <Block at={[.13, .18, .478]} size={[.075, .045, .026]} color="#3b1528" tilt={-.55}/>
          </>
          : <Block at={[0, .2, .478]} size={[.2, .045, .028]} color="#3b1528"/>}
      </group>
    </group>
  </group>;
}

export function Lantern({light, frame, size = 1}: {
  light: NonNullable<Episode['lights']>[number]; frame: number; size?: number;
}) {
  const keys = light.keys ?? [];
  if (!keys.length) return null;
  const next = keys.findIndex(k => frame < k.frame);
  const a = keys[next < 0 ? keys.length - 1 : Math.max(0, next - 1)];
  const b = keys[next] ?? a;
  const t = a === b ? 0 : (frame - a.frame) / (b.frame - a.frame);
  const at = (key: 'x' | 'y' | 'z' | 'scale') => a[key] + (b[key] - a[key]) * t * t * (3 - 2 * t);
  const scale = at('scale') * size;
  if (scale <= 0) return null;
  return <group position={[at('x'), at('y') + .05 * Math.sin(frame * .16), at('z')]} scale={scale}>
    <pointLight color={light.color} intensity={2.4 * scale} distance={4.5} decay={1.8}/>
    <group rotation={[.38, frame * .05, .55]}>
      <Block at={[0, 0, 0]} size={[.32, .32, .32]} color={light.color} glow/>
      <Block at={[0, 0, 0]} size={[.4, .08, .4]} color="#fff2d0" glow/>
      {/* soft additive halo, small enough to read as a floating lantern */}
      <mesh>
        <boxGeometry args={[.54, .54, .54]}/>
        <meshBasicMaterial color={light.color} transparent opacity={.14} depthWrite={false}
          blending={AdditiveBlending} toneMapped={false}/>
      </mesh>
      {Array.from({length: 6}, (_, i) => <Block key={i}
        at={[.34 * Math.cos(i * 2.4 + frame * .04), .34 * Math.sin(i * 2.4 + frame * .04), .2 * Math.sin(i * 3.1 + frame * .1)]}
        size={[.036, .036, .036]} color="#fff8b6" glow/>)}
    </group>
  </group>;
}
