import { fileURLToPath } from 'node:url';
import { resolve, sep } from 'node:path';
import { resolveQuality } from './quality.mjs';
import { validateTimeline } from './timeline.mjs';
import { assertLicensedUrl, assertWatermarkConsent, recordWatermarkConsent, watermarkFilter } from './sources.mjs';
import { downloadMedia } from './fetch-media.mjs';
import { renderTimeline, ffmpegAvailable, renderCapabilities } from './render.mjs';
import { verifyRender } from './verify.mjs';
import { fallbackPlan, buildVideoPlanPrompt, renderChecklist, detectVideoIntent } from './pipeline.mjs';
import { createProject, getProject, addAssetToProject, addClipToProject, createJob, updateJob, getJob } from './projects.mjs';
import { projectSummary } from './projects.mjs';

const RENDER_ROOT = fileURLToPath(new URL('../../media/renders/', import.meta.url));

function requireProject(store, projectId, user) {
  const project = getProject(store, projectId, user);
  if (!project) throw new Error(`unknown project: ${projectId}`);
  return project;
}

function renderPath(projectId, outputPath) {
  const target = outputPath ? resolve(RENDER_ROOT, outputPath) : resolve(RENDER_ROOT, `${projectId}.mp4`);
  if (!target.startsWith(RENDER_ROOT.endsWith(sep) ? RENDER_ROOT : RENDER_ROOT + sep)) {
    throw new Error('outputPath must stay inside media/renders');
  }
  return target;
}

