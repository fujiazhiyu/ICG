// 把各阶段 Agent 的产出合并进项目（浏览器手动操作与服务端流水线共用，保证两边行为一致）
import type { Asset, Keyframe, Project, ProjectPlan, Segment, StoryNode, Variable } from './types';

export interface PlanResult {
  title: string;
  plan: ProjectPlan;
  assets: Asset[];
}

/** 策划：更新策划案与人物表（保留已有参考图的人物与全部场景/道具；同名人物沿用已有设定） */
export function applyPlan(d: Project, r: PlanResult) {
  d.title = r.title;
  d.plan = r.plan;
  const keepChars = d.assets.filter((a) => a.kind === 'character' && a.images.length > 0);
  const others = d.assets.filter((a) => a.kind !== 'character');
  const chars = r.assets.map((c) => {
    const old = d.assets.find((a) => a.kind === 'character' && a.name === c.name);
    return old ? { ...old, description: c.description } : c;
  });
  d.assets = [...chars, ...keepChars.filter((k) => !chars.some((c) => c.id === k.id || c.name === k.name)), ...others];
}

export interface GraphResult {
  nodes: StoryNode[];
  startNodeId: string | null;
  variables: Variable[];
  assets: Asset[];
}

/** 剧情树：替换节点与变量，补充新场景/人物；下游检查点失效 */
export function applyGraph(d: Project, r: GraphResult) {
  d.nodes = r.nodes;
  d.startNodeId = r.startNodeId;
  d.variables = r.variables;
  for (const a of r.assets) if (!d.assets.some((x) => x.kind === a.kind && x.name === a.name)) d.assets.push(a);
  d.reviews = {};
}

/** 分镜：替换节点片段；该节点的关键帧依赖分镜，一并清空 */
export function applyStoryboard(d: Project, nodeId: string, segments: Segment[]) {
  const n = d.nodes.find((x) => x.id === nodeId);
  if (!n) return;
  n.segments = segments;
  n.keyframes = [];
  if (d.reviews) d.reviews.keyframes = null;
}

export interface AssetDesignApply {
  updates: { id: string; features: string; appearance?: string; outfit?: string; build?: string; layout?: string; voice?: string; description?: string }[];
  added: Asset[];
}

/** 元素设计：更新外观/音色/场景设定，新增道具与缺失场景 */
export function applyAssetDesign(d: Project, r: AssetDesignApply) {
  for (const u of r.updates) {
    const a = d.assets.find((x) => x.id === u.id);
    if (!a) continue;
    a.features = u.features || a.features;
    if (u.appearance !== undefined) a.appearance = u.appearance;
    if (u.outfit !== undefined) a.outfit = u.outfit || a.outfit;
    if (u.build !== undefined) a.build = u.build || a.build;
    if (u.layout !== undefined) a.layout = u.layout || a.layout;
    if (u.voice !== undefined) a.voice = u.voice || a.voice;
    if (u.description !== undefined) a.description = u.description || a.description;
  }
  for (const a of r.added) if (!d.assets.some((x) => x.kind === a.kind && x.name === a.name)) d.assets.push(a);
}

/** 关键帧画格：替换节点画格；保留同一片段已有的图片（只在画面描述未变时） */
export function applyKeyframePlan(d: Project, nodeId: string, keyframes: Keyframe[]) {
  const n = d.nodes.find((x) => x.id === nodeId);
  if (!n) return;
  n.keyframes = keyframes;
  if (d.reviews) d.reviews.keyframes = null;
}

/** 更新单个关键帧（生图状态 / 图片 / 文字） */
export function patchKeyframe(d: Project, nodeId: string, kfId: string, patch: Partial<Keyframe>) {
  const k = d.nodes.find((x) => x.id === nodeId)?.keyframes?.find((x) => x.id === kfId);
  if (k) Object.assign(k, patch);
}
