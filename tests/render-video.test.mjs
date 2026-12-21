import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {access, mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {
  narrationMuxArgs,
  muxNarration,
  parseEpisodeProps,
  renderEpisode,
} from '../scripts/render-video.mjs';
import {makeShotPlanner} from '../lib/video/story/shot-plan.mjs';
import {totalFrames} from '../lib/video/story/timeline.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FRAME_BYTES = 144;
const FRAME_SECONDS = 0.024;

function mp3Frames(seconds) {
  const count = Math.max(1, Math.round(seconds / FRAME_SECONDS));
  const frame = Buffer.alloc(FRAME_BYTES, 0);
  frame[0] = 0xff; frame[1] = 0xf3; frame[2] = 0x64; frame[3] = 0xc4;
  return Buffer.concat(Array.from({length: count}, () => frame));
}

function metadataFor(words) {
  return words.map(([text, start, end]) => JSON.stringify({
    Metadata: [{
      Type: 'WordBoundary',
      Data: {Offset: Math.round(start * 1e7), Duration: Math.round((end - start) * 1e7), text: {Text: text}},
    }],
  })).join('\n');
}

// Deterministic Edge-TTS stand-in: 4 words/sec plus a 0.5s trailing pause clip.
class SyntheticTTS {
  constructor() { this.calls = []; }
  async setMetadata() {}
  async toStream(text) {
    this.calls.push(text);
    const tokens = text.trim().split(/\s+/).filter(Boolean);
    const words = tokens.map((token, i) => [
      token.replace(/[^A-Za-z0-9']/g, ''),
      0.08 + i * 0.25,
      0.08 + i * 0.25 + 0.22,
    ]);
    return {
      audioStream: Readable.from([mp3Frames(tokens.length * 0.25 + 0.5)]),
      metadataStream: Readable.from([metadataFor(words)]),
    };
  }
  close() {}
}

const CAST = [
  {id: 'metri', color: '#14b8a6', face_texture: 'neutral', voice: 'en-US-AriaNeural', hat: 'cap', skin: '#ffb98a'},
  {id: 'critic_1', color: '#ef4444', face_texture: 'smug', voice: 'en-US-GuyNeural', hat: 'phones', skin: '#c98b64'},
];

function makeDraft() {
  return makeShotPlanner().buildEpisode({
    title: 'Render Test',
    characters: CAST,
    audio_script: 'Metri waited by the fountain. The critic smiled and asked for proof.',
  }).episode;
}

function fakeRecord() {
  return {
    assets: [],
    entries: [],
    registerAsset(name, data) { this.assets.push({name, ...data}); },
    listAssets() { return this.assets; },
    async recordRender(entry) { this.entries.push(entry); return entry; },
  };
}

async function outputPathFor(name) {
  const dir = join(REPO_ROOT, 'data', 'renders');
  await mkdir(dir, {recursive: true});
  return join(dir, `test-${name}-${process.pid}-${Date.now()}.mp4`);
}

test('parseEpisodeProps accepts bare episodes and Remotion props wrappers', () => {
  const episode = {title: 'T', scenes: [], captions: [], characters: []};
  assert.deepEqual(parseEpisodeProps(JSON.stringify(episode)), episode);
  assert.deepEqual(parseEpisodeProps(JSON.stringify({episode, showCaptions: true})), episode);
  assert.deepEqual(parseEpisodeProps(JSON.stringify([1, 2])), [1, 2]);
  assert.throws(() => parseEpisodeProps('{nope'), /Invalid JSON/);
});

test('narrationMuxArgs copies video, encodes AAC audio 192k, and never trims with -shortest', () => {
  const args = narrationMuxArgs({videoPath: '/tmp/silent.mp4', audioPath: '/tmp/n.mp3', outputPath: '/tmp/out.mp4'});
  const s = args.join(' ');
  assert.match(s, /-i \/tmp\/silent\.mp4 -i \/tmp\/n\.mp3/);
  assert.match(s, /-map 0:v:0 -map 1:a:0/);
  assert.match(s, /-c:v copy -c:a aac -b:a 192k/);
  assert.match(s, /-movflags \+faststart/);
  assert.ok(!args.includes('-shortest'));
  assert.ok(!args.includes('-af'));
  assert.equal(args.at(-1), '/tmp/out.mp4');
});

test('muxNarration explains a missing ffmpeg binary', () => {
  assert.throws(
    () => muxNarration({videoPath: '/tmp/a', audioPath: '/tmp/b', outputPath: '/tmp/c', ffmpegBin: '/nonexistent/ffmpeg-xyz'}),
    /ffmpeg is required to mux narration audio/,
  );
});

test('muxNarration muxes a real AAC track with ffmpeg when available', async (t) => {
  const have = (bin) => {
    try { return spawnSync(bin, ['-version'], {stdio: 'ignore', timeout: 10_000}).status === 0; } catch { return false; }
  };
  if (!have('ffmpeg') || !have('ffprobe')) { t.skip('ffmpeg/ffprobe unavailable'); return; }
  const dir = await mkdtemp(join(tmpdir(), 'mux-smoke-'));
  try {
    const videoPath = join(dir, 'silent.mp4');
    const audioPath = join(dir, 'voice.aac');
    const outputPath = join(dir, 'out.mp4');
    const makeVideo = spawnSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'color=c=blue:s=64x64:d=0.4:r=10',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', videoPath], {encoding: 'utf8', timeout: 30_000});
    assert.equal(makeVideo.status, 0, makeVideo.stderr);
    const makeAudio = spawnSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.3',
      '-c:a', 'aac', audioPath], {encoding: 'utf8', timeout: 30_000});
    assert.equal(makeAudio.status, 0, makeAudio.stderr);
    muxNarration({videoPath, audioPath, outputPath});
    const probe = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name',
      '-of', 'csv=p=0', outputPath], {encoding: 'utf8', timeout: 30_000});
    assert.equal(probe.status, 0, probe.stderr);
    assert.match(probe.stdout, /h264,video|video,h264/);
    assert.match(probe.stdout, /aac,audio|audio,aac/);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('renderEpisode rejects bad episodes and output paths before rendering', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'render-gates-'));
  try {
    const badPath = join(dir, 'bad.json');
    await writeFile(badPath, JSON.stringify({title: 'Bad'}));
    let rendered = 0;
    const renderVideo = async () => { rendered++; };
    const safeOut = await outputPathFor('bad');
    await assert.rejects(
      () => renderEpisode(badPath, safeOut, {silent: true, renderVideo}),
      /Episode validation failed before render/,
    );

    const goodPath = join(dir, 'good.json');
    await writeFile(goodPath, JSON.stringify({episode: makeDraft()}));
    await assert.rejects(
      () => renderEpisode(goodPath, '/tmp/escape.mp4', {silent: true, renderVideo}),
      /escapes the allowed render root/,
    );
    assert.equal(rendered, 0);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('renderEpisode synthesizes missing narration, retimes, renders wrapper props, and muxes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'render-narrated-'));
  const outPath = await outputPathFor('narrated');
  const draft = makeDraft();
  try {
    const episodePath = join(dir, 'episode.json');
    await writeFile(episodePath, JSON.stringify({episode: draft}));
    const engine = new SyntheticTTS();
    const record = fakeRecord();
    const renderCalls = [];
    const muxCalls = [];
    let capturedEpisode = null;
    let propsPathSeen = null;

    const result = await renderEpisode(episodePath, outPath, {
      engine,
      record,
      workDir: dir,
      remotionGl: 'swangle',
      renderVideo: async ({args, cwd}) => {
        renderCalls.push({args, cwd});
        const videoPath = args[4];
        const propsArg = args.find((a) => a.startsWith('--props='));
        assert.ok(propsArg, 'props argument passed');
        const propsPath = resolve(cwd, propsArg.slice('--props='.length));
        propsPathSeen = propsPath;
        const props = JSON.parse(await readFile(propsPath, 'utf8'));
        capturedEpisode = props.episode;
        assert.equal(props.episode.narration.engine, 'edge-tts');
        assert.equal(props.episode.narration.voice, 'per-character');
        assert.equal(props.episode.narration.voices.metri, 'en-US-AriaNeural');
        assert.equal(props.episode.narration.voices.critic_1, 'en-US-GuyNeural');
        await writeFile(videoPath, 'silent-video-bytes');
      },
      muxAudio: async (args) => {
        muxCalls.push(args);
        const audio = await readFile(args.audioPath);
        assert.ok(audio.length > 0);
        assert.equal(audio.length % FRAME_BYTES, 0);
        await writeFile(args.outputPath, 'muxed-video-bytes');
      },
      probeDuration: async () => totalFrames(capturedEpisode.scenes) / 30,
      probeAudio: async () => 'aac',
    });

    // Narration synthesized per shot with each character voice.
    assert.equal(engine.calls.length, 2);
    assert.equal(muxCalls.length, 1);
    assert.equal(muxCalls[0].outputPath, outPath);
    assert.equal(muxCalls[0].videoPath, join(dir, 'silent.mp4'));
    assert.equal(muxCalls[0].audioPath, join(dir, 'narration.mp3'));
    // Remotion args omit --gl unless explicitly injected; swangle comes from config.
    assert.equal(renderCalls[0].cwd, join(REPO_ROOT, 'workers', 'video-three'));
    assert.deepEqual(renderCalls[0].args.slice(0, 5), ['remotion', 'render', 'src/index.tsx', 'Video', join(dir, 'silent.mp4')]);
    assert.ok(renderCalls[0].args.includes('--overwrite'));
    assert.ok(renderCalls[0].args.includes('--timeout=120000'));
    assert.ok(renderCalls[0].args.includes('--gl=swangle'));
    // Episode was re-timed from draft captions (0.25s/word pacing).
    assert.notDeepEqual(capturedEpisode.scenes.map((s) => s.start_frame), draft.scenes.map((s) => s.start_frame));
    assert.equal(result.episode.narration.audio, join('data', 'narration', 'narration.mp3'));
    assert.equal(result.verification.hasAudio, true);
    assert.equal(result.verification.audioCodec, 'aac');
    assert.equal(result.verification.qualityPassed, true);
    assert.equal(result.verification.frames, totalFrames(capturedEpisode.scenes));
    assert.equal(result.verification.narration.synthesized, true);
    assert.equal(record.entries.length, 1);
    assert.equal(record.entries[0].visualGate, null);
    assert.equal(await readFile(outPath, 'utf8'), 'muxed-video-bytes');
    // Per-job props file is cleaned up after the render.
    assert.equal(existsSync(propsPathSeen), false);
  } finally {
    await rm(dir, {recursive: true, force: true});
    await rm(outPath, {force: true});
  }
});

test('renderEpisode reuses existing narration audio without calling TTS', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'render-reuse-'));
  const work = await mkdtemp(join(tmpdir(), 'render-reuse-work-'));
  const outPath = await outputPathFor('reuse');
  try {
    const draft = makeDraft();
    const audioPath = join(dir, 'existing.mp3');
    await writeFile(audioPath, mp3Frames(3));
    const timed = {
      ...draft,
      narration: {audio: audioPath, engine: 'edge-tts', voice: 'per-character', durationSeconds: 3},
    };
    const episodePath = join(dir, 'episode.json');
    await writeFile(episodePath, JSON.stringify({episode: timed}));
    const engine = new Proxy({}, {get() { throw new Error('TTS must not be called when audio exists'); }});
    const muxCalls = [];
    let captured = null;
    const result = await renderEpisode(episodePath, outPath, {
      engine,
      record: fakeRecord(),
      workDir: work,
      renderVideo: async ({args, cwd}) => {
        const propsArg = args.find((a) => a.startsWith('--props='));
        captured = JSON.parse(await readFile(resolve(cwd, propsArg.slice('--props='.length)), 'utf8')).episode;
        await writeFile(args[4], 'silent');
      },
      muxAudio: async (args) => {
        muxCalls.push(args);
        await writeFile(args.outputPath, 'muxed');
      },
      probeDuration: async () => totalFrames(timed.scenes) / 30,
      probeAudio: async () => 'aac',
    });
    assert.equal(muxCalls.length, 1);
    assert.equal(muxCalls[0].audioPath, audioPath);
    assert.deepEqual(captured.scenes.map((s) => s.start_frame), draft.scenes.map((s) => s.start_frame));
    assert.equal(result.verification.narration.synthesized, false);
    assert.equal(result.verification.hasAudio, true);
  } finally {
    await rm(dir, {recursive: true, force: true});
    await rm(work, {recursive: true, force: true});
    await rm(outPath, {force: true});
  }
});

