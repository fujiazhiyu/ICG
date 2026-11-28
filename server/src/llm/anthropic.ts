// Claude：Anthropic 官方 / Amazon Bedrock（Mantle Messages API、Runtime InvokeModel）/ 格子（Anthropic 原生接口）
// 全部通过官方 SDK 调用：@anthropic-ai/sdk 与 @anthropic-ai/bedrock-sdk。
import Anthropic from '@anthropic-ai/sdk';
import AnthropicBedrock, { AnthropicBedrockMantle } from '@anthropic-ai/bedrock-sdk';
import type { LlmTarget } from './target';
import { schemaInstruction, type CallText, type ChatTurn, type JsonCall } from './types';

type ClaudeClient = Pick<Anthropic, 'messages' | 'beta' | 'models'>;

export function claudeClient(t: LlmTarget): ClaudeClient {
  const k = t.keys;
  switch (t.channel) {
    case 'anthropic':
      return new Anthropic({ apiKey: k.anthropicApiKey, authToken: null, baseURL: t.baseUrl });
    case 'gezi':
      // 格子文档：ANTHROPIC_AUTH_TOKEN=sk-…（即 Authorization: Bearer），Base URL 不加 /v1
      return new Anthropic({ apiKey: null, authToken: k.geziApiKey, baseURL: t.baseUrl });
    case 'bedrock-mantle':
      // Claude in Amazon Bedrock：https://bedrock-mantle.{region}.api.aws/anthropic，SigV4 服务名 bedrock-mantle
      return new AnthropicBedrockMantle({
        awsRegion: t.region,
        baseURL: t.baseUrl,
        ...(k.bedrockApiKey ? { apiKey: k.bedrockApiKey } : { apiKey: null, awsAccessKey: k.awsAccessKeyId, awsSecretAccessKey: k.awsSecretAccessKey, awsSessionToken: k.awsSessionToken || null }),
      }) as unknown as ClaudeClient;
    case 'bedrock-runtime':
      // bedrock-runtime InvokeModel：SDK 把请求改写为 /model/{id}/invoke-with-response-stream，anthropic_version 写入请求体
      return (
        k.bedrockApiKey
          ? new AnthropicBedrock({ awsRegion: t.region, baseURL: t.baseUrl, apiKey: k.bedrockApiKey })
          : new AnthropicBedrock({ awsRegion: t.region, baseURL: t.baseUrl, apiKey: null, awsAccessKey: k.awsAccessKeyId, awsSecretKey: k.awsSecretAccessKey, awsSessionToken: k.awsSessionToken || null })
      ) as unknown as ClaudeClient;
    default:
      throw new Error(`${t.channelLabel} 不支持 Claude 协议`);
  }
}

export async function callClaude(t: LlmTarget, call: JsonCall<unknown>, turns: ChatTurn[], schema: Record<string, unknown>): Promise<CallText> {
  const client = claudeClient(t);
  const { spec } = t;
  const effort = spec.effort ? (spec.effort[call.effort ?? 'medium'] as 'low' | 'medium' | 'high') : undefined;
  const maxTokens = Math.min(call.maxTokens ?? spec.defaultMaxTokens, spec.maxOutput);
  let lastErr = '';
  // 先用原生结构化输出（output_config.format），渠道不接受时把 Schema 写进系统提示词重试
  for (const native of [true, false]) {
    const params = {
      model: spec.id,
      max_tokens: maxTokens,
      system: native ? call.system : `${call.system}\n\n${schemaInstruction(schema)}`,
      messages: turns,
      output_config: {
        ...(effort ? { effort } : {}),
        ...(native ? { format: { type: 'json_schema' as const, schema } } : {}),
      },
    };
    try {
      let chars = 0;
      const onText = (delta: string) => {
        chars += delta.length;
        call.onProgress?.({ chars, phase: 'writing' });
      };
      let msg: { stop_reason: string | null; model: string; content: { type: string; text?: string }[] };
      // 服务端 fallbacks 仅 Anthropic 官方 API 支持（Bedrock 与第三方网关均不支持）
      if (t.channel === 'anthropic' && spec.serverFallback) {
        const stream = client.beta.messages.stream({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }, { signal: call.signal });
        stream.on('text', onText);
        msg = await stream.finalMessage();
      } else {
        const stream = client.messages.stream(params, { signal: call.signal });
        stream.on('text', onText);
        msg = await stream.finalMessage();
      }
      if (msg.stop_reason === 'refusal') throw new Error('Claude 拒绝了该请求（安全策略），请调整创意内容后重试');
      if (msg.stop_reason === 'max_tokens') throw new Error('输出超出长度上限，请缩小规模后重试');
      const text = msg.content.map((b) => (b.type === 'text' ? (b.text ?? '') : '')).join('');
      return { text, model: msg.model };
    } catch (e) {
      if (e instanceof Anthropic.BadRequestError && native) {
        lastErr = e.message.slice(0, 400);
        continue;
      }
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new Error(`${t.channelLabel} 鉴权失败：${e.message.slice(0, 300)}`);
      if (e instanceof Anthropic.NotFoundError) throw new Error(`${t.channelLabel} 返回 404：请检查 Endpoint（${t.baseUrl}）与模型 ID（${spec.id}）。${e.message.slice(0, 200)}`);
      throw e;
    }
  }
  throw new Error(`${t.channelLabel} 不接受请求参数：${lastErr}`);
}

export async function listClaudeModels(t: LlmTarget): Promise<string[]> {
  const page = await claudeClient(t).models.list({ limit: 100 });
  return page.data.map((m) => m.id).sort();
}
