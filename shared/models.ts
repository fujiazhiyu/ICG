// 视频模型能力表（依据官方文档整理，见 docs/research.md）
import type { AspectRatio, ProviderKey, VideoModelKey } from './types';

export interface VideoModelSpec {
  key: VideoModelKey;
  label: string;
  vendor: string;
  provider: Exclude<ProviderKey, 'mock'>;
  defaultModelId: string;
  tagline: string;
  resolutions: string[];
  defaultResolution: string;
  durationRange: [number, number];
  /** 是否支持 duration=-1（模型自主选择时长） */
  smartDuration: boolean;
  ratios: AspectRatio[];
  adaptiveRatio: boolean;
  maxImages: number;
  maxVideos: number;
  maxAudios: number;
  maxVideoTotalSec: number;
  maxAudioTotalSec: number;
  /** 是否允许仅传音频（不带图/视频） */
  audioOnly: boolean;
  /** 视频参考是否只能是公网 URL（不能 base64） */
  videoNeedsPublicUrl: boolean;
  returnsLastFrame: boolean;
  watermark: boolean;
  seed: boolean;
  enhancePrompt: boolean;
  /** 提示词建议上限（中文字数），超过易丢细节 */
  promptSoftLimit: number;
  promptHardLimit: number;
  pricing: string;
  notes: string[];
}

const COMMON_RATIOS: AspectRatio[] = ['16:9', '9:16', '4:3', '3:4', '1:1', '21:9'];

const SEEDANCE_BASE = {
  vendor: '火山方舟 · Volcengine Ark',
  provider: 'seedance' as const,
  resolutions: ['480p', '720p'],
  defaultResolution: '720p',
  durationRange: [4, 15] as [number, number],
  smartDuration: true,
  ratios: COMMON_RATIOS,
  adaptiveRatio: true,
  maxImages: 9,
  maxVideos: 3,
  maxAudios: 3,
  maxVideoTotalSec: 15,
  maxAudioTotalSec: 15,
  audioOnly: false,
  videoNeedsPublicUrl: true,
  returnsLastFrame: true,
  watermark: true,
  seed: false,
  enhancePrompt: false,
  promptSoftLimit: 500,
  promptHardLimit: 4000,
};

export const VIDEO_MODELS: Record<VideoModelKey, VideoModelSpec> = {
  'seedance-2.0-fast': {
    ...SEEDANCE_BASE,
    key: 'seedance-2.0-fast',
    label: 'Seedance 2.0 Fast',
    defaultModelId: 'doubao-seedance-2-0-fast-260128',
    tagline: '兼顾成本与速度 · 全模态参考 · 音视频联合生成',
    pricing: '按 token 计费（见方舟控制台）',
    notes: [
      '支持文生视频、首帧/首尾帧、全模态参考（图0–9/视频0–3/音频0–3）、编辑与延长视频',
      '不支持直接上传含真人人脸的参考图/视频（可用模型产物、预置虚拟人像或已授权素材）',
      '视频 URL 有效期 24 小时，平台会自动转存到本地',
    ],
  },
  'seedance-2.0-mini': {
    ...SEEDANCE_BASE,
    key: 'seedance-2.0-mini',
    label: 'Seedance 2.0 Mini',
    defaultModelId: 'doubao-seedance-2-0-mini-260615',
    tagline: '更低成本 · 适合批量草稿与分支试错',
    pricing: '按 token 计费（见方舟控制台）',
    notes: [
      '能力与 Fast 基本一致，主要差异在品质与成本',
      '适合先用 Mini 跑通整棵剧情树，再挑关键节点用更高品质模型重生成',
    ],
  },
  'magi-2': {
    key: 'magi-2',
    label: 'MAGI-2',
    vendor: 'Sand AI',
    provider: 'magi',
    defaultModelId: 'magi-2',
    tagline: '1080p · 最长 30 秒连贯直出 · 原生音频',
    resolutions: ['1080p'],
    defaultResolution: '1080p',
    durationRange: [4, 30],
    smartDuration: false,
    ratios: COMMON_RATIOS,
    adaptiveRatio: false,
    maxImages: 10,
    maxVideos: 5,
    maxAudios: 5,
    maxVideoTotalSec: 30,
    maxAudioTotalSec: 30,
    audioOnly: true,
    videoNeedsPublicUrl: false, // 本地文件经 /v1/assets 上传后以 assetId 引用
    returnsLastFrame: false, // 平台用 ffmpeg 自行抽取尾帧
    watermark: false,
    seed: true,
    enhancePrompt: true,
    promptSoftLimit: 800,
    promptHardLimit: 15000,
    pricing: '0.08 USD/秒（1080p）',
    notes: [
      '目前为邀请制 Beta，需在 Sand AI 开放平台获取 API Key',
      '参考生成走原生 /v2/generations；首尾帧走官方 Ark 兼容接口',
      '视频下载链接有效期 60 分钟，平台会自动转存',
    ],
  },
};

export const MODEL_LIST: VideoModelSpec[] = Object.values(VIDEO_MODELS);

export function getModel(key: VideoModelKey | string | undefined): VideoModelSpec {
  return VIDEO_MODELS[(key as VideoModelKey) ?? 'seedance-2.0-fast'] ?? VIDEO_MODELS['seedance-2.0-fast'];
}

export function clampDuration(key: VideoModelKey, d: number): number {
  const m = getModel(key);
  if (d === -1 && m.smartDuration) return -1;
  return Math.min(m.durationRange[1], Math.max(m.durationRange[0], Math.round(d || m.durationRange[0])));
}

export function normalizeResolution(key: VideoModelKey, r: string | undefined): string {
  const m = getModel(key);
  return r && m.resolutions.includes(r) ? r : m.defaultResolution;
}