test('renderEpisode --silent skips narration and fails if muxed audio is missing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'render-silent-'));
  const outPath = await outputPathFor('silent');
  try {
    const draft = makeDraft();
    const episodePath = join(dir, 'episode.json');
    await writeFile(episodePath, JSON.stringify(draft));
    let muxed = 0;
    const silentResult = await renderEpisode(episodePath, outPath, {
      silent: true,
      record: fakeRecord(),
      remotionGl: null,
      renderVideo: async ({args}) => {
        assert.equal(args[4], outPath);
        assert.ok(!args.some((a) => a.startsWith('--gl=')));
        await writeFile(args[4], 'silent-bytes');
      },
      muxAudio: async () => { muxed++; },
      probeDuration: async () => totalFrames(draft.scenes) / 30,
      probeAudio: async () => null,
    });
    assert.equal(muxed, 0);
    assert.equal(silentResult.verification.hasAudio, false);
    assert.equal(silentResult.verification.audioCodec, null);

    // Silent video passed through the narrated path must still carry audio.
    let timedEpisode = null;
    await assert.rejects(
      () => renderEpisode(episodePath, outPath, {
        engine: new SyntheticTTS(),
        record: fakeRecord(),
        workDir: dir,
        renderVideo: async ({args, cwd}) => {
          const propsArg = args.find((a) => a.startsWith('--props='));
          timedEpisode = JSON.parse(await readFile(resolve(cwd, propsArg.slice('--props='.length)), 'utf8')).episode;
          await writeFile(args[4], 'silent');
        },
        muxAudio: async ({audioPath, outputPath, videoPath}) => {
          // Pretend ffmpeg dropped the audio track.
          await writeFile(outputPath, await readFile(videoPath));
          assert.ok(existsSync(audioPath));
        },
        probeDuration: async () => totalFrames(timedEpisode.scenes) / 30,
        probeAudio: async () => null,
      }),
      /Narration audio track missing/,
    );
  } finally {
    await rm(dir, {recursive: true, force: true});
    await rm(outPath, {force: true});
  }
});
