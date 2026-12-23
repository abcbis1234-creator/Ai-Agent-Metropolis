# FREE 3D SHORTS — MASTER RESEARCH (English)

Research date: 22 December 2026. Project: Ai-Agent-Metropolis. Target: 90–120 s vertical shorts, 3–5/week, €0 new subscriptions.

## 1. Best-of-best free repos (all MIT, local-first)

| Repo | Stars | What it gives | Connect to our repo |
|---|---:|---|---|
| mromidev/claude-animated-shorts | 7425 | 2D chars in 3D world, ink outlines, lens blur, march score, three.js+Remotion | style-registry entry; borrow shot-plan + QA scripts |
| TheThas007/3d-animation-threejs-gsap | 1 | PBR materials, IBL, bloom, ACES, 2K vertical, SFX mixer, 10 compositions | engine-three materials; render-dispatcher |
| OnlyG4BB0/video-3d-studio | 2 | 64-pass-per-frame (soft shadows, DOF, motion blur), self-QA flash scan, procedural music | qa-gate + render quality |
| mohamedabubasith/basivo-toons | 0 | Kokoro voice, word timings, film-grammar camera kit, 60fps | voice-engine, align-engine |
| VUXXE/cartoon-3d-short | 22 | Chatterbox voice clone, Polyfork assets, universal agent skill | voice-engine alt |
| baerozgaarmard/animated-shorts-skill | 4 | Python DSP audio, 2K render, 2.5D toon | audio pipeline |
| growithAST/AST-toon-world | 2 | 20 chars, 2 worlds, camera solver, logic checks | world-bible, camera |
| rkstory1/shortcast | 6 | 2.5D, under-1-min render on Apple Silicon, flash-check | performance target |
| vikasbanjare/inkline-Motion-Graphic | 0 | Engraved 2-ink style, original music/foley, showcase folder | style-registry |
| madhavmongaa/3d-absurd-reels | 1 | Kokoro + whisper.cpp word timings, plan.json keyed to word index, -14 LUFS | align-engine, qa-gate |

## 2. Character / rigging (free, local)

| Tool | License | Use |
|---|---|---|
| Rigsmith (dashw00d) | local web app | Auto-rig to Mixamo skeleton (25–65 bones), 2446 Mixamo clips, gear handles |
| AnimStudio (Sheggyb) | AGPL-3.0 | Browser character studio; build skeleton; Quaternius CC0 packs (87 moves) |
| Mesh2Motion | CC0 | Auto-rig birds/dragons/spiders/foxes/horses/humans; 170+ anims |
| Autorig Workbench (sambena) | GPL-3.0 | Headless Blender rig + Mesh2Motion editor, PASS/CHECK/FAIL audit |
| CharacterCreator (kblood) | GPL-3.0 | MPFB/MakeHuman morph targets, 53-bone rig, ARKit-52 face keys, export GLB |
| ai-3d-character-pipeline (bakboem) | MIT | Tripo MCP + Blender refine + Mixamo bake + 19 motion repair tools |
| opengym3d (AssiamahS) | open source | CI headless Blender on GitHub (no local Blender) |
| Callum-OP/Character-Editor | open source | Face Expressions ARKit-52, voxel-proxy weight transfer |
| three.ws 3D Studio | open pipeline | Text→rigged animated 3D inside ChatGPT, ARKit-52 blendshapes |

## 3. Recommended architecture (connect to repo)

- Story planning → existing Agent Village agents + style-registry.mjs (DONE)
- Character creation → Blender + CharacterCreator/Rigsmith → GLB
- Rigging → Mixamo/Quaternius (CC0) or Rigsmith auto-rig
- Animation → Blender keyframes + Three.js AnimationMixer (frame sampling contract)
- 3D render → Three.js+Remotion (Route A default), Blender EEVEE (cinematic)
- Premium close-ups → Blender Cycles
- Composition → Remotion
- Lip sync → Rhubarb (lipsync.mjs DONE) + WhisperX
- Voice → Kokoro (Apache-2.0) or recorded
- Audio → FFmpeg (4 stems: dialogue/SFX/ambience/music, -14 LUFS)
- Manual edit → Kdenlive
- Assets → Kenney/Quaternius/Poly Haven (CC0)
- Optimization → glTF-Transform, glTF-Validator
- Distributed render → Flamenco (permitted hardware), SheepIt (conditional)
- QA → qa-gate.mjs (DONE) + frame flash scan (OnlyG4BB0 technique)

## 4. Key technical contracts (from research)

- Frame sampling: frames 0..N-1, time = frame/30, last key at (N-1)/fps
- Shot schema v2: start/endExclusive, totalFrames, frameToSample (DONE)
- 4-track FFmpeg sidechain: one dry lead + 3 unique keys, padded lead to timeline end
- Production record: unknown rights block release (DONE)
- Quality: portrait1080 for shorts delivery
- 64-pass-per-frame for soft shadows/DOF/motion blur (optional premium)

## 5. Next PRs to integrate

1. PR 1 — Mix and rights: fix lib/video/render.mjs sidechain (padded lead, unique keys) + production-record (DONE)
2. PR 2 — Episode schema v2 (DONE, new file)
3. PR 3 — GLB actor loader in workers/video-three/src (opt-in, shared clock)
4. PR 4 — Voice/shots: explicit speech choice, validated shot-range worker, cache, final FFmpeg mix
5. Style registry entries for new styles (inkline, absurd-reels, etc.)
6. Character pipeline integration (Rigsmith/AnimStudio as external tools, documented)

## 6. License matrix (strict)

CC0 (Kenney, Quaternius, Poly Haven assets, MakeHuman) | CC-BY (Meshy, attribution) | MIT (TripoSR, code) | Apache-2.0 (Kokoro, Wan 2.2) | GPL-3.0 (Blender output yours; tools GPL) | AGPL (AnimStudio code) | Non-commercial: F5-TTS/XTTS-v2, Hunyuan3D (EU/UK/KR blocked).

## 7. Cost model

- GitHub Actions private: 2000 min/month; public unmetered
- Cloudflare Workers AI: 10k neurons/day
- Remotion: free ≤3 people
- Kokoro/WhisperX/FFmpeg/Blender: free
- Meshy: 100 credits/month (~3 textured models)
- No payment method attached (hard stop)

## Sources

All repos above are MIT/Apache/GPL open source. Full list in Free-3D-Shorts-Field-Guide.pdf (60 sources).
