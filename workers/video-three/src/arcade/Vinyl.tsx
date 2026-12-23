import { useMemo } from 'react';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { Color, Vector3 } from 'three';

export type Point = [number, number, number];
type Part = { at: Point; size: Point; color: string; tilt?: Point; gloss?: number };
const vertex = `
 varying vec3 n; varying vec3 v;
 void main(){
   vec4 p=modelViewMatrix*vec4(position,1.);
   n=normalMatrix*normal; v=-p.xyz;
   gl_Position=projectionMatrix*p;
 }`;
const fragment = `
 varying vec3 n; varying vec3 v;
 uniform vec3 paint; uniform float gloss;
 void main(){
   vec3 N=normalize(n), V=normalize(v);
   vec3 key=normalize(vec3(-.5,.83,.66));
   float k=dot(N,key);
   float rim=pow(1.-clamp(dot(N,V),0.,1.),2.3);
   vec3 R=reflect(-V,N);
   vec3 shade=mix(vec3(.56,.46,.65),vec3(1.,.98,.96),smoothstep(-.72,.79,k));
   vec3 outColor=paint*shade + vec3(.105,.014,.028)*max(0.,-N.y);
   outColor+=vec3(.11,.12,.19)*max(0.,N.y);
   outColor+=vec3(.44,.8,.99)*pow(max(0.,dot(N,normalize(vec3(.99,.4,-.23)))),3.)*.52;
   outColor+=vec3(.97,.36,.25)*pow(max(0.,dot(N,normalize(vec3(-1.,.15,-.41)))),4.)*.52;
   outColor+=mix(vec3(.98,.56,.45),vec3(.5,.91,1.),smoothstep(-.3,.3,N.x))*rim*.64;
   float box=smoothstep(.72,.76,R.y)*(1.-smoothstep(.87,.97,R.y))*(1.-smoothstep(.58,.76,abs(R.x+.24)));
   float strip=smoothstep(.82,.92,R.x)*(1.-smoothstep(.38,.72,abs(R.y-.12)));
   float spot=pow(max(0.,dot(normalize(key+V),N)),45.);
   outColor+=gloss*(.235*box+.19*strip+.26*spot);
   float fog=smoothstep(12.,23.,v.z);
   gl_FragColor=vec4(mix(outColor,vec3(.49,.27,.54),fog*.75),1.);
 }`;
// Shared shader program with explicit display-space paint and softbox reflections.
function Finish({ color, gloss = 1 }: { color: string; gloss?: number }) {
  const uniforms = useMemo(
    () => ({
      paint: { value: new Vector3().fromArray(new Color(color).convertLinearToSRGB().toArray()) },
      gloss: { value: gloss },
    }),
    [color, gloss],
  );
  return <shaderMaterial vertexShader={vertex} fragmentShader={fragment} uniforms={uniforms} />;
}
export function Brick({ at, size, color, tilt, gloss, r = 0.1 }: { r?: number } & Part) {
  const [x, y, z] = size;
  const shape = useMemo(() => new RoundedBoxGeometry(x, y, z, r > 0.21 ? 4 : 2, r), [x, y, z, r]);
  return (
    <mesh position={at} rotation={tilt} geometry={shape}>
      <Finish color={color} gloss={gloss} />
    </mesh>
  );
}
export function Oval({ at, size, color, tilt, gloss }: Part) {
  return (
    <mesh position={at} rotation={tilt} scale={size}>
      <sphereGeometry args={[1, 18, 12]} />
      <Finish color={color} gloss={gloss} />
    </mesh>
  );
}
export function Tube({
  at,
  r,
  h,
  color,
  tilt,
  gloss,
}: {
  at: Point;
  r: number;
  h: number;
  color: string;
  tilt?: Point;
  gloss?: number;
}) {
  return (
    <mesh position={at} rotation={tilt}>
      <cylinderGeometry args={[r, r, h, 32]} />
      <Finish color={color} gloss={gloss} />
    </mesh>
  );
}
export function Star({ at, r, color, turn = 0 }: { at: Point; r: number; color: string; turn?: number }) {
  return (
    <group position={at} rotation-z={turn} scale={r}>
      {Array.from({ length: 5 }, (_, i) => {
        const a = (i * 2 * Math.PI) / 5;
        return (
          <Oval
            key={i}
            at={[0.4 * Math.sin(a), 0.4 * Math.cos(a), 0]}
            size={[0.38, 0.67, 0.29]}
            color={color}
            tilt={[0, 0, -a]}
          />
        );
      })}
      <Oval at={[0, 0, 0.13]} size={[0.57, 0.57, 0.23]} color={color} />
    </group>
  );
}
