// 视频模型适配器：Seedance 2.0（火山方舟官方任务接口）、MAGI-2（Sand AI 官方接口）、Mock
import fs from 'node:fs';
import path from 'node:path';
import type { GenerationStatus, TaskType, VideoParams } from '../../../shared/types';
import type { GenInput } from '../../../shared/inputs';
import { settings } from '../config';
import { getSandAsset, putSandAsset } from '../db';
import { mimeOf, publicUrlFor, resolveRef, sha256File, toDataUrl } from './media';

export interface CreateArgs {
  modelId: string;
  prompt: string;
  params: VideoParams;
  taskType: TaskType;
  inputs: GenInput[];
}

export interface CreateResult {
  taskId: string;
  meta: Record<string, unknown>;
}

export interface PollResult {
  status: GenerationStatus;
  videoUrl?: string | null;
  lastFrameUrl?: string | null;
  expiresAt?: number | null;
  durationSec?: number | null;
  error?: string | null;
}

export interface Provider {
  pollIntervalMs: number;
  create(args: CreateArgs): Promise<CreateResult>;
  poll(taskId: string, meta: Record<string, unknown>): Promise<PollResult>;
}

async function readError(res: Response): Promise<string> {
  const text = await res.text();
  try {
    const j = JSON.parse(text);
    const e = j.error ?? j;
    return `${res.status} ${e.code ?? ''} ${e.message ?? text}`.trim();
  } catch {
    return `${res.status} ${text.slice(0, 300)}`;
  }
}

// ======================= Seedance 2.0（火山方舟） =======================
// POST {base}/contents/generations/tasks ；GET {base}/contents/generations/tasks/{id}
function seedanceMediaUrl(input: GenInput): string {
  const s = settings();
  const r = resolveRef(input.ref);
  if (input.kind === 'video') {
    if (r.remoteUrl) return r.remoteUrl;
    const pub = r.localPath ? publicUrlFor(r.localPath, s.publicBaseUrl) : null;
    if (pub) return pub;
    throw new Error(`Seedance 的参考视频必须是公网 URL（${input.token}）。请在设置中配置 PUBLIC_BASE_URL，或改用 24 小时内生成的视频 / 远程视频链接。`);
  }
  if (r.remoteUrl) return r.remoteUrl;
  return toDataUrl(r.localPath!, r.mime);
}

export const seedance: Provider = {
  pollIntervalMs: 8000,
  async create({ modelId, prompt, params, inputs }) {
    const s = settings();
    if (!s.arkApiKey) throw new Error('未配置火山方舟 API Key（ARK_API_KEY）');
    const content: Record<string, unknown>[] = [];
    if (prompt.trim()) content.push({ type: 'text', text: prompt });
    for (const inp of inputs) {
      const url = seedanceMediaUrl(inp);
      if (inp.kind === 'image') content.push({ type: 'image_url', image_url: { url }, role: inp.role });
      else if (inp.kind === 'video') content.push({ type: 'video_url', video_url: { url }, role: 'reference_video' });
      else content.push({ type: 'audio_url', audio_url: { url }, role: 'reference_audio' });
    }
    const body = {
      model: modelId,
      content,
      resolution: params.resolution,
      ratio: params.ratio,
      duration: params.duration,
      generate_audio: params.generateAudio,
      watermark: params.watermark,
      return_last_frame: true,
    };
    const res = await fetch(`${s.arkBaseUrl}/contents/generations/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.arkApiKey}` },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`Seedance 创建任务失败：${await readError(res)}`);
    const j = (await res.json()) as { id: string };
    return { taskId: j.id, meta: {} };
  },
  async poll(taskId) {
    const s = settings();
    const res = await fetch(`${s.arkBaseUrl}/contents/generations/tasks/${encodeURIComponent(taskId)}`, { headers: { Authorization: `Bearer ${s.arkApiKey}` } });
    if (!res.ok) throw new Error(`Seedance 查询失败：${await readError(res)}`);
    const j = (await res.json()) as {
      status: GenerationStatus;
      content?: { video_url?: string; last_frame_url?: string };
      duration?: number;
      error?: { code?: string; message?: string } | null;
    };
    return {
      status: j.status,
      videoUrl: j.content?.video_url ?? null,
      lastFrameUrl: j.content?.last_frame_url ?? null,
      expiresAt: Date.now() + 23 * 3600_000,
      durationSec: j.duration ?? null,
      error: j.error ? `${j.error.code ?? ''} ${j.error.message ?? ''}`.trim() : null,
    };
  },
};

