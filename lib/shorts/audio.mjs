// Synthesised soundtrack: a 120 BPM beat + event SFX + narration voice track,
// all generated with ffmpeg filters (no samples, no licensing).
//
// Layers:
//   kick / hat / bass / clap — beat gated off during the vanish->blackout beat
//   fx       — riser into the vanish, drop boom on splash, comeback hit
//   land     — thump when the avatar lands on the troll platform
//   vanish   — noise whoosh + falling sweep when the platform deletes
//   sizzle   — lava hiss after the splash
//   voice[]  — cached Edge TTS MP3 lines delayed to their scene-anchored start
//
// Mix rules (docs/SHORTS_STUDIO.md, measured Roblox-shorts baseline):
//   - narration leads; music sits ~10 dB under the voice (musicGain 0.22,
//     measured by ebur128 on split stems: voice stem I - music stem I ≈ 10 dB)
//   - beat-only renders (no voice) keep the beat at 0.55
//   - final loudness -15 LUFS integrated, true peak <= -1.5 dBTP
//
// buildAudioGraph returns every ffmpeg input + the filtergraph; input 0 is
// always the video stream, lavfi beat/SFX inputs follow, then voice MP3s.

export const AUDIO_SAMPLE_RATE = 44100;
export const TARGET_LUFS = -15;
export const MUSIC_GAIN_VOICE = 0.22;
export const MUSIC_GAIN_ONLY = 0.55;
export const DEFAULT_VOICE_GAIN = 1.25;

/**
 * @param {object} opts
 * @param {number} opts.duration
 * @param {number} opts.beatEnd
 * @param {number} opts.resumeAt
 * @param {number} opts.boomAt
 * @param {number} opts.riserStart
 * @param {number} opts.riserEnd
 * @param {{landAt?:number, vanishAt?:number, sizzleAt?:number}} [opts.events]
 * @param {Array<{audioPath:string, start:number, gain?:number}>} [opts.voice]
 */
export function buildAudioGraph({
  duration,
  beatEnd,
  resumeAt,
  boomAt,
  riserStart,
  riserEnd,
  events = {},
  voice = [],
}) {
  const BEAT = 0.5; // 120 BPM
  const gate = `(lt(t,${beatEnd.toFixed(3)})+gt(t,${resumeAt.toFixed(3)}))`;
  const dur = duration.toFixed(3);

  const kick = `${gate}*(0.9*sin(2*PI*55*t)*exp(-20*mod(t,${BEAT}))+0.3*(random(0)*2-1)*exp(-160*mod(t,${BEAT})))`;
  const hat = `${gate}*(0.15*(random(0)*2-1)*exp(-110*mod(t+0.25,${BEAT})))`;
  const bass = `${gate}*(0.24*sin(2*PI*55*t)+0.07*sin(2*PI*110*t))*(0.7+0.3*exp(-7*mod(t,${BEAT})))`;
  const clap = `${gate}*(0.26*(random(0)*2-1)*exp(-45*mod(t+0.5,1)))`;
  const fx = [
    `0.16*(random(0)*2-1)*between(t,${riserStart.toFixed(3)},${riserEnd.toFixed(3)})*(t-${riserStart.toFixed(3)})/${Math.max(0.001, riserEnd - riserStart).toFixed(3)}`,
    `0.95*sin(2*PI*46*(t-${boomAt.toFixed(3)}))*exp(-2.2*(t-${boomAt.toFixed(3)}))*between(t,${boomAt.toFixed(3)},${(boomAt + 2.4).toFixed(3)})`,
    `0.5*sin(2*PI*62*(t-${resumeAt.toFixed(3)}))*exp(-7*(t-${resumeAt.toFixed(3)}))*between(t,${resumeAt.toFixed(3)},${(resumeAt + 1.4).toFixed(3)})`,
  ].join('+');

  const layers = [
    ['kick', kick],
    ['hat', hat],
    ['bass', bass],
    ['clap', clap],
    ['fx', fx],
  ];

  if (Number.isFinite(events.landAt)) {
    const L = events.landAt.toFixed(3);
    layers.push(['land', `between(t,${L},${(events.landAt + 0.45).toFixed(3)})*(0.5*sin(2*PI*92*(t-${L}))*exp(-16*max(0,t-${L}))+0.22*(random(0)*2-1)*exp(-55*max(0,t-${L})))`]);
  }
  if (Number.isFinite(events.vanishAt)) {
    const V = events.vanishAt.toFixed(3);
    layers.push(['vanish', `between(t,${V},${(events.vanishAt + 0.8).toFixed(3)})*(0.4*(random(0)*2-1)*exp(-7*max(0,t-${V}))+0.28*sin(2*PI*(700*(t-${V})-450*(t-${V})*(t-${V})))*exp(-5*max(0,t-${V})))`]);
  }
  if (Number.isFinite(events.sizzleAt)) {
    const S = events.sizzleAt.toFixed(3);
    layers.push(['sizzle', `between(t,${S},${(events.sizzleAt + 1.2).toFixed(3)})*0.22*(random(0)*2-1)*exp(-5*max(0,t-${S}))`]);
  }

  const inputs = layers.map(([, expr]) => ({
    // Single quotes keep commas/colons in the expression from being parsed
    // as filtergraph separators. Two expressions -> stereo.
    filter: `aevalsrc='${expr}|${expr}':s=${AUDIO_SAMPLE_RATE}:d=${dur}`,
  }));

  const hasVoice = voice.length > 0;
  const musicGain = hasVoice ? MUSIC_GAIN_VOICE : MUSIC_GAIN_ONLY;
  const voiceInputs = voice.map((v) => {
    if (!v?.audioPath) throw new Error('voice input requires audioPath');
    if (!(Number.isFinite(v.start) && v.start >= 0)) throw new Error(`voice input has invalid start: ${v.start}`);
    return { audioPath: v.audioPath, start: +Number(v.start).toFixed(3), gain: v.gain ?? DEFAULT_VOICE_GAIN };
  });

  const parts = [];
  const labels = layers.map(([name], i) => {
    parts.push(`[${i + 1}:a]volume=1.0[${name}]`);
    return `[${name}]`;
  });
  parts.push(`${labels.join('')}amix=inputs=${layers.length}:normalize=0:duration=longest,volume=${musicGain}[music]`);

  const voiceLabels = [];
  voiceInputs.forEach((v, k) => {
    const idx = layers.length + 1 + k; // +1 for video input 0
    const ms = Math.round(v.start * 1000);
    parts.push(
      `[${idx}:a]aresample=${AUDIO_SAMPLE_RATE},pan=stereo|c0=c0|c1=c0,volume=${Number(v.gain.toFixed(2))},adelay=${ms}:all=1[v${k}]`,
    );
    voiceLabels.push(`[v${k}]`);
  });

  const fadeStart = Math.max(0, duration - 0.45).toFixed(3);
  const mixIn = `[music]${voiceLabels.join('')}`;
  parts.push(
    `${mixIn}amix=inputs=${1 + voiceLabels.length}:normalize=0:duration=longest,`
    + `loudnorm=I=${TARGET_LUFS}:TP=-1.5:LRA=7,aresample=${AUDIO_SAMPLE_RATE},`
    + `alimiter=limit=0.891:level=disabled,afade=t=out:st=${fadeStart}:d=0.45[a]`,
  );

  return {
    inputs,
    voiceInputs,
    hasVoice,
    musicGain,
    filter: parts.join(';'),
  };
}
