// 生图：火山方舟 Seedream（POST {ARK_BASE_URL}/images/generations）。
// 参数依据官方《图片生成 API》：model / prompt / image(string|string[]) / size / watermark / response_format；
// Seedream 5.x 支持 output_format（4.0 不支持）；sequential_image_generation 只有 4.0 支持（5.x 传入会报错）。
import fs from 'node:fs';
import path from 'node:path';
import { uid } from '../../../shared/graph';
import { imageFamily, imageMaxRefs } from '../../../shared/images';
import { GEN_DIR, settings } from '../config';
import { resolveRef, toDataUrl } from '../video/media';

export interface ImageRequest {
  prompt: string;
  /** 参考图：/files/... 本地地址或 http(s) 地址，按顺序对应提示词中的 图1、图2… */
  refs: string[];
  /** 宽x高 */
  size: string;
  /** 模拟模式下占位图上显示的文字 */
  caption?: string;
  signal?: AbortSignal;
}

export interface ImageResult {
  url: string;
  model: string;
  prompt: string;
}

export class ImageGenError extends Error {
  constructor(
    message: string,
    public status: number,
    public code: string | null,
  ) {
    super(message);
  }
}

/** 进程内并发闸门：避免触发 IPM 限流 */
let running = 0;
const waiters: (() => void)[] = [];
const MAX_CONCURRENT = 3;
async function acquire() {
  if (running < MAX_CONCURRENT) {
    running++;
    return;
  }
  await new Promise<void>((r) => waiters.push(r));
  running++;
}
function release() {
  running--;
  waiters.shift()?.();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 组装请求体（导出以便测试校验参数是否符合官方约定） */
export function buildImageBody(modelId: string, req: Pick<ImageRequest, 'prompt' | 'refs' | 'size'>, watermark = false) {
  const fam = imageFamily(modelId);
  const refs = req.refs.slice(0, imageMaxRefs(modelId)).map((ref) => {
    const r = resolveRef(ref);
    return r.remoteUrl ?? toDataUrl(r.localPath!, r.mime);
  });
  const body: Record<string, unknown> = {
    model: modelId,
    prompt: req.prompt,
    size: req.size,
    response_format: 'b64_json',
    watermark,
  };
  if (refs.length === 1) body.image = refs[0];
  else if (refs.length > 1) body.image = refs;
  if (fam === '5') body.output_format = 'jpeg';
  if (fam === '4') body.sequential_image_generation = 'disabled';
  return body;
}

function extOf(buf: Buffer): string {
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return '.png';
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) return '.webp';
  return '.jpg';
}

function escapeXml(s: string) {
  return s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!);
}

/** 模拟模式：生成带画格文字的 SVG 占位图（不调用任何模型） */
function mockImage(req: ImageRequest): ImageResult {
  const [w, h] = req.size.split('x').map(Number);
  let hash = 0;
  for (const ch of req.prompt) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = hash % 360;
  const text = (req.caption || req.prompt).replace(/\s+/g, ' ').slice(0, 120);
  const lines: string[] = [];
  const per = Math.max(8, Math.floor(w / 64));
  for (let i = 0; i < text.length && lines.length < 4; i += per) lines.push(text.slice(i, i + per));
  const fs2 = Math.round(w / 34);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},45%,22%)"/><stop offset="1" stop-color="hsl(${(hue + 60) % 360},40%,10%)"/></linearGradient></defs>
<rect width="100%" height="100%" fill="url(#g)"/>
<text x="${w / 2}" y="${h * 0.18}" fill="rgba(255,255,255,.45)" font-size="${Math.round(fs2 * 0.7)}" text-anchor="middle" font-family="sans-serif">模拟画面 · 未调用生图模型</text>
${lines.map((l, i) => `<text x="${w / 2}" y="${h / 2 + (i - lines.length / 2) * fs2 * 1.5}" fill="#fff" font-size="${fs2}" text-anchor="middle" font-family="sans-serif">${escapeXml(l)}</text>`).join('\n')}
</svg>`;
  const name = `img_${uid()}.svg`;
  fs.writeFileSync(path.join(GEN_DIR, name), svg);
  return { url: `/files/gen/${name}`, model: 'mock', prompt: req.prompt };
}

export function imageAvailable(): boolean {
  return settings().imageMode !== 'off';
}

export async function generateImage(req: ImageRequest): Promise<ImageResult> {
  const s = settings();
  if (s.imageMode === 'mock') return mockImage(req);
  if (s.imageMode === 'off') throw new ImageGenError('未配置火山方舟 API Key，无法调用 Seedream 生图', 0, null);
  const body = buildImageBody(s.imageModelId, req);
  await acquire();
  try {
    let lastErr: ImageGenError | null = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      if (attempt) await sleep([0, 3000, 8000, 20000][attempt]);
      let res: Response;
      try {
        res = await fetch(`${s.arkBaseUrl}/images/generations`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.arkApiKey}` },
          body: JSON.stringify(body),
          signal: req.signal,
        });
      } catch (e) {
        if (req.signal?.aborted) throw e;
        lastErr = new ImageGenError(`Seedream 请求失败：${(e as Error).message}`, 0, null);
        continue;
      }
      const text = await res.text();
      let j: { model?: string; data?: { b64_json?: string; url?: string; error?: { code?: string; message?: string } }[]; error?: { code?: string; message?: string } } = {};
      try {
        j = JSON.parse(text);
      } catch {
        /* 非 JSON */
      }
      if (!res.ok || j.error) {
        const code = j.error?.code ?? null;
        lastErr = new ImageGenError(`Seedream 生图失败：${res.status} ${code ?? ''} ${j.error?.message ?? text.slice(0, 300)}`.trim(), res.status, code);
        if (res.status === 429 || res.status >= 500) continue; // 限流 / 服务繁忙：退避重试
        throw lastErr;
      }
      const item = j.data?.[0];
      if (!item || item.error) {
        throw new ImageGenError(`Seedream 生图失败：${item?.error?.code ?? ''} ${item?.error?.message ?? '未返回图片'}`.trim(), res.status, item?.error?.code ?? null);
      }
      let buf: Buffer;
      if (item.b64_json) buf = Buffer.from(item.b64_json, 'base64');
      else if (item.url) {
        const r = await fetch(item.url);
        if (!r.ok) throw new ImageGenError(`图片下载失败 ${r.status}`, r.status, null);
        buf = Buffer.from(await r.arrayBuffer());
      } else throw new ImageGenError('Seedream 未返回图片数据', res.status, null);
      const name = `img_${uid()}${extOf(buf)}`;
      fs.writeFileSync(path.join(GEN_DIR, name), buf);
      return { url: `/files/gen/${name}`, model: j.model || s.imageModelId, prompt: req.prompt };
    }
    throw lastErr ?? new ImageGenError('Seedream 生图失败', 0, null);
  } finally {
    release();
  }
}
