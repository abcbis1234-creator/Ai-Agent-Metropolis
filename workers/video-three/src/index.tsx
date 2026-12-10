import { registerRoot, Composition } from 'remotion';
import { Video } from './Video';

// Root composition: 1080x1920 vertical, 30fps. Duration matches
// data/episode-001.json scene total (780 + 90 = 870 frames).
// Episode data is supplied at render time via --props.
const Root = () => (
  <Composition
    id="Video"
    component={Video}
    durationInFrames={870}
    fps={30}
    width={1080}
    height={1920}
    defaultProps={{
      episode: { title: '', characters: [], scenes: [], captions: [] },
    }}
  />
);

registerRoot(Root);
