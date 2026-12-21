import { Brick, Oval, Star, Tube } from './Vinyl';
const shadow = '#302852',
  steel = '#9bcaff',
  pink = '#f63262',
  gold = '#ffb51f';
function Finger({ open }: { open: number }) {
  return (
    <group position={[0.5, -0.13, 0]} rotation-z={0.24 * open}>
      <group position={[0.36, -0.46, 0]} rotation-z={0.64}>
        <Brick at={[0, 0, 0]} size={[0.281, 1.53, 0.39]} r={0.114} color={shadow} />
        <Brick at={[0, 0.05, 0.106]} size={[0.23, 1.43, 0.321]} r={0.089} color={steel} />
      </group>
      <group position={[0.76, -1.03, 0]} rotation-z={-0.08 + 0.26 * open}>
        <Brick at={[0, -0.496, 0]} size={[0.215, 1.21, 0.34]} color={steel} />
        <Brick at={[0, -0.512, 0.169]} size={[0.086, 0.86, 0.036]} color="#f0fcff" />
        <Brick at={[-0.255, -1.171, 0]} size={[0.245, 0.844, 0.372]} tilt={[0, 0, -0.98]} color={pink} />
        <Tube at={[0, 0, 0]} h={0.536} r={0.219} color={shadow} tilt={[Math.PI / 2, 0, 0]} />
        <Tube at={[0, 0, 0.276]} h={0.055} r={0.141} color={gold} tilt={[Math.PI / 2, 0, 0]} />
      </group>
    </group>
  );
}
export function Crane({ values, wide = false }: { values: number[]; wide?: boolean }) {
  const [x, y, z, open, lean] = values;
  return (
    <group position={[x, y, z]} rotation-z={lean}>
      <Tube at={[0, 4, 0]} h={8} r={0.086} color={shadow} />
      <Tube at={[0, 0.453, 0]} h={0.623} r={0.24} color={steel} />
      {[0, 1, 2].map((n) => (
        <Tube key={n} at={[0, 0.37 + 0.15 * n, 0]} r={0.265} h={0.067} color={shadow} />
      ))}
      <Brick at={[0, 0, 0]} size={[1.58, 0.71, 0.96]} r={0.205} color={pink} />
      <Brick at={[0, 0.207, 0]} size={[1.545, 0.151, 0.992]} r={0.056} color={gold} />
      <Brick at={[0, -0.275, 0]} size={[1.25, 0.236, 0.84]} color={shadow} />
      <Star at={[0, -0.01, 0.551]} r={0.264} color="#ffe16b" />
      <group scale-x={wide ? 1.32 : 1}>
        <Finger open={open} />
        <group rotation-y={Math.PI}>
          <Finger open={open} />
        </group>
      </group>
    </group>
  );
}
export function Token({ values }: { values: number[] }) {
  const [x, y, z, spin, size] = values;
  return (
    <group position={[x, y, z]} rotation-y={spin} scale={size}>
      <Tube at={[0, 0, 0]} h={0.16} r={0.62} color="#fa8312" tilt={[Math.PI / 2, 0, 0]} />
      {[-1, 1].map((s) => (
        <group key={s} rotation-y={s === 1 ? 0 : Math.PI}>
          <Tube at={[0, 0, 0.082]} h={0.06} r={0.573} color="#ffc139" tilt={[Math.PI / 2, 0, 0]} />
          <mesh position={[0, 0, 0.123]}>
            <torusGeometry args={[0.503, 0.026, 10, 40]} />
            <meshBasicMaterial color="#ffeca1" />
          </mesh>
          <Star at={[0, 0, 0.158]} r={0.367} color="#ffe977" />
        </group>
      ))}
    </group>
  );
}
