import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import type { LlmProvider, PublicSettings, VideoModelKey } from '../../shared/types';
import { VIDEO_MODELS } from '../../shared/models';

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

/** 可在界面中修改并持久化到 data/settings.json 的配置（优先级高于 .env） */
export interface StoredSettings {
  llmProvider?: LlmProvider | 'auto';
  arkApiKey?: string;
  sandApiKey?: string;
  anthropicApiKey?: string;
  arkLlmModel?: string;
  anthropicModel?: string;
  arkBaseUrl?: string;
  sandBaseUrl?: string;
  publicBaseUrl?: string;
  modelIds?: Partial<Record<VideoModelKey, string>>;
  mockVideo?: boolean | null;
}

function readStored(): StoredSettings {
  try {
    return JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
  } catch {
    return {};
  }
}

let stored: StoredSettings = readStored();

export function saveStored(patch: StoredSettings) {
  stored = { ...stored, ...patch, modelIds: { ...stored.modelIds, ...patch.modelIds } };
  for (const k of Object.keys(stored) as (keyof StoredSettings)[]) {
    if (stored[k] === '' || stored[k] === undefined) delete stored[k];
  }
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(stored, null, 2));
}

const pick = (...vals: (string | undefined | null)[]) => vals.find((v) => typeof v === 'string' && v.trim() !== '')?.trim() || '';

export interface ResolvedSettings {
  llmProvider: LlmProvider;
  arkApiKey: string;
  sandApiKey: string;
  anthropicApiKey: string;
  arkLlmModel: string;
  anthropicModel: string;
  arkBaseUrl: string;
  sandBaseUrl: string;
  publicBaseUrl: string;
  modelIds: Record<VideoModelKey, string>;
  mockVideo: boolean;
}

export function settings(): ResolvedSettings {
  const env = process.env;
  const arkApiKey = pick(stored.arkApiKey, env.ARK_API_KEY);
  const sandApiKey = pick(stored.sandApiKey, env.SAND_API_KEY);
  const anthropicApiKey = pick(stored.anthropicApiKey, env.ANTHROPIC_API_KEY);
  let llmProvider = (pick(stored.llmProvider === 'auto' ? '' : stored.llmProvider, env.LLM_PROVIDER) || 'auto') as LlmProvider | 'auto';
  if (llmProvider === 'auto') llmProvider = arkApiKey ? 'ark' : anthropicApiKey ? 'anthropic' : 'none';
  const envMock = env.MOCK_VIDEO;
  const mockVideo =
    typeof stored.mockVideo === 'boolean'
      ? stored.mockVideo
      : envMock !== undefined && envMock !== ''
        ? envMock === '1' || envMock === 'true'
        : !arkApiKey && !sandApiKey;
  return {
    llmProvider,
    arkApiKey,
    sandApiKey,
    anthropicApiKey,
    arkLlmModel: pick(stored.arkLlmModel, env.ARK_LLM_MODEL) || 'doubao-seed-2-1-pro-260915',
    anthropicModel: pick(stored.anthropicModel, env.ANTHROPIC_MODEL) || 'claude-opus-5-5',
    arkBaseUrl: (pick(stored.arkBaseUrl, env.ARK_BASE_URL) || 'https://ark.cn-beijing.volces.com/api/v3').replace(/\/+$/, ''),
    sandBaseUrl: (pick(stored.sandBaseUrl, env.SAND_BASE_URL) || 'https://api.sand.ai').replace(/\/+$/, ''),
    publicBaseUrl: pick(stored.publicBaseUrl, env.PUBLIC_BASE_URL).replace(/\/+$/, ''),
    modelIds: {
      'seedance-2.0-fast': pick(stored.modelIds?.['seedance-2.0-fast'], env.SEEDANCE_FAST_MODEL_ID) || VIDEO_MODELS['seedance-2.0-fast'].defaultModelId,
      'seedance-2.0-mini': pick(stored.modelIds?.['seedance-2.0-mini'], env.SEEDANCE_MINI_MODEL_ID) || VIDEO_MODELS['seedance-2.0-mini'].defaultModelId,
      'magi-2': pick(stored.modelIds?.['magi-2'], env.MAGI_MODEL_ID) || VIDEO_MODELS['magi-2'].defaultModelId,
    },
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
  return {
    llmProvider: s.llmProvider,
    arkLlmModel: s.arkLlmModel,
    anthropicModel: s.anthropicModel,
    hasArkKey: !!s.arkApiKey,
    hasSandKey: !!s.sandApiKey,
    hasAnthropicKey: !!s.anthropicApiKey,
    arkBaseUrl: s.arkBaseUrl,
    sandBaseUrl: s.sandBaseUrl,
    publicBaseUrl: s.publicBaseUrl,
    modelIds: s.modelIds,
    mockVideo: s.mockVideo,
    ffmpeg: !!(await getFfmpeg()),
  };
}
