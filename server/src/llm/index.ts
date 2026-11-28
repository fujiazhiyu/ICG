// LLM 适配层：按设置中的渠道与模型分发到 OpenAI 兼容 Chat Completions 或 Claude（官方 SDK），
// 统一输出经 Zod 校验的 JSON，失败时自动携带校验错误修复一次。
import { z } from 'zod';
import { LLM_CHANNELS, guessProtocol, type LlmChannelKey } from '../../../shared/llm';
import { settings } from '../config';
import { callClaude, listClaudeModels } from './anthropic';
import { callOpenAIChat, listOpenAIModels } from './openai';
import { LlmNotConfigured, llmAvailable, llmLabel, resolveTarget } from './target';
import type { ChatTurn, JsonCall, JsonResult } from './types';

export { LlmNotConfigured, llmAvailable, llmLabel, resolveTarget };
export type { Effort, JsonCall, JsonResult } from './types';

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

/** 严格模式友好的 JSON Schema：所有字段必填、禁止额外字段、去掉各渠道不一定支持的约束关键字 */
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

/** 调用 LLM 输出结构化 JSON，失败时自动携带校验错误修复一次 */
export async function llmJson<T>(call: JsonCall<T>): Promise<JsonResult<T>> {
  if (!llmAvailable(call.channel)) throw new LlmNotConfigured();
  const t = resolveTarget(call.channel);
  if (!t) throw new LlmNotConfigured();
  const schema = toJsonSchema(call.schema);
  const history: ChatTurn[] = [{ role: 'user', content: call.user }];
  let repaired = false;
  for (let round = 0; round < 2; round++) {
    const c = call as JsonCall<unknown>;
    const { text, model } = t.protocol === 'openai-chat' ? await callOpenAIChat(t, c, history, schema) : await callClaude(t, c, history, schema);
    let problem = '';
    try {
      const parsed = call.schema.safeParse(extractJson(text));
      if (parsed.success) return { data: parsed.data, provider: t.channel, model, repaired };
      problem = formatZodError(parsed.error);
    } catch (e) {
      problem = (e as Error).message;
    }
    if (round === 1) throw new Error(`模型输出未通过结构校验：\n${problem}`);
    repaired = true;
    call.onProgress?.({ chars: 0, phase: 'repairing' });
    history.push({ role: 'assistant', content: text.slice(0, 60000) || '（空）' });
    history.push({ role: 'user', content: `你上一次输出的 JSON 未通过校验：\n${problem}\n请只输出修正后的完整 JSON，不要任何解释。` });
  }
  throw new Error('unreachable');
}

/** 拉取渠道的在线模型列表（用于设置页选择模型） */
export async function listChannelModels(channel: LlmChannelKey): Promise<{ id: string; protocol: string }[]> {
  const ch = LLM_CHANNELS[channel];
  if (!ch.canListModels) throw new Error(`${ch.label} 不提供在线模型列表，请从预置模型中选择或填写自定义模型 ID`);
  if (!llmAvailable(channel)) throw new LlmNotConfigured(`请先填写 ${ch.label} 的凭证`);
  const t = resolveTarget(channel)!;
  let ids: string[];
  if (channel === 'anthropic') {
    ids = await listClaudeModels(t);
  } else {
    // OpenAI 兼容 /models；Bedrock Mantle 的模型列表在 /v1/models（GPT-6 推理走 /openai/v1）
    const base = settings().llm.endpoints[channel]['openai-chat'] ?? t.baseUrl;
    const url = channel === 'bedrock-mantle' ? `${base.replace(/\/openai\/v1$/, '/v1')}/models` : `${base}/models`;
    ids = await listOpenAIModels({ ...t, protocol: 'openai-chat' }, url);
  }
  return ids.map((id) => ({ id, protocol: guessProtocol(ch, id) }));
}
