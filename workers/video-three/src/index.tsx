import example from '../episode.props.json';
import { registerRoot, Composition } from 'remotion';
import { Video, type VideoProps } from './Video';

// Duration is derived from the episode props (sum of shot durations with
// cumulative start_frames), so any episode renders at its true length.
function episodeFrames(episode: VideoProps['episode']): number {
  const scenes = episode?.scenes ?? [];
  let end = 0;
  let cumulative = 0;
  for (const s of scenes) {
    const start = s.start_frame ?? cumulative;
    end = Math.max(end, start + (s.duration_frames ?? 0));
    cumulative = start + (s.duration_frames ?? 0);
  }
  return Math.max(1, end);
}

const Root = () => (
  <Composition
    id="Video"
    component={Video}
    durationInFrames={1}
    fps={30}
    width={1080}
    height={1920}
    defaultProps={{
      showCaptions: true,
      showCards: true,
      episode: example.episode as unknown as VideoProps['episode'],
    }}
    calculateMetadata={({ props }: { props: VideoProps }) => ({
      durationInFrames: episodeFrames(props.episode),
      fps: 30,
      width: 1080,
      height: 1920,
    })}
  />
);

registerRoot(Root);
