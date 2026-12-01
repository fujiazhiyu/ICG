import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import type { LlmKeyField, LlmModelChoice, PublicSettings, VideoModelKey } from '../../shared/types';
import { DEFAULT_IMAGE_MODEL } from '../../shared/images';
import { VIDEO_MODELS } from '../../shared/models';
import { LLM_CHANNELS, LLM_CHANNEL_LIST, type LlmChannelKey, type LlmProtocol } from '../../shared/llm';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '../..');
dotenv.config({ path: path.join(ROOT, '.env'), quiet: true });

export const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
export const GEN_DIR = path.join(DATA_DIR, 'gen');
export const WEB_DIST = path.join(ROOT, 'web', 'dist');
for (const d of [DATA_DIR, UPLOAD_DIR, GEN_DIR]) fs.mkdirSync(d, { recursive: true });

export const PORT = Number(process.env.PORT || 8787);
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');

export type LlmMode = LlmChannelKey | 'auto' | 'none';
type EndpointMap = Partial<Record<LlmProtocol, string>>;

/** 可在界面中修改并持久化到 data/settings.json 的配置（优先级高于 .env） */
export interface StoredSettings extends Partial<Record<LlmKeyField, string>> {
  llmChannel?: LlmMode;
  llmModels?: Partial<Record<LlmChannelKey, LlmModelChoice>>;
  llmEndpoints?: Partial<Record<LlmChannelKey, EndpointMap>>;
  bedrockMantleRegion?: string;
  bedrockRuntimeRegion?: string;
  sandApiKey?: string;
  /** 阿里云百炼（万相）API Key 与接口地址 */
  dashscopeApiKey?: string;
  dashscopeWorkspaceId?: string;
  dashscopeRegion?: string;
  dashscopeBaseUrl?: string;
  arkBaseUrl?: string;
  sandBaseUrl?: string;
  publicBaseUrl?: string;
  modelIds?: Partial<Record<VideoModelKey, string>>;
  /** 生图模型（方舟 Seedream）Model ID 或 Endpoint ID */
  imageModelId?: string;
  mockVideo?: boolean | null;
  /** 旧版字段（读取时兼容） */
  llmProvider?: 'ark' | 'anthropic' | 'none' | 'auto';
  arkLlmModel?: string;
  anthropicModel?: string;
}

export interface SettingsPatch extends StoredSettings {
  /** 需要清除的密钥字段 */
  clearKeys?: (LlmKeyField | 'sandApiKey' | 'dashscopeApiKey')[];
}

function readStored(): StoredSettings {
  try {
    return JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
  } catch {
    return {};
  }
}

let stored: StoredSettings = readStored();

const isEmpty = (v: unknown) => v === '' || v === undefined;

export function saveStored(patch: SettingsPatch) {
  const { clearKeys, llmModels, llmEndpoints, modelIds, ...rest } = patch;
  const next: StoredSettings = { ...stored, ...rest, modelIds: { ...stored.modelIds, ...modelIds } };
  if (llmModels) {
    next.llmModels = { ...stored.llmModels };
    for (const [k, v] of Object.entries(llmModels) as [LlmChannelKey, LlmModelChoice][]) {
      if (!v?.model?.trim()) delete next.llmModels[k];
      else
        next.llmModels[k] = {
          model: v.model.trim(),
          ...(v.protocol ? { protocol: v.protocol } : {}),
          ...(v.endpoint?.trim() ? { endpoint: v.endpoint.trim().replace(/\/+$/, '') } : {}),
        };
    }
  }
  if (llmEndpoints) {
    next.llmEndpoints = { ...stored.llmEndpoints };
    for (const [k, map] of Object.entries(llmEndpoints) as [LlmChannelKey, EndpointMap][]) {
      const merged: EndpointMap = { ...next.llmEndpoints[k] };
      for (const [p, url] of Object.entries(map ?? {}) as [LlmProtocol, string][]) {
        if (isEmpty(url?.trim())) delete merged[p];
        else merged[p] = url.trim().replace(/\/+$/, '');
      }
      if (Object.keys(merged).length) next.llmEndpoints[k] = merged;
      else delete next.llmEndpoints[k];
    }
  }
  // 选择了新版渠道字段后，旧版字段不再生效
  if (patch.llmChannel) delete next.llmProvider;
  for (const k of clearKeys ?? []) delete next[k];
  for (const k of Object.keys(next) as (keyof StoredSettings)[]) {
    if (isEmpty(next[k])) delete next[k];
  }
  stored = next;
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(stored, null, 2));
}

