// Remotion configuration for Metropolis 3D Story Engine.
// Output: 1080x1920 vertical (9:16), 30fps, H.264 MP4 — TikTok/Reels/Shorts.

import { Config } from '@remotion/cli';

export const width = 1080;
export const height = 1920;
export const fps = 30;
export const durationInFrames = 720; // 24 seconds at 30fps

export const codec = 'h264';
export const crf = 18;
export const preset = 'slow';

export const config: Config = {
  codec: 'h264',
  ffmpeg: 'ffmpeg',
  imageFormat: 'jpeg',
  overrideFrameRate: fps,
  outputLocation: './out/episode.mp4',
  scale: 1,
  stitch: false,
};
