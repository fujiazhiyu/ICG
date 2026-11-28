// 创作 Agent 的 LLM 渠道与模型目录（前后端共用）。
// 每个模型的参数取值均来自对应渠道的官方文档（2026-11 核对），详见 docs/research.md §4。

export type Effort = 'low' | 'medium' | 'high';

export type LlmChannelKey = 'ark' | 'deepseek' | 'moonshot' | 'anthropic' | 'bedrock-mantle' | 'bedrock-runtime' | 'gezi';

/**
 * 调用协议：
 * - openai-chat：OpenAI 兼容 Chat Completions（POST {base}/chat/completions）
 * - anthropic-messages：Anthropic Messages API（官方 SDK，POST {base}/v1/messages）
 * - bedrock-invoke：Amazon Bedrock Runtime InvokeModel（官方 @anthropic-ai/bedrock-sdk）
 */
export type LlmProtocol = 'openai-chat' | 'anthropic-messages' | 'bedrock-invoke';

export const PROTOCOL_LABEL: Record<LlmProtocol, string> = {
  'openai-chat': 'OpenAI 兼容 Chat Completions',
  'anthropic-messages': 'Anthropic Messages',
  'bedrock-invoke': 'Bedrock InvokeModel（Claude）',
};

export interface LlmModelSpec {
  /** 请求中的 model 字段 */
  id: string;
  label: string;
  protocol: LlmProtocol;
  /** openai-chat 的结构化输出能力；anthropic 协议统一使用 output_config.format */
  structured: 'json_schema' | 'json_object' | 'none';
  /** json_schema 能否与流式同时使用（Bedrock 上部分 GPT 模型的 JSON Schema 仅支持非流式） */
  schemaStreaming: boolean;
  /** 平台 effort → 请求参数（openai-chat: reasoning_effort；anthropic: output_config.effort）。null 表示不传 */
  effort: Record<Effort, string> | null;
  /** openai-chat 的输出长度参数名 */
  maxTokensParam: 'max_tokens' | 'max_completion_tokens';
  /** 输出上限（token） */
  maxOutput: number;
  /** 未指定时的默认输出预算（思维链计入输出长度的模型需要更大的预算） */
  defaultMaxTokens: number;
  /** 仅 Anthropic 官方：启用服务端 fallbacks（server-side-fallback-2026-07-01） */
  serverFallback?: boolean;
  note?: string;
  deprecated?: boolean;
}

export interface LlmChannel {
  key: LlmChannelKey;
  label: string;
  vendor: string;
  docs: string;
  /** 各协议的默认 Endpoint（{region} 会替换为配置的 AWS 区域） */
  endpoints: Partial<Record<LlmProtocol, string>>;
  /** 鉴权方式说明 */
  auth: string;
  /** 是否需要 AWS 区域 */
  region?: 'mantle' | 'runtime';
  /** 是否支持在线拉取模型列表 */
  canListModels: boolean;
  defaultModel: string;
  models: LlmModelSpec[];
}

// ---------- 参数模板 ----------
const EFFORT_STD: Record<Effort, string> = { low: 'low', medium: 'medium', high: 'high' };
// 低档 / 中档都用轻量思考，高档才深度思考（DeepSeek / Kimi 的 reasoning_effort 只有 low/high/max 三档有效）
const EFFORT_LOW_HIGH: Record<Effort, string> = { low: 'low', medium: 'low', high: 'high' };
// 方舟 Doubao Seed 2.x：minimal 关闭思考，默认 high
const EFFORT_DOUBAO: Record<Effort, string> = { low: 'minimal', medium: 'low', high: 'medium' };

type Partial2 = Partial<LlmModelSpec> & Pick<LlmModelSpec, 'id' | 'label'>;

const openaiModel = (m: Partial2): LlmModelSpec => ({
  protocol: 'openai-chat',
  structured: 'json_schema',
  schemaStreaming: true,
  effort: EFFORT_STD,
  maxTokensParam: 'max_tokens',
  maxOutput: 32768,
  defaultMaxTokens: 32000,
  ...m,
});

const claudeModel = (m: Partial2 & { protocol?: LlmProtocol }): LlmModelSpec => ({
  protocol: 'anthropic-messages',
  structured: 'json_schema',
  schemaStreaming: true,
  effort: EFFORT_STD,
  maxTokensParam: 'max_tokens',
  maxOutput: 128000,
  defaultMaxTokens: 32000,
  ...m,
});

// Bedrock 上的 OpenAI GPT-6 系列：Chat Completions，reasoning_effort none/low/medium/high/xhigh/max，
// max_completion_tokens（含推理 token），最大输出 128K；JSON Schema 需 strict:true。
const bedrockGpt = (m: Partial2): LlmModelSpec =>
  openaiModel({
    effort: EFFORT_STD,
    maxTokensParam: 'max_completion_tokens',
    maxOutput: 128000,
    defaultMaxTokens: 65536,
    ...m,
  });