const pick = (...vals: (string | undefined | null)[]) => vals.find((v) => typeof v === 'string' && v.trim() !== '')?.trim() || '';
const trimSlash = (s: string) => s.replace(/\/+$/, '');

/** 各渠道选用模型的环境变量（.env 中的默认值） */
const MODEL_ENV: Record<LlmChannelKey, string> = {
  ark: 'ARK_LLM_MODEL',
  deepseek: 'DEEPSEEK_MODEL',
  moonshot: 'MOONSHOT_MODEL',
  anthropic: 'ANTHROPIC_MODEL',
  'bedrock-mantle': 'BEDROCK_MANTLE_MODEL',
  'bedrock-runtime': 'BEDROCK_RUNTIME_MODEL',
  gezi: 'GEZI_MODEL',
};

/** 各渠道 Endpoint 的环境变量（未在界面覆盖时生效） */
const ENDPOINT_ENV: Partial<Record<LlmChannelKey, EndpointMap>> = {
  ark: { 'openai-chat': 'ARK_LLM_BASE_URL' },
  deepseek: { 'openai-chat': 'DEEPSEEK_BASE_URL' },
  moonshot: { 'openai-chat': 'MOONSHOT_BASE_URL' },
  anthropic: { 'anthropic-messages': 'ANTHROPIC_BASE_URL' },
  gezi: { 'openai-chat': 'GEZI_BASE_URL', 'anthropic-messages': 'GEZI_ANTHROPIC_BASE_URL' },
};

const KEY_ENV: Record<LlmKeyField, string> = {
  arkApiKey: 'ARK_API_KEY',
  anthropicApiKey: 'ANTHROPIC_API_KEY',
  deepseekApiKey: 'DEEPSEEK_API_KEY',
  moonshotApiKey: 'MOONSHOT_API_KEY',
  geziApiKey: 'GEZI_API_KEY',
  bedrockApiKey: 'AWS_BEARER_TOKEN_BEDROCK',
  awsAccessKeyId: 'AWS_ACCESS_KEY_ID',
  awsSecretAccessKey: 'AWS_SECRET_ACCESS_KEY',
  awsSessionToken: 'AWS_SESSION_TOKEN',
};

/** 自动模式下的渠道优先级 */
const AUTO_ORDER: LlmChannelKey[] = ['ark', 'anthropic', 'deepseek', 'moonshot', 'gezi', 'bedrock-runtime', 'bedrock-mantle'];

export interface ResolvedLlm {
  mode: LlmMode;
  channel: LlmChannelKey | null;
  keys: Record<LlmKeyField, string>;
  regions: { mantle: string; runtime: string };
  choices: Record<LlmChannelKey, LlmModelChoice>;
  endpointOverrides: Partial<Record<LlmChannelKey, EndpointMap>>;
  /** 各渠道各协议生效的 Endpoint（已替换区域） */
  endpoints: Record<LlmChannelKey, EndpointMap>;
}

export interface ResolvedSettings {
  llm: ResolvedLlm;
  arkApiKey: string;
  sandApiKey: string;
  dashscopeApiKey: string;
  dashscopeWorkspaceId: string;
  dashscopeRegion: string;
  dashscopeBaseUrlOverride: string;
  /** 百炼异步任务接口 Base URL（…/api/v1） */
  dashscopeBaseUrl: string;
  /** 百炼临时文件上传接口（只有北京与新加坡地域提供） */
  dashscopeUploadUrl: string;
  arkBaseUrl: string;
  sandBaseUrl: string;
  publicBaseUrl: string;
  modelIds: Record<VideoModelKey, string>;
  imageModelId: string;
  /** real=调用 Seedream；mock=模拟模式生成占位图；off=未配置方舟 Key（不生图） */
  imageMode: 'real' | 'mock' | 'off';
  mockVideo: boolean;
}

export function channelConfigured(llm: Pick<ResolvedLlm, 'keys'>, ch: LlmChannelKey): boolean {
  const k = llm.keys;
  switch (ch) {
    case 'ark':
      return !!k.arkApiKey;
    case 'anthropic':
      return !!k.anthropicApiKey;
    case 'deepseek':
      return !!k.deepseekApiKey;
    case 'moonshot':
      return !!k.moonshotApiKey;
    case 'gezi':
      return !!k.geziApiKey;
    case 'bedrock-mantle':
    case 'bedrock-runtime':
      return !!k.bedrockApiKey || (!!k.awsAccessKeyId && !!k.awsSecretAccessKey);
  }
}

