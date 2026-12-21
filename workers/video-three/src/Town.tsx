import type {Actor, Shot, Episode} from './types';

type Vec = [number, number, number];

function Block({at, size, color, glow = false, tilt = 0}: {
  at: Vec; size: Vec; color: string; glow?: boolean; tilt?: number;
}) {
  return <mesh position={at} rotation-z={tilt}>
    <boxGeometry args={size}/>
    {glow ? <meshBasicMaterial color={color} toneMapped={false}/> : <meshLambertMaterial color={color}/>}
  </mesh>;
}

export function Town() {
  return <>
    <color attach="background" args={['#594c97']}/>
    <mesh position={[0,4,-18]}>
      <planeGeometry args={[80,32]}/>
      <shaderMaterial
        vertexShader={`varying vec2 vUv;
          void main(){vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`}
        fragmentShader={`varying vec2 vUv;
          void main(){
            float h=smoothstep(.43,.88,vUv.y);
            gl_FragColor=vec4(mix(vec3(.94,.29,.26), vec3(.038,.036,.22),h),1.);
            #include <colorspace_fragment>
          }`}/>
    </mesh>
    {Array.from({length: 62}, (_,i) =>
      <Block key={i} at={[(i*1.721%14)-7,5+(i*3.13%7),-13]}
        size={[.035,.035,.035]} color="#fff4d0" glow tilt={.64}/>)}
    <fog attach="fog" args={['#af86bb', 8, 24]}/>
    <hemisphereLight args={['#fff1e0', '#be99ed', 1.65]}/>
    <directionalLight position={[-3, 5, 5]} color="#ffedcf" intensity={2.2}/>
    <directionalLight position={[4, 3, -4]} color="#92dbff" intensity={2.4}/>
    <Block at={[0,-.16,0]} size={[46,.3,25]} color="#534c7c"/>
    {Array.from({length: 13}, (_, i) =>
      <Block key={i} at={[i*1.25-7.5,0,0]} size={[.016,.01,12]} color="#332d54"/>)}
    <Block at={[0,.18,-2.1]} size={[40,.36,.48]} color="#27294d"/>
    <Block at={[0,.39,-2.1]} size={[40,.06,.52]} color="#ffb778" glow/>
    {Array.from({length: 13}, (_, i) => {
      const h = 2.8 + (i*37 % 11)*.32;
      const x = (i-6)*2.65;
      return <group key={i} position={[x,0,-6-(i%3)*1.25]}>
        <Block at={[0,h/2,0]} size={[2.53,h,2]} color={['#374178','#462e65','#20496b'][i%3]}/>
        <Block at={[0,h,0]} size={[2.66,.25,2.2]} color="#272541"/>
        <Block at={[0,h+.25,0]} size={[.95,.36,.7]} color="#3f345c"/>
        {Array.from({length: 9}, (_, j) => <Block key={j} at={[(j%3-1)*.65,h-.7-Math.floor(j/3)*.84,1.02]}
          size={[.36,.52,.06]} color={['#ff9b67','#ffde87','#252446','#7ee5f2'][(j*5+i)%4]} glow/>)}
      </group>;
    })}
    {[-3.4,3.4].map(x => <group key={x} position={[x,0,-1.7]}>
      <Block at={[0,1.7,0]} size={[.105,3.4,.105]} color="#252043"/>
      <Block at={[0,3.26,0]} size={[.33,.58,.33]} color="#fff4b1" glow/>
      <Block at={[0,3.6,0]} size={[.5,.1,.5]} color="#262141"/>
    </group>)}
  </>;
}

