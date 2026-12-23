# Roblox-style Shorts Studio (`lib/shorts/`)

A deterministic 9:16 vertical short generator: a seeded blocky obby scene is
rasterised in pure Node (software 3D, no browser/GPU/native modules), piped to
`ffmpeg`, captioned with word-synced ASS (libass), and scored with a
synthesised soundtrack plus real Edge TTS narration. Everything is code and
files; a template is data, and every frame is a pure function of time `t`.

It turns the research in
[docs/research/ROBLOX_SHORTS_RESEARCH.md](research/ROBLOX_SHORTS_RESEARCH.md)
into a repeatable, testable pipeline for the viral "easiest obby / troll
platform" Shorts format.

- **No new npm dependencies.** The only runtime dependency is the pre-existing
  `msedge-tts` (`^2.1.1`, used for free word-boundary TTS). Everything else is
  Node 20+ built-ins, `ffmpeg`/`ffprobe` and their bundled `libx264`, `aac`,
  `loudnorm`, `ebur128`, `aevalsrc`, `libass` filters.
- **Deterministic.** Seeded course/backdrop/confetti, stateless `frame(t)`,
  content-hashed voice clips and cached visuals. Frames are byte-identical on
  re-render (asserted by hash in `tests/shorts.test.mjs`).
- **Independent layers.** 3D visual, captions (ASS), narration clips and the
  beat/SFX graph are separate artifacts, so changing one is cheap.

Rendered MP4s, ASS files, voice clips and sidecars live under
`media/shorts/` (gitignored runtime artifacts).

---

## Quick start

```bash
npm run shorts -- list                       # templates, durations, captions
npm run shorts -- plan obby-troll            # timing, narration, cards, audio (JSON)
npm run shorts -- voice obby-troll           # synthesize/cache narration + word times
npm run shorts -- still obby-troll --t 3.2   # single 3D-layer PNG (look-dev)

# Previews (divide resolution by 3 -> 360x640, ~5 s each)
npm run shorts -- render obby-troll --scale 3 --force

# Full-resolution 1080x1920 renders (default output media/shorts/<id>.mp4)
npm run shorts -- render obby-troll
npm run shorts -- render obby-speedrun
npm run shorts -- render obby-ten-hours
```

`list` uses silent estimated narration, so its durations are slightly shorter
than voiced renders; `plan`, `voice`, `still`, `visual`, `assemble` and
`render` resolve the real (cached or synthesized) Edge TTS word timings by
default, and `--no-voice` opts out.

Other flags: `--out <path>`, `--force` (re-render the 3D visual),
`--no-captions` (copy the video stream; audio-only swap), `--no-voice` (skip
Edge TTS), `--voice <alias|ShortName>`, `--rate <n>`, `--pitch <+xHz>`,
`--refresh-voice`, `--visual <path>`, `--voice-cache <dir>`.

The two-pass workflow is also exposed directly:

```bash
npm run shorts -- visual   obby-troll --scale 2   # 3D only -> *.visual.mp4 (+ .json)
npm run shorts -- assemble obby-troll --scale 2   # cached visual + ASS + audio -> *.mp4
```

`render` reuses a cached visual when its sidecar matches template, scale,
frame count and duration (within half a frame); `--force` invalidates it.

---

## Templates

| id | title | seed | platforms | troll | speed | palette |
|---|---|---|---|---|---|---|
| `obby-troll` | POV: the easiest obby in Roblox | 7 | 6 | #4 | 5.8 | classic sky blue / orange lava |
| `obby-speedrun` | Your friend said this obby was easy | 21 | 7 | #5 | 6.9 | violet-pink sky / cyan lava |
| `obby-ten-hours` | I spent ten hours on this obby | 33 | 7 | #5 | 5.7 | teal-mint sky / lime lava |

Each template is pure data: seed, course shape, palette, avatar colours and a
narration script (`{ role, text, display?, stress? }`). The engine derives the
course, runner path, camera cuts, placed narration, caption cards, audio graph
and total duration from it.