function resolveLlm(arkBaseUrl: string): ResolvedLlm {
  const env = process.env;
  const keys = Object.fromEntries(
    (Object.keys(KEY_ENV) as LlmKeyField[]).map((f) => [f, pick(stored[f], env[KEY_ENV[f]])]),
  ) as Record<LlmKeyField, string>;
  const regions = {
    mantle: pick(stored.bedrockMantleRegion, env.BEDROCK_MANTLE_REGION) || 'us-east-1',
    runtime: pick(stored.bedrockRuntimeRegion, env.BEDROCK_RUNTIME_REGION, env.AWS_REGION) || 'us-east-1',
  };

  const choices = {} as Record<LlmChannelKey, LlmModelChoice>;
  const endpoints = {} as Record<LlmChannelKey, EndpointMap>;
  for (const ch of LLM_CHANNEL_LIST) {
    const legacy = ch.key === 'ark' ? stored.arkLlmModel : ch.key === 'anthropic' ? stored.anthropicModel : undefined;
    const st = stored.llmModels?.[ch.key];
    choices[ch.key] = st?.model ? st : { model: pick(legacy, env[MODEL_ENV[ch.key]]) || ch.defaultModel };

    const region = ch.region === 'mantle' ? regions.mantle : regions.runtime;
    const map: EndpointMap = {};
    for (const [p, def] of Object.entries(ch.endpoints) as [LlmProtocol, string][]) {
      const envName = ENDPOINT_ENV[ch.key]?.[p];
      const fallback = ch.key === 'ark' ? arkBaseUrl : def;
      map[p] = trimSlash(pick(stored.llmEndpoints?.[ch.key]?.[p], envName ? env[envName] : undefined) || fallback).replace(/\{region\}/g, region);
    }
    endpoints[ch.key] = map;
  }

  const rawMode = pick(stored.llmChannel, stored.llmProvider, env.LLM_CHANNEL, env.LLM_PROVIDER) || 'auto';
  const mode: LlmMode = rawMode === 'none' || rawMode === 'auto' || rawMode in LLM_CHANNELS ? (rawMode as LlmMode) : 'auto';
  // LLM_MODEL：给 .env 中指定的渠道设置模型
  if (env.LLM_MODEL && mode !== 'auto' && mode !== 'none' && !stored.llmModels?.[mode]?.model) choices[mode] = { model: env.LLM_MODEL.trim() };
  const channel = mode === 'none' ? null : mode === 'auto' ? (AUTO_ORDER.find((c) => channelConfigured({ keys }, c)) ?? null) : mode;

  return { mode, channel, keys, regions, choices, endpointOverrides: stored.llmEndpoints ?? {}, endpoints };
}

/** 视频模型 Model ID 的环境变量 */
const MODEL_ID_ENV: Record<VideoModelKey, string> = {
  'seedance-2.0-fast': 'SEEDANCE_FAST_MODEL_ID',
  'seedance-2.0-mini': 'SEEDANCE_MINI_MODEL_ID',
  'magi-2': 'MAGI_MODEL_ID',
  'wan3.0-video': 'WAN3_MODEL_ID',
  'wan3.0-video-prime': 'WAN3_PRIME_MODEL_ID',
  'wan2.7': 'WAN27_MODEL_PREFIX',
};

/** 百炼地域（万相 3.0 API 参考列出的业务空间专属域名地域） */
export const DASHSCOPE_REGIONS = ['cn-beijing', 'ap-southeast-1', 'ap-northeast-1', 'eu-central-1', 'us-east-1', 'cn-hongkong'];

/**
 * 百炼接口地址：手动覆盖 > 业务空间专属域名 https://{WorkspaceId}.{region}.maas.aliyuncs.com/api/v1 > 旧版公共域名（北京 / 新加坡）。
 * 万相 3.0 的 API 参考只列出了业务空间专属域名；2.x 文档说明旧域名仍可使用。
 */
function resolveDashscope() {
  const env = process.env;
  const workspace = pick(stored.dashscopeWorkspaceId, env.DASHSCOPE_WORKSPACE_ID);
  const region = pick(stored.dashscopeRegion, env.DASHSCOPE_REGION) || 'cn-beijing';
  const override = trimSlash(pick(stored.dashscopeBaseUrl, env.DASHSCOPE_BASE_URL));
  const legacy = region === 'ap-southeast-1' ? 'https://dashscope-intl.aliyuncs.com/api/v1' : 'https://dashscope.aliyuncs.com/api/v1';
  const base = override || (workspace ? `https://${workspace}.${region}.maas.aliyuncs.com/api/v1` : legacy);
  return {
    dashscopeWorkspaceId: workspace,
    dashscopeRegion: region,
    dashscopeBaseUrlOverride: override,
    dashscopeBaseUrl: base,
    dashscopeUploadUrl: `${override || legacy}/uploads`,
  };
}

