// 创作流水线定义：阶段顺序、名称与进度统计（前端面板与服务端执行器共用）
import type { Generation, PipelineOptions, PipelineState, Project, StageKey, StageState } from './types';
import { isActive } from './segment';

export const STAGES: StageKey[] = ['plan', 'story', 'review_story', 'storyboard', 'assets', 'keyframes', 'review_keyframes', 'scripts', 'videos'];

export const STAGE_META: Record<StageKey, { label: string; desc: string; review?: boolean }> = {
  plan: { label: '策划', desc: '一句话创意 → 基调、视觉风格、梗概、世界观与主要人物' },
  story: { label: '剧情树 / 剧本', desc: '节点、分支选项、条件与结局，以及数值变量与主要场景' },
  review_story: { label: '检查点 1 · 剧情概览', desc: '纯文字的剧情走向与抉择预览，确认后再进入分镜', review: true },
  storyboard: { label: '分镜', desc: '每个节点拆成片段与镜头（运镜 / 景别 / 动作 / 台词 / 音效）' },
  assets: { label: '元素素材', desc: '分层参考图：角色正脸 / 侧脸 / 人台服装，场景空镜 / 反打 / 平面图，道具' },
  keyframes: { label: '关键帧', desc: '每个片段一张站位分镜板（白模人偶 + 实景）+ 抉择瞬间与结局效果画格' },
  review_keyframes: { label: '检查点 2 · 关键帧画册', desc: '逐节点检查画面与演出，确认后开始生成视频', review: true },
  scripts: { label: '视频脚本', desc: '同步分层素材（正脸 + 服装 + 站位板 + 空镜 + 道具）并改写为标准化视频创作脚本' },
  videos: { label: '生成视频', desc: '按依赖自动排队生成；失败时诊断原因并自动修复重试' },
};

export const DEFAULT_PIPELINE_OPTIONS: PipelineOptions = { autoApprove: false, generateVideos: true, maxRepairs: 3 };

export function emptyPipeline(projectId: string): PipelineState {
  return {
    projectId,
    status: 'idle',
    current: null,
    stages: Object.fromEntries(STAGES.map((k) => [k, { status: 'pending' } as StageState])) as Record<StageKey, StageState>,
    options: { ...DEFAULT_PIPELINE_OPTIONS },
    log: [],
    error: null,
    startedAt: null,
    updatedAt: Date.now(),
  };
}

export interface StageProgress {
  done: number;
  total: number;
  complete: boolean;
  /** 简短统计文案 */
  text: string;
}

/** 依据项目数据计算各阶段完成度（数据驱动，手动编辑后也准确） */
export function stageProgress(project: Project, gens?: Map<string, Generation>): Record<StageKey, StageProgress> {
  const nodes = project.nodes;
  const segs = nodes.flatMap((n) => n.segments.map((s) => ({ n, s })));
  const chars = project.assets.filter((a) => a.kind === 'character');
  const withImg = project.assets.filter((a) => a.images.length > 0);
  const designed = chars.filter((a) => a.features && a.voice);
  const kfs = nodes.flatMap((n) => n.keyframes ?? []);
  const kfDone = kfs.filter((k) => k.image).length;
  const nodesWithKf = nodes.filter((n) => (n.keyframes ?? []).length > 0).length;
  const scripts = segs.filter(({ s }) => s.script).length;
  const videos = gens ? segs.filter(({ s }) => s.selectedTakeId && gens.get(s.selectedTakeId)?.status === 'succeeded').length : 0;
  const running = gens ? [...gens.values()].filter(isActive).length : 0;
  const p = (done: number, total: number, text: string, complete = total > 0 && done >= total): StageProgress => ({ done, total, complete, text });
  return {
    plan: p(project.plan.logline ? 1 : 0, 1, project.plan.logline ? `《${project.title}》` : '未策划'),
    story: p(nodes.length ? 1 : 0, 1, nodes.length ? `${nodes.length} 个节点 · ${nodes.filter((n) => n.kind === 'ending').length} 个结局` : '未生成'),
    review_story: p(project.reviews?.story ? 1 : 0, 1, project.reviews?.story ? '已确认' : '待确认'),
    storyboard: p(nodes.filter((n) => n.segments.length).length, nodes.length, `${nodes.filter((n) => n.segments.length).length}/${nodes.length} 个节点 · ${segs.length} 个片段`),
    assets: p(
      Math.min(designed.length, withImg.length),
      project.assets.length,
      `${designed.length}/${chars.length} 个角色已设计 · ${withImg.length}/${project.assets.length} 个元素有参考图`,
      project.assets.length > 0 && designed.length === chars.length && withImg.length === project.assets.length,
    ),
    keyframes: p(kfDone, kfs.length, kfs.length ? `${nodesWithKf}/${nodes.length} 个节点 · ${kfDone}/${kfs.length} 张画格` : '未生成', nodes.length > 0 && nodesWithKf === nodes.length && kfDone === kfs.length),
    review_keyframes: p(project.reviews?.keyframes ? 1 : 0, 1, project.reviews?.keyframes ? '已确认' : '待确认'),
    scripts: p(scripts, segs.length, `${scripts}/${segs.length} 个片段`),
    videos: p(videos, segs.length, `${videos}/${segs.length} 个片段已有视频${running ? ` · ${running} 个生成中` : ''}`),
  };
}

/** 按剧情顺序（BFS）列出节点，未接线的节点排在最后 */
export function storyOrder(project: Project): Project['nodes'] {
  const order: Project['nodes'] = [];
  const seen = new Set<string>();
  const q = [project.startNodeId ?? project.nodes[0]?.id].filter(Boolean) as string[];
  while (q.length) {
    const id = q.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const n = project.nodes.find((x) => x.id === id);
    if (!n) continue;
    order.push(n);
    n.choices.forEach((c) => c.targetId && q.push(c.targetId));
  }
  project.nodes.forEach((n) => !seen.has(n.id) && order.push(n));
  return order;
}