Measured with the default voice (Edge TTS `hype` = `en-US-GuyNeural`,
rate `1.45`, pitch `+3Hz`) and audio mix `0.22`:

| template | duration | frames @30 | caption cards | spoken words | speech rate | max speech gap |
|---|---|---|---|---|---|---|
| `obby-troll` | 11.03 s | 331 | 9 | 24 | 3.68 w/s (3.88 multi-word) | 0.78 s |
| `obby-speedrun` | 11.80 s | 354 | 12 | 26 | 3.88 w/s (4.17 multi-word) | 0.78 s |
| `obby-ten-hours` | 12.27 s | 368 | 14 | 30 | 4.30 w/s (4.39 multi-word) | 0.78 s |

"Speech rate" is spoken words over first-word start → last-word end, summed
across lines; "multi-word" excludes one-word lines. "Max speech gap" is the
largest gap from one line's last spoken word to the next line's first word —
all gaps are inside the 0.8 s research ceiling, including the splash →
end-card beat.

### Beat timeline (`obby-troll`, voice)

| beat | time | event |
|---|---|---|
| hook | 0.05–1.87 s | avatar runs the first jumps; establishing camera, hook card at top |
| run | 2.09–2.67 s | `Trust me.` |
| wait | 3.45–4.11 s | `Wait for it.` ends just before the cut |
| close-up cut | 4.31 s | camera cuts to the troll platform before landing |
| land | 4.73 s | avatar lands on the troll platform (thump SFX) |
| vanish | 5.08 s | platform deletes (whoosh SFX, beat ducks out) |
| fall | 5.30 s | ballistic drop starts (`GRAVITY = 10`, ~1.44 s) |
| splash | 6.74 s | avatar hits lava (boom + sizzle SFX, 0.1 s flash) |
| end card | 6.84 s | `GG!` / `The obby won.` / `Part 2 soon!` over confetti + halo |
| end | 11.03 s | 0.45 s audio fade-out over the last 1.0 s of end card |

`trollLand = path.tEnd`, `closeupStart = max(1.2, trollLand - 0.42)`,
`vanishAt = trollLand + hoverTime` (0.35 s), `fallAt = vanishAt + 0.22`,
`fallTime = sqrt(2·(trollY − lavaY) / GRAVITY)`, `splashAt = fallAt + fallTime`,
`blackAt = splashAt + 0.1`. The fall time only depends on the troll platform's
height, so everyone lands at `splashAt` regardless of when they let go.

---

## Architecture

```
templates.mjs ─┐
               ▼
          scene.mjs  createShort(template, { narration })
               │  ├─ world.mjs   seeded course, coins, flag, lava tiles, clouds, islands
               │  ├─ runner.mjs  walk + jump arcs to the troll platform, then ballistic fall
               │  ├─ script.mjs  place narration on beats, validate roles/timing
               │  ├─ captions.mjs group tokens into cards, validate safe zone, build ASS
               │  └─ audio.mjs   ffmpeg filtergraph: beat + SFX + voice, loudnorm/limiter
               ▼
        renderShortFrame(frame, short, t)   pure function of t
               │
     ┌─────────┴──────────┐
     ▼                    ▼
renderVisual          assemble
(raw RGBA → x264     (visual + ass filter + filter_complex audio → h264/aac MP4)
 *.visual.mp4)            │
     └──────────┬─────────┘
                ▼
      media/shorts/<id>.mp4  +  <id>.mp4.json  sidecar
```

