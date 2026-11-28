// 片段编译：把「分镜 + 素材 + 承接 + 脚本 + 参数」组装成最终提示词、Lint 结果与生成请求
import type { Generation, LintIssue, Project, Segment, StoryNode, TaskType, TokenizedMaterial, VideoModelKey, VideoParams } from '../../../shared/types';
import { deriveTaskType, effectiveMaterials, lintPrompt, renderPrompt, tokenizeMaterials } from '../../../shared/compiler';
import { clampDuration, getModel, normalizeResolution, type VideoModelSpec } from '../../../shared/models';
import { previousSegment } from '../../../shared/graph';
import { resolveInputs, type GenInput } from '../../../shared/inputs';

export interface SegmentCompiled {
  spec: VideoModelSpec;
  params: VideoParams;
  materials: TokenizedMaterial[];
  taskType: TaskType;
  prompt: string;
  lint: LintIssue[];
  prev: { node: StoryNode; segment: Segment } | null;
  prevTake: Generation | null;
  inputs: GenInput[];
  blockers: string[];
  /** 仅因「等待上一片段视频」而阻塞（批量生成时可排队等待） */
  waitingPrev: boolean;
  characterCount: number;
  droppedForFirstFrame: number;
}

export function segmentParams(project: Project, seg: Segment): VideoParams {
  const model = (seg.params.model ?? project.settings.defaultModel) as VideoModelKey;
  const spec = getModel(model);
  return {
    model,
    duration: clampDuration(model, seg.params.duration ?? seg.durationSec ?? project.settings.defaultDuration),
    ratio: seg.params.ratio ?? project.settings.ratio,
    resolution: normalizeResolution(model, seg.params.resolution ?? project.settings.resolution),
    generateAudio: seg.params.generateAudio ?? project.settings.generateAudio,
    watermark: spec.watermark ? (seg.params.watermark ?? project.settings.watermark) : false,
    seed: seg.params.seed,
    enhancePrompt: spec.enhancePrompt ? seg.params.enhancePrompt : undefined,
  };
}

export function compileSegment(project: Project, node: StoryNode, seg: Segment, gens: Map<string, Generation>): SegmentCompiled {
  const params = segmentParams(project, seg);
  const spec = getModel(params.model);
  const prev = previousSegment(project, node.id, seg.id);
  const hasPrev = !!prev;
  const eff = effectiveMaterials(seg.materials, seg.continuity, hasPrev);
  const materials = tokenizeMaterials(eff);
  const taskType = deriveTaskType(seg.materials, seg.continuity, hasPrev);
  const prompt = seg.script ? renderPrompt(seg.script, { materials }) : '';
  const charIds = new Set(node.characterIds);
  for (const m of seg.materials) if (m.source.type === 'asset') charIds.add(m.source.assetId);
  const characterCount = project.assets.filter((a) => a.kind === 'character' && charIds.has(a.id)).length;
  const droppedForFirstFrame = seg.continuity === 'first_frame' && hasPrev ? seg.materials.filter((m) => m.purpose !== 'last_frame').length : 0;
  const lint = seg.script
    ? lintPrompt(prompt, {
        model: params.model,
        materials,
        taskType,
        characterCount,
        visualStyle: project.plan.visualStyle,
        durationSec: params.duration,
        resolution: params.resolution,
        continuity: seg.continuity,
        droppedForFirstFrame,
      })
    : [];
  const prevTake = prev?.segment.selectedTakeId ? gens.get(prev.segment.selectedTakeId) ?? null : null;
  const { inputs, missing } = resolveInputs(project, materials, taskType, prevTake?.id ?? null);
  const blockers: string[] = [];
  let waitingPrev = false;
  if (!seg.script) blockers.push('尚未生成视频脚本');
  const otherMissing = missing.filter((x) => !x.includes('上一片段'));
  if (otherMissing.length) blockers.push(`素材缺失：${otherMissing.join('、')}`);
  if (seg.continuity !== 'none' && hasPrev) {
    if (!prevTake || prevTake.status !== 'succeeded') {
      blockers.push('承接模式需要上一片段先生成并选定视频');
      waitingPrev = true;
    } else if (!prevTake.mock && !prevTake.lastFrameUrl) blockers.push('上一片段的尾帧不可用');
  }
  blockers.push(...lint.filter((l) => l.level === 'error').map((l) => l.message));
  waitingPrev = waitingPrev && blockers.length === 1;
  return { spec, params, materials, taskType, prompt, lint, prev, prevTake, inputs, blockers, waitingPrev, characterCount, droppedForFirstFrame };
}

export function lintCounts(lint: LintIssue[]) {
  return {
    error: lint.filter((l) => l.level === 'error').length,
    warn: lint.filter((l) => l.level === 'warn').length,
    info: lint.filter((l) => l.level === 'info').length,
  };
}

export const STATUS_LABEL: Record<string, string> = {
  submitting: '提交中',
  queued: '排队中',
  running: '生成中',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消',
  expired: '已超时',
};

export function isActive(g?: Generation | null) {
  return !!g && ['submitting', 'queued', 'running'].includes(g.status);
}

/** 高亮提示词中的引用与特殊符号 */
export function highlightPrompt(text: string): { t: string; c?: string }[] {
  const re = /(镜头\s*\d+\s*[:：])|(@?(?:图片|视频|音频)\s*\d+)|(\{[^}]*\})|(<[^>]*>)|(（[^）]*）)|(【[^】]*】)/g;
  const out: { t: string; c?: string }[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) out.push({ t: text.slice(last, m.index) });
    const c = m[1] ? 'tok-shot' : m[2] ? 'tok-ref' : m[3] ? 'tok-line' : m[4] ? 'tok-sfx' : m[5] ? 'tok-music' : 'tok-sub';
    out.push({ t: m[0], c });
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push({ t: text.slice(last) });
  return out;
}
