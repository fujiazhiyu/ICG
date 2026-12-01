// 素材配置与请求输入解析
import type { Keyframe, Material, Project, Segment, StoryNode, TaskType, TokenizedMaterial } from './types';
import { uid } from './graph';
import { characterRefs } from './imagePrompts';
import { imageBudget } from './models';

/**
 * 按官方「素材配置策略」+ 分层参考原则自动挑选素材（重要的素材在前）：
 * 渲染首帧（仅"渲染首帧"方式）→ 每个角色的正脸大头照 + 服装（人台）→ 站位分镜板 → 场景空镜（有反打镜头时加反打空镜）→ 关键道具。
 * 侧脸与平面图不送入视频模型（多视图易引起双胞胎；平面图会被当成画面内容）。
 * 图片总数不超过 maxImages（按视频模型上限：Seedance 9 / MAGI-2 10 / 万相 3.0 10 / 万相 2.7 参考合计 5；承接上一片段时留 1 张给尾帧），
 * 超出时按优先级舍弃：道具 → 第 3、4 个角色的服装 → 反打空镜 → 场景主空镜（站位板里已有实景）→ 前两个角色的服装。
 */
export function autoMaterials(
  project: Project,
  characterIds: string[],
  sceneId: string | null,
  extra: { keyframe?: { nodeId: string; keyframe: Keyframe } | null; propIds?: string[]; reverse?: boolean; maxImages?: number } = {},
): Material[] {
  type Cand = { m: Omit<Material, 'id'>; pri: number; order: number };
  const cands: Cand[] = [];
  const push = (m: Omit<Material, 'id'>, pri: number, order: number) => cands.push({ m: { ...m, auto: true }, pri, order });
  const kf = extra.keyframe;
  if (kf?.keyframe.image) {
    const board = kf.keyframe.mode === 'board';
    const n = kf.keyframe.panels?.length ?? 0;
    push(
      {
        kind: 'image',
        source: { type: 'keyframe', nodeId: kf.nodeId, keyframeId: kf.keyframe.id },
        purpose: board ? 'storyboard' : 'first_frame',
        label: board ? `站位分镜板（${n > 1 ? `${n} 格，按顺序对应镜头1–${Math.min(n, 4)}` : '单格'}，白模人偶只表示站位与动作）` : `关键帧：${kf.keyframe.caption || kf.keyframe.prompt.slice(0, 40)}`,
      },
      board ? 2 : 0,
      board ? 20 : 0,
    );
  }
  const chars = characterIds.map((id) => project.assets.find((a) => a.id === id)).filter(Boolean).slice(0, 4) as Project['assets'];
  chars.forEach((c, i) => {
    const r = characterRefs(c);
    const base = 10 + i * 2;
    if (r.face) push({ kind: 'image', source: { type: 'asset', assetId: c.id, imageId: r.face.id }, purpose: 'face', label: `${c.name}（正脸大头照）：${c.features}` }, 1 + i * 0.01, base);
    if (r.outfit)
      push(
        { kind: 'image', source: { type: 'asset', assetId: c.id, imageId: r.outfit.id }, purpose: r.outfitIsLegacy ? 'full' : 'outfit', label: r.outfitIsLegacy ? `${c.name}（全身照）：${c.features}` : `${c.name}（服装·无头人台，只参考服装）：${c.outfit || c.features}` },
        i < 2 ? 3 + i * 0.01 : 6 + i * 0.01,
        base + 1,
      );
    if (!r.face && !r.outfit && r.any) push({ kind: 'image', source: { type: 'asset', assetId: c.id, imageId: r.any.id }, purpose: 'character', label: `${c.name}（形象）：${c.features}` }, 1 + i * 0.01, base);
  });
  const scene = sceneId ? project.assets.find((a) => a.id === sceneId) : null;
  if (scene) {
    const main = scene.images.find((i) => i.role === 'scene') ?? scene.images.find((i) => i.role !== 'plan' && i.role !== 'scene_reverse');
    const rev = scene.images.find((i) => i.role === 'scene_reverse');
    if (main) push({ kind: 'image', source: { type: 'asset', assetId: scene.id, imageId: main.id }, purpose: 'scene', label: `${scene.name}（主视角空镜）：${scene.features}` }, 4, 30);
    if (rev && extra.reverse) push({ kind: 'image', source: { type: 'asset', assetId: scene.id, imageId: rev.id }, purpose: 'scene', label: `${scene.name}（反打视角空镜）` }, 5, 31);
  }
  (extra.propIds ?? []).slice(0, 2).forEach((pid, i) => {
    const prop = project.assets.find((a) => a.id === pid && a.kind === 'prop');
    const img = prop?.images[0];
    if (prop && img) push({ kind: 'image', source: { type: 'asset', assetId: prop.id, imageId: img.id }, purpose: 'prop', label: `${prop.name}：${prop.features}` }, 7 + i * 0.01, 40 + i);
  });
  const max = extra.maxImages ?? 9;
  return cands
    .sort((a, b) => a.pri - b.pri)
    .slice(0, max)
    .sort((a, b) => a.order - b.order)
    .map(({ m }) => ({ id: uid('mat'), ...m }) as Material);
}