| module | responsibility |
|---|---|
| `math3d.mjs` | vectors, camera projection (`createCamera`), easing, seeded `rng`, `clamp` |
| `geometry.mjs` | axis-aligned boxes → lit faces; the entire visual vocabulary is convex quads |
| `raster.mjs` | RGBA `Frame`: gradient fill, convex polygon fill, circles, alpha blend, `rgb`/`shade`/`mix` |
| `rig.mjs` | R6-style blocky avatar (head, torso, arms, legs, face quads) |
| `world.mjs` | seeded obby course, coins, flag, lava tiles, clouds, floating islands; default palette |
| `runner.mjs` | path derived from the course: run to edges, jump gaps on parabolas, stop on the troll platform; `samplePath` |
| `scene.mjs` | `createShort`, `sceneAt`, `runnerAt`, `cameraAt`, drawing (live scene, flash, end card), `renderShortFrame`, `GRAVITY` |
| `script.mjs` | caption sanitiser, tokenizer, stress matching, `silentNarration`, `placeNarration`, `validateNarration`, `speechEnd` |
| `voice.mjs` | Edge TTS synthesis cache (`<key>.mp3` + `<key>.json`), fallback to silent timing, `clearVoiceCache` |
| `captions.mjs` | `CARD_STYLES`, `SAFE_ZONE`, DP card grouping, `buildCaptionCards`, `validateCards`, `buildAss`, `assTime` |
| `audio.mjs` | `buildAudioGraph`: beat layers, event SFX, delayed voice inputs, `loudnorm`, limiter, fade |
| `templates.mjs` | the three ready-to-render templates and `getTemplate` |
| `render.mjs` | `renderVisual`, `assemble`, `renderShort`, `renderStill`, `probeVideo`, `safeAssName` |
| `lib/studio/edge-tts.mjs` | msedge-tts 2.x wrapper: `synthesizeEdgeTTS`, `parseEdgeMetadata`, `resolveEdgeVoice`, `wordsToCaptionData` |
| `scripts/shorts.mjs` | CLI (`list`, `plan`, `voice`, `still`, `visual`, `assemble`, `render`) |

### Renderer details

- Software 3D at native 1080×1920: no anti-aliasing (the source look is flat
  shaded blocks), painter's algorithm back-to-front for ~330 convex quads,
  back-face culling, simple directional light (`0.7 + 0.34·max(0, n·l)`) and
  depth fog. Raw RGBA frames are written to `ffmpeg` stdin (`-pix_fmt rgba`),
  encoded `libx264 -preset veryfast -crf 18 -pix_fmt yuv420p` with `+faststart`.
- `renderVisual` is the only pass that touches 3D. It writes
  `<visual>.json`: `{ templateId, width, height, fps, frames, duration, scale,
  narrationMode }`.
- `assemble` builds the final audio graph and, when `captions` is true, writes
  the ASS next to the output and burns it with `[0:v]ass=filename=<name>[v]`.
  With `captions: false` the visual stream is copied (`-c:v copy`), so an
  audio-only edit is sub-second.
- Sidecars: `<out>.json` records `templateId, title, width, height, fps,
  duration, frames, narrationMode, voice, captionCount, captions[], ass,
  audio:{ targetLufs, hasVoice, musicGain, beatInputs, voiceInputs }, visual,
  elapsedMs`.

### Why captions are a separate ASS file (and the filename trick)

ASS/libass gives pop-in scale animation, per-word colour changes and outline +
hard shadow in one styled layer; the captions file is plain text, easy to
validate, diff, test and regenerate without re-rendering 3D.

ffmpeg's filtergraph parser has two levels of escaping and rejects quotes,
colons and spaces inside `ass=filename=...` on several platforms, and libass
resolves the filename relative to the process cwd. `safeAssName(outputPath)`
therefore writes the ASS as `<sanitised-stem>.<sha256(outputPath)[:8]>.ass`
in the output directory and runs ffmpeg with `cwd` = that directory, passing
the bare basename to the filter while all input/output paths stay absolute.
Directories like `av shorts' : ` and files like `out'put: x.mp4` assemble
correctly (covered by a test).

---

## Narration and the voice cache

- Engine: free Microsoft Edge TTS via `msedge-tts@2.1.1`, output format
  `AUDIO_24KHZ_48KBITRATE_MONO_MP3`, `wordBoundaryEnabled: true`.
  `parseEdgeMetadata` extracts `WordBoundary` events from the metadata stream
  (offsets are 100 ns ticks → seconds). The previous wrapper used the 1.x
  `tts.stream()` / `setMetadata({...})` API and threw on 2.x; that is fixed in
  `lib/studio/edge-tts.mjs` and covered by `tests/edge-tts.test.mjs`.
