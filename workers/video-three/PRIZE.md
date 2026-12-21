# Direct a collectible toy short

Use the `prize` style for an original 3D arcade story. The town renderer is still the default. Start with `prize.props.json`, a 91-frame camera and expression test. The duration warning on that file is intentional.

## Review a cut

Use Node 22 or later with the worker dependencies from the lockfile and a Remotion-compatible browser. The commands below run in `workers/video-three`. Initial package and browser setup may download dependencies. The prize commands use no voice provider, publication service or paid render service.

1. Run `npm run prize:check`. Fix invalid cast IDs, keyframes, timings or caption ranges. Review the warnings about pace and 90–120 second length.
2. Run `npm run prize:review`. Inspect the PNGs in `out/prize-review` on a phone. Each shot contributes two 270 × 480 stills at about 22% and 78% of its duration. Check hands, eye lines, face visibility, text and camera cuts.
3. Run `npm run prize:render` for the **silent** sample at 1080 × 1920 and 30 fps in `out/prize.mp4`. Append `-- --browser-executable=/path/to/chrome` to either rendering command to use a browser you already have.

For a separate cut, save the props as `my.props.json` in the worker and use fresh output names. This path renders directly and avoids the general narration wrapper's ten-minute timeout. A cloud runner may still impose its own limit.

```sh
node ../../scripts/check-prize.mjs my.props.json &&
  npx --no-install remotion render src/index.tsx ShotReview out/my-review --props=my.props.json --sequence --image-format=png --scale=0.25 --concurrency=2
# After human review
npx --no-install remotion render src/index.tsx Video out/my-cut.mp4 --props=my.props.json --gl=swangle --concurrency=2 --crf=16
```

## Write shots instead of counting timestamps

Use this module from the worker directory. `directPrize` returns JSON-ready props. It computes consecutive frame ranges and word timings and validates the episode. It never writes a file or calls a provider.

```js
import {camera, directPrize, pose} from '../../lib/video/story/prize-director.mjs';

const props = directPrize({
  title: 'The empty slot',
  characters: [
    {id:'Kit', hair:'cap', hat:'cap', skin:'#e89362', color:'#ffad20', face_texture:'neutral'}
  ],
  shots: [{
    text:'Who took my shadow?', frames:51, expression:'shocked',
    stage:{
      set:'tray', speaker:'Kit',
      camera:[camera(), camera({t:1,z:7,targetY:2.4})],
      poses:{Kit:[pose(), pose({t:1,tilt:0.13,gaze:1,reach:0.45})]}
    }
  }]
});
```

Use one stable cast across the story. Set the hair preset to `buns` or `cap`. Each shot can specify `focus`, `expression` for that figure and `reactions` keyed by other IDs. A visible `stage.speaker` takes priority over focus and drives mouth movement using the word timings. Leave it out for a narrator or machine. Timing is approximate. Recorded speech needs alignment. Use `showCaptions: false` on the outer props if adding typography in an editor.

## Stage tracks

Choose `pit`, `tray` or `console`. Each track is an array of numeric rows. Start at t = 0, increase through at most 1, use radians for angles and add a single row for a hold. Motion eases between keys and holds the last key. The camera looks toward decreasing Z. Only actors listed in the poses map appear.

| Field | Row in order |
| --- | --- |
| camera | t, x, y, z, targetX, targetY, targetZ, roll |
| poses per actor ID | t, x, y, z, yaw, tilt, nod, reach, stride, gaze, hug |
| claw | t, x, y, z, open, tilt |
| coin | t, x, y, z, spin, scale |
| puppy | t, x, y, z, tilt |

Reach, hug and claw opening use 0 to 1. Stride and gaze use −1 to 1. For a magnetic clasp, use `link: 1` with two figures including the first cast member, on either side of x = 0 around ±1.09, at equal height and z = 0. The clasp follows the lead vertically. The rig uses authored motion without collision simulation.

## Before release

Watch the whole export at normal speed and muted. Can a new viewer identify a problem within three seconds, explain the choice, and see exactly why the ending follows? Check contact at the instant props meet, especially between review frames. Verify audio rights, sync, the vertical crop and caption safety in a private preview. A successful preflight only confirms structural checks. Keep release manual.
