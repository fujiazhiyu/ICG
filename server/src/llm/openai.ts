// OpenAI 兼容 Chat Completions：火山方舟 / DeepSeek / Kimi / Bedrock（GPT）/ 格子
import { httpRequest, sseData, type HttpAuth } from './http';
import type { LlmTarget } from './target';
import { schemaInstruction, type CallText, type ChatTurn, type JsonCall } from './types';

export function openaiAuth(t: LlmTarget): HttpAuth {
  const k = t.keys;
  switch (t.channel) {
    case 'ark':
      return { type: 'bearer', token: k.arkApiKey };
    case 'deepseek':
      return { type: 'bearer', token: k.deepseekApiKey };
    case 'moonshot':
      return { type: 'bearer', token: k.moonshotApiKey };
    case 'gezi':
      return { type: 'bearer', token: k.geziApiKey };
    case 'anthropic':
      return { type: 'bearer', token: k.anthropicApiKey };
    case 'bedrock-mantle':
    case 'bedrock-runtime':
      // Bedrock API Key 优先（OpenAI SDK 方式）；否则用 AK/SK 做 SigV4 签名。
      // 签名服务名按端点区分（与官方 SDK 一致，自定义 Endpoint 时也不变）：bedrock-mantle / bedrock
      if (k.bedrockApiKey) return { type: 'bearer', token: k.bedrockApiKey };
      return { type: 'sigv4', region: t.region, service: t.channel === 'bedrock-mantle' ? 'bedrock-mantle' : 'bedrock', accessKeyId: k.awsAccessKeyId, secretAccessKey: k.awsSecretAccessKey, sessionToken: k.awsSessionToken };
  }
}

interface Attempt {
  format: 'json_schema' | 'json_object' | 'none';
  effort: boolean;
}

/** 按模型能力从强到弱排列尝试；遇到 400/422（参数不被接受）时降级 */
function attemptsFor(t: LlmTarget): Attempt[] {
  const list: Attempt[] = [];
  if (t.spec.structured === 'json_schema') list.push({ format: 'json_schema', effort: true }, { format: 'json_object', effort: false });
  else if (t.spec.structured === 'json_object') list.push({ format: 'json_object', effort: true });
  else list.push({ format: 'none', effort: true });
  list.push({ format: 'none', effort: false });
  const seen = new Set<string>();
  return list.filter((a) => {
    const key = `${a.format}:${a.effort && !!t.spec.effort}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** 组装请求体（导出以便测试校验各渠道的参数） */
export function buildChatBody(t: LlmTarget, call: JsonCall<unknown>, turns: ChatTurn[], schema: Record<string, unknown>, a: Attempt) {
  const { spec } = t;
  const stream = !(a.format === 'json_schema' && !spec.schemaStreaming);
  const system = a.format === 'json_schema' ? call.system : `${call.system}\n\n${schemaInstruction(schema)}`;
  const body: Record<string, unknown> = {
    model: spec.id,
    messages: [{ role: 'system', content: system }, ...turns],
    stream,
    [spec.maxTokensParam]: Math.min(call.maxTokens ?? spec.defaultMaxTokens, spec.maxOutput),
  };
  if (a.effort && spec.effort) body.reasoning_effort = spec.effort[call.effort ?? 'medium'];
  if (a.format === 'json_schema') body.response_format = { type: 'json_schema', json_schema: { name: call.name, schema, strict: true } };
  else if (a.format === 'json_object') body.response_format = { type: 'json_object' };
  return body;
}

function finishError(reason: string | null | undefined): Error | null {
  if (reason === 'length') return new Error('输出超出长度上限（finish_reason=length），请缩小规模后重试');
  if (reason === 'content_filter') return new Error('输出被渠道的内容安全策略拦截（finish_reason=content_filter），请调整创意内容后重试');
  return null;
}

export async function callOpenAIChat(t: LlmTarget, call: JsonCall<unknown>, turns: ChatTurn[], schema: Record<string, unknown>): Promise<CallText> {
  const url = `${t.baseUrl}/chat/completions`;
  let lastErr = '';
  for (const a of attemptsFor(t)) {
    const body = buildChatBody(t, call, turns, schema, a);
    const res = await httpRequest('POST', url, { auth: openaiAuth(t), body, signal: call.signal });
    if (res.status === 400 || res.status === 422) {
      lastErr = (await res.text()).slice(0, 400);
      continue; // 模型不支持某参数时降级重试
    }
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 400);
      if (res.status === 401 || res.status === 403) throw new Error(`${t.channelLabel} 鉴权失败（HTTP ${res.status}）：${detail}`);
      if (res.status === 404) throw new Error(`${t.channelLabel} 返回 404：请检查 Endpoint（${t.baseUrl}）与模型 ID（${t.spec.id}）。${detail}`);
      throw new Error(`${t.channelLabel} 请求失败（HTTP ${res.status}）：${detail}`);
    }

    if (!body.stream) {
      const j = (await res.json()) as { model?: string; choices?: { message?: { content?: string | null; refusal?: string | null }; finish_reason?: string }[] };
      const choice = j.choices?.[0];
      if (choice?.message?.refusal) throw new Error(`模型拒绝了该请求：${choice.message.refusal}`);
      const err = finishError(choice?.finish_reason);
      if (err) throw err;
      const text = choice?.message?.content ?? '';
      call.onProgress?.({ chars: text.length, phase: 'writing' });
      return { text, model: j.model || t.spec.id };
    }

    let text = '';
    let thinking = 0;
    let model = t.spec.id;
    let finish: string | null = null;
    for await (const payload of sseData(res)) {
      if (payload === '[DONE]') continue;
      let j: {
        error?: { message?: string };
        model?: string;
        choices?: { delta?: { content?: string | null; reasoning_content?: string | null; reasoning?: string | null; refusal?: string | null }; finish_reason?: string | null }[];
      };
      try {
        j = JSON.parse(payload);
      } catch {
        continue;
      }
      if (j.error) throw new Error(`${t.channelLabel}：${j.error.message || JSON.stringify(j.error)}`);
      model = j.model || model;
      const c = j.choices?.[0];
      if (!c) continue;
      const d = c.delta;
      const r = d?.reasoning_content ?? d?.reasoning;
      if (r) {
        thinking += r.length;
        call.onProgress?.({ chars: thinking, phase: 'thinking' });
      }
      if (d?.refusal) throw new Error(`模型拒绝了该请求：${d.refusal}`);
      if (d?.content) {
        text += d.content;
        call.onProgress?.({ chars: text.length, phase: 'writing' });
      }
      if (c.finish_reason) finish = c.finish_reason;
    }
    const err = finishError(finish);
    if (err) throw err;
    return { text, model };
  }
  throw new Error(`${t.channelLabel} 不接受请求参数：${lastErr}`);
}

/** 拉取 OpenAI 兼容的模型列表（GET {base}/models） */
export async function listOpenAIModels(t: LlmTarget, url: string): Promise<string[]> {
  const res = await httpRequest('GET', url, { auth: openaiAuth(t) });
  if (!res.ok) throw new Error(`${t.channelLabel} 模型列表请求失败（HTTP ${res.status}）：${(await res.text()).slice(0, 300)}`);
  const j = (await res.json()) as { data?: { id: string }[] };
  return (j.data ?? []).map((m) => m.id).filter(Boolean).sort();
}
