// Export quality policy. Landscape and portrait social formats are supported.
// The minimum is 1080p on the short edge and 1920px on the long edge.
export const MIN_WIDTH = 1920;
export const MIN_HEIGHT = 1080;
export const MIN_FPS = 24;
export const MAX_FPS = 240;

export const QUALITY_PRESETS = {
  '1080p60': { width: 1920, height: 1080, fps: 60, crf: 18, preset: 'slow', videoBitrate: '12M', audioBitrate: '192k' },
  '1080p120': { width: 1920, height: 1080, fps: 120, crf: 17, preset: 'slow', videoBitrate: '20M', audioBitrate: '256k' },
  'vertical1080p60': { width: 1080, height: 1920, fps: 60, crf: 18, preset: 'slow', videoBitrate: '12M', audioBitrate: '192k' },
  'vertical1440p60': { width: 1440, height: 2560, fps: 60, crf: 17, preset: 'slow', videoBitrate: '24M', audioBitrate: '256k' },
  'vertical4k60': { width: 2160, height: 3840, fps: 60, crf: 16, preset: 'slow', videoBitrate: '45M', audioBitrate: '320k' },
  '1440p60': { width: 2560, height: 1440, fps: 60, crf: 17, preset: 'slow', videoBitrate: '24M', audioBitrate: '256k' },
  '4k60': { width: 3840, height: 2160, fps: 60, crf: 16, preset: 'slow', videoBitrate: '45M', audioBitrate: '320k' },
  '4k120': { width: 3840, height: 2160, fps: 120, crf: 15, preset: 'slow', videoBitrate: '80M', audioBitrate: '320k' },
};

export const DEFAULT_QUALITY = '1080p60';

export function resolveQuality(name = DEFAULT_QUALITY) {
  const q = QUALITY_PRESETS[name];
  if (!q) throw new Error(`unknown quality preset: ${name}`);
  return { name, ...q };
}

// Enforce at least 1080p on the short edge and 1920px on the long edge.
// This admits both 1920x1080 landscape and 1080x1920 portrait, but not 720p.
export function assertQualityFloor({ width, height, fps }) {
  if (!Number.isFinite(width) || !Number.isFinite(height)) throw new Error('width and height must be numbers');
  const landscape = width >= MIN_WIDTH && height >= MIN_HEIGHT;
  const portrait = height >= MIN_WIDTH && width >= MIN_HEIGHT;
  if (!landscape && !portrait) {
    throw new Error(`resolution ${width}x${height} is below the 1080p floor (minimum short edge ${MIN_HEIGHT}px and long edge ${MIN_WIDTH}px)`);
  }
  if (!Number.isFinite(fps) || fps < MIN_FPS || fps > MAX_FPS) {
    throw new Error(`fps ${fps} is outside ${MIN_FPS}-${MAX_FPS}`);
  }
  return true;
}

export function listQualityPresets() {
  return Object.entries(QUALITY_PRESETS).map(([name, q]) => ({ name, ...q }));
}
