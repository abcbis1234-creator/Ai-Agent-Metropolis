# Metropolis Story Studio — roadmap to income

Goal: original 3D/blocky story shorts with recurring characters, made by a
repeatable pipeline in this repo. Service first (paid videos), product later
(software other people pay to use). No guaranteed revenue is promised here.

## What exists today

- Pipeline: script -> shot plan -> episode JSON -> Remotion render -> verified MP4
- Pilot: `data/episode-002.json` (14 shots, 1800 frames = 60s) ->
  `data/renders/episode-002.mp4` (quality-gated, production-recorded;
  rendered MP4s and `data/production-record.jsonl` are untracked build
  artifacts — regenerate with the render pipeline, do not commit them)
- Continuity bible: `lib/video/story/world-bible.mjs` (characters with voice,
  outfit, relationships, canonical facts; reusable locations)
- Verification: claim gate on planning/building/reviewing, quality review
  blocks bad renders, production record hashes every output

## Next engineering (in order)

1. **Audio track** — narration TTS (local/free) mixed under captions; today the
   render is silent. Sound design matters more than another visual feature.
2. **Real 3D scene renderer** — replace the 2.5D DOM scene with a proper
   Three.js scene behind `<Canvas>` (bundler `node:` scheme already worked
   around; keep the DOM scene as fallback).
3. **Shot preview + repair** — render single shots/stills, fix one caption or
   camera move, re-render only that section.
4. **Batch + analytics log** — record per-post hook, length, production time,
   retention/completion/follows/qualified views after publishing; compare
   outcomes to improve stories. Never automate fake engagement.

## Content format (60-90s episodes)

- Hook (0-3s): the town rule stated visually
- Problem, escalation, payoff — one rule, two recurring characters, one location to start
- Original characters/world only. Do not copy a specific creator's script,
  designs, or watermark. Own your characters so you can license them later.

## Path to money (realistic sequence)

1. **Prove the batch**: publish a small set of original episodes; measure
   completion/retention and production time per episode.
2. **Sell finished videos**: fixed-scope packages for indie studios/creators
   (their characters/game, your pipeline). Charge for the work + revisions,
   under a written rights/asset agreement.
3. **Productize repeat work only**: whatever clients repeatedly pay for
   (continuity, captions, revisions, exports) becomes self-serve.
4. **Platform rewards are upside, not the plan**: eligibility (age, region,
   followers, >=1 min originals, exclusions) changes — check current TikTok
   Creator Rewards terms before relying on it. Use licensed/commercial music
   for branded/promotional content; keep a rights record per asset
   (`lib/video/story/production-record.mjs`).

## Rights checklist per episode

- [ ] Characters/world are original (no Roblox marks/trade dress if you want
      full licensing control)
- [ ] Every asset logged with source + license in the production record
- [ ] Music licensed for commercial use where required
- [ ] Sponsored content disclosed and kept separate from reward programs
      that exclude it