// ---------- 渠道目录 ----------
export const LLM_CHANNELS: Record<LlmChannelKey, LlmChannel> = {
  ark: {
    key: 'ark',
    label: '火山方舟',
    vendor: '字节跳动 · 火山引擎',
    docs: 'https://ark.volcengine.com/region:cn-beijing/docs/chat-api',
    endpoints: { 'openai-chat': 'https://ark.cn-beijing.volces.com/api/v3' },
    auth: 'ARK API Key（Authorization: Bearer，与 Seedance 视频共用）',
    canListModels: false,
    defaultModel: 'doubao-seed-2-1-pro-260915',
    models: [
      openaiModel({ id: 'doubao-seed-2-1-pro-260915', label: 'Doubao Seed 2.1 Pro', effort: EFFORT_DOUBAO, maxOutput: 262144, note: 'max_tokens 只计回答、不含思维链；reasoning_effort=minimal 关闭思考' }),
      openaiModel({ id: 'doubao-seed-2-1-lite-260915', label: 'Doubao Seed 2.1 Lite', effort: EFFORT_DOUBAO, maxOutput: 262144 }),
      openaiModel({
        id: 'deepseek-v4-1-flash-261017',
        label: 'DeepSeek V4.1 Flash（方舟）',
        effort: EFFORT_LOW_HIGH,
        maxOutput: 393216,
        defaultMaxTokens: 65536,
        note: 'max_tokens 同时限制回答与思维链（默认 128K）；思考模式下 temperature 不生效',
      }),
      openaiModel({ id: 'deepseek-v4-1-flash-economy-261017', label: 'DeepSeek V4.1 Flash Economy（方舟）', effort: EFFORT_LOW_HIGH, maxOutput: 393216, defaultMaxTokens: 65536 }),
      openaiModel({ id: 'deepseek-v4-pro-ga-260813', label: 'DeepSeek V4 Pro（方舟）', effort: EFFORT_LOW_HIGH, maxOutput: 393216, note: 'reasoning_effort 传 medium 会被映射为 low' }),
      openaiModel({ id: 'deepseek-v4-flash-ga-260731', label: 'DeepSeek V4 Flash（方舟）', effort: EFFORT_LOW_HIGH, maxOutput: 393216 }),
      openaiModel({
        id: 'kimi-k3-1-pro-261024',
        label: 'Kimi K3.1 Pro（方舟）',
        effort: EFFORT_LOW_HIGH,
        maxOutput: 1048576,
        note: '始终开启思考，不传 thinking；temperature 固定 1.0、presence_penalty 固定 0，传其他值会报错（平台不传这些参数）',
      }),
    ],
  },
  deepseek: {
    key: 'deepseek',
    label: 'DeepSeek 开放平台',
    vendor: '深度求索',
    docs: 'https://api-docs.deepseek.com/zh-cn/',
    endpoints: { 'openai-chat': 'https://api.deepseek.com' },
    auth: 'DeepSeek API Key（Authorization: Bearer）',
    canListModels: true,
    defaultModel: 'deepseek-flash',
    models: [
      openaiModel({
        id: 'deepseek-flash',
        label: 'DeepSeek V4.1 Flash',
        structured: 'json_object',
        effort: EFFORT_LOW_HIGH,
        maxOutput: 393216,
        defaultMaxTokens: 65536,
        note: 'JSON Output 仅支持 json_object（提示词须含 json 字样与格式样例，平台自动附带 JSON Schema）；思考模式默认开启',
      }),
      openaiModel({ id: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro', structured: 'json_object', effort: EFFORT_LOW_HIGH, maxOutput: 393216, defaultMaxTokens: 65536 }),
    ],
  },
  moonshot: {
    key: 'moonshot',
    label: 'Kimi 开放平台',
    vendor: '月之暗面 Moonshot AI',
    docs: 'https://platform.kimi.com/docs/api/chat',
    endpoints: { 'openai-chat': 'https://api.moonshot.cn/v1' },
    auth: 'Moonshot API Key（Authorization: Bearer）',
    canListModels: true,
    defaultModel: 'kimi-k3.1-pro',
    models: [
      openaiModel({
        id: 'kimi-k3.1-pro',
        label: 'Kimi K3.1 Pro',
        effort: EFFORT_LOW_HIGH,
        maxTokensParam: 'max_completion_tokens',
        maxOutput: 1048576,
        defaultMaxTokens: 65536,
        note: 'K3 系列始终思考，用顶层 reasoning_effort（low/high/max），不传 thinking；temperature/top_p/penalty 为固定值，平台不传',
      }),
      openaiModel({ id: 'kimi-k3.1-pro-highspeed', label: 'Kimi K3.1 Pro Highspeed', effort: EFFORT_LOW_HIGH, maxTokensParam: 'max_completion_tokens', maxOutput: 1048576, defaultMaxTokens: 65536 }),
      openaiModel({ id: 'kimi-k3', label: 'Kimi K3', effort: EFFORT_LOW_HIGH, maxTokensParam: 'max_completion_tokens', maxOutput: 1048576, defaultMaxTokens: 65536 }),
      openaiModel({
        id: 'kimi-k2.6',
        label: 'Kimi K2.6（2026-12 下线）',
        structured: 'json_object',
        effort: null,
        maxTokensParam: 'max_completion_tokens',
        maxOutput: 262144,
        defaultMaxTokens: 65536,
        deprecated: true,
        note: '不支持 reasoning_effort；仅 11 月 1 日前注册的账号可用',
      }),
      openaiModel({ id: 'kimi-k2.7-code', label: 'Kimi K2.7 Code（2026-12 下线）', structured: 'json_object', effort: null, maxTokensParam: 'max_completion_tokens', maxOutput: 262144, defaultMaxTokens: 65536, deprecated: true }),
    ],
  },
  anthropic: {
    key: 'anthropic',
    label: 'Anthropic',
    vendor: 'Anthropic · Claude API',
    docs: 'https://platform.claude.com/docs/en/api/messages/create',
    endpoints: { 'anthropic-messages': 'https://api.anthropic.com' },
    auth: 'Anthropic API Key（官方 SDK）',
    canListModels: true,
    defaultModel: 'claude-opus-5-5',
    models: [
      claudeModel({ id: 'claude-opus-5-5', label: 'Claude Opus 5.5', serverFallback: true, note: '结构化输出 output_config.format + effort；拒答时由服务端 fallbacks 自动换模型重试' }),
      claudeModel({ id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' }),
      claudeModel({ id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' }),
    ],
  },
  'bedrock-mantle': {
    key: 'bedrock-mantle',
    label: 'Amazon Bedrock · Mantle',
    vendor: 'AWS · bedrock-mantle 端点',
    docs: 'https://docs.aws.amazon.com/bedrock/latest/userguide/endpoints.html',
    endpoints: {
      'openai-chat': 'https://bedrock-mantle.{region}.api.aws/openai/v1',
      'anthropic-messages': 'https://bedrock-mantle.{region}.api.aws/anthropic',
    },
    auth: 'Bedrock API Key（Bearer）或 AWS AK/SK（SigV4，服务名 bedrock-mantle）',
    region: 'mantle',
    canListModels: true,
    defaultModel: 'openai.gpt-6.1-sol',
    models: [
      bedrockGpt({ id: 'openai.gpt-6.1-sol', label: 'GPT-6.1 Sol', maxOutput: 131072, note: 'Mantle 上 GPT-6 系列走 /openai/v1（不是 /v1）；JSON Schema 支持流式' }),
      bedrockGpt({ id: 'openai.gpt-6-sol', label: 'GPT-6 Sol', schemaStreaming: false, note: 'JSON Schema 仅支持非流式请求' }),
      bedrockGpt({ id: 'openai.gpt-6-astra', label: 'GPT-6 Astra', schemaStreaming: false, note: 'Mantle 可用区域 us-east-1 / us-west-2' }),
      bedrockGpt({ id: 'openai.gpt-6-luna', label: 'GPT-6 Luna', schemaStreaming: false }),
      claudeModel({ id: 'anthropic.claude-opus-5-5', label: 'Claude Opus 5.5', note: 'Claude in Amazon Bedrock：/anthropic/v1/messages，模型 ID 带 anthropic. 前缀；不支持服务端 fallbacks' }),
      claudeModel({ id: 'anthropic.claude-sonnet-5', label: 'Claude Sonnet 5' }),
    ],
  },
  'bedrock-runtime': {
    key: 'bedrock-runtime',
    label: 'Amazon Bedrock · Runtime',
    vendor: 'AWS · bedrock-runtime 端点',
    docs: 'https://docs.aws.amazon.com/bedrock/latest/userguide/endpoints.html',
    endpoints: {
      'openai-chat': 'https://bedrock-runtime.{region}.amazonaws.com/openai/v1',
      'bedrock-invoke': 'https://bedrock-runtime.{region}.amazonaws.com',
    },
    auth: 'Bedrock API Key（Bearer）或 AWS AK/SK（SigV4，服务名 bedrock）',
    region: 'runtime',
    canListModels: false,
    defaultModel: 'global.openai.gpt-6.2-sol',
    models: [
      bedrockGpt({ id: 'global.openai.gpt-6.2-sol', label: 'GPT-6.2 Sol', note: 'Runtime 上 GPT 模型必须用跨区域推理配置文件 ID（global./us.），不支持区域内直连' }),
      bedrockGpt({ id: 'global.openai.gpt-6.2-astra', label: 'GPT-6.2 Astra', schemaStreaming: false, note: 'JSON Schema 仅支持非流式请求' }),
      bedrockGpt({ id: 'us.openai.gpt-6.1-terra', label: 'GPT-6.1 Terra', schemaStreaming: false, note: '需使用 us. 地理推理配置文件；JSON Schema 仅支持非流式请求' }),
      bedrockGpt({ id: 'global.openai.gpt-6.1-sol', label: 'GPT-6.1 Sol', maxOutput: 131072 }),
      claudeModel({ id: 'global.anthropic.claude-opus-5-5', label: 'Claude Opus 5.5', protocol: 'bedrock-invoke', note: 'InvokeModel（invoke-with-response-stream）；跨区域推理配置文件 ID，可改为 us./eu./jp. 前缀' }),
      claudeModel({ id: 'global.anthropic.claude-sonnet-5-5', label: 'Claude Sonnet 5.5', protocol: 'bedrock-invoke' }),
      claudeModel({ id: 'global.anthropic.claude-haiku-5-5', label: 'Claude Haiku 5.5', protocol: 'bedrock-invoke' }),
    ],
  },
  gezi: {
    key: 'gezi',
    label: '格子 API',
    vendor: '格子API · 大模型聚合平台',
    docs: 'https://static.geziapi.com/docs/help.html',
    endpoints: {
      'openai-chat': 'https://api.geziapi.com/v1',
      'anthropic-messages': 'https://api.geziapi.com',
    },
    auth: '格子 API Key（sk- 开头，Authorization: Bearer）',
    canListModels: true,
    defaultModel: 'gpt-5.5',
    models: [
      openaiModel({ id: 'gpt-5.5', label: 'GPT-5.5', note: 'OpenAI 兼容接口需带 /v1；模型名须与格子模型广场一字不差' }),
      openaiModel({ id: 'gpt-5.4', label: 'GPT-5.4' }),
      claudeModel({ id: 'claude-opus-4-6', label: 'Claude Opus 4.6', note: 'Claude 走 Anthropic 原生接口，Base URL 不加 /v1' }),
      claudeModel({ id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6' }),
      openaiModel({ id: 'deepseek-v3.2-251201', label: 'DeepSeek V3.2', structured: 'json_object', effort: null }),
    ],
  },
};

export const LLM_CHANNEL_LIST: LlmChannel[] = Object.values(LLM_CHANNELS);

export function channelProtocols(ch: LlmChannel): LlmProtocol[] {
  return Object.keys(ch.endpoints) as LlmProtocol[];
}

/** 自定义模型（不在目录里）时的默认参数：先尝试标准能力，失败（400）时由调用层逐级降级 */
export function customModelSpec(id: string, protocol: LlmProtocol, channel?: LlmChannelKey): LlmModelSpec {
  if (protocol !== 'openai-chat') return claudeModel({ id, label: id, protocol });
  // Bedrock 上的 OpenAI 模型与 Kimi 平台使用 max_completion_tokens（Kimi 已弃用 max_tokens）
  if (channel === 'bedrock-mantle' || channel === 'bedrock-runtime') return bedrockGpt({ id, label: id });
  if (channel === 'moonshot') return openaiModel({ id, label: id, maxTokensParam: 'max_completion_tokens', maxOutput: 262144 });
  return openaiModel({ id, label: id });
}

/** 按 ID 推断拉取到的模型应使用的协议 */
export function guessProtocol(ch: LlmChannel, id: string): LlmProtocol {
  const protocols = channelProtocols(ch);
  if (protocols.length === 1) return protocols[0];
  const isClaude = /(^|\.)(anthropic\.)?claude/i.test(id);
  if (isClaude && protocols.includes('anthropic-messages')) return 'anthropic-messages';
  if (isClaude && protocols.includes('bedrock-invoke')) return 'bedrock-invoke';
  return 'openai-chat';
}

export function findModelSpec(channel: LlmChannelKey, id: string, protocol?: LlmProtocol): LlmModelSpec {
  const ch = LLM_CHANNELS[channel];
  const preset = ch.models.find((m) => m.id === id);
  if (preset && (!protocol || preset.protocol === protocol)) return preset;
  return customModelSpec(id, protocol ?? guessProtocol(ch, id), channel);
}

export function fillRegion(url: string, region: string): string {
  return url.replace(/\{region\}/g, region);
}