export const VIDEO_TOOLS = {
  video_timeline_create: {
    name: 'video_timeline_create', risk: 'safe',
    description: 'Create a video project/timeline (1080p floor, default 1080p60).',
    run: async ({ title = 'Untitled edit', quality = '1080p60' }, { store, user }) => {
      resolveQuality(quality);
      const project = await createProject(store, { user, title, quality });
      return JSON.stringify({ projectId: project.id, ...projectSummary(project) });
    },
  },

  video_timeline_add_asset: {
    name: 'video_timeline_add_asset', risk: 'safe',
    description: 'Add a licensed/public-domain clip or image to a project. The media is downloaded and validated before it is stored; FFmpeg reads the local file, never a raw URL.',
    run: async ({ projectId, src, kind = 'video', license = 'unknown', attribution = '', durationMs }, { store, user }) => {
      assertLicensedUrl(src);
      const downloaded = await downloadMedia(src);
      const project = requireProject(store, projectId, user);
      const asset = await addAssetToProject(store, project, { kind, src, license, attribution, durationMs, localSrc: downloaded.localPath, mediaHash: downloaded.sha256 });
      return JSON.stringify({ assetId: asset.id, kind: asset.kind, localPath: downloaded.localPath, size: downloaded.size, contentType: downloaded.contentType, sha256: downloaded.sha256 });
    },
  },

  video_timeline_add_clip: {
    name: 'video_timeline_add_clip', risk: 'safe',
    description: 'Place an asset clip on a timeline track.',
    run: async ({ projectId, assetId, trackId = 'video-1', in: inMs = 0, out, start = 0, duration, text }, { store, user }) => {
      const project = requireProject(store, projectId, user);
      const clip = await addClipToProject(store, project, { assetId, trackId, in: inMs, out, start, duration, text });
      return JSON.stringify({ clipId: clip.id, start: clip.start, duration: clip.duration });
    },
  },

  video_timeline_get: {
    name: 'video_timeline_get', risk: 'safe',
    description: 'Read a project timeline and summary.',
    run: async ({ projectId }, { store, user }) => {
      const project = requireProject(store, projectId, user);
      return JSON.stringify({ ...projectSummary(project), timeline: project.timeline });
    },
  },

  video_render_start: {
    name: 'video_render_start', risk: 'guarded',
    description: 'Render a project timeline to MP4 at 1080p or higher.',
    run: async ({ projectId, outputPath }, { store, user, signal }) => {
      const project = requireProject(store, projectId, user);
      validateTimeline(project.timeline);
      const job = await createJob(store, { projectId, user, kind: 'render' });
      await updateJob(store, job.id, { status: 'running' });
      try {
        const result = await renderTimeline(project.timeline, { outputPath: renderPath(projectId, outputPath), signal });
        if (result.render === 'unsupported') {
          await updateJob(store, job.id, { status: 'unsupported', percent: 0, result: { timeline: project.timeline } });
          return JSON.stringify({ jobId: job.id, render: 'unsupported', reason: result.reason, timeline: project.timeline });
        }
        await updateJob(store, job.id, { status: 'done', percent: 100, result: { outputPath: result.outputPath, durationMs: result.durationMs } });
        return JSON.stringify({ jobId: job.id, render: 'ok', outputPath: result.outputPath, durationMs: result.durationMs });
      } catch (e) {
        await updateJob(store, job.id, { status: 'error', error: e.message });
        throw e;
      }
    },
  },

  video_render_status: {
    name: 'video_render_status', risk: 'safe',
    description: 'Check a render job.',
    run: async ({ jobId }, { store, user }) => {
      const job = getJob(store, jobId);
      if (!job || (user && job.user !== user)) throw new Error(`unknown job: ${jobId}`);
      return JSON.stringify(job);
    },
  },

  video_capabilities: {
    name: 'video_capabilities', risk: 'safe',
    description: 'Report render engine and quality presets.',
    run: async () => JSON.stringify({
      ffmpeg: await ffmpegAvailable(),
      // Single source of truth: same object the HTTP capabilities route serves.
      ...renderCapabilities(),
      defaultPreset: '1080p60',
      maxDurationMs: 600000,
    }),
  },

  video_watermark_strip: {
    name: 'video_watermark_strip', risk: 'dangerous',
    description: 'Add a social-source clip with a watermark-removal filter. Requires opt-in flag, explicit consent, and evidence of authorization.',
    run: async ({ projectId, sourceUrl, consent, consentId, authorizationEvidence, mode = 'delogo', boxX, boxY, boxW, boxH }, { store, user }) => {
      assertWatermarkConsent({ consent, consentId, sourceUrl, authorizationEvidence });
      const filter = watermarkFilter({ mode, box: { x: boxX, y: boxY, w: boxW, h: boxH } });
      const project = requireProject(store, projectId, user);
      const asset = await addAssetToProject(store, project, {
        kind: 'video', src: sourceUrl, license: 'authorized', attribution: 'watermark-stripped source (authorized)', durationMs: undefined,
      });
      asset.watermarkFilter = filter;
      asset.watermarkMode = mode;
      asset.authorizationEvidence = String(authorizationEvidence ?? '').slice(0, 200);
      await recordWatermarkConsent(store, { user, sourceUrl, consentId, authorizationEvidence });
      return JSON.stringify({
        assetId: asset.id,
        filter,
        license: 'authorized',
        disclaimer: 'Watermark removal requires verified rights to the underlying clip. You are responsible for the clip you use.',
      });
    },
  },

  video_plan_create: {
    name: 'video_plan_create', risk: 'safe',
    description: 'Build a director-style edit plan (hook, scenes, 5-aspect framing, transitions) for a brief.',
    run: async ({ message, durationMs = 15000 }) => {
      const plan = fallbackPlan({ message, durationMs });
      const prompt = buildVideoPlanPrompt({ message, durationMs, platform: plan.platform });
      return JSON.stringify({ plan, plannerPrompt: prompt, checklist: renderChecklist(), intent: detectVideoIntent(message) });
    },
  },

  video_render_verify: {
    name: 'video_render_verify', risk: 'safe',
    description: 'Verify a rendered MP4 against the planned resolution, fps, and duration.',
    run: async ({ jobId }, { store, user }) => {
      const job = getJob(store, jobId);
      if (!job || (user && job.user !== user)) throw new Error(`unknown job: ${jobId}`);
      if (!job.result?.outputPath) throw new Error('job has no output yet');
      const project = requireProject(store, job.projectId, user);
      const result = await verifyRender(job.result.outputPath, project.timeline);
      return JSON.stringify(result);
    },
  },
};

export const VIDEO_TOOL_NAMES = Object.keys(VIDEO_TOOLS);
