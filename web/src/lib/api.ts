import type { Generation, Project, ProjectSummary, PublicSettings } from '../../../shared/types';
import type { VideoModelSpec } from '../../../shared/models';
import type { GenInput } from '../../../shared/inputs';
import type { LlmProtocol } from '../../../shared/llm';

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) throw new Error((data as { error?: string })?.error || `${res.status} ${text.slice(0, 200)}`);
  return data as T;
}

export interface Meta {
  models: Record<string, VideoModelSpec>;
  settings: PublicSettings;
  llm: { available: boolean; label: string };
}

export interface UploadResult {
  id: string;
  url: string;
  mime: string;
  kind: 'image' | 'video' | 'audio';
  name: string;
  durationSec: number | null;
}

export const api = {
  meta: () => req<Meta>('GET', '/api/meta'),
  settings: () => req<PublicSettings>('GET', '/api/settings'),
  saveSettings: (patch: Record<string, unknown>) => req<PublicSettings>('PUT', '/api/settings', patch),
  testSettings: (target: 'llm' | 'ark' | 'sand', channel?: string) => req<{ ok: boolean; message: string }>('POST', '/api/settings/test', { target, channel }),
  llmModels: (channel: string) => req<{ models: { id: string; protocol: LlmProtocol }[] }>('POST', '/api/llm/models', { channel }),
  projects: () => req<ProjectSummary[]>('GET', '/api/projects'),
  project: (id: string) => req<Project>('GET', `/api/projects/${id}`),
  createProject: (p: Partial<Project>) => req<Project>('POST', '/api/projects', p),
  demoProject: () => req<Project>('POST', '/api/projects/demo'),
  importProject: (p: Project) => req<Project>('POST', '/api/projects/import', p),
  saveProject: (p: Project) => req<{ ok: boolean; updatedAt: number }>('PUT', `/api/projects/${p.id}`, p),
  deleteProject: (id: string) => req('DELETE', `/api/projects/${id}`),
  generations: (q: { projectId?: string; studio?: boolean }) =>
    req<Generation[]>('GET', `/api/generations?${q.projectId ? `projectId=${q.projectId}` : 'studio=1'}`),
  generation: (id: string) => req<Generation>('GET', `/api/generations/${id}`),
  refreshGeneration: (id: string) => req<Generation>('POST', `/api/generations/${id}/refresh`),
  deleteGeneration: (id: string) => req('DELETE', `/api/generations/${id}`),
  createGeneration: (body: {
    projectId?: string | null;
    nodeId?: string | null;
    segmentId?: string | null;
    prompt: string;
    taskType: string;
    params: Record<string, unknown>;
    inputs: GenInput[];
  }) => req<Generation>('POST', '/api/generations', body),
  async upload(file: File): Promise<UploadResult> {
    const fd = new FormData();
    fd.append('file', file);
    const res = await fetch('/api/uploads', { method: 'POST', body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '上传失败');
    return data;
  },
};

export interface StreamEvent {
  type: 'status' | 'progress' | 'result' | 'error' | 'ping';
  message?: string;
  chars?: number;
  phase?: string;
  data?: unknown;
}

/** 读取 Harness 的 NDJSON 流，返回 result.data */
export async function runStream<T>(url: string, body: unknown, onEvent?: (e: StreamEvent) => void, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
  if (!res.ok || !res.body) throw new Error(`请求失败 ${res.status}`);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let result: T | undefined;
  let error: string | undefined;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      const ev = JSON.parse(line) as StreamEvent;
      if (ev.type === 'result') result = ev.data as T;
      else if (ev.type === 'error') error = ev.message;
      else if (ev.type !== 'ping') onEvent?.(ev);
    }
  }
  if (error) throw new Error(error);
  if (result === undefined) throw new Error('流意外结束');
  return result;
}
