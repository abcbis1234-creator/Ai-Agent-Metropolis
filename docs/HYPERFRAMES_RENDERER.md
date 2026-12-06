# Optional HyperFrames renderer

Metropolis can render its existing timeline model through either FFmpeg (the
default) or the optional local HyperFrames CLI.

## Why this is an adapter

- Metropolis remains the owner of projects, timelines, user scoping, source
  allowlists, render jobs, and post-render verification.
- HyperFrames is used only as a local HTML-composition renderer.
- The adapter generates a self-contained `index.html` from the existing
  timeline. It does not import OpenMontage or replace the orchestration runtime.
- FFmpeg remains the default and fallback renderer. The repository gains no
  HyperFrames npm dependency.

## Requirements

- Node.js 22 or newer for the HyperFrames CLI (the Metropolis server itself
  still supports Node.js 20+).
- FFmpeg and FFprobe available to HyperFrames / Metropolis.
- HyperFrames CLI installed by the operator and available as `hyperframes` on
  PATH, or configured with `HYPERFRAMES_BIN`.

Install HyperFrames separately if you choose to use it:

```sh
npm install -g hyperframes
hyperframes --version
```

Metropolis never invokes `npx`, installs packages, or silently selects a
hosted renderer.

## Use

Start the server with the existing opt-in video flag:

```sh
VILLAGE_VIDEO=1 npm start
```

Create a video project and add allowlisted media using the existing video
tools. Then start a render with:

```json
{
  "projectId": "YOUR_PROJECT_ID",
  "engine": "hyperframes"
}
```

Omitting `engine` keeps the existing FFmpeg path. The available engines and
local CLI status are reported by `video_capabilities`.

The adapter runs `hyperframes check --json --strict` before rendering. The
browser check includes the static lint pass plus runtime, layout, motion, and
audio inspection; it must return a successful report and must not skip the
browser. It then runs `hyperframes render --quality high`. The current CLI
accepts `draft`, `standard`, and `high` quality values. The adapter verifies
the resulting file with FFprobe and rejects missing required audio, incorrect
dimensions, incorrect frame rate, or an unexpected duration.

## Data flow and privacy

- The generated project is written under
  `media/renders/.hyperframes/<project-id>/`.
- The MP4 is written under `media/renders/`.
- No project is uploaded by this adapter and cloud rendering is not called.
- The generated HTML contains no CDN scripts or remote font references.
- Existing allowlisted media URLs remain external media requests: the local
  browser renderer must fetch those URLs to render them. Use only assets you
  are entitled to use and whose source hosts pass the existing allowlist.
- The HTML renderer is an optional local process. Treat media and project
  content as untrusted input, keep the server bound to localhost unless a
  properly authenticated deployment boundary exists, and do not expose
  arbitrary filesystem paths through the API.

## Known limits

This first adapter maps timed video, image, audio, and text/caption clips to
HyperFrames HTML. It preserves cut timing and source offsets. It does not yet
translate every Metropolis transition, watermark filter, color treatment, or
advanced animation into HyperFrames-native effects. It is a renderer for media
already present in a timeline; it does not generate footage or discover/source
assets from a text prompt.

The timeline now supports native portrait presets: `vertical1080p60`
(1080×1920), `vertical1440p60` (1440×2560), and `vertical4k60`
(2160×3840). Landscape presets remain available. The quality floor is 1080px
on the short edge and 1920px on the long edge, in either orientation. FFmpeg
uses cover scaling and center-cropping for portrait output, while HyperFrames
uses CSS `object-fit: cover`. Overlapping clips from one Metropolis track are
assigned separate HyperFrames lanes so the HyperFrames timeline contract is
preserved. Review source framing and caption safe zones before publishing.

The integration tests cover landscape and portrait quality policy, FFmpeg
portrait dimensions, HyperFrames clip timing/registration, overlap lane
allocation, generated composition metadata, HTML escaping, allowlisted
sources, and the no-visual failure path. CI does not install HyperFrames or
perform a full MP4 render. A local render still requires the operator's
installed HyperFrames CLI, browser runtime, FFmpeg, FFprobe, and valid media
URLs; that smoke test remains a release requirement.
