// 素材配置与请求输入解析
import type { Material, Project, TaskType, TokenizedMaterial } from './types';
import { uid } from './graph';

/**
 * 按官方「素材配置策略」自动挑选素材：角色图（≤2 人时大头照+全身照，否则每人 1 张）+ 场景图 1 张，
 * 不建议用满素材上限。
 */
export function autoMaterials(project: Project, characterIds: string[], sceneId: string | null): Material[] {
  const out: Material[] = [];
  const chars = characterIds.map((id) => project.assets.find((a) => a.id === id)).filter(Boolean).slice(0, 4);
  const perChar = chars.length <= 2 ? 2 : 1;
  for (const c of chars) {
    if (!c) continue;
    const face = c.images.find((i) => i.role === 'face');
    const full = c.images.find((i) => i.role === 'full');
    const any = c.images[0];
    const picks: { img: typeof any; purpose: Material['purpose']; suffix: string }[] = [];
    if (perChar === 2) {
      if (face) picks.push({ img: face, purpose: 'face', suffix: '大头照' });
      if (full) picks.push({ img: full, purpose: 'full', suffix: '全身照' });
    } else if (face || full) {
      picks.push({ img: (face || full)!, purpose: face ? 'face' : 'full', suffix: face ? '大头照' : '全身照' });
    }
    if (!picks.length && any) picks.push({ img: any, purpose: 'character', suffix: '形象' });
    for (const p of picks) {
      out.push({
        id: uid('mat'),
        kind: 'image',
        source: { type: 'asset', assetId: c.id, imageId: p.img.id },
        purpose: p.purpose,
        label: `${c.name}（${p.suffix}）：${c.features}`,
      });
    }
  }
  const scene = sceneId ? project.assets.find((a) => a.id === sceneId) : null;
  const sImg = scene?.images[0];
  if (scene && sImg) {
    out.push({ id: uid('mat'), kind: 'image', source: { type: 'asset', assetId: scene.id, imageId: sImg.id }, purpose: 'scene', label: `${scene.name}：${scene.features}` });
  }
  return out;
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
