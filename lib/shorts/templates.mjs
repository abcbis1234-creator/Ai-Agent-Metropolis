// Ready-to-render short templates. A template is data: seed, course shape,
// palette, avatar colours and a narration script. The engine derives
// everything else (runner path, camera cuts, caption cards, audio events,
// total duration from the placed narration).
//
// Script rules baked into the narration validator:
// - hook starts immediately and the first lines fit before the "wait" beat
// - speech fits the physical beats: wait clears the close-up cut, fall ends
//   before the lava splash (fall time = ballistic drop at GRAVITY)
// - display overrides (e.g. "+" for "plus") must keep the word count
// - `stress` words/indices turn yellow in the caption card
// - captions stay inside the Shorts safe zone (top 8%, bottom 25%, right 16%)

const NARRATION = { voice: 'hype', rate: 1.45, pitch: '+3Hz' };

export const TEMPLATES = {
  'obby-troll': {
    id: 'obby-troll',
    title: 'POV: the easiest obby in Roblox',
    seed: 7,
    platformCount: 6,
    trollIndex: 4,
    speed: 5.8,
    narration: NARRATION,
    script: [
      { role: 'hook', text: 'POV: the easiest obby in Roblox.', stress: ['easiest'] },
      { role: 'run', text: 'Trust me.', stress: ['Trust'] },
      { role: 'wait', text: 'Wait for it.', stress: ['it'] },
      { role: 'reaction', text: 'No, no, no!', stress: [2] },
      { role: 'fall', text: 'L plus ratio!', display: 'L + RATIO!', stress: ['ratio'] },
      { role: 'end', text: 'GG!' },
      { role: 'endSub', text: 'The obby won.', stress: ['won'] },
      { role: 'cta', text: 'Part two soon!', display: 'PART 2 SOON!', stress: [1] },
    ],
  },
  'obby-ten-hours': {
    id: 'obby-ten-hours',
    title: 'I spent ten hours on this obby',
    seed: 33,
    platformCount: 7,
    trollIndex: 5,
    speed: 5.7,
    narration: NARRATION,
    palette: {
      skyTop: '#0E8A8D',
      skyBottom: '#C9F9D8',
      fog: '#C9F9D8',
      lava: '#B8FF3B',
      lavaDeep: '#2F7D00',
      cloud: '#FFFDF7',
      islandTop: '#FFD166',
      islandSide: '#7A4E2D',
      platforms: ['#FF6B6B', '#4ECDC4', '#FFE66D', '#845EC2', '#FF9671', '#00C9A7'],
      checkpoint: '#FF5FD2',
      avatar: { skin: '#F5CD30', shirt: '#8E44AD', pants: '#2C3E50' },
      endTop: '#0A1F3D',
      endBottom: '#27276B',
      endGlow: '#4ECDC4',
    },
    script: [
      { role: 'hook', text: 'I spent ten hours on this obby.', stress: ['ten'] },
      { role: 'run', text: 'Every jump.' },
      { role: 'run', text: 'Pure skill.', stress: ['Pure'] },
      { role: 'run', text: 'No luck.' },
      { role: 'wait', text: 'One more jump.', stress: ['One'] },
      { role: 'reaction', text: 'Are you kidding me?', stress: ['kidding'] },
      { role: 'fall', text: 'Delete the game.', stress: ['Delete'] },
      { role: 'end', text: 'NOPE!' },
      { role: 'endSub', text: 'Ten hours gone.', stress: ['gone'] },
      { role: 'cta', text: 'Part two someday!', display: 'PART 2 SOMEDAY!', stress: [1] },
    ],
  },
  'obby-speedrun': {
    id: 'obby-speedrun',
    title: 'Your friend said this obby was easy',
    seed: 21,
    platformCount: 7,
    trollIndex: 5,
    speed: 6.9,
    narration: NARRATION,
    palette: {
      skyTop: '#6A3DF5',
      skyBottom: '#FFD1F5',
      fog: '#FFD1F5',
      lava: '#19D3FF',
      lavaDeep: '#0051FF',
      cloud: '#FFF7FD',
      islandTop: '#5EE6C8',
      islandSide: '#5B3A8C',
      checkpoint: '#FFE45E',
      endTop: '#2B0B4F',
      endBottom: '#7C1F8F',
      platforms: ['#FF5FA2', '#FFD23F', '#7C4DFF', '#00E5A0', '#FF8A3D', '#4DD0E1'],
      avatar: { skin: '#F5CD30', shirt: '#E53935', pants: '#263238' },
    },
    script: [
      { role: 'hook', text: 'Your friend said this obby was easy.', stress: ['easy'] },
      { role: 'run', text: 'Bet.' },
      { role: 'run', text: 'Easy so far.', stress: ['Easy'] },
      { role: 'wait', text: "Don't look down.", stress: ['down'] },
      { role: 'reaction', text: 'Wait, what?', stress: [1] },
      { role: 'fall', text: 'Obby wins again!', stress: ['wins'] },
      { role: 'end', text: 'GG!' },
      { role: 'endSub', text: 'Zero for two.', stress: ['Zero'] },
      { role: 'cta', text: 'Part two tomorrow!', stress: [1] },
    ],
  },
};

export function getTemplate(id) {
  const t = TEMPLATES[id];
  if (!t) throw new Error(`unknown short template: ${id} (available: ${Object.keys(TEMPLATES).join(', ')})`);
  return t;
}
