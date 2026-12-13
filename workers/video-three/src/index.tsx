import { registerRoot, Composition } from 'remotion';
import { Video } from './Video';

// Duration is derived from the episode props (sum of shot durations with
// cumulative start_frames), so any episode renders at its true length.
function episodeFrames(episode: any): number {
  const scenes = episode?.scenes ?? [];
  let end = 0;
  let cumulative = 0;
  for (const s of scenes) {
    const start = Number.isInteger(s.start_frame) ? s.start_frame : cumulative;
    end = Math.max(end, start + (s.duration_frames ?? 0));
    cumulative = start + (s.duration_frames ?? 0);
  }
  return Math.max(1, end);
}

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
    calculateMetadata={({ props }: { props: any }) => ({
      durationInFrames: episodeFrames(props.episode),
      fps: 30,
      width: 1080,
      height: 1920,
    })}
  />
);

registerRoot(Root);
