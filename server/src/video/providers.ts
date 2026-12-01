// 视频模型适配器：Seedance 2.0（火山方舟官方任务接口）、MAGI-2（Sand AI 官方接口）、万相 3.0 / 2.7（阿里云百炼官方接口）、Mock
import fs from 'node:fs';
import path from 'node:path';
import type { GenerationStatus, TaskType, VideoParams } from '../../../shared/types';
import type { GenInput } from '../../../shared/inputs';
import { adaptPromptForModel } from '../../../shared/models';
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
  pollIntervalMs: Number(process.env.SEEDANCE_POLL_MS) || 8000,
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

// ======================= 万相（阿里云百炼） =======================
// 创建：POST {base}/services/aigc/video-generation/video-synthesis（必须带 X-DashScope-Async: enable）
// 查询：GET {base}/tasks/{task_id}
// 万相 3.0（wan3.0-video / wan3.0-video-prime）是 All-in-One 模型，按 media[].type 自动路由；
// 万相 2.7 按任务拆成 -t2v / -i2v / -r2v / -videoedit 四个模型，平台按任务类型自动选用。
const ossCache = new Map<string, { url: string; exp: number }>();

/** 百炼临时存储（免费，48 小时有效）：先 getPolicy，再表单直传 OSS，得到 oss:// 地址；文件与模型绑定 */
async function dashscopeUpload(localPath: string, model: string): Promise<string> {
  const s = settings();
  const sha = sha256File(localPath);
  const cacheKey = `${model}:${sha}`;
  const hit = ossCache.get(cacheKey);
  if (hit && hit.exp > Date.now()) return hit.url;
  const pr = await fetch(`${s.dashscopeUploadUrl}?action=getPolicy&model=${encodeURIComponent(model)}`, {
    headers: { Authorization: `Bearer ${s.dashscopeApiKey}`, 'Content-Type': 'application/json' },
  });
  if (!pr.ok) throw new Error(`万相素材上传失败（获取上传凭证）：${await readError(pr)}`);
  const d = ((await pr.json()) as { data: Record<string, string> }).data;
  const name = `${sha.slice(0, 24)}${path.extname(localPath).toLowerCase() || '.bin'}`;
  const key = `${d.upload_dir}/${name}`;
  const form = new FormData();
  form.append('OSSAccessKeyId', d.oss_access_key_id);
  form.append('Signature', d.signature);
  form.append('policy', d.policy);
  form.append('x-oss-object-acl', d.x_oss_object_acl);
  form.append('x-oss-forbid-overwrite', d.x_oss_forbid_overwrite);
  form.append('key', key);
  form.append('success_action_status', '200');
  form.append('file', new Blob([fs.readFileSync(localPath)], { type: mimeOf(localPath) }), name);
  const up = await fetch(d.upload_host, { method: 'POST', body: form });
  if (!up.ok) throw new Error(`万相素材上传失败（OSS ${up.status}）：${(await up.text()).slice(0, 200)}`);
  const url = `oss://${key}`;
  ossCache.set(cacheKey, { url, exp: Date.now() + 47 * 3600_000 });
  return url;
}

/** 图片：公网 URL 或 Base64；视频/音频：公网 URL，本地文件用 PUBLIC_BASE_URL 映射，否则上传到百炼临时存储 */
async function wanMediaUrl(input: GenInput, model: string): Promise<string> {
  const s = settings();
  const r = resolveRef(input.ref);
  if (r.remoteUrl) return r.remoteUrl;
  if (!r.localPath) throw new Error(`素材不可用：${input.token}`);
  if (input.kind === 'image') return toDataUrl(r.localPath, r.mime);
  return publicUrlFor(r.localPath, s.publicBaseUrl) ?? (await dashscopeUpload(r.localPath, model));
}

/** 万相 2.7 按任务选模型：Model ID 配置的是前缀（默认 wan2.7），已带 -t2v 等后缀时原样使用 */
export function wanModelFor(modelKey: string, modelId: string, taskType: TaskType): string {
  if (modelKey !== 'wan2.7') return modelId;
  if (/-(t2v|i2v|r2v|videoedit)(-|$)/.test(modelId)) return modelId;
  const variant = taskType === 't2v' ? 't2v' : taskType === 'reference' ? 'r2v' : taskType === 'edit' ? 'videoedit' : 'i2v';
  return `${modelId}-${variant}`;
}

const WAN_STATUS: Record<string, GenerationStatus> = {
  PENDING: 'queued',
  RUNNING: 'running',
  SUCCEEDED: 'succeeded',
  FAILED: 'failed',
  CANCELED: 'cancelled',
  UNKNOWN: 'failed',
};

