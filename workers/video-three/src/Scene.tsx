// Pure-DOM blocky scene. Mirrors lib/video/story/timeline.mjs semantics:
// shots resolve by start_frame (cumulative when absent); frames in gaps
// render a dark transition instead of clamping to a neighbour shot.
export function Scene({ episode, frame }: { episode: any; frame: number }) {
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
  const inGap = shot === null;
  const chars = episode.characters ?? [];
  const t = shot ? local / Math.max(1, shot.duration_frames ?? 90) : 0;
  const move = shot?.camera_move ?? 'static';
  const cam = move === 'dolly' ? { scale: 1 + 0.25 * t, x: 0, y: 0, r: 0 }
    : move === 'crash_zoom' ? { scale: 1 + 0.8 * t * t, x: 0, y: 0, r: 0 }
    : move === 'push_in' ? { scale: 1 + 0.15 * t, x: 0, y: 0, r: 0 }
    : move === 'whip_pan' ? { scale: 1.1, x: (t - 0.5) * -30, y: 0, r: 0 }
    : move === 'dutch_creep' ? { scale: 1.05, x: 0, y: 0, r: -3 + 6 * t }
    : { scale: 1, x: 0, y: 0, r: 0 };
  const expr = shot?.character_expression ?? 'neutral';
  const mouthH = expr === 'shocked' ? 14 : expr === 'joyful' ? 5 : 4;
  const mouthR = expr === 'shocked' ? '50%' : expr === 'joyful' ? '0 0 12px 12px' : '2px';
  const buildings = [
    { left: '6%', w: '16%', h: '38%', c: '#374151' }, { left: '26%', w: '14%', h: '52%', c: '#4b5563' },
    { left: '60%', w: '18%', h: '44%', c: '#1f2937' }, { left: '82%', w: '13%', h: '34%', c: '#6366f1' },
  ];
  const figure = (ch: any, i: number) => {
    const active = shot?.character_id === ch.id;
    const bob = active ? Math.abs(Math.sin(frame * 0.25 + i)) * 6 : 0;
    const arm = active ? Math.sin(frame * 0.2 + i) * 8 : 0;
    return (
      <div key={ch.id} style={{ position: 'absolute', bottom: '16%', left: `${18 + i * 52}%`, transform: `translateY(${-bob}px) scale(${active ? 1.25 : 0.9})`, opacity: inGap ? 0.3 : 1, transition: 'none' }}>
        <div style={{ width: 64, height: 64, background: '#ffdbac', borderRadius: 10, margin: '0 auto', position: 'relative' }}>
          <div style={{ position: 'absolute', top: 22, left: 14, width: 8, height: 12, background: '#111', borderRadius: 4 }} />
          <div style={{ position: 'absolute', top: 22, right: 14, width: 8, height: 12, background: '#111', borderRadius: 4 }} />
          <div style={{ position: 'absolute', top: 44, left: '50%', transform: 'translateX(-50%)', width: 22, height: mouthH, background: '#7f1d1d', borderRadius: mouthR }} />
        </div>
        <div style={{ width: 84, height: 110, background: ch.color || '#4f8cff', borderRadius: 8, margin: '6px auto 0', position: 'relative' }}>
          <div style={{ position: 'absolute', left: -22, top: 8, width: 18, height: 78, background: ch.color || '#4f8cff', borderRadius: 8, transform: `rotate(${arm}deg)`, transformOrigin: 'top right' }} />
          <div style={{ position: 'absolute', right: -22, top: 8, width: 18, height: 78, background: ch.color || '#4f8cff', borderRadius: 8, transform: `rotate(${-arm}deg)`, transformOrigin: 'top left' }} />
        </div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 6 }}>
          <div style={{ width: 26, height: 52, background: '#222', borderRadius: 6 }} />
          <div style={{ width: 26, height: 52, background: '#222', borderRadius: 6 }} />
        </div>
        <div style={{ textAlign: 'center', color: '#e6e8ee', fontSize: 20, fontWeight: 700, marginTop: 8 }}>{ch.id}</div>
      </div>
    );
  };
  return (
    <div style={{ width: '100%', height: '100%', position: 'relative', overflow: 'hidden', background: inGap ? '#05070b' : 'linear-gradient(#7dd3fc 0%, #bae6fd 55%, #d6e4f0 55.2%)', fontFamily: 'system-ui, sans-serif' }}>
      {!inGap && (
        <div style={{ position: 'absolute', inset: 0, transform: `scale(${cam.scale}) translate(${cam.x}%, ${cam.y}%) rotate(${cam.r}deg)` }}>
          {buildings.map((b, i) => (
            <div key={i} style={{ position: 'absolute', left: b.left, bottom: '24%', width: b.w, height: b.h, background: b.c, borderTop: '10px solid #111827' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, padding: 12 }}>
                {[0,1,2,3,4,5].map((w) => <div key={w} style={{ height: 16, background: '#fde68a', opacity: 0.85, borderRadius: 2 }} />)}
              </div>
            </div>
          ))}
          <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: '24%', background: '#374151', borderTop: '8px solid #1f2937' }} />
          {chars.map((c: any, i: number) => figure(c, i))}
        </div>
      )}
      <div style={{ position: 'absolute', top: '4%', left: '5%', color: '#0f172a', background: 'rgba(255,255,255,0.85)', padding: '6px 14px', borderRadius: 20, fontSize: 22, fontWeight: 700 }}>
        {inGap ? '…' : (shot.location ?? 'town-square')}
      </div>
    </div>
  );
}
