import { defineConfig } from '@remotion/cli';

export default defineConfig({
  // 1080x1920 vertical for TikTok/Shorts/Reels
  width: 1080,
  height: 1920,
  fps: 30,
  // Output codec
  codec: 'h264',
  // Audio codec
  audioCodec: 'aac',
  // Image format for stills
  imageFormat: 'jpeg',
  // Log level
  logLevel: 'info',
  // Override default output location if needed
  // overridePublicPath: '/',
});
