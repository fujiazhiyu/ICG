// 生成任务服务：创建 → 后台轮询 → 成功后转存视频与尾帧到本地
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Generation, TaskType, VideoParams } from '../../../shared/types';
import type { GenInput } from '../../../shared/inputs';
import { clampDuration, getModel, normalizeResolution } from '../../../shared/models';
import { uid } from '../../../shared/graph';
import { GEN_DIR, getFfmpeg, settings } from '../config';
import { activeGenerations, getGeneration, saveGeneration, updateProject } from '../db';
import { downloadTo } from './media';
import { magi, mock, seedance, wan, type Provider } from './providers';

const run = promisify(execFile);

export interface CreateGenerationInput {
  projectId?: string | null;
  nodeId?: string | null;
  segmentId?: string | null;
  prompt: string;
  params: VideoParams;
  taskType: TaskType;
  inputs: GenInput[];
}

function providerFor(g: Pick<Generation, 'provider'>): Provider {
  return g.provider === 'mock' ? mock : g.provider === 'magi' ? magi : g.provider === 'wan' ? wan : seedance;
}

export function validateInputs(input: CreateGenerationInput): string[] {
  const spec = getModel(input.params.model);
  const errs: string[] = [];
  const imgs = input.inputs.filter((i) => i.kind === 'image');
  const vids = input.inputs.filter((i) => i.kind === 'video');
  const auds = input.inputs.filter((i) => i.kind === 'audio');
  if (!input.prompt.trim() && input.inputs.length === 0) errs.push('提示词与素材不能同时为空');
  if (imgs.length > spec.maxImages) errs.push(`图片超过上限 ${spec.maxImages}`);
  if (vids.length > spec.maxVideos) errs.push(`视频超过上限 ${spec.maxVideos}`);
  if (auds.length > spec.maxAudios) errs.push(spec.maxAudios ? `音频超过上限 ${spec.maxAudios}` : `${spec.label} 不支持参考音频`);
  const refCount = imgs.filter((i) => i.role === 'reference_image').length + vids.length;
  if (spec.maxRefsTotal && input.taskType === 'reference' && refCount > spec.maxRefsTotal) errs.push(`参考图与参考视频合计 ${refCount} 个，超过 ${spec.label} 上限 ${spec.maxRefsTotal}`);
  if (auds.length && !imgs.length && !vids.length && !spec.audioOnly) errs.push(`${spec.label} 不支持仅输入音频`);
  const frames = imgs.filter((i) => i.role === 'first_frame' || i.role === 'last_frame');
  if (frames.length && (vids.length || auds.length || imgs.some((i) => i.role === 'reference_image')))
    errs.push('首帧/首尾帧与全模态参考不可混用');
  if (input.taskType === 'first_last_frame' && !imgs.some((i) => i.role === 'first_frame')) errs.push('首尾帧任务缺少首帧图片');
  return errs;
}

export async function createGeneration(input: CreateGenerationInput): Promise<Generation> {
  const s = settings();
  const spec = getModel(input.params.model);
  const params: VideoParams = {
    ...input.params,
    duration: clampDuration(spec.key, input.params.duration),
    resolution: normalizeResolution(spec.key, input.params.resolution),
    ratio: input.params.ratio === 'adaptive' && !spec.adaptiveRatio ? '16:9' : input.params.ratio,
    watermark: spec.watermark ? !!input.params.watermark : false,
  };
  const useMock = s.mockVideo;
  const now = Date.now();
  const g: Generation = {
    id: uid('gen'),
    projectId: input.projectId ?? null,
    nodeId: input.nodeId ?? null,
    segmentId: input.segmentId ?? null,
    provider: useMock ? 'mock' : spec.provider,
    model: spec.key,
    modelId: useMock ? `mock:${s.modelIds[spec.key]}` : s.modelIds[spec.key],
    status: 'submitting',
    prompt: input.prompt,
    params,
    taskType: input.taskType,
    providerTaskId: null,
    videoUrl: null,
    lastFrameUrl: null,
    remoteVideoUrl: null,
    remoteExpiresAt: null,
    durationSec: null,
    error: null,
    createdAt: now,
    updatedAt: now,
    mock: useMock,
  };
  const errs = validateInputs(input);
  if (errs.length) {
    g.status = 'failed';
    g.error = errs.join('；');
    return saveGeneration(g);
  }
  saveGeneration(g);
  try {
    const r = await providerFor(g).create({ modelId: s.modelIds[spec.key], prompt: input.prompt, params, taskType: input.taskType, inputs: input.inputs });
    g.providerTaskId = r.taskId;
    (g as Generation & { meta?: unknown }).meta = r.meta;
    g.status = 'queued';
  } catch (e) {
    g.status = 'failed';
    g.error = (e as Error).message;
  }
  g.updatedAt = Date.now();
  return saveGeneration(g);
}