export const wan: Provider = {
  pollIntervalMs: Number(process.env.WAN_POLL_MS) || 15000, // 官方建议约 15 秒查询一次
  async create({ modelId, prompt, params, taskType, inputs }) {
    const s = settings();
    if (!s.dashscopeApiKey) throw new Error('未配置阿里云百炼 API Key（DASHSCOPE_API_KEY）');
    const v27 = params.model === 'wan2.7';
    const model = wanModelFor(params.model, modelId, taskType);
    const media: { type: string; url: string }[] = [];
    const add = async (type: string, inp: GenInput) => media.push({ type, url: await wanMediaUrl(inp, model) });
    const imgs = inputs.filter((i) => i.kind === 'image');
    const vids = inputs.filter((i) => i.kind === 'video');
    if (v27 && taskType === 'edit') {
      if (!vids[0]) throw new Error('万相 2.7 编辑视频需要 1 段待编辑视频');
      await add('video', vids[0]);
      for (const i of imgs.slice(0, 4)) await add('reference_image', i);
    } else if (v27 && taskType === 'extend') {
      if (!vids[0]) throw new Error('万相 2.7 延长视频需要 1 段原视频');
      await add('first_clip', vids[0]);
      const last = imgs.find((i) => i.role === 'last_frame');
      if (last) await add('last_frame', last);
    } else {
      for (const inp of inputs) {
        if (v27 && inp.kind === 'audio') throw new Error('万相 2.7 不支持参考音频，请改用万相 3.0 或移除音频素材');
        const type = inp.kind === 'image' ? inp.role : inp.kind === 'video' ? 'reference_video' : 'reference_audio';
        await add(type, inp);
      }
    }
    const parameters: Record<string, unknown> = {
      resolution: params.resolution.toUpperCase(),
      watermark: !!params.watermark,
      // 平台已按官方规范写好提示词，默认关闭智能改写，避免改写打乱素材编号与站位描述
      prompt_extend: params.enhancePrompt ?? false,
    };
    if (params.seed !== undefined && params.seed >= 0) parameters.seed = params.seed;
    const frameTask = taskType === 'first_frame' || taskType === 'first_last_frame' || (v27 && taskType === 'extend');
    if (!(v27 && (frameTask || taskType === 'edit'))) parameters.ratio = params.ratio; // 2.7 图生/续写/编辑按输入画面比例
    if (!(v27 && taskType === 'edit')) parameters.duration = params.duration;
    if (!v27) parameters.audio = params.generateAudio;
    const text = adaptPromptForModel(prompt, params.model).trim();
    const input: Record<string, unknown> = { prompt: text };
    if (media.length) input.media = media;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${s.dashscopeApiKey}`,
      'X-DashScope-Async': 'enable',
    };
    if (media.some((m) => m.url.startsWith('oss://'))) headers['X-DashScope-OssResourceResolve'] = 'enable';
    const res = await fetch(`${s.dashscopeBaseUrl}/services/aigc/video-generation/video-synthesis`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model, input, parameters }),
    });
    if (!res.ok) throw new Error(`万相创建任务失败：${await readError(res)}`);
    const j = (await res.json()) as { output?: { task_id?: string }; code?: string; message?: string };
    if (!j.output?.task_id) throw new Error(`万相返回异常：${j.code ?? ''} ${j.message ?? JSON.stringify(j).slice(0, 200)}`.trim());
    return { taskId: j.output.task_id, meta: { base: s.dashscopeBaseUrl, model, prompt: text } };
  },
  async poll(taskId, meta) {
    const s = settings();
    const base = (meta.base as string) || s.dashscopeBaseUrl;
    const res = await fetch(`${base}/tasks/${encodeURIComponent(taskId)}`, { headers: { Authorization: `Bearer ${s.dashscopeApiKey}` } });
    if (!res.ok) throw new Error(`万相查询失败：${await readError(res)}`);
    const j = (await res.json()) as {
      output?: { task_status?: string; video_url?: string; code?: string; message?: string };
      usage?: { output_video_duration?: number; served_model?: string };
    };
    const st = j.output?.task_status ?? 'UNKNOWN';
    const status = WAN_STATUS[st] ?? 'running';
    const err = j.output?.code || j.output?.message ? `${j.output.code ?? ''} ${j.output.message ?? ''}`.trim() : st === 'UNKNOWN' ? '任务不存在或已超过 24 小时查询有效期' : null;
    return {
      status,
      videoUrl: j.output?.video_url ?? null,
      expiresAt: Date.now() + 23 * 3600_000,
      durationSec: j.usage?.output_video_duration ?? null,
      error: status === 'failed' || status === 'cancelled' ? err : null,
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
