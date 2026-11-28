// LLM 适配层：火山方舟 Doubao（官方 Chat API）与 Anthropic Claude（官方 SDK），统一输出经 Zod 校验的 JSON。
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { settings } from '../config';

export type Effort = 'low' | 'medium' | 'high';

export interface JsonCall<T> {
  name: string;
  system: string;
  user: string;
  schema: z.ZodType<T>;
  effort?: Effort;
  maxTokens?: number;
  onProgress?: (info: { chars: number; phase: string }) => void;
  signal?: AbortSignal;
}

export interface JsonResult<T> {
  data: T;
  provider: string;
  model: string;
  repaired: boolean;
}

export class LlmNotConfigured extends Error {
  constructor() {
    super('未配置 LLM：请在「设置」中填写火山方舟 API Key（Doubao）或 Anthropic API Key（Claude）');
  }
}

// ---------- JSON Schema ----------
const STRIP = new Set(['$schema', 'minLength', 'maxLength', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'pattern', 'format', 'minItems', 'maxItems', 'default']);

function clean(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(clean);
  if (!node || typeof node !== 'object') return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    if (STRIP.has(k)) continue;
    out[k] = clean(v);
  }
  if (out.type === 'object') {
    out.additionalProperties = false;
    if (out.properties && typeof out.properties === 'object') out.required = Object.keys(out.properties as object);
  }
  return out;
}

export function toJsonSchema(schema: z.ZodType): Record<string, unknown> {
  return clean(z.toJSONSchema(schema, { target: 'draft-2020-12' })) as Record<string, unknown>;
}

// ---------- JSON 提取与校验 ----------
export function extractJson(text: string): unknown {
  let t = text.trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) t = fence[1].trim();
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('模型输出中未找到 JSON 对象');
  return JSON.parse(t.slice(start, end + 1));
}

function formatZodError(err: z.ZodError): string {
  return err.issues
    .slice(0, 12)
    .map((i) => `- ${i.path.join('.') || '(根)'}: ${i.message}`)
    .join('\n');
}

// ---------- Anthropic ----------
async function callAnthropic(call: JsonCall<unknown>, messages: Anthropic.Beta.BetaMessageParam[]): Promise<{ text: string; model: string }> {
  const s = settings();
  const client = new Anthropic({ apiKey: s.anthropicApiKey });
  const stream = client.beta.messages.stream(
    {
      model: s.anthropicModel,
      max_tokens: call.maxTokens ?? 32000,
      system: call.system,
      messages,
      output_config: { effort: call.effort ?? 'medium', format: { type: 'json_schema', schema: toJsonSchema(call.schema) } },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    },
    { signal: call.signal },
  );
  let chars = 0;
  stream.on('text', (delta) => {
    chars += delta.length;
    call.onProgress?.({ chars, phase: 'writing' });
  });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === 'refusal') throw new Error('Claude 拒绝了该请求（安全策略），请调整创意内容后重试');
  if (msg.stop_reason === 'max_tokens') throw new Error('输出超出长度上限，请缩小规模后重试');
  const text = msg.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
  return { text, model: msg.model };
}

// ---------- 火山方舟 Chat Completions（SSE 流式） ----------
interface ArkMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

async function callArk(call: JsonCall<unknown>, messages: ArkMessage[]): Promise<{ text: string; model: string }> {
  const s = settings();
  const reasoning = call.effort === 'high' ? 'medium' : call.effort === 'low' ? 'minimal' : 'low';
  const attempts: Record<string, unknown>[] = [
    { response_format: { type: 'json_schema', json_schema: { name: call.name, schema: toJsonSchema(call.schema), strict: true } }, reasoning_effort: reasoning },
    { response_format: { type: 'json_object' } },
    {},
  ];
  let lastErr = '';
  for (const extra of attempts) {
    const res = await fetch(`${s.arkBaseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.arkApiKey}` },
      body: JSON.stringify({ model: s.arkLlmModel, messages, stream: true, max_tokens: call.maxTokens ?? 32000, ...extra }),
      signal: call.signal,
    });
    if (res.status === 400) {
      lastErr = await res.text();
      continue; // 模型不支持某参数时降级重试
    }
    if (!res.ok || !res.body) throw new Error(`方舟 LLM 请求失败 ${res.status}: ${(await res.text()).slice(0, 400)}`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let text = '';
    let model = s.arkLlmModel;
    let thinking = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') continue;
        try {
          const j = JSON.parse(payload);
          if (j.error) throw new Error(j.error.message || JSON.stringify(j.error));
          model = j.model || model;
          const d = j.choices?.[0]?.delta;
          if (d?.reasoning_content) {
            thinking += d.reasoning_content.length;
            call.onProgress?.({ chars: thinking, phase: 'thinking' });
          }
          if (d?.content) {
            text += d.content;
            call.onProgress?.({ chars: text.length, phase: 'writing' });
          }
        } catch (e) {
          if (e instanceof SyntaxError) continue;
          throw e;
        }
      }
    }
    return { text, model };
  }
  throw new Error(`方舟 LLM 参数不被接受：${lastErr.slice(0, 400)}`);
}

export function llmAvailable(): boolean {
  const s = settings();
  return (s.llmProvider === 'ark' && !!s.arkApiKey) || (s.llmProvider === 'anthropic' && !!s.anthropicApiKey);
}

export function llmLabel(): string {
  const s = settings();
  if (s.llmProvider === 'ark') return `Doubao · ${s.arkLlmModel}`;
  if (s.llmProvider === 'anthropic') return `Claude · ${s.anthropicModel}`;
  return '未配置';
}

/** 调用 LLM 输出结构化 JSON，失败时自动携带校验错误修复一次 */
export async function llmJson<T>(call: JsonCall<T>): Promise<JsonResult<T>> {
  if (!llmAvailable()) throw new LlmNotConfigured();
  const s = settings();
  const provider = s.llmProvider;
  const history: { role: 'user' | 'assistant'; content: string }[] = [{ role: 'user', content: call.user }];
  let repaired = false;
  for (let round = 0; round < 2; round++) {
    const { text, model } =
      provider === 'anthropic'
        ? await callAnthropic(call as JsonCall<unknown>, history)
        : await callArk(call as JsonCall<unknown>, [{ role: 'system', content: call.system }, ...history]);
    let problem = '';
    try {
      const parsed = call.schema.safeParse(extractJson(text));
      if (parsed.success) return { data: parsed.data, provider, model, repaired };
      problem = formatZodError(parsed.error);
    } catch (e) {
      problem = (e as Error).message;
    }
    if (round === 1) throw new Error(`模型输出未通过结构校验：\n${problem}`);
    repaired = true;
    call.onProgress?.({ chars: 0, phase: 'repairing' });
    history.push({ role: 'assistant', content: text.slice(0, 60000) });
    history.push({ role: 'user', content: `你上一次输出的 JSON 未通过校验：\n${problem}\n请只输出修正后的完整 JSON，不要任何解释。` });
  }
  throw new Error('unreachable');
}
