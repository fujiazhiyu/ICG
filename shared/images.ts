// 生图模型（火山方舟 Seedream）能力表，依据官方《图片生成 API》与《模型列表》整理（见 docs/research.md §5）。
import type { AspectRatio } from './types';

export interface ImageModelPreset {
  id: string;
  label: string;
  /** 4 = Seedream 4.0；5 = Seedream 5.0 pro / flash / 5.5（请求参数有差异） */
  family: '4' | '5';
  maxRefs: number;
  note: string;
}

export const IMAGE_MODELS: ImageModelPreset[] = [
  { id: 'doubao-seedream-5-5-261028', label: 'Seedream 5.5', family: '5', maxRefs: 10, note: '最新版，多轮编辑一致性更强；默认 50 IPM' },
  { id: 'doubao-seedream-5-0-pro-260628', label: 'Seedream 5.0 pro', family: '5', maxRefs: 10, note: '500 IPM' },
  { id: 'doubao-seedream-5-0-flash-260915', label: 'Seedream 5.0 flash', family: '5', maxRefs: 10, note: '更快更省，500 IPM' },
  { id: 'doubao-seedream-4-0-260415', label: 'Seedream 4.0', family: '4', maxRefs: 14, note: '支持组图；500 IPM' },
];

export const DEFAULT_IMAGE_MODEL = IMAGE_MODELS[0].id;

/** 按 Model ID 判断模型族；Endpoint ID（ep-…）等无法判断时返回 null，只发送通用参数 */
export function imageFamily(modelId: string): '4' | '5' | null {
  if (/seedream-4/i.test(modelId)) return '4';
  if (/seedream-5/i.test(modelId)) return '5';
  return null;
}

export function imageMaxRefs(modelId: string): number {
  return imageFamily(modelId) === '4' ? 14 : 10;
}

/**
 * 输出尺寸（方式 2：宽x高）。所有取值同时满足各模型的总像素范围
 * （5.5：[1280x720, 2880x2880]；5.0：[1280x720, 2048x2048x1.1025]；4.0：[1280x720, 4096x4096]）与宽高比 [1/16, 16]。
 * 取值与官方 1.5K 档位映射表一致。
 */
export const IMAGE_SIZES: Record<AspectRatio, string> = {
  '16:9': '2048x1152',
  '9:16': '1152x2048',
  '4:3': '1792x1344',
  '3:4': '1344x1792',
  '1:1': '1536x1536',
  '21:9': '2352x1008',
};

export function imageSize(ratio: AspectRatio | string): string {
  return IMAGE_SIZES[ratio as AspectRatio] ?? IMAGE_SIZES['16:9'];
}

/** 宫格布局：1–2 格横排，3–4 格为 2×2（3 个镜头时第 4 格画本段结束时的站位） */
export function boardGrid(shotCount: number): [number, number] {
  const n = Math.max(1, Math.min(4, shotCount));
  return n <= 2 ? [n, 1] : [2, 2];
}

/** 宫格整图尺寸：每格保持作品画幅，总像素约 1.5K 档位（≈236 万像素），宽高取 16 的倍数 */
export function boardSize(ratio: AspectRatio | string, grid: [number, number]): string {
  const [rw, rh] = (IMAGE_SIZES[ratio as AspectRatio] ? ratio : '16:9').split(':').map(Number);
  const r = (grid[0] * rw) / (grid[1] * rh);
  const area = 2048 * 1152;
  const w = Math.round(Math.sqrt(area * r) / 16) * 16;
  const h = Math.round(area / w / 16) * 16;
  return `${w}x${h}`;
}
