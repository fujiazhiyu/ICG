// LLM HTTP 工具：长超时的 fetch（推理模型非流式响应可能超过 5 分钟）+ Bearer / AWS SigV4 鉴权
import { Sha256 } from '@aws-crypto/sha256-js';
import { SignatureV4 } from '@smithy/signature-v4';
import { Agent, fetch as undiciFetch } from 'undici';

const dispatcher = new Agent({ connectTimeout: 30_000, headersTimeout: 20 * 60_000, bodyTimeout: 20 * 60_000 });

export type HttpAuth =
  | { type: 'bearer'; token: string }
  | { type: 'sigv4'; region: string; service: string; accessKeyId: string; secretAccessKey: string; sessionToken?: string };

export type HttpResponse = Awaited<ReturnType<typeof undiciFetch>>;

async function authHeaders(method: string, url: string, body: string | undefined, auth: HttpAuth, base: Record<string, string>): Promise<Record<string, string>> {
  if (auth.type === 'bearer') return { ...base, Authorization: `Bearer ${auth.token}` };
  const u = new URL(url);
  const signer = new SignatureV4({
    service: auth.service,
    region: auth.region,
    sha256: Sha256,
    credentials: { accessKeyId: auth.accessKeyId, secretAccessKey: auth.secretAccessKey, sessionToken: auth.sessionToken || undefined },
  });
  const signed = await signer.sign({
    method,
    protocol: u.protocol,
    hostname: u.hostname,
    port: u.port ? Number(u.port) : undefined,
    path: u.pathname,
    query: Object.fromEntries(u.searchParams),
    headers: { ...base, host: u.host },
    body,
  });
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(signed.headers)) if (k.toLowerCase() !== 'host') out[k] = String(v);
  return out;
}

export async function httpRequest(method: 'GET' | 'POST', url: string, opts: { auth: HttpAuth; body?: unknown; signal?: AbortSignal; headers?: Record<string, string> }): Promise<HttpResponse> {
  const body = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  const base: Record<string, string> = { Accept: 'application/json, text/event-stream', ...(body ? { 'Content-Type': 'application/json' } : {}), ...opts.headers };
  const headers = await authHeaders(method, url, body, opts.auth, base);
  return undiciFetch(url, { method, headers, body, signal: opts.signal, dispatcher });
}

/** 逐行读取 SSE 的 data: 负载 */
export async function* sseData(res: HttpResponse): AsyncGenerator<string> {
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (line.startsWith('data:')) yield line.slice(5).trim();
    }
  }
  const rest = buf.trim();
  if (rest.startsWith('data:')) yield rest.slice(5).trim();
}