/** 片段的关键帧画格（kind=segment：站位分镜板或渲染首帧） */
export function segmentKeyframe(node: StoryNode, segmentId: string): Keyframe | null {
  return node.keyframes?.find((k) => k.kind === 'segment' && k.segmentId === segmentId) ?? null;
}

/** 片段出场角色：分镜给出的角色，缺省取节点角色 */
export function segmentCharacterIds(node: StoryNode, seg: Segment): string[] {
  return seg.characterIds?.length ? seg.characterIds : node.characterIds;
}

/**
 * 素材同步：刷新平台自动带入的素材（关键帧 / 元素库图片），保留用户手动添加的素材。
 * 渲染首帧只在独立生成时带入（承接时首帧由上一片段尾帧提供）；站位板在承接时也带入（它表达的是构图与站位）。
 */
export function syncAutoMaterials(project: Project, node: StoryNode, seg: Segment): Material[] {
  const manual = seg.materials.filter((m) => !m.auto);
  const kf = segmentKeyframe(node, seg.id);
  const useKf = kf && (kf.mode === 'board' || seg.continuity === 'none');
  const manualImages = manual.filter((m) => m.kind === 'image').length;
  const manualVideos = manual.filter((m) => m.kind === 'video').length;
  const model = seg.params.model ?? project.settings.defaultModel;
  const fresh = autoMaterials(project, segmentCharacterIds(node, seg), node.sceneId, {
    keyframe: useKf ? { nodeId: node.id, keyframe: kf } : null,
    propIds: kf?.propIds,
    reverse: seg.shots.some((s) => s.reverse),
    maxImages: Math.max(0, imageBudget(model, manualVideos) - (seg.continuity !== 'none' ? 1 : 0) - manualImages),
  });
  // 去重：用户手动添加的同一张图不重复带入
  const key = (m: Material) => JSON.stringify(m.source);
  const manualKeys = new Set(manual.map(key));
  return [...fresh.filter((m) => !manualKeys.has(key(m))), ...manual];
}

/** 素材签名：素材编号或来源变化时脚本需要重写 */
export function materialsSignature(materials: Material[]): string {
  return materials.map((m) => `${m.kind}:${m.purpose}:${JSON.stringify(m.source)}`).join('|');
}

export type InputRole = 'reference_image' | 'first_frame' | 'last_frame' | 'reference_video' | 'reference_audio';

export interface GenInput {
  kind: 'image' | 'video' | 'audio';
  role: InputRole;
  /** /files/... 本地文件 | http(s) URL | gen:<id>:video | gen:<id>:lastFrame */
  ref: string;
  token: string;
  label: string;
}

export function resolveInputs(
  project: Project | null,
  materials: TokenizedMaterial[],
  taskType: TaskType,
  prevTakeId: string | null,
): { inputs: GenInput[]; missing: string[] } {
  const inputs: GenInput[] = [];
  const missing: string[] = [];
  const frameMode = taskType === 'first_frame' || taskType === 'first_last_frame';
  let firstUsed = false;
  for (const m of materials) {
    let ref = '';
    const src = m.source;
    if (src.type === 'asset') {
      const a = project?.assets.find((x) => x.id === src.assetId);
      ref = a?.images.find((i) => i.id === src.imageId)?.url ?? '';
    } else if (src.type === 'upload') ref = src.url;
    else if (src.type === 'url') ref = src.url;
    else if (src.type === 'generation') ref = `gen:${src.generationId}:${src.what}`;
    else if (src.type === 'prevLastFrame') ref = prevTakeId ? `gen:${prevTakeId}:lastFrame` : '';
    else if (src.type === 'keyframe') {
      const n = project?.nodes.find((x) => x.id === src.nodeId);
      ref = n?.keyframes?.find((k) => k.id === src.keyframeId)?.image?.url ?? '';
    }
    if (!ref) {
      missing.push(`${m.token}（${m.label || m.purpose}）`);
      continue;
    }
    let role: InputRole;
    if (m.kind === 'video') role = 'reference_video';
    else if (m.kind === 'audio') role = 'reference_audio';
    else if (frameMode) {
      if (m.purpose === 'last_frame') role = 'last_frame';
      else if (!firstUsed) {
        role = 'first_frame';
        firstUsed = true;
      } else continue; // 首帧模式只接受首/尾帧
    } else role = 'reference_image';
    inputs.push({ kind: m.kind, role, ref, token: m.token, label: m.label });
  }
  return { inputs, missing };
}
