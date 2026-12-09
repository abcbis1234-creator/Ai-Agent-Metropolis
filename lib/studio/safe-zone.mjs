// Safe zone utilities for 9:16 vertical video (TikTok/Reels/Shorts).
// Based on short-form-captions (BBC/Netflix guidelines) and platform UI overlays.

export interface SafeZone {
  left: number;   // fraction of width (0-1)
  top: number;    // fraction of height (0-1)
  right: number;  // fraction of width (0-1)
  bottom: number; // fraction of height (0-1)
}

// Platform-specific safe zones (fractions of canvas dimensions).
export const SAFE_ZONES: Record<string, SafeZone> = {
  // Conservative: works for all three platforms.
  universal: { left: 0.055, top: 0.10, right: 0.85, bottom: 0.80 },

  // TikTok: right 15% (action bar), bottom 20% (caption), top 10% (status).
  tiktok: { left: 0.05, top: 0.10, right: 0.85, bottom: 0.80 },

  // Instagram Reels: bottom 300px (~15.6%), right 15%, top 100px (~5.2%).
  reels: { left: 0.05, top: 0.055, right: 0.85, bottom: 0.84 },

  // YouTube Shorts: bottom 300px, left 100px, right 130px, top 150px.
  shorts: { left: 0.09, top: 0.078, right: 0.88, bottom: 0.84 },

  // BBC vertical guidelines: 25 chars/line, 3 lines, center 80%.
  bbc: { left: 0.10, top: 0.10, right: 0.90, bottom: 0.90 },
};

// Get safe zone pixel bounds for a given canvas size.
export function getSafeZonePixels(
  width: number,
  height: number,
  platform: keyof typeof SAFE_ZONES = 'universal'
): { x: number; y: number; width: number; height: number } {
  const zone = SAFE_ZONES[platform];
  return {
    x: Math.round(width * zone.left),
    y: Math.round(height * zone.top),
    width: Math.round(width * (zone.right - zone.left)),
    height: Math.round(height * (zone.bottom - zone.top)),
  };
}

// Check if a text box fits within safe zone.
export function textFitsInSafeZone(
  textWidth: number,
  textHeight: number,
  x: number,
  y: number,
  width: number,
  height: number,
  platform: keyof typeof SAFE_ZONES = 'universal'
): boolean {
  const zone = getSafeZonePixels(width, height, platform);
  return (
    x >= zone.x &&
    y >= zone.y &&
    x + textWidth <= zone.x + zone.width &&
    y + textHeight <= zone.y + zone.height
  );
}

// Calculate max font size that fits text in safe zone.
export function maxFontSizeForText(
  text: string,
  width: number,
  height: number,
  platform: keyof typeof SAFE_ZONES = 'universal',
  fontFamily = 'Inter, system-ui, sans-serif',
  maxLines = 3,
  charWidthRatio = 0.6
): number {
  const zone = getSafeZonePixels(width, height, platform);
  const availableWidth = zone.width;
  const availableHeight = zone.height;

  // Rough estimation: char width ~ fontSize * charWidthRatio
  const charsPerLine = Math.floor(availableWidth / (12 * charWidthRatio)); // base 12px
  const linesNeeded = Math.ceil(text.length / charsPerLine);
  const effectiveLines = Math.min(linesNeeded, maxLines);

  const fontSizeByWidth = availableWidth / (text.length / effectiveLines * charWidthRatio);
  const fontSizeByHeight = availableHeight / (effectiveLines * 1.4); // 1.4 line height

  return Math.min(fontSizeByWidth, fontSizeByHeight);
}

// Caption timing validation (Netflix/BBC rules).
export interface CaptionTimingCheck {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export function validateCaptionTiming(
  words: Array<{ text: string; start: number; end: number }>,
  fps = 30
): CaptionTimingCheck {
  const errors: string[] = [];
  const warnings: string[] = [];

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const duration = w.end - w.start;
    const frames = Math.round(duration * fps);

    // Minimum display time: 5/6 second (BBC) = 25 frames at 30fps.
    if (frames < 25) {
      warnings.push(`Word "${w.text}" too short: ${frames} frames (min 25)`);
    }

    // Max gap between words: 1 second.
    if (i > 0) {
      const gap = w.start - words[i - 1].end;
      if (gap > 1.0) {
        warnings.push(`Large gap before "${w.text}": ${gap.toFixed(2)}s`);
      }
    }

    // Character rate: max 20 chars/second (Netflix).
    const charRate = w.text.length / duration;
    if (charRate > 20) {
      warnings.push(`High char rate for "${w.text}": ${charRate.toFixed(1)} cps`);
    }
  }

  return { valid: errors.length === 0, errors, warnings };
}