export function Citizen({actor, x, frame, shot, active, progress}: {
  actor: Actor; x: number; frame: number; shot: Shot; active: boolean; progress: number;
}) {
  const skin = actor.skin ?? '#f6ac79';
  const coat = actor.color || '#12b8c2';
  const hair = actor.hat === 'phones' ? '#3d2549' : '#382036';
  const expression = (active && shot.character_expression) || shot.reactions?.[actor.id] || actor.face_texture;
  const sad = expression === 'crying' || expression === 'fearful';
  const surprised = expression === 'shocked' || expression === 'fearful';
  const smile = expression === 'joyful' || expression === 'smug';
  const blink = (frame + (x < 0 ? 37 : 12)) % 97 < 3;
  const breathe = .018 * Math.sin(frame*.105+x);
  const raise = Math.sin(Math.PI * progress);
  return <group position={[x,0,0]} rotation-y={-Math.sign(x)*.24}>
    <mesh rotation-x={-Math.PI/2} position={[0,.012,0]} scale={[1,.54,1]}>
      <circleGeometry args={[.82,20]}/><meshBasicMaterial color="#302949"/>
    </mesh>
    <group position={[0,breathe,0]} rotation-y={active ? -.09*Math.sign(x)*raise : 0}>
      <Block at={[0,1.09,0]} size={[.96,.98,.6]} color={coat}/>
      <Block at={[0,1.06,.308]} size={[.04,.8,.025]} color="#f4efdf"/>
      <Block at={[0,1.57,0]} size={[1.03,.22,.71]} color="#ff914e"/>
      {[-1,1].map(side => {
        const reaching = active && shot.action === 'reach' && side === (-Math.sign(x) || 1);
        const waving = active && shot.action === 'wave' && side === (Math.sign(x) || 1);
        return <group key={side}>
          <Block at={[side*.244,.4,0]} size={[.446,.75,.49]} color="#232541"/>
          <Block at={[side*.244,.17,.07]} size={[.47,.28,.7]} color="#fcf1d8"/>
          <Block at={[side*.244,.084,.07]} size={[.48,.08,.71]} color={coat}/>
          <group position={[side*.65,1.44,0]}
            rotation-x={reaching ? -1.12*raise : -.11+.05*Math.sin(frame*.15+side)}
            rotation-z={side*(waving ? 2.2+.34*Math.sin(frame*.36) : reaching ? .12+1.38*raise : .09)}>
            <Block at={[0,-.28,0]} size={[.342,.77,.53]} color={coat}/>
            <Block at={[0,-.68,0]} size={[.356,.12,.54]} color="#ffc35a"/>
            <Block at={[0,-.87,0]} size={[.33,.29,.45]} color={skin}/>
          </group>
        </group>;
      })}
      <group position={[0,1.72,0]} rotation-x={active && shot.action==='look_up' ? -.38*raise : .034*Math.sin(frame*.11)}
        rotation-z={sad ? .105 : active ? -.06*raise : 0}>
        <Block at={[0,.42,0]} size={[1.12,1,.91]} color={skin}/>
        <Block at={[0,.88,-.03]} size={[1.21,.29,1.03]} color={hair}/>
        <Block at={[-.32,.74,.46]} size={[.43,.22,.12]} color={hair} tilt={.14}/>
        {actor.hat==='phones' ? <>
          <Block at={[0,1.04,0]} size={[1.32,.13,.42]} color={coat}/>
          {[-1,1].map(s => <Block key={s} at={[s*.62,.58,0]} size={[.21,.72,.57]} color={coat}/>)}
        </> : <>
          <Block at={[0,1,0]} size={[1.22,.33,1.02]} color={coat}/>
          <Block at={[0,.87,.53]} size={[1.22,.13,.43]} color={coat}/>
          <Block at={[0,1.04,.52]} size={[.17,.17,.04]} color="#fff1a1" tilt={Math.PI/4}/>
        </>}
        {[-1,1].map(s => <group key={s}>
          <Block at={[s*.24,.43,.466]} size={[.116,blink?.03:surprised?.24:.175,.04]} color="#251b31"/>
          {!blink && <Block at={[s*.24-.021,.47,.49]} size={[.048,.058,.02]} color="#ffffff" glow/>}
          <Block at={[s*.24,.615,.47]} size={[.185,.044,.024]} color={hair} tilt={s*(sad?-.33:expression==='angry'?.37:.04)}/>
          <Block at={[s*.36,.26,.463]} size={[.17,.073,.02]} color="#f0796e"/>
          {smile && <Block at={[s*.113,.212,.475]} size={[.077,.046,.026]} tilt={s*.65} color="#53263c"/>}
        </group>)}
        <Block at={[0,.19,.47]} size={[surprised?.139:.198,surprised?.17:.045,.02]} color="#53263c"/>
      </group>
    </group>
  </group>;
}

export function Lantern({light, frame}: {light: NonNullable<Episode['lights']>[number]; frame: number}) {
  const keys = light.keys;
  if (!keys.length) return null;
  const next = keys.findIndex(k => frame < k.frame);
  const a = keys[next < 0 ? keys.length-1 : Math.max(0,next-1)];
  const b = keys[next] ?? a;
  const t = a===b ? 0 : (frame-a.frame)/(b.frame-a.frame);
  const at = (key: 'x'|'y'|'z'|'scale') => a[key]+(b[key]-a[key])*t*t*(3-2*t);
  const scale = at('scale');
  if (scale<=0) return null;
  return <group position={[at('x'),at('y')+.045*Math.sin(frame*.16),at('z')]} scale={scale}>
    <pointLight color={light.color} intensity={4*scale} distance={4}/>
    <group rotation={[.4,frame*.04,.65]}>
      <Block at={[0,0,0]} size={[.39,.39,.39]} color={light.color} glow/>
      <mesh>
        <boxGeometry args={[.50,.50,.50]}/>
        <meshBasicMaterial color={light.color} transparent opacity={.24} depthWrite={false}/>
      </mesh>
      {Array.from({length: 8},(_,i)=><Block key={i} at={[.46*Math.cos(i*2.4),.46*Math.sin(i*2.4),.3*Math.sin(i*3.1+frame*.12)]}
        size={[.042,.042,.042]} color="#fff8b6" glow/>)}
    </group>
  </group>;
}