// ======================= MAGI-2（Sand AI） =======================
// 参考生成：POST {base}/v2/generations（原生接口）
// 首/尾帧：POST {base}/compatible/ark/api/v3/contents/generations/tasks（官方 Ark 兼容接口）
async function sandAssetFor(localPath: string): Promise<string> {
  const s = settings();
  const sha = sha256File(localPath);
  const cached = getSandAsset(sha);
  if (cached) return cached;
  const form = new FormData();
  const ext = path.extname(localPath) || '.bin';
  form.append('file', new Blob([fs.readFileSync(localPath)], { type: mimeOf(localPath) }), `ref${ext}`);
  const res = await fetch(`${s.sandBaseUrl}/v1/assets`, { method: 'POST', headers: { Authorization: `Bearer ${s.sandApiKey}` }, body: form });
  if (!res.ok) throw new Error(`MAGI-2 素材上传失败：${await readError(res)}`);
  const text = await res.text();
  // 返回 {"id": <int64>}，按文本提取避免 JS 数字精度丢失
  const m = text.match(/"id"\s*:\s*"?(\d+)"?/);
  if (!m) throw new Error(`MAGI-2 素材上传返回异常：${text.slice(0, 200)}`);
  putSandAsset(sha, m[1]);
  return m[1];
}