- Default read: alias `hype` → `en-US-GuyNeural`, rate `1.45` (+45%), pitch
  `+3Hz`. `--voice`, `--rate`, `--pitch` override per run. `story` →
  `en-US-AndrewNeural` is available for a calmer voice.
- Each template's `script` is the single source of truth for both spoken text
  and captions (`display` overrides change on-screen tokens, `stress` marks
  the yellow word by word or index).
- Clip duration = last word end + `CLIP_PAD` (0.12 s). The voice is the clock:
  `loadNarration` returns lines with word timings and `audioPath`, and
  `placeNarration` anchors every beat to those durations.
- Cache: `media/shorts/.voice-cache/<key>.mp3` + `<key>.json`
  (`{ text, voice, rate, pitch, duration, words, bytes }`), where
  `key = sha256(JSON([voice, rate, pitch, text]))[:24]`. Writes are atomic
  (tmp + rename). Changing voice, rate, pitch or text changes the key, so old
  clips are simply unused; `--refresh-voice` deletes this template's default
  clips.
- Offline safety: if synthesis fails, `loadNarration` logs and falls back to
  `silentNarration(template)` (deterministic estimated word timings) so builds
  still work without network; `--no-voice` selects it explicitly. Use
  `fallback: false` / `synthesizeEdgeTTS` directly to make failures loud.
- Live check: `SHORTS_LIVE_TTS=1 node --test tests/edge-tts.test.mjs` runs the
  network synthesis test (skipped by default).

### Placement and validation (`script.mjs`)

Roles: `hook`, `run` (0..n), `wait`, `reaction`, `fall`, `end`, `endSub`,
`cta`. Placement anchors:

| role | start |
|---|---|
| `hook` | 0.05 s |
| `run` | back-to-back, each after previous `end + 0.10 s` |
| `wait` | `closeupStart − 0.08 − duration` (must clear the cut) |
| `reaction` | `closeupStart + 0.03` |
| `fall` | `max(fallAt + 0.04, reactionEnd + 0.05)`, capped at `splashAt − 0.04` |
| `end` | `max(blackAt + 0.10, fallEnd + 0.08)` |
| `endSub` | `endEnd + 0.26` |
| `cta` | `subEnd + 0.28` |
| total | `ceil(max(ctaEnd + 1.0, blackAt + 3.2) × fps) / fps` |

`validateNarration` rejects: missing required roles, unknown roles, lines
without tokens, `display`/speech token-count mismatch, overlapping lines, hook
starting after 0.2 s, <0.04 s gap between the last `run` and `wait`, `wait`
ending after `closeupStart − 0.04` or its speech after `closeupStart − 0.02`,
`reaction` starting before the cut or speech ending after `splashAt − 0.05`,
`fall` speech ending after `splashAt − 0.04`, `cta` speech past its clip, a
duration below `max(blackAt + 0.5, last.end + 0.5)`, and durations over the
60 s Shorts cap. `createShort` throws on any violation, so bad script/voice
timing fails before a render.

---

## Captions

Cards are authored in 1080×1920 design space; ASS uses fixed
`PlayResX: 1080` / `PlayResY: 1920`, so libass scales the same file to any
render scale. Font is `Impact` (coretext/fallback on macOS; a bold sans on
systems without it).

