// 解析"当前用哪个渠道的哪个模型、走什么协议、打到哪个 Endpoint、用什么凭证"
import { LLM_CHANNELS, findModelSpec, type LlmChannelKey, type LlmModelSpec, type LlmProtocol } from '../../../shared/llm';
import { channelConfigured, settings, type ResolvedLlm } from '../config';

export interface LlmTarget {
  channel: LlmChannelKey;
  channelLabel: string;
  spec: LlmModelSpec;
  protocol: LlmProtocol;
  baseUrl: string;
  /** AWS 区域（Bedrock 渠道） */
  region: string;
  keys: ResolvedLlm['keys'];
}

export class LlmNotConfigured extends Error {
  constructor(msg?: string) {
    super(msg ?? '未配置创作 Agent 的 LLM：请在「设置」中选择渠道并填写对应的 API Key');
  }
}

export function resolveTarget(channel?: LlmChannelKey | null): LlmTarget | null {
  const s = settings().llm;
  const key = channel ?? s.channel;
  if (!key) return null;
  const ch = LLM_CHANNELS[key];
  const choice = s.choices[key];
  const spec = findModelSpec(key, choice.model, choice.protocol);
  const protocol = spec.protocol;
  const region = ch.region === 'mantle' ? s.regions.mantle : s.regions.runtime;
  const base = choice.endpoint || s.endpoints[key][protocol];
  if (!base) throw new Error(`${ch.label} 不支持 ${protocol} 协议`);
  return { channel: key, channelLabel: ch.label, spec, protocol, baseUrl: base.replace(/\{region\}/g, region).replace(/\/+$/, ''), region, keys: s.keys };
}

export function llmAvailable(channel?: LlmChannelKey | null): boolean {
  const s = settings().llm;
  const key = channel ?? s.channel;
  return !!key && channelConfigured(s, key);
}

export function llmLabel(channel?: LlmChannelKey | null): string {
  const t = resolveTarget(channel);
  if (!t) return '未配置';
  return `${t.channelLabel} · ${t.spec.label}`;
}
