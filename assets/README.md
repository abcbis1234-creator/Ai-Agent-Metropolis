# External Assets — "The Last Knock" pilot

Binary assets (voice, GLB models, music, SFX) are **not committed** — they're machine-specific and
must be obtained from external tools per the asset manifest (`lib/studio/asset-manifest.mjs`).

## Directory layout

```
assets/
  audio/
    voice/      tavi-l01.wav, tavi-l02.wav, tavi-l03.wav, bot-l20.wav
    sfx/        rollers-start.wav, knock.wav, motor-stop.wav
    music/      ambient-depot.wav
  models/
    tavi-v1.glb, bot-v1.glb, envelope-v1.glb, locker-17-v1.glb
```

## How to obtain each asset

### Voice (recorded locally — first choice)
Record two takes in a quiet room with permission covering the intended release.
Export dry WAV, 48 kHz, mono. Keep evidence (consent + take logs) off the public repo.

- `tavi-l01/02/03.wav` — Tavi's lines (see §10 story beats)
- `bot-l20.wav` — repair bot (visor character: use gaze/light pulse/posture instead of mouth)

### GLB models (Blender export)
Author in Blender, export GLB via built-in glTF exporter. Bake procedural controls into action keys.
Compare eye, hand, prop positions at first key / contact frame / final key.

- `tavi-v1.glb` — courier, rigid pivots, head/hand/shoe/prop anchors separate
- `bot-v1.glb` — repair bot, unfolds envelope into wiring diagram
- `envelope-v1.glb` — sealed envelope, seal matches bot badge
- `locker-17-v1.glb` — jammed locker, trembles on knock

**CC0 animation sources (for poses/motion):**
- KayKit Character Animations (CC0) — walking as starting point, key story choices by hand
- Quaternius Universal Animation Library 1 & 2 (CC0) — 87 moves
- Adobe Mixamo (free Adobe ID, eligible uses) — do not redistribute raw FBX files

### SFX & Music (self-recorded or CC0)
Record or synthesize. 48 kHz WAV.

- `rollers-start.wav`, `knock.wav`, `motor-stop.wav` — door/lokcer SFX
- `ambient-depot.wav` — room tone, muted at first reply

**CC0 environmental assets (lighting/textures):**
- Poly Haven (CC0; API non-commercial/academic only) — HDRI skies, textures
- Quaternius (CC0) — background props

## Rights rule

Unknown ownership blocks release. Every asset must have source + license + consent evidence
registered in the credits ledger (`lib/studio/credits.mjs`). Run:

```
node scripts/register-pilot-assets.mjs
```

to pre-register all manifest assets. Assets with `rights: 'unknown'` block release until
cleared by human review.

**Blocked:** Hunyuan3D (not licensed in EU/UK/South Korea). Do not use.

## License matrix (strict)

| Source | License | Commercial | Germany OK? |
|---|---|---|---|
| Kenney / Quaternius | CC0 | ✅ | ✅ |
| Poly Haven | CC0 | ✅ | ✅ |
| KayKit | CC0 | ✅ | ✅ |
| Mixamo | Adobe ID (free) | ✅ in games | ✅ |
| Self-recorded voice/SFX | original-consent | ✅ | ✅ |
| Hunyuan3D | not EU-licensed | ❌ | ❌ blocked |

## Register assets

```bash
node scripts/register-pilot-assets.mjs
```

Outputs `data/credits-pilot.jsonl` with all manifest assets and release-blocked status.