export function settings(): ResolvedSettings {
  const env = process.env;
  const arkApiKey = pick(stored.arkApiKey, env.ARK_API_KEY);
  const sandApiKey = pick(stored.sandApiKey, env.SAND_API_KEY);
  const dashscopeApiKey = pick(stored.dashscopeApiKey, env.DASHSCOPE_API_KEY);
  const ds = resolveDashscope();
  const arkBaseUrl = trimSlash(pick(stored.arkBaseUrl, env.ARK_BASE_URL) || 'https://ark.cn-beijing.volces.com/api/v3');
  const envMock = env.MOCK_VIDEO;
  const mockVideo =
    typeof stored.mockVideo === 'boolean'
      ? stored.mockVideo
      : envMock !== undefined && envMock !== ''
        ? envMock === '1' || envMock === 'true'
        : !arkApiKey && !sandApiKey && !dashscopeApiKey;
  return {
    llm: resolveLlm(arkBaseUrl),
    arkApiKey,
    sandApiKey,
    dashscopeApiKey,
    ...ds,
    arkBaseUrl,
    sandBaseUrl: trimSlash(pick(stored.sandBaseUrl, env.SAND_BASE_URL) || 'https://api.sand.ai'),
    publicBaseUrl: trimSlash(pick(stored.publicBaseUrl, env.PUBLIC_BASE_URL)),
    modelIds: Object.fromEntries(
      (Object.keys(VIDEO_MODELS) as VideoModelKey[]).map((k) => [k, pick(stored.modelIds?.[k], env[MODEL_ID_ENV[k]]) || VIDEO_MODELS[k].defaultModelId]),
    ) as Record<VideoModelKey, string>,
    imageModelId: pick(stored.imageModelId, env.SEEDREAM_MODEL_ID) || DEFAULT_IMAGE_MODEL,
    imageMode: mockVideo ? 'mock' : arkApiKey ? 'real' : 'off',
    mockVideo,
  };
}

let ffmpegPath: string | null | undefined;
export async function getFfmpeg(): Promise<string | null> {
  if (ffmpegPath !== undefined) return ffmpegPath;
  try {
    const mod = (await import('ffmpeg-static')) as unknown as { default: string | null };
    ffmpegPath = mod.default && fs.existsSync(mod.default) ? mod.default : null;
  } catch {
    ffmpegPath = null;
  }
  return ffmpegPath;
}

export async function publicSettings(): Promise<PublicSettings> {
  const s = settings();
  const { llmLabel, resolveTarget } = await import('./llm/target');
  const target = s.llm.channel ? resolveTarget(s.llm.channel) : null;
  const channels = {} as PublicSettings['llm']['channels'];
  for (const ch of LLM_CHANNEL_LIST) {
    channels[ch.key] = {
      configured: channelConfigured(s.llm, ch.key),
      endpoints: s.llm.endpoints[ch.key],
      endpointOverrides: s.llm.endpointOverrides[ch.key] ?? {},
      choice: s.llm.choices[ch.key],
    };
  }
  return {
    llm: {
      mode: s.llm.mode,
      channel: s.llm.channel,
      model: target?.spec.id ?? '',
      protocol: target?.protocol ?? null,
      label: llmLabel(),
      channels,
      regions: s.llm.regions,
      keys: Object.fromEntries(Object.entries(s.llm.keys).map(([k, v]) => [k, !!v])) as Record<LlmKeyField, boolean>,
    },
    hasArkKey: !!s.arkApiKey,
    hasSandKey: !!s.sandApiKey,
    hasDashscopeKey: !!s.dashscopeApiKey,
    dashscopeBaseUrl: s.dashscopeBaseUrl,
    dashscopeWorkspaceId: s.dashscopeWorkspaceId,
    dashscopeRegion: s.dashscopeRegion,
    dashscopeBaseUrlOverride: s.dashscopeBaseUrlOverride,
    arkBaseUrl: s.arkBaseUrl,
    sandBaseUrl: s.sandBaseUrl,
    publicBaseUrl: s.publicBaseUrl,
    modelIds: s.modelIds,
    image: { modelId: s.imageModelId, mode: s.imageMode },
    mockVideo: s.mockVideo,
    ffmpeg: !!(await getFfmpeg()),
  };
}