| role | y (fraction / px @1920) | size px | colour | stress colour | outline | shadow | max words | pop |
|---|---|---|---|---|---|---|---|---|
| `hook` | 0.180 / 346 | 88 | white | `#FFD21F` | 9 | 4 | 3 | `pop` |
| `run` | 0.695 / 1334 | 94 | white | `#FFD21F` | 8 | 4 | 3 | `pop` |
| `wait` | 0.695 / 1334 | 88 | white | `#FFD21F` | 9 | 4 | 3 | `pop` |
| `reaction` | 0.270 / 518 | 118 | white | `#FFD21F` | 12 | 5 | 3 | `pop` |
| `fall` | 0.700 / 1344 | 112 | white | `#FFD21F` | 10 | 5 | 3 | `pop` |
| `end` | 0.315 / 605 | 260 | `#FFD21F` | white | 20 | 10 | 2 | `big` |
| `endSub` | 0.480 / 922 | 94 | white | `#FFD21F` | 9 | 4 | 3 | `pop` |
| `cta` | 0.660 / 1267 | 68 | `#FFD21F` | white | 8 | 4 | 3 | `pop` |

Sizes are capped so the widest card per role still fits the 68% budget
**including its pop peak (×1.08, end word ×1.12) and the outline+shadow
halo**: e.g. `POV: THE EASIEST` at 88 px ink = 714 px ≤ 734.4 px, and
`PART TWO TOMORROW!` at 68 px = 667 px.

- **Grouping DP** (`groupTokens`): split a line into sentence chunks after
  `.`, `!`, `?`, `…`; partition each chunk into 1..`maxWords` cards that fit
  the width budget; cards never end on a glue word (the, a, of, to, in, on,
  for, …) unless it is the chunk's last card; single-word cards are penalised
  unless the chunk is one word; balanced sizes are preferred over 3+1. The
  result is deterministic. Example: `POV: the easiest obby in Roblox.` →
  `POV: THE EASIEST` / `OBBY IN ROBLOX.`
- **Width estimate** is deliberately conservative Impact metrics (0.5 em per
  glyph, 0.72 em for M/W, 0.36 em for I/L/1, 0.3 em space, 0.28 em
  punctuation). A card fits only if
  `estimateTextWidth(text, size) × popScale + 2 × (border + shadow) ≤
  maxWidth`, where `maxWidth = 0.68 × width = 734.4 px` and `popScale` is
  1.08 (`pop`) or 1.12 (`big`).
- **Hold rules**: cards inside a line hold until the next card starts
  (no flicker gaps); a line's last card holds 0.22 s past speech (or ends
  0.04 s before the next line, or at the scene `maxEnd`). End-card roles
  (`end`, `endSub`, `cta`) hold until 0.05 s before the next line and never
  past `duration − 0.2`.
- **Safe zone** (`SAFE_ZONE`): top 8% (153.6 px), bottom 25% (bottom limit
  1440 px), right 16% action rail (right limit 1080 × 0.84 = 907.2 px), left 4%
  (43.2 px). `validateCards` checks the card box at its pop peak (×1.08, end
  word ×1.12) including the outline + shadow halo against those limits and the
  68% width budget, checks 1–3 words, ordering/overlap/duration, and rejects
  `{`/`}` in tokens.
- **ASS output**: style `Card,Impact,100` (V4+), each card is a `Dialogue`
  with `\an5\pos(540,y)\fs…\bord…\shad…\3c&H000000&\4c&H000000&` plus pop tags:
  `pop` = `\fscx82\fscy82\t(0,70,\fscx108\fscy108)\t(70,140,\fscx100\fscy100)`,
  `big` = `\fscx58\fscy58\t(0,100,\fscx112\fscy112)\t(100,190,\fscx100\fscy100)`.
  Stress words switch colour inline (`{\c&H001FD2FF&}` is `#FFD21F` in BGR).
  The CTA pill (68% of frame width × 8% height, cream rim + dark inner pill,
  spanning x 172.8–907.2 px so it stays out of the action rail) and the
  end-card halo/confetti are drawn in the 3D layer (so they are present even
  with `--no-captions`).

---

## Audio

`buildAudioGraph` returns lavfi inputs and one filter_complex string; input 0
is always the video, then beat/SFX inputs, then one MP3 input per voice line.

