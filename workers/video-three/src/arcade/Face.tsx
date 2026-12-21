import { useMemo, useEffect } from 'react';
import { CanvasTexture, SRGBColorSpace } from 'three';

export type Mood = 'joyful' | 'crying' | 'shocked' | 'smug' | 'angry' | 'neutral' | 'fearful';
export type Expression = { mood: Mood; blink: number; gaze: number; talk: number; girl: boolean };
function paint({ mood, blink, gaze, talk, girl }: Expression) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 768;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(2, 2);
  const ink = '#251734',
    sad = mood === 'crying' || mood === 'fearful',
    shock = mood === 'shocked',
    smile = mood === 'joyful' || mood === 'smug';
  const oval = (x: number, y: number, w: number, h: number, c: string | CanvasGradient) => {
    ctx.fillStyle = c;
    ctx.beginPath();
    ctx.ellipse(x, y, w, h, 0, 0, 2 * Math.PI);
    ctx.fill();
  };
  function curve(
    x: number,
    y: number,
    cx: number,
    cy: number,
    ex: number,
    ey: number,
    width: number,
    color = ink,
  ) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(cx, cy, ex, ey);
    ctx.stroke();
  }
  for (const s of [-1, 1]) {
    ctx.save();
    ctx.translate(256 + s * 105, 172);
    ctx.scale(s, 1);
    const blush = ctx.createRadialGradient(18, 62, 1, 18, 62, 51);
    blush.addColorStop(0, '#ff4966b0');
    blush.addColorStop(1, '#ff446600');
    oval(18, 62, 50, 45, blush);
    for (const [x, y] of [
      [5, 61],
      [19, 55],
      [30, 65],
    ])
      oval(x, y, 3.8, 3.8, '#a2393c88');
    const brow = sad ? 22 : mood === 'angry' ? -23 : smile ? -7 : shock ? 2 : 0;
    const by = shock ? -84 : sad ? -73 : -69;
    curve(-33, by - brow * 0.55, -7, by - 17, 33, by + brow * 0.63, 10, girl ? '#431e46' : '#442035');
    if (blink > 0.84) curve(-28, 3, 3, smile ? -26 : 22, 32, 1, 10);
    else {
      ctx.save();
      ctx.scale(1, (1 - blink * 0.96) * (shock ? 1.13 : 1));
      oval(0, 0, 36, 49, ink);
      oval(0, 3, 33, 43, '#fff8ec');
      const px = Math.max(-7, Math.min(7, s * gaze * 7));
      const iris = ctx.createLinearGradient(0, -38, 0, 42);
      iris.addColorStop(0, '#100e23');
      iris.addColorStop(0.58, '#291c39');
      iris.addColorStop(1, girl ? '#aa4771' : '#a25624');
      oval(px, -1, 28, 42, iris);
      oval(px, -7, 21, 30, '#171223');
      oval(px - s * 10, -22, 10, 12, 'white');
      oval(px + s * 11, 15, 4.6, 5.3, '#fffaff');
      if (girl) {
        curve(-27, -27, 4, -55, 42, -36, 8);
        curve(23, -36, 37, -31, 45, -45, 6);
      }
      if (sad) {
        oval(0, 35, 25, 7, '#a9efffcf');
        oval(17, 34, 6, 3, 'white');
      }
      ctx.restore();
    }
    ctx.restore();
  }
  if (shock || talk > 0.18 || mood === 'joyful') {
    const w = shock ? 19 : smile ? 53 : 33,
      h = shock ? 25 + talk * 13 : smile ? 31 + talk * 17 : 11 + talk * 26;
    ctx.save();
    ctx.translate(256, 249);
    ctx.beginPath();
    ctx.moveTo(-w, -8);
    ctx.quadraticCurveTo(0, smile ? 3 : sad ? -41 : -26, w, -8);
    ctx.bezierCurveTo(w * 1.08, sad ? h * 0.77 : h * 1.6, -w * 1.08, sad ? h * 0.77 : h * 1.6, -w, -8);
    ctx.closePath();
    ctx.fillStyle = '#45172e';
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#481c30';
    ctx.stroke();
    ctx.clip();
    oval(0, h * (sad ? 0.74 : 1.18), w * 0.8, h * 0.58, '#ff7793');
    if (smile) oval(0, -11, w * 1.05, 22, '#fffbee');
    ctx.restore();
  } else if (sad) curve(229, 264, 256, 239, 283, 265, 9, '#592336');
  else curve(223, 244, 253, smile ? 285 : 264, 294, smile ? 229 : 243, 9, '#532139');
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}
export function Face(props: Expression) {
  const { mood, blink, gaze, talk, girl } = props;
  const tex = useMemo(() => paint({ mood, blink, gaze, talk, girl }), [mood, blink, gaze, talk, girl]);
  useEffect(() => () => tex.dispose(), [tex]);
  return (
    <mesh position={[0, -0.074, 0.656]}>
      <planeGeometry args={[1.48, 1.08]} />
      <meshBasicMaterial transparent depthWrite={false} toneMapped={false} map={tex} />
    </mesh>
  );
}
