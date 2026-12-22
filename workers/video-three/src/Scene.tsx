// True 3D scene — pure function of (episode, frame). No useFrame: Remotion
// renders exact frames, ThreeCanvas synchronizes capture. Only three.js
// elements here; DOM overlays (captions) live in Video.tsx outside the Canvas.
import { GLBActor } from './GLBActor';

export function Scene({ episode, frame, fps = 30 }: { episode: any; frame: number; fps?: number }) {
  const scenes = episode.scenes ?? [];
  let cumulative = 0;
  let shot: any = null;
  let local = 0;
  for (const s of scenes) {
    const start = Number.isInteger(s.start_frame) ? s.start_frame : cumulative;
    const end = start + (s.duration_frames ?? 0);
    if (frame >= start && frame < end) { shot = s; local = frame - start; break; }
    cumulative = end;
  }
  if (!shot) return <color attach="background" args={['#05070b']} />;

  const t = local / Math.max(1, shot.duration_frames ?? 90);
  const move = shot.camera_move ?? 'static';
  const cam = move === 'dolly' ? { scale: 1 + 0.25 * t, x: 0, r: 0 }
    : move === 'crash_zoom' ? { scale: 1 + 0.8 * t * t, x: 0, r: 0 }
    : move === 'push_in' ? { scale: 1 + 0.15 * t, x: 0, r: 0 }
    : move === 'whip_pan' ? { scale: 1.1, x: (t - 0.5) * -3, r: 0 }
    : move === 'dutch_creep' ? { scale: 1.05, x: 0, r: (-3 + 6 * t) * Math.PI / 180 }
    : { scale: 1, x: 0, r: 0 };
  const expr = shot.character_expression ?? 'neutral';
  const faceColor = ({ neutral: '#9ca3af', shocked: '#ef4444', smug: '#22c55e', crying: '#3b82f6', angry: '#dc2626', joyful: '#22c55e', fearful: '#d946ef' } as Record<string, string>)[expr] ?? '#9ca3af';

  // Sound-cue flash: brief red flash on the frame a sound cue fires,
  // so sound timing is visually verifiable in the render.
  const cues = episode.soundCues ?? [];
  const cueAtFrame = cues.find((c: any) => c.frame === frame);
  const flash = cueAtFrame ? { scale: 1.15, color: '#ef4444' } : null;

  const buildings = [
    { x: -6, w: 2.4, h: 4.2, c: '#374151' }, { x: -3.2, w: 2, h: 5.6, c: '#4b5563' },
    { x: 3.4, w: 2.6, h: 4.8, c: '#1f2937' }, { x: 6.4, w: 2, h: 3.4, c: '#6366f1' },
  ];
  const allChars = episode.characters ?? [];
  const castIds = Array.isArray(shot.cast) ? shot.cast : [shot.character_id].filter(Boolean);
  const chars = allChars.filter((ch: any) => castIds.includes(ch.id));

  return (
    <>
      <color attach="background" args={['#87ceeb']} />
      <ambientLight intensity={0.75} />
      <directionalLight position={[10, 20, 10]} intensity={1.4} />
      {flash && (
        <group scale={flash.scale} position={[0, 5, -10]}>
          <mesh position={[0, 0, 0]}>
            <boxGeometry args={[40, 40, 0.1]} />
            <meshBasicMaterial color={flash.color} transparent={true} opacity={0.3} />
          </mesh>
        </group>
      )}
      <group scale={cam.scale} position={[cam.x, 0, 0]} rotation-z={cam.r}>
        <mesh rotation-x={-Math.PI / 2} position={[0, 0, 0]}>
          <planeGeometry args={[50, 50]} />
          <meshStandardMaterial color="#4b5563" />
        </mesh>
        {buildings.map((b, i) => (
          <group key={i} position={[b.x, 0, -4]}>
            <mesh position={[0, b.h / 2, 0]}>
              <boxGeometry args={[b.w, b.h, 2]} />
              <meshStandardMaterial color={b.c} />
            </mesh>
            {[0, 1, 2, 3].map((w) => (
              <mesh key={w} position={[-b.w / 4 + (w % 2) * (b.w / 2), 1 + Math.floor(w / 2) * 1.4, 1.01]}>
                <planeGeometry args={[0.4, 0.55]} />
                <meshBasicMaterial color="#fde68a" />
              </mesh>
            ))}
          </group>
        ))}
        {chars.map((ch: any, i: number) => {
          const castIds = Array.isArray(shot.cast) ? shot.cast : [shot.character_id].filter(Boolean);
          const active = castIds.includes(ch.id);
          const bob = active ? Math.abs(Math.sin(frame * 0.25 + i)) * 0.08 : 0;
          const gesture = active ? Math.sin(frame * 0.2 + i) * 0.35 : 0;
          const x = (i - (chars.length - 1) / 2) * 2.4;
          // Opt-in GLB actor: load a vetted .glb and animate via the shared
          // frame clock. Falls back to the procedural box character otherwise.
          if (ch.glbSrc) {
            return (
              <group key={ch.id} position={[x, bob, 0]} scale={active ? 1.2 : 0.9}>
                <GLBActor src={ch.glbSrc} clip={ch.clip} frame={frame} fps={fps} position={[0, 0, 0]} scale={1} />
              </group>
            );
          }
          return (
            <group key={ch.id} position={[x, bob, 0]} scale={active ? 1.2 : 0.9}>
              <mesh position={[-0.22, 0.35, 0]}><boxGeometry args={[0.28, 0.7, 0.28]} /><meshStandardMaterial color="#1f2937" /></mesh>
              <mesh position={[0.22, 0.35, 0]}><boxGeometry args={[0.28, 0.7, 0.28]} /><meshStandardMaterial color="#1f2937" /></mesh>
              <mesh position={[0, 1.15, 0]}><boxGeometry args={[0.84, 0.9, 0.55]} /><meshStandardMaterial color={ch.color || '#4f8cff'} /></mesh>
              <mesh position={[-0.68, 1.15, 0]} rotation-z={gesture}><boxGeometry args={[0.26, 0.8, 0.26]} /><meshStandardMaterial color={ch.color || '#4f8cff'} /></mesh>
              <mesh position={[0.68, 1.15, 0]} rotation-z={-gesture}><boxGeometry args={[0.26, 0.8, 0.26]} /><meshStandardMaterial color={ch.color || '#4f8cff'} /></mesh>
              <mesh position={[0, 1.95, 0]}><boxGeometry args={[0.62, 0.62, 0.62]} /><meshStandardMaterial color="#ffdbac" /></mesh>
              <mesh position={[0, 1.9, 0.32]}><planeGeometry args={[0.42, 0.3]} /><meshBasicMaterial color={faceColor} /></mesh>
              <mesh position={[-0.13, 2.02, 0.33]}><boxGeometry args={[0.07, 0.12, 0.02]} /><meshBasicMaterial color="#111111" /></mesh>
              <mesh position={[0.13, 2.02, 0.33]}><boxGeometry args={[0.07, 0.12, 0.02]} /><meshBasicMaterial color="#111111" /></mesh>
            </group>
          );
        })}
      </group>
    </>
  );
}