- **Beat** (120 BPM, gated off from `vanishAt − 0.02` to `blackAt + 0.15`):
  kick, hat, bass, clap, and an `fx` layer (riser into the vanish, drop boom
  at `splashAt − 0.02`, comeback hit at `blackAt + 0.15`). All synthesised with
  `aevalsrc` expressions (sine + deterministic `random(0)` noise): no samples,
  no licensing.
- **SFX on visible events**: `land` (thump at `trollLand`), `vanish` (noise
  whoosh + falling sweep at `vanishAt`), `sizzle` (lava hiss at `splashAt`).
- **Voice**: each cached MP3 is resampled to 44.1 kHz, duplicated to stereo,
  gained (`DEFAULT_VOICE_GAIN = 1.25`) and delayed (`adelay=<ms>:all=1` to its
  placed line start).
- **Music level**: `MUSIC_GAIN_VOICE = 0.22` when voice is present,
  `MUSIC_GAIN_ONLY = 0.55` for beat-only renders.
- **Master**: `amix(inputs, normalize=0, duration=longest)` →
  `loudnorm=I=-15:TP=-1.5:LRA=7` → `aresample=44100` →
  `alimiter=limit=0.891:level=disabled` → 0.45 s fade-out starting at
  `duration − 0.45`. Audio is encoded AAC 192 kbps, 44.1 kHz.

### Measured loudness and balance

Measured with `ffmpeg -af ebur128=peak=true` on the finished full-resolution
(1080×1920) MP4s, and on split stems (music-only vs voice-only) from the same
graph:

| template | voice stem I | music stem I | voice − music | final I | final LRA | true peak |
|---|---|---|---|---|---|---|
| `obby-troll` | −15.6 LUFS | −25.4 LUFS | 9.8 dB | −15.5 LUFS | 2.6 LU | −1.5 dBFS |
| `obby-speedrun` | −15.8 LUFS | −25.5 LUFS | 9.7 dB | −15.7 LUFS | 1.8 LU | −1.5 dBFS |
| `obby-ten-hours` | −15.2 LUFS | −25.5 LUFS | 10.3 dB | −15.5 LUFS | 2.1 LU | −1.5 dBFS |

Beat-only (`--no-voice`): −15.5 LUFS, LRA 1.3, peak −1.3 dBFS (measured on a
scale-6 silent render). The single-pass `loudnorm` lands at −15.5 to −15.7 LUFS
integrated (within 0.7 LU of the −15 target), and the limiter holds true peak
at −1.5 dBFS. Each full-resolution render (1080×1920, 331–368 frames, voice
cache hit) took 17–19 s on the 8-core dev machine, visual pass included and
audio assembly about 1 s of that.

---

## Quality baseline: research → implementation → measured

| research baseline (see [research doc](research/ROBLOX_SHORTS_RESEARCH.md)) | implementation | measured |
|---|---|---|
| 9:16, 1080×1920, 30 fps, ≤60 s | fixed design resolution; durations derived from narration, validator enforces ≤60 s | 11.0–12.3 s, 331–368 frames |
| Character big/readable by ~1.5 s | avatar starts in view at medium-close framing during establish push; hook card top-centre | establishing shot → close-up cut at ~4.3–5.6 s; hook speech ends 1.40–1.87 s |
| 2–3 words per card, never end on a glue word, balanced | DP grouping with glue penalty + balance cost | 9–14 cards per short, all ≤3 words; e.g. `POV: THE EASIEST` / `OBBY IN ROBLOX.` |
| Uppercase white, black outline, hard shadow, stress yellow `#FFD21F` | Impact ASS cards, outline 8–20 px, shadow 4–10 px, inline colour switches | verified in unit tests + full-res frames |
| pop-in 0.85 → 1.06 → 1.0 over ~5 frames | ASS `\t` scale tags (`pop` 82→108→100, `big` 58→112→100) | inspected on full-res frames at the pop peak |
| captions inside Shorts safe zones (top 8%, bottom 25%, right 16%) | `SAFE_ZONE` + `validateCards` box check incl. outline/shadow | 0 validation errors for all templates |
| narrator 3.5–4.7 words/s, no pause >0.8 s | Edge TTS `hype` voice @1.45; placement anchored to word timings | 3.68–4.30 w/s (3.88–4.39 multi-word); max speech gap 0.78 s |
| never silent; −14 to −16 LUFS; music 8–12 dB under voice; SFX on visible events | beat + 3 event SFX + cached voice; loudnorm −15 / limiter −1.5; gain 0.22 | −15.5 to −15.7 LUFS; music 9.7–10.3 dB under voice; land/vanish/sizzle hits |
| word-synced captions | captions derive from the same placed lines/word timings as the voice | cards start on first-word time; tests assert alignment |
| "voice is the clock" | `placeNarration` + `validateNarration`; visuals keyed by narration duration | cached visual rejected if narration length changes |

