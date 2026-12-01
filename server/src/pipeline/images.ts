// 元素参考图与关键帧画格的生成（流水线与界面上的“重新生成”按钮共用），结果直接写入服务端项目
import type { AssetImage, AssetImageRole } from '../../../shared/types';
import { uid } from '../../../shared/graph';
import { imageMaxRefs } from '../../../shared/images';
import { assetImageJob, keyframeImageJob } from '../../../shared/imagePrompts';
import { patchKeyframe } from '../../../shared/apply';
import { settings } from '../config';
import { getProject, updateProject } from '../db';
import { generateImage } from '../image/seedream';

export async function generateAssetImage(projectId: string, assetId: string, role: AssetImageRole, instruction?: string): Promise<AssetImage> {
  const project = getProject(projectId);
  const asset = project?.assets.find((a) => a.id === assetId);
  if (!project || !asset) throw new Error('元素不存在');
  const job = assetImageJob(project, asset, role, instruction);
  const r = await generateImage({ prompt: job.prompt, refs: job.refs, size: job.size, caption: job.caption });
  const img: AssetImage = { id: uid('img'), url: r.url, role, source: 'generated', prompt: r.prompt, model: r.model, createdAt: Date.now() };
  updateProject(projectId, (d) => {
    const a = d.assets.find((x) => x.id === assetId);
    if (!a) return false;
    // 同一用途只保留最新的一张生成图（用户上传的图片保留）
    a.images = a.images.filter((i) => !(i.role === role && i.source === 'generated'));
    a.images.push(img);
    const order: Record<string, number> = { face: 0, profile: 1, outfit: 2, full: 3, scene: 4, scene_reverse: 5, plan: 6, ref: 7 };
    a.images.sort((x, y) => (order[x.role] ?? 9) - (order[y.role] ?? 9));
  });
  return img;
}

export async function generateKeyframeImage(projectId: string, nodeId: string, keyframeId: string, instruction?: string): Promise<void> {
  const project = getProject(projectId);
  const node = project?.nodes.find((n) => n.id === nodeId);
  const kf = node?.keyframes?.find((k) => k.id === keyframeId);
  if (!project || !node || !kf) throw new Error('关键帧不存在');
  updateProject(projectId, (d) => patchKeyframe(d, nodeId, keyframeId, { status: 'generating', error: null }));
  try {
    const job = keyframeImageJob(project, node, kf, instruction, imageMaxRefs(settings().imageModelId));
    const r = await generateImage({ prompt: job.prompt, refs: job.refs, size: job.size, caption: job.caption });
    updateProject(projectId, (d) =>
      patchKeyframe(d, nodeId, keyframeId, { status: 'done', error: null, image: { url: r.url, model: r.model, prompt: r.prompt, createdAt: Date.now() }, ...(job.grid ? { grid: job.grid } : {}) }),
    );
  } catch (e) {
    updateProject(projectId, (d) => patchKeyframe(d, nodeId, keyframeId, { status: 'failed', error: (e as Error).message }));
    throw e;
  }
}
