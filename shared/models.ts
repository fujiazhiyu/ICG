// 视频模型能力表（依据官方文档整理，见 docs/research.md）
// 所有模型共用同一套分层参考：面部 + 服装（人台）+ 站位分镜板 + 场景空镜 + 道具，各自独立成图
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
  /** 参考图 + 参考视频的合计上限（万相 2.7 参考生视频为 5） */
  maxRefsTotal?: number;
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
  /** 参考生视频里提示词指代素材的写法：@图片N（Seedance / MAGI-2）或 图N（万相，发送时自动转换） */
  refSyntax: '@图片N' | '图N';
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
  refSyntax: '@图片N' as const,
};

// 万相 3.0（阿里云百炼，wan3-video-generation-api-reference）：All-in-One，按 media.type 自动路由任务
const WAN3_BASE = {
  vendor: '阿里云百炼 · 万相',
  provider: 'wan' as const,
  resolutions: ['480p', '720p', '1080p'],
  defaultResolution: '720p',
  durationRange: [2, 30] as [number, number],
  smartDuration: true,
  ratios: COMMON_RATIOS,
  adaptiveRatio: true,
  maxImages: 10,
  maxVideos: 5,
  maxAudios: 5,
  maxVideoTotalSec: 15,
  maxAudioTotalSec: 15,
  audioOnly: true,
  videoNeedsPublicUrl: false, // 本地视频/音频经百炼临时存储上传（oss:// 有效 48 小时）
  returnsLastFrame: false, // 平台用 ffmpeg 自行抽取尾帧
  watermark: true,
  seed: true,
  enhancePrompt: true,
  promptSoftLimit: 800,
  promptHardLimit: 20000,
  refSyntax: '图N' as const,
};

const WAN3_NOTES = [
  '同一个模型覆盖文生、首帧/首尾帧、全模态参考、视频编辑与延长；首帧/首尾帧与参考素材不能同时传',
  '官方支持多宫格分镜 / 故事板参考、白模参考、关键帧参考；提示词用「图N / 视频N / 音频N」指代素材（平台发送时把 @图片N 自动转换）',
  '参考视频、参考音频各 ≤5 段且总时长 ≤15 秒；视频 URL 有效期 24 小时，平台会自动转存',
  '需要百炼业务空间 ID：官方文档只列出 https://{WorkspaceId}.{地域}.maas.aliyuncs.com 形式的接口地址',
];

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
    refSyntax: '@图片N',
    pricing: '0.08 USD/秒（1080p）',
    notes: [
      '目前为邀请制 Beta，需在 Sand AI 开放平台获取 API Key',
      '参考生成走原生 /v2/generations；首尾帧走官方 Ark 兼容接口',
      '视频下载链接有效期 60 分钟，平台会自动转存',
      '官方文档未给出提示词指代素材的写法，平台沿用与 Seedance / 万相一致的分层参考与 @图片N 编号',
    ],
  },
  'wan3.0-video': {
    ...WAN3_BASE,
    key: 'wan3.0-video',
    label: '万相 3.0',
    defaultModelId: 'wan3.0-video',
    tagline: '全能参考 · 2–30 秒 · 支持故事板/白模/关键帧参考 · 原生音频',
    pricing: '480P 0.3 / 720P 0.6 / 1080P 1.2 元/秒（2026-12 官方标注限时 7 折）',
    notes: WAN3_NOTES,
  },
  'wan3.0-video-prime': {
    ...WAN3_BASE,
    key: 'wan3.0-video-prime',
    label: '万相 3.0 Prime',
    defaultModelId: 'wan3.0-video-prime',
    tagline: '能力对齐标准版的加速版 · 资源紧张时个别任务降级为标准版并按标准版计费',
    pricing: '480P 0.45 / 720P 0.9 / 1080P 1.8 元/秒',
    notes: WAN3_NOTES,
  },
  'wan2.7': {
    key: 'wan2.7',
    label: '万相 2.7',
    vendor: '阿里云百炼 · 万相',
    provider: 'wan',
    defaultModelId: 'wan2.7',
    tagline: '按任务自动选用 t2v / i2v / r2v / videoedit · 2–15 秒 · 参考素材 ≤5',
    resolutions: ['720p', '1080p'],
    defaultResolution: '720p',
    durationRange: [2, 15],
    smartDuration: false,
    ratios: ['16:9', '9:16', '4:3', '3:4', '1:1'],
    adaptiveRatio: false,
    maxImages: 5,
    maxVideos: 5,
    maxRefsTotal: 5,
    maxAudios: 0,
    maxVideoTotalSec: 30,
    maxAudioTotalSec: 0,
    audioOnly: false,
    videoNeedsPublicUrl: false,
    returnsLastFrame: false,
    watermark: true,
    seed: true,
    enhancePrompt: true,
    promptSoftLimit: 800,
    promptHardLimit: 5000,
    refSyntax: '图N',
    pricing: '720P 0.6 / 1080P 1 元/秒',
    notes: [
      'Model ID 填前缀（默认 wan2.7），平台按任务拼成 wan2.7-t2v / -i2v / -r2v / -videoedit',
      '参考生视频：参考图 + 参考视频合计 ≤5，每张主体参考图只含一个角色；支持多宫格故事板图（建议每次只传一张）',
      '含参考视频时时长 2–10 秒；延长视频走 i2v 视频续写，时长为含原视频的总时长；编辑视频走 videoedit（2–10 秒，参考图 ≤4）',
      '不支持参考音频（官方 2.7 接口的音频只能挂在参考角色上作音色或作驱动音频）',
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

/**
 * 把平台统一写法转换成模型官方写法（发送前调用；Seedance / MAGI-2 原样发送）。
 * 万相（《万相 3.0 Prompt 指南》）：
 * - 素材指代写「图N / 视频N / 音频N」（按 media 数组里同类素材的顺序编号，与平台编号规则一致）；
 * - 台词写成「角色 + 说话动词 + 冒号 + 引号内容」，平台的 {台词} 转成 ：“台词”；
 * - 音效单独成句，平台的 <音效> 转成「音效：…」。
 */
export function adaptPromptForModel(prompt: string, key: VideoModelKey | string | undefined): string {
  const spec = getModel(key);
  if (spec.refSyntax !== '图N') return prompt;
  return prompt
    .replace(/@?图片\s*(\d+)/g, '图$1')
    .replace(/@视频\s*(\d+)/g, '视频$1')
    .replace(/@音频\s*(\d+)/g, '音频$1')
    .replace(/[:：]?\s*\{([^{}]*)\}/g, '：“$1”')
    .replace(/<([^<>\n]{1,80})>/g, '音效：$1');
}

/** 自动配素材时可用的参考图数量（考虑参考图 + 参考视频合计上限） */
export function imageBudget(key: VideoModelKey | string | undefined, otherRefs = 0): number {
  const spec = getModel(key);
  const total = spec.maxRefsTotal ?? Infinity;
  return Math.max(0, Math.min(spec.maxImages, total - otherRefs));
}
