# Roblox-style Shorts: research findings and measured baseline

Deep-research notes on how creators make Roblox-style vertical story shorts
("In this town…" rule stories, obby/troll comedy shorts) and what separates the
viral hits from weak videos of the same niche. These notes are the evidence
base for the `lib/shorts/` generator documented in
[docs/SHORTS_STUDIO.md](../SHORTS_STUDIO.md).

## Scope and method

- **What was studied.** Three layers of know-how published as open Claude
  skills in Nov–Dec 2026: (1) the Roblox Studio MCP production system for
  "In this town" story shorts, (2) the code-rendered Roblox-reel pipeline
  (three.js/Remotion + captions + audio), and (3) the word-synced caption
  spec. Sources are listed at the end with pinned commits.
- **What the numbers are.** The tables below quote the measurements published
  in those sources (`viral_patterns.md`, `camera_and_shots.md`,
  `captions/SKILL.md`, `styles.md`, `pipeline.md`, …). They were measured by
  the skill authors on TikTok/YouTube Shorts in late 2026, mostly by comparing
  a small set of viral hits (often 12 hits, 0.2–5.6 M likes) against weak
  videos of the same niche (5 videos, 2–40 k likes) frame by frame and in the
  player. **They were not independently re-measured here.** Treat them as
  strong tendencies with small samples, not laws.
- **Formats move fast.** The sources note that formats change every few weeks
  (e.g. "In this town" was flooded with AI videos in early Nov 2026) and that
  the same channel can get 140 k likes for one story and 5.5 k for the next.
  The production baseline is necessary but not sufficient: **the story
  decides.**