---

## Tests

- `tests/shorts.test.mjs` (30 tests): camera/projection, rasteriser, seeded
  course/path, template structure and beat ordering, ballistic fall, scene
  modes (`endCard`/`flash`), script sanitising/tokenising/stress, silent
  narration placement, validator rejections, width estimator, DP grouping,
  card derivation and safe-zone validation, ASS content (PlayRes, stress
  colour, pop tags), audio graph shapes, voice cache hit/miss/clear/fallback
  with injected synthesizers, deterministic frame hashes, preview render with
  visual reuse, `--no-captions` copy mode, stale-visual rejection, weird output
  directories, and a voice-path render using a generated MP3.
- `tests/edge-tts.test.mjs` (6 tests, 1 live): metadata parsing across chunks,
  bad JSON tolerance, voice alias resolution, input validation, frame helpers,
  and a live synthesis test gated by `SHORTS_LIVE_TTS=1`.

`npm run lint` syntax-checks `lib/shorts/*.mjs`, `scripts/*.mjs` and
`tests/*.mjs` as part of the repo-wide lint. `npm run verify` runs the full
suite.

---

## Limitations and next steps

- **Format, not a story engine.** The three templates are obby/troll shorts
  (hook → try → wait → troll → fall → end card → CTA). The research's longer
  "In this town…" rule stories (56–180 s, cast, multiple places, stickers)
  need script/place/acting systems this renderer does not have yet.
- **Visual fidelity.** The world is flat-shaded blocky primitives (software
  raster, no textures, no anti-aliasing, no skeletal animation), not Roblox
  Studio assets. It satisfies the blocky/viral look and renders anywhere Node
  runs, but it is not a Roblox game capture.
- **Voice.** Edge TTS needs network on a cache miss (then falls back to silent
  estimated timing, which breaks caption/voice sync by design). One voice per
  template; no dialogue voices. Edge TTS is an unofficial free endpoint — do
  not depend on it for SLA-bound production.
- **Captions font.** `Impact` relies on a system font; other systems fall back
  to a different bold sans, changing metrics slightly (estimates are
  conservative to absorb this). ASS uses one style/layer; no karaoke word
  highlight per word beyond the stress colour.
- **Loudness.** Single-pass `loudnorm` lands at −15.5 to −15.7 LUFS instead of
  exactly −15; two-pass loudnorm could tighten it if needed.
- **Duration.** 11–12.3 s is short even for Shorts (research: 56–180 s story
  hits). The pipeline supports up to 60 s via `validateNarration` and the
  duration formula, but the templates only exercise the obby/troll format.
- **Platform QA.** Safe zones follow the research numbers; overlay layouts
  change. Check a real upload on each platform before scaling a series.

## Related files

- `lib/shorts/*.mjs`, `lib/studio/edge-tts.mjs`, `scripts/shorts.mjs`
- `tests/shorts.test.mjs`, `tests/edge-tts.test.mjs`
- `docs/research/ROBLOX_SHORTS_RESEARCH.md` — research findings, measured
  defaults, sources and how this implementation maps to them
- `docs/STUDIO_ROADMAP.md` — broader studio roadmap
