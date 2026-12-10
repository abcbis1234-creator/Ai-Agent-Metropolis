export function Scene({ episode, frame }: { episode: any; frame: number }) {
  const scenes = episode.scenes ?? [{ text: 'Hello world', camera_move: 'static', character_expression: 'neutral', duration_frames: 90 }];
  let activeShot = scenes[0];
  let activeFrame = 0;
  for (const s of scenes) {
    const start = s.start_frame ?? 0;
    const end = start + s.duration_frames;
    if (frame >= start && frame < end) { activeShot = s; activeFrame = start; break; }
  }
  const charId = activeShot.character_id ?? (episode.characters?.[0]?.id ?? 'char_1');
  const char = episode.characters?.find((c: any) => c.id === charId) ?? episode.characters?.[0] ?? { id: 'char_1', color: '#4f8cff', face_texture: 'neutral' };
  const expression = activeShot.character_expression ?? 'neutral';
  const cameraMove = activeShot.camera_move ?? 'static';
  const t = (frame / (activeShot.duration_frames ?? 90));
  const camX = cameraMove === 'dolly' ? 5 + Math.sin(t) * 2 : cameraMove === 'crash_zoom' ? 2 : cameraMove === 'push_in' ? 3 : 6;
  const camY = cameraMove === 'dolly' ? 4 : 3;
  const camZ = cameraMove === 'dolly' ? 5 + Math.cos(t) * 2 : cameraMove === 'crash_zoom' ? 2 : 3;
  const charX = (episode.characters?.findIndex((c: any) => c.id === charId) ?? 0) * 2 - 2 + Math.sin(frame * 0.1) * 0.1;
  return (
    <div style={{ width: '100%', height: '100%', background: '#0b0d12', position: 'relative', overflow: 'hidden', color: '#e6e8ee', fontFamily: 'system-ui, sans-serif' }}>
      <div style={{ position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%, -50%)', fontSize: '48px', fontWeight: '700', lineHeight: '1.4', maxWidth: '70%', textAlign: 'center', color: '#ffffff', textShadow: '0 2px 12px rgba(0,0,0,0.8)' }}>
        {activeShot.text}
      </div>
      <div style={{ position: 'absolute', bottom: '18%', left: '50%', transform: 'translateX(-50%)', color: '#94a3b8', fontSize: '18px' }}>
        {`${charId} \u00b7 ${expression}`}
      </div>
      <div style={{ position: 'absolute', bottom: '6%', left: '50%', transform: 'translateX(-50%)', fontSize: '28px', fontWeight: '700', color: '#4f8cff' }}>
        {'\u26f2'}
      </div>
    </div>
  );
}