- **Our own measurements** (what the generator actually produces: speech
  rate, pauses, loudness, stem balance) are in
  [docs/SHORTS_STUDIO.md](../SHORTS_STUDIO.md#measured-loudness-and-balance)
  and are repeated in the mapping table below.

---

## 1. TL;DR — the rules that decide quality

1. **Story first.** Hits tell a whole story (named people, exact numbers,
   dialogue, one big event, an ending that flips the start); weak videos show
   a moment or a list of weird things.
2. **Hook:** a character big, sharp and readable by 1.5 s, with the premise
   visible on them sound-off; clean frame, nothing in front of the face.
3. **Voice is the clock.** Script → voice → word timestamps → every cut, face
   change, effect and caption anchored to a spoken word.
4. **Places, not shots.** Few places revisited from new angles with the
   people who belong there; the camera travels like a player camera (wide
   lens, above head height), close-ups are accents.
5. **Look like a real Roblox game**, not a pastel toy world: real-looking
   kits/props, one mood light per place, one colour world, saturation
   0.45–0.75.
6. **Readable characters:** a recurring hero with a signature look, simple
   faces with attitude, big expressions only at turning points.
7. **Captions in every hit, every word in sync:** 2–3 words per card,
   uppercase white with black outline and hard shadow, stressed word yellow
   `#FFD21F`, pop-in, inside the Shorts safe zones.
8. **Lively narrator:** 3.5–4.7 words per second, no pause over 0.8 s, median
   pitch 170–213 Hz (a flat, eerie read is a deliberate style choice).
9. **Never silent:** −14 to −16 LUFS, music/room 8–12 dB under the voice,
   sound effects on visible events.
10. **One visible change per sentence**, nothing static longer than 3 s;
    reactions start 6–8 frames after the event, head before body.
11. **Look before you render:** stills/contact sheets at every camera station
    and event; fix everything in one pass, then render in a script loop.
12. **Effects and extras serve the story.** More detail is not better; one
    effect at a time, extras do the place's real activity, never dance/cheer
    into the lens.

---

## 2. Story and script

Structure that works for rule stories (`story.md`, `reels-skill`):

1. The rule in the first line, said as if normal ("In this town, …").
2. How it works: one concrete example with a number.
3. The stakes: a small case and a huge case of the rule.
4. Town life under the rule (a legend, a habit, what people do).
5. "And me": the hero's place in it, often the exception ("… except me").
6. A person the viewer will meet again, with details that return later.
7. The problem, then tries that fail (three is classic), then the last chance.
8. The big moment, then the twist: an ending that flips the start or pays off
   planted details.

Writing rules:

- One sentence per line; 3.5–4.7 spoken words per second; estimate length at
  ~3.7 words/s before recording.
- Write numbers as words ("eighteen thirty-one"); digits slow TTS and break
  captions.
- Prefer names and exact numbers over vague words.
- Every sentence must be showable; if it can't be seen, rewrite it or plan an
  insert (sign, phone, clock).
- Plant 2–3 details early that come back; end on something that invites a
  comment or a part 2.

| Hits | Weak videos |
|---|---|
| A whole story: named people, exact numbers, dialogue, one big event, an ending that flips the start | a moment or a list of weird things |
| First line: an impossible rule said as normal ("In this town, …"); often "… except me" | vague setup ("this is a story about …") |
| Details planted early come back at the end | nothing returns |
| Genres current in Nov 2026: eerie/horror, rule worlds, dark hero stories, warm emotional stories, classic tales retold in Roblox | random events |
| Length follows the story: 56–180 s, median ~100 s | too short to land, or long without escalation |
| Comment bait that fits the rule ("type your name the way my town says it": 35 k comments on 624 k likes), "Part 2 soon" | no reason to comment |

**Hook check before building anything:** which character is big on screen in
the first 1.5 s, and does the first sentence show the premise on them?

---

## 3. The hook (first 3 seconds)

| Hits (12) | Weak videos (5) |
|---|---|
| A character big, sharp and readable by 1.5 s: 11/12 | 0/5 |
| The rule is visible on that character at once (readable with sound off) | rule only in the voice-over |
| Clean frame: subject centred, nothing in front of it | clutter, foreground blocking |
| Open medium (head 10–15% of frame height) or close and pull back within ~1 s | empty place, dark frame, tiny people, an object, two close-ups in a row, aerial shot with a tree in front |

---

## 4. Places, camera and shot design

| Measured | Studio-style hits | Soft-render hits | Weak videos |
|---|---|---|---|
| Cuts that stay in the same place | 49–83% | — | 18–33% |
| Time in camera moves of 3 s or longer | 34–73% (median 49%) | 15–52% (median 38%) | similar |
| Camera moving | 82–96% of the time | 68–89% | similar |
| Median shot length | 1.35–2.6 s | 1.4–2.2 s | 1.4–3.2 s |

Camera numbers alone do not separate hits from flops; what matters is staying
in a place, showing the right thing on the right word, and a world worth
looking at. One visible change per sentence; never a static picture longer
than 3 s unless stillness is the point.

**Player camera (tested default)** vs the "interview" camera that made a test
video feel dead (66% one person, 54% close/medium-close, FOV 40, eye height):

| | Value |
|---|---|
| Field of view | 55–70° (Roblox's own camera uses 70) |
| Camera height | 7–13 studs above the floor (2–6 above head height), pitch −15 to −30° |
| Distance | 9–16 studs from the main subject |
| In picture | main subject + the place and its people |
| Close-ups (FOV 30–45°) | accent only: ~10–15% of the time (7–15% in everyday/comedy hits, about a third in drama hits) |
| Two or more people in frame | 25–60% of shots (target 40–60%) |

Shot-size mix over a whole video: ~45–55% wide/full, 30–40% medium, 10–15%
medium close-up/close-up, 5–10% inserts. The sources' re-shoot test: with a player
camera and the place's own people, two-or-more-people shots went 0% → 44% and
close-ups 70% → 7%, judged clearly better.

**Shot size by sentence content**

| Sentence is about… | Shot |
|---|---|
| a new place, scale, a crowd | wide (head ~6%) or drone; a new place needs a wide within its first 2 s |
| what a body does (walks, falls, runs, waves), physical comedy | full (head ~12%) |
| normal narration, two characters | medium (head ~20%) — the default |
| a feeling, realisation, reaction, spoken line | medium pushing in; medium close-up (head ~30%) only for the scene's key reaction |
| the punchline face, shock, twist | close-up (head ~45%), ≤1–1.5 s, never two in a row |
| a named thing (clock, sign, phone, letter, door) | insert of the object |

Distances for a 5-stud R6 character in 9:16: close-up FOV 30 at 5.2 studs;
medium close-up FOV 35 at 6.7; medium FOV 40 at 8.7; full FOV 45 at 12.1; wide
FOV 50 at 21; drone FOV 60 at 52 (25–60 high).

**Move or cut:** keep moving while the narration stays in one place and the
next subject is within ~30 studs (glide 1.5–3 s). Cut when the place/time
changes, a punchline/reveal lands (cut exactly on the stressed word, hold ≥30
frames), another character's reaction matters (0.8–1.5 s), an object must be
read, or the move would need >90° turn or >3× size change in under 1 s. Two
shots of the same subject must differ by ≥30° camera direction or 1.5× size
(otherwise it reads as a jump cut). Moves need reasons; ease in/out over ≥8
frames; rotation between ~4°/s and whip speed strobes without motion blur —
prefer travelling with the subject. Frames and captions: faces/important
things inside x 120–900, y 240–1260; captions in the lower third (55–80% of
height) must never cover a face.

---

## 5. World, light and colour

| Hits | Weak videos |
|---|---|
| Places that look like real Roblox games (Creator Store kits), props that tell the story, text in the world (signs, calendars, clocks, phone screens) | empty grey default suburb or self-made pastel blocks (reads as a toy world) |
| Every place has its people doing what the place is for (customers queue/eat, coworkers work, people wait at the stop) plus walkers/cars | dead places with only the hero, random people, or crowds cheering into the lens |
| One mood light per place; warm practical lights; night/dusk/warm interiors normal (brightness 0.27–0.55) | flat light, or everything dark and muddy on a phone |
| One colour world per place; saturation 0.45–0.75 | grey/washed out (0.29–0.31), or many competing hues and neon (reads shrill) |

- 2–5 places per story, revisited; load Creator Store models with
  `game:GetObjects("rbxassetid://<id>")` and **strip every executable
  object** before use (one café model carried 50 scripts).
- Colour looks offered to the user: Bright game (saturation 0.50–0.75),
  Natural (0.40–0.50), Film mood; the "toy look" (0.24–0.30) is the beginner
  trap.
- Light presets (starting values): Day (ClockTime 13–15, Brightness ~3.5),
  Golden hour (~17.5, warm), Blue hour (~18.8), Night (0–2, practicals +
  soft fill near camera so faces stay readable), Cold room, Warm interior,
  Danger (red-orange practicals pulsing 1–2 Hz or a 1–3 s red tint).
- **No depth of field and no blur anywhere**: they blur characters near the
  camera and switch anti-aliasing off. Keep exactly one Atmosphere and reset
  foreign post effects before every render.

---

## 6. Characters, faces and acting

- **R6 blocky body** (6 blocks) is the tested default; dress by code with
  `HumanoidDescription` and `CreateHumanoidModelFromDescription`. R6 silently
  drops layered clothing/newer hair; check accessories after building.
- **A recurring hero** with one signature look (one strong saturated colour,
  one emblem or iconic piece) reused in every video; 1 hero + 1–2 partners on
  screen most of the time; side characters read their role from one piece
  (chef hat, police cap, top hat).
- **Attitude in the default face** (bored, smug, calm grandma smile); avoid
  default friendly smiles and shirts with text.
- **Faces are drawn in-house**: simple dot/oval eyes with a highlight, strong
  brows, simple mouth; ~25–30 expressions (neutral, talk_a/b/c for lip sync,
  blink, smile, smug, bored, worried, sad, cry, angry, furious, shocked,
  scared, surprised, suspicious, determined, nervous, sleepy, evil, confused,
  embarrassed, love, dead); shock faces dosed to ~2 per video (in one test,
  59% shock faces felt far too traumatic).
- In Studio, show faces on a SurfaceGui card welded 0.62 studs in front of
  the head (decal faces render too coarsely in close-ups).
- **Acting without facial rigs:** 1–3 key poses per sentence; anticipation
  4–8 frames, the move, 10–20% overshoot, settle 6–12 frames, then a moving
  hold; reactions start 6–8 frames after the event, head snaps first, body
  follows 3–6 frames later; comedy plays in wide shots, feelings in close
  shots; hold ≥1 s after a punchline.
- **Activity, not idle:** every character loops the real activity of the
  place (packing, flipping, typing, eating, scrolling); extras have random
  phase and smaller motion, never in sync.

---

## 7. Animation, effects and comic graphics

- Pose every frame from scratch as a pure function of time `t`; renders can
  resume and parallelise.
- One effect at a time with space around it; busy effects read as confusing.
- **Never use partial transparency on body parts in Roblox** (sorting
  flicker); a readable vanish: 3–4 single-frame white blinks + tiny sideways
  jump, then 0.2 s turning fully white, then burst into flying neon cubes.
- Full-frame effects (white flash, black, tint, shake) are added in assembly,
  timed to words; shake decays in 0.3–0.6 s.
- **Comic stickers** land on the word: speed lines, "ZZZ", "???", a clock,
  "1 HOUR LATER", labels. One sticker at a time, 0.5–2 s, never over a face;
  they make the scene readable with sound off.

---

## 8. Captions: the measured spec

From the `captions` skill (look agreed/locked 2026-11-11; key-word colour added
2026-11-24):

| Property | Value |
|---|---|
| Case | UPPERCASE; punctuation kept as in the script |
| Font | Arial Black (a heavy bold sans; Impact used in the code-reel variant) |
| Size | 3.2% of frame height (82 px at 2560) |
| Style | white fill, black outline, **hard** black drop shadow down-right (solid so keying leaves no fringe) |
| Position | horizontally centred; middle of the capitals at **71.5% of frame height** (other placements for other formats) |
| Words per card | 2–3 max; never crosses a sentence/comma/pause; **never ends on a glue word** (the, of, with, …); never splits a name; avoids lone single words |
| Stress word | yellow `#FFD21F`, rest white |
| Pop-in | 5 frames: 0.85 → 1.06 → 1.0 on the first word's spoken frame |
| Hold | stays until the next card; after a voice pause leaves 0.25 s after its last word |
| Width | chunks split to fit `--max-width 0.68` (68% of width) |
| Shorts safe zone | right 16% (action buttons), bottom 25% (title/channel/music), top 8% (top bar) |

The caption script measures every card's ink at the pop peak (1.06) and warns
if it crosses a safe zone; deliverables must have no warnings. Captions are a
separate layer (green-screen or alpha clip) so they can be rebuilt without
re-rendering the film, and the word timings come from the same voice file as
the film (`words.json`).

---

## 9. Voice, sound and loudness

- Full-HD vertical: 1080×1920, 30 fps (works for TikTok, Shorts, Reels);
  story hits run 56–180 s, median ~100 s. The code-reel variant targets 30–60 s.
- **Narrator:** lively read at **3.5–4.7 words per second**, **no pause over
  0.8 s**, median pitch **170–213 Hz** in current hits; a flat, eerie narrator
  is a style choice (where the format started), not a default.
- **Never silent:** around **−14 to −16 LUFS**; music or room sound **8–12 dB
  under the voice**; sound effects on visible events (pops, dings, thumps).
- Music: only sounds the user has rights to (in-app library or licensed);
  never embed a copyrighted track. Synthesis or voice-only files are fine
  when the creator adds music in the app.
- Assembly reference chain: x264 CRF ~16–18, yuv420p, 30 fps, AAC 192 kbps,
  `loudnorm=I=-15:TP=-1.5:LRA=11`.

---

## 10. Production pipeline lessons

- **The voice is the clock.** Script → voice → word times → a plan whose
  events are anchored to spoken words (`@T(word#n)` → seconds) → every frame
  posed at `t`. Editing the voice re-times the whole film.
- **One frame function:** `frame(t)` sets every character, face, pose, light
  and prop and returns the camera; no state carried between frames.
- **Stills before renders:** the stills tool is the most-used piece; put 8–12
  key frames on one sheet and fix everything at once. Numbers never replace
  looking.
- **Word anchors are ambiguous:** common words appear in several sentences —
  print every anchor's time and sentence while planning.
- **State belongs to a place:** reset look targets/poses/talking when a
  character moves or vanishes.
- **Script loops, not per-frame tool calls:** rendering runs as a background
  script with per-frame files so a fix re-renders only touched frames
  (Studio capture ~0.3–0.9 s/frame; 60–75 s takes 15–35 min).
- **Separate layers:** captions, voice, music/SFX, and picture are independent
  artifacts; assemble last so copy/music/caption edits are cheap.
- **QA report on the finished file:** resolution/fps, first cut/motion by
  1.5 s, median shot length, camera-moving share, still-frame violations,
  flashes/black frames/flicker, loudness/true peak, silence, saturation,
  brightness, composition (people in frame, head size), plus a contact sheet.
- **Cost lesson:** one video = one fresh chat; read a one-page `TOOLS.md`
  instead of the source; plan place by place; measure composition before
  rendering.

---

## 11. Applying the research in `lib/shorts/`

The generator implements the parts of the baseline that apply to the
short obby/troll format and measures itself against them:

| Research baseline | Implemented as | Measured in our renders |
|---|---|---|
| 9:16, 1080×1920, 30 fps, ≤60 s | fixed design space; `duration = ceil(max(ctaEnd + 1.0, blackAt + 3.2)·fps)/fps`; validator caps at 60 s | 11.03 s (331 f), 11.80 s (354 f), 12.27 s (368 f) |
| Character readable early; one visible change per sentence | establishing push → runner jumps → close-up cut → land/vanish/fall/splash → end card | close-up cut 4.31–5.64 s; 5+ camera/action beats in ~11 s |
| 2–3 words/card, no glue endings, balanced | DP grouping in `captions.mjs` | 9 / 12 / 14 cards; all ≤3 words |
| White uppercase + black outline + hard shadow | ASS style `Card,Impact,100`; outline 8–20 px, shadow 4–10 px | validated + inspected frames |
| Stress word yellow `#FFD21F` | inline `\c&H001FD2FF&` switches | unit-tested per template |
| Pop 0.85 → 1.06 → 1.0 over ~5 frames | ASS `\t` scale animation (`pop`, `big`) | inspected frames |
| Right 16%, bottom 25%, top 8% safe zones | `SAFE_ZONE` + `validateCards` (box incl. outline/shadow) | 0 errors across templates |
| Voice 3.5–4.7 w/s, no pause >0.8 s | Edge TTS `en-US-GuyNeural` rate 1.45, pitch +3 Hz | 3.68–4.30 w/s; max gap 0.78 s |
| −14 to −16 LUFS, music 8–12 dB under voice, SFX on events | beat + land/vanish/sizzle SFX + voice; loudnorm −15 / TP −1.5; music gain 0.22 | −15.5 to −15.7 LUFS; −1.5 dBFS peak; music 9.7–10.3 dB under voice |
| Word-synced captions; safe overlay zones | cards built from the same placed word timings as the voice | first card starts on first spoken word |
| Separate layers / cheap edits | cached silent visual + independent ASS + voice cache + audio graph | `render` reuses visual; `--no-captions` copies video |
| Lively narrator, never silent | real Edge TTS clips cached; deterministic silent fallback only for offline builds | voice mode default; silent fallback tested |

Deliberate differences from the Studio-centric sources:

- **No Roblox Studio / MCP / Creator Store kits.** The renderer is pure Node
  software 3D so the pipeline runs anywhere with Node + ffmpeg and no GPU or
  Studio install; the visual world is flat-shaded blocky geometry and flat
  vertex-less colours, not textured kits.
- **No multi-place story engine.** Templates are single-obstacle-course
  shorts; story/cast/place systems for 56–180 s rule stories are future work.
- **Single narrator voice**, no per-character dialogue voices yet.
- **Caption font** is Impact (the code-reel variant) rather than Arial Black;
  positions per role differ from the single 71.5% caption-skill placement
  (hook top, reaction upper third, fall lower third, end card big).

---

## 12. Limits of this research

- Samples are small (often 12 hits vs 5 weak videos) and platform-specific
  (TikTok/YouTube Shorts, Nov 2026); the source notes repeatedly stress that
  the story decides and that the baseline only prevents avoidable failure.
- Measurements were taken from the sources' own sampling; we did not re-run
  the frame-by-frame analysis.
- Metrics like "camera moving" and "saturation" depend on the measuring
  method; compare only numbers produced by the same method.
- Roblox platform details (Studio MCP, catalog APIs, avatar rules) change;
  verify before relying on them in a new environment.

---

## Sources

Pinned to the commits read on 2026-12-20:

1. **roblox-in-this-town** — `SKILL.md`, `references/viral_patterns.md`,
   `references/story.md`, `references/camera_and_shots.md`,
   `references/styles.md`, `references/world_and_light.md`,
   `references/characters_and_faces.md`,
   `references/animation_and_effects.md`, `references/pipeline.md`.
   <https://github.com/laSenu/roblox-in-this-town/tree/b1352660e291d26fcbdec57e0034c7c5a4732382>
2. **roblox-reels-skill** — `skills/captions/SKILL.md`,
   `skills/roblox-reels/SKILL.md`, `skills/roblox-in-this-town/…`.
   <https://github.com/playlikemen/roblox-reels-skill/tree/fd5397d9f4dd28640caabd70c4ccf7bcf8c03047>
3. **rblx-animates-skill** (cross-check, viral playbooks/measurements) —
   <https://github.com/Harishisonline/rblx-animates-skill/tree/77e9f64ef6886a21cc4b53f3e12ca3eafb369e10>
4. Roblox primary docs/endpoints referenced by the sources:
   - Studio MCP guide: <https://create.roblox.com/docs/studio/mcp>
   - Catalog search: `https://catalog.roblox.com/v1/search/items/details`
   - Creator Store search:
     `https://apis.roblox.com/toolbox-service/v2/assets:search`
   - Asset thumbnails: `https://thumbnails.roblox.com/v1/assets`
   - R6 animation asset IDs quoted in `animation_and_effects.md` (walk
     180426354, idle 180435571, jump 125750702, …)
5. Implementation and its own measurements: [docs/SHORTS_STUDIO.md](../SHORTS_STUDIO.md).