async function magiMediaUrl(input: GenInput): Promise<{ url?: string; assetId?: string }> {
  const r = resolveRef(input.ref);
  if (r.remoteUrl && /^https:\/\//i.test(r.remoteUrl)) return { url: r.remoteUrl };
  if (r.localPath) return { assetId: await sandAssetFor(r.localPath) };
  throw new Error(`素材不可用：${input.token}`);
}

export const magi: Provider = {
  pollIntervalMs: 15000,
  async create({ modelId, prompt, params, taskType, inputs }) {
    const s = settings();
    if (!s.sandApiKey) throw new Error('未配置 Sand AI API Key（SAND_API_KEY）');
    const ratio = params.ratio === 'adaptive' ? '16:9' : params.ratio;
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${s.sandApiKey}` };
    if (taskType === 'first_frame' || taskType === 'first_last_frame') {
      const content: Record<string, unknown>[] = [];
      if (prompt.trim()) content.push({ type: 'text', text: prompt });
      for (const inp of inputs.filter((i) => i.kind === 'image')) {
        const m = await magiMediaUrl(inp);
        content.push({ type: 'image_url', role: inp.role, image_url: { url: m.url ?? `asset://${m.assetId}` } });
      }
      const body: Record<string, unknown> = { model: modelId, content, duration: params.duration, ratio, resolution: '1080p', generate_audio: params.generateAudio };
      if (params.seed !== undefined && params.seed >= 0) body.seed = params.seed;
      if (params.enhancePrompt !== undefined) body.enhance_prompt = params.enhancePrompt;
      const res = await fetch(`${s.sandBaseUrl}/compatible/ark/api/v3/contents/generations/tasks`, { method: 'POST', headers, body: JSON.stringify(body) });
      if (!res.ok) throw new Error(`MAGI-2 创建任务失败：${await readError(res)}`);
      const text = await res.text();
      const id = text.match(/"id"\s*:\s*"?(\d+)"?/)?.[1];
      if (!id) throw new Error(`MAGI-2 返回异常：${text.slice(0, 200)}`);
      return { taskId: id, meta: { api: 'ark' } };
    }
    const parts: Record<string, unknown>[] = [{ type: 'text', text: prompt.trim() || 'Generate a video based on the references.' }];
    for (const inp of inputs) {
      const m = await magiMediaUrl(inp);
      const ref = m.assetId ? { assetId: m.assetId } : { url: m.url };
      if (inp.kind === 'image') parts.push({ type: 'reference_image', image: ref });
      else if (inp.kind === 'video') parts.push({ type: 'reference_video', video: ref });
      else parts.push({ type: 'reference_audio', audio: ref });
    }
    const body: Record<string, unknown> = { model: modelId, parts, duration: params.duration, aspectRatio: ratio, resolution: '1080p', generateAudio: params.generateAudio };
    if (params.seed !== undefined && params.seed >= 0) body.seed = params.seed;
    if (params.enhancePrompt !== undefined) body.enhancePrompt = params.enhancePrompt;
    const res = await fetch(`${s.sandBaseUrl}/v2/generations`, { method: 'POST', headers, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`MAGI-2 创建任务失败：${await readError(res)}`);
    const text = await res.text();
    const id = text.match(/"id"\s*:\s*"?(\d+)"?/)?.[1];
    if (!id) throw new Error(`MAGI-2 返回异常：${text.slice(0, 200)}`);
    return { taskId: id, meta: { api: 'native' } };
  },
  async poll(taskId, meta) {
    const s = settings();
    const headers = { Authorization: `Bearer ${s.sandApiKey}` };
    if (meta.api === 'ark') {
      const res = await fetch(`${s.sandBaseUrl}/compatible/ark/api/v3/contents/generations/tasks/${taskId}`, { headers });
      if (!res.ok) throw new Error(`MAGI-2 查询失败：${await readError(res)}`);
      const j = (await res.json()) as { status: GenerationStatus; content?: { video_url?: string }; duration?: number; error?: { code?: string; message?: string } };
      return {
        status: j.status,
        videoUrl: j.content?.video_url ?? null,
        expiresAt: Date.now() + 55 * 60_000,
        durationSec: j.duration ?? null,
        error: j.error ? `${j.error.code ?? ''} ${j.error.message ?? ''}`.trim() : null,
      };
    }
    const res = await fetch(`${s.sandBaseUrl}/v2/generations/${taskId}`, { headers });
    if (!res.ok) throw new Error(`MAGI-2 查询失败：${await readError(res)}`);
    const j = (await res.json()) as {
      status: 'queued' | 'processing' | 'succeeded' | 'failed' | 'canceled';
      output: { videoUrl: string | null; urlExpiresAt: string | null } | null;
      error: { code: string; message: string } | null;
    };
    const map: Record<string, GenerationStatus> = { queued: 'queued', processing: 'running', succeeded: 'succeeded', failed: 'failed', canceled: 'cancelled' };
    return {
      status: map[j.status] ?? 'running',
      videoUrl: j.output?.videoUrl ?? null,
      expiresAt: j.output?.urlExpiresAt ? Date.parse(j.output.urlExpiresAt) : Date.now() + 55 * 60_000,
      error: j.error ? `${j.error.code} ${j.error.message}` : null,
    };
  },
};

// ======================= Mock（无 Key 时体验完整流程） =======================
const mockStart = new Map<string, number>();
export const mock: Provider = {
  pollIntervalMs: 1000,
  async create({ params }) {
    const id = `mock_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    mockStart.set(id, Date.now());
    return { taskId: id, meta: { duration: params.duration > 0 ? params.duration : 8, startedAt: Date.now() } };
  },
  async poll(taskId, meta) {
    const started = mockStart.get(taskId) ?? (meta.startedAt as number) ?? Date.now() - 10_000;
    const t = Date.now() - started;
    if (t < 1500) return { status: 'queued' };
    if (t < 6000) return { status: 'running' };
    return { status: 'succeeded', durationSec: (meta.duration as number) ?? 8 };
  },
};
