// 素材引用解析：/files/... 本地文件、http(s) 远程地址、gen:<id>:video|lastFrame 生成产物
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../config';
import { getGeneration } from '../db';

export interface ResolvedMedia {
  localPath: string | null;
  remoteUrl: string | null;
  mime: string;
}

const MIME: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp',
  '.tif': 'image/tiff', '.tiff': 'image/tiff', '.heic': 'image/heic', '.heif': 'image/heif', '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
};

export function mimeOf(p: string): string {
  return MIME[path.extname(p).toLowerCase()] ?? 'application/octet-stream';
}

export function localPathFromFilesUrl(url: string): string | null {
  const m = url.match(/^\/files\/((?:uploads|gen)\/[^?#]+)/);
  if (!m) return null;
  const p = path.resolve(DATA_DIR, decodeURIComponent(m[1]));
  if (!p.startsWith(path.join(DATA_DIR, 'uploads') + path.sep) && !p.startsWith(path.join(DATA_DIR, 'gen') + path.sep)) return null;
  return fs.existsSync(p) ? p : null;
}

export function resolveRef(ref: string): ResolvedMedia {
  if (ref.startsWith('gen:')) {
    const [, id, what] = ref.split(':');
    const g = getGeneration(id);
    if (!g) throw new Error(`引用的生成结果不存在：${id}`);
    if (what === 'lastFrame') {
      const local = g.lastFrameUrl ? localPathFromFilesUrl(g.lastFrameUrl) : null;
      if (!local) throw new Error('上一片段的尾帧不可用（尚未生成成功，或未能抽取尾帧）');
      return { localPath: local, remoteUrl: null, mime: mimeOf(local) };
    }
    const local = g.videoUrl ? localPathFromFilesUrl(g.videoUrl) : null;
    const remoteValid = g.remoteVideoUrl && (!g.remoteExpiresAt || g.remoteExpiresAt > Date.now() + 10 * 60_000);
    if (!local && !remoteValid) throw new Error('引用的视频不可用');
    return { localPath: local, remoteUrl: remoteValid ? g.remoteVideoUrl : null, mime: 'video/mp4' };
  }
  if (/^https?:\/\//i.test(ref)) return { localPath: null, remoteUrl: ref, mime: mimeOf(new URL(ref).pathname) };
  const local = localPathFromFilesUrl(ref);
  if (!local) throw new Error(`素材文件不存在：${ref}`);
  return { localPath: local, remoteUrl: null, mime: mimeOf(local) };
}

export function toDataUrl(localPath: string, mime: string): string {
  return `data:${mime.toLowerCase()};base64,${fs.readFileSync(localPath).toString('base64')}`;
}

export function sha256File(p: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

/** 把本地文件映射为公网可访问地址（需配置 PUBLIC_BASE_URL） */
export function publicUrlFor(localPath: string, publicBaseUrl: string): string | null {
  if (!publicBaseUrl) return null;
  const rel = path.relative(DATA_DIR, localPath).split(path.sep).map(encodeURIComponent).join('/');
  return `${publicBaseUrl}/files/${rel}`;
}

export async function downloadTo(url: string, dest: string): Promise<void> {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`下载失败 ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(dest, buf);
}