// ---------------- 转存 ----------------
async function extractLastFrame(videoPath: string, outPath: string): Promise<boolean> {
  const ff = await getFfmpeg();
  if (!ff) return false;
  try {
    await run(ff, ['-y', '-sseof', '-0.15', '-i', videoPath, '-frames:v', '1', '-q:v', '2', outPath], { timeout: 60_000 });
    return fs.existsSync(outPath);
  } catch {
    try {
      await run(ff, ['-y', '-i', videoPath, '-vf', 'reverse', '-frames:v', '1', '-q:v', '2', outPath], { timeout: 120_000 });
      return fs.existsSync(outPath);
    } catch {
      return false;
    }
  }
}

async function archive(g: Generation, remoteVideo: string | null, remoteFrame: string | null) {
  if (g.mock || !remoteVideo) return;
  const videoPath = path.join(GEN_DIR, `${g.id}.mp4`);
  try {
    await downloadTo(remoteVideo, videoPath);
    g.videoUrl = `/files/gen/${g.id}.mp4`;
  } catch (e) {
    g.error = `视频转存失败（可稍后重试）：${(e as Error).message}`;
    return;
  }
  const framePath = path.join(GEN_DIR, `${g.id}_last.jpg`);
  let ok = false;
  if (remoteFrame) {
    try {
      await downloadTo(remoteFrame, framePath);
      ok = true;
    } catch {
      ok = false;
    }
  }
  if (!ok) ok = await extractLastFrame(videoPath, framePath);
  if (ok) g.lastFrameUrl = `/files/gen/${g.id}_last.jpg`;
}

// ---------------- 轮询 ----------------
const lastPoll = new Map<string, number>();
const inflight = new Set<string>();

export async function pollOnce(id: string, force = false): Promise<Generation | null> {
  const g = getGeneration(id) as (Generation & { meta?: Record<string, unknown> }) | null;
  if (!g || !g.providerTaskId) return g;
  if (!['queued', 'running'].includes(g.status) && !(force && g.status === 'succeeded' && !g.videoUrl && !g.mock)) return g;
  if (inflight.has(id)) return g;
  inflight.add(id);
  try {
    const r = await providerFor(g).poll(g.providerTaskId, g.meta ?? {});
    g.status = r.status;
    if (r.durationSec) g.durationSec = r.durationSec;
    if (r.error) g.error = r.error;
    if (r.status === 'succeeded') {
      g.remoteVideoUrl = r.videoUrl ?? g.remoteVideoUrl;
      g.remoteExpiresAt = r.expiresAt ?? null;
      if (!g.durationSec) g.durationSec = g.params.duration > 0 ? g.params.duration : null;
      await archive(g, r.videoUrl ?? null, r.lastFrameUrl ?? null);
    }
  } catch (e) {
    g.error = (e as Error).message;
  } finally {
    inflight.delete(id);
  }
  g.updatedAt = Date.now();
  const saved = saveGeneration(g);
  if (saved.status === 'succeeded') attachTake(saved);
  return saved;
}

/** 生成成功后挂到片段上：片段还没有可用视频时自动选用 */
export function attachTake(g: Generation) {
  if (!g.projectId || !g.nodeId || !g.segmentId) return;
  updateProject(g.projectId, (d) => {
    const seg = d.nodes.find((n) => n.id === g.nodeId)?.segments.find((s) => s.id === g.segmentId);
    if (!seg) return false;
    const cur = seg.selectedTakeId ? getGeneration(seg.selectedTakeId) : null;
    const needSelect = !cur || cur.status !== 'succeeded';
    if (seg.takeIds.includes(g.id) && !needSelect && !seg.attention) return false;
    if (!seg.takeIds.includes(g.id)) seg.takeIds.push(g.id);
    if (needSelect) seg.selectedTakeId = g.id;
    seg.attention = null;
  });
}

export function startPoller() {
  setInterval(() => {
    const now = Date.now();
    for (const g of activeGenerations()) {
      const interval = providerFor(g).pollIntervalMs;
      if (now - (lastPoll.get(g.id) ?? 0) < interval) continue;
      lastPoll.set(g.id, now);
      void pollOnce(g.id);
    }
  }, 1000).unref();
}
