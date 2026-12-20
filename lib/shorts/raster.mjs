// Software rasteriser for 1080x1920 vertical frames. RGBA bytes are what
// ffmpeg wants for `-pix_fmt rgba`, and a Uint32 view lets us fill whole rows
// with one native call instead of a per-pixel loop.
//
// Design notes:
// - No anti-aliasing: the source material is flat-shaded blocks, and the
//   Roblox look is crisp. Rendering native 1080x1920 avoids upscale shimmer.
// - Painter's algorithm: callers sort faces back-to-front. A z-buffer would
//   be slower for ~330 convex quads and buys nothing here.
// - Alpha is only used for soft contact shadows; everything else is opaque.

export function rgb(hex) {
  const h = String(hex).replace('#', '');
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

export function mix(a, b, t) {
  const k = t < 0 ? 0 : t > 1 ? 1 : t;
  return [
    Math.round(a[0] + (b[0] - a[0]) * k),
    Math.round(a[1] + (b[1] - a[1]) * k),
    Math.round(a[2] + (b[2] - a[2]) * k),
  ];
}

export function shade(color, k) {
  return [
    Math.max(0, Math.min(255, Math.round(color[0] * k))),
    Math.max(0, Math.min(255, Math.round(color[1] * k))),
    Math.max(0, Math.min(255, Math.round(color[2] * k))),
  ];
}

const pack = (c, a = 255) => ((a << 24) | (c[2] << 16) | (c[1] << 8) | c[0]) >>> 0;

export class Frame {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.data = new Uint8Array(width * height * 4);
    this.u32 = new Uint32Array(this.data.buffer);
  }

  clear(color) {
    this.u32.fill(pack(color));
  }

  // Vertical gradient, one native fill per row.
  gradient(top, bottom) {
    const row = new Uint32Array(this.width);
    for (let y = 0; y < this.height; y++) {
      row.fill(pack(mix(top, bottom, y / Math.max(1, this.height - 1))));
      this.u32.set(row, y * this.width);
    }
  }

  rect(x, y, w, h, color, alpha = 1) {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.width, Math.ceil(x + w));
    const y1 = Math.min(this.height, Math.ceil(y + h));
    if (x1 <= x0 || y1 <= y0) return;
    const p = pack(color);
    if (alpha >= 1) {
      for (let yy = y0; yy < y1; yy++) this.u32.fill(p, yy * this.width + x0, yy * this.width + x1);
      return;
    }
    for (let yy = y0; yy < y1; yy++) {
      const base = yy * this.width;
      for (let xx = x0; xx < x1; xx++) {
        const i = base + xx;
        const cur = this.u32[i];
        const r = cur & 255, g = (cur >> 8) & 255, b = (cur >> 16) & 255;
        this.u32[i] = pack([
          Math.round(r + (color[0] - r) * alpha),
          Math.round(g + (color[1] - g) * alpha),
          Math.round(b + (color[2] - b) * alpha),
        ]);
      }
    }
  }

  // Scanline polygon fill (even-odd). Accepts any convex or concave quad; the
  // caller guarantees the points are in screen space and finite.
  polygon(points, color, alpha = 1) {
    if (!points || points.length < 3) return;
    let minY = Infinity, maxY = -Infinity;
    for (const p of points) {
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const y0 = Math.max(0, Math.floor(minY));
    const y1 = Math.min(this.height - 1, Math.ceil(maxY));
    if (y1 < y0) return;

    const n = points.length;
    const xs = [];
    const p = pack(color);
    for (let y = y0; y <= y1; y++) {
      const sy = y + 0.5;
      xs.length = 0;
      for (let i = 0; i < n; i++) {
        const a = points[i];
        const b = points[(i + 1) % n];
        if ((a.y <= sy && b.y > sy) || (b.y <= sy && a.y > sy)) {
          xs.push(a.x + ((sy - a.y) * (b.x - a.x)) / (b.y - a.y));
        }
      }
      if (xs.length < 2) continue;
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        let xa = Math.max(0, Math.ceil(xs[i] - 0.5));
        let xb = Math.min(this.width - 1, Math.floor(xs[i + 1] - 0.5));
        if (xb < xa) continue;
        const base = y * this.width;
        if (alpha >= 1) {
          this.u32.fill(p, base + xa, base + xb + 1);
        } else {
          for (let x = xa; x <= xb; x++) {
            const idx = base + x;
            const cur = this.u32[idx];
            const r = cur & 255, g = (cur >> 8) & 255, b = (cur >> 16) & 255;
            this.u32[idx] = pack([
              Math.round(r + (color[0] - r) * alpha),
              Math.round(g + (color[1] - g) * alpha),
              Math.round(b + (color[2] - b) * alpha),
            ]);
          }
        }
      }
    }
  }

  circle(cx, cy, radius, color, segments = 28, alpha = 1) {
    const pts = [];
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      pts.push({ x: cx + Math.cos(a) * radius, y: cy + Math.sin(a) * radius });
    }
    this.polygon(pts, color, alpha);
  }
}
