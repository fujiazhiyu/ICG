// 生图任务组装：分层参考图（角色正脸/侧脸/服装、场景主视角/反打/平面图、道具）、站位分镜板与效果画格。
// 写法依据 Seedream 官方提示词指南：自然语言写清"主体+行为+环境"，写明用途；多参考图时逐一说明"图N"的作用。
// 分层原则（"绿幕"思路）：每张参考图只承载一个元素的一种属性——脸只在大头照里出现，服装穿在无头人台上，场景是没有人的空镜，
// 构图与站位由白模人偶的站位板表达。这样视频/生图模型能独立参考每个元素，而不是把几张参考图融合成一张。
import type { Asset, AssetImage, AssetImageRole, Keyframe, Project, Shot, StoryNode } from './types';
import { boardGrid, boardSize, imageSize } from './images';

export interface ImageJob {
  prompt: string;
  refs: string[];
  /** 与 refs 一一对应的说明（展示用） */
  refLabels: string[];
  size: string;
  caption: string;
  /** 站位板的宫格 */
  grid?: [number, number];
}

export const ROLE_LABEL: Record<AssetImageRole, string> = {
  face: '正脸',
  profile: '侧脸',
  outfit: '服装',
  full: '全身照',
  scene: '主视角空镜',
  scene_reverse: '反打空镜',
  plan: '平面图',
  ref: '参考图',
};

export const ROLE_HINT: Record<AssetImageRole, string> = {
  face: '只有头部的正脸大头照，表情平静；视频模型的面部参考',
  profile: '同一人的 90° 侧脸；用于生成侧脸镜头的画格（默认不送入视频模型，避免多视图引起双胞胎）',
  outfit: '整套服装穿在无头人台上（正面 + 背面），不出现人脸；视频模型的服装参考',
  full: '旧版全身照（含人脸）；没有服装图时作为妆造参考',
  scene: '没有人物的主视角空镜',
  scene_reverse: '同一空间反方向的空镜；分镜中有反打镜头时生成',
  plan: '正上方俯视的平面布局；只用于生成站位板',
  ref: '单个物体，纯色背景',
};

const NO_TEXT = '画面中不要出现任何文字、字幕或水印';

function styleOf(project: Project) {
  return project.plan.visualStyle?.trim() || '电影写实风格，自然光影';
}

const end = (s: string) => (s && !/[。！？]$/.test(s) ? `${s}。` : s);
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** 场景是否被反打镜头用到（需要反打空镜） */
export function sceneNeedsReverse(project: Project, sceneId: string): boolean {
  return project.nodes.some((n) => n.sceneId === sceneId && n.segments.some((s) => s.shots.some((sh) => sh.reverse)));
}

/** 元素需要的参考图（按生成顺序：侧脸参考正脸，反打与平面图参考主视角空镜） */
export function assetImageRoles(asset: Asset, project?: Project): AssetImageRole[] {
  if (asset.kind === 'character') return ['face', 'outfit', 'profile'];
  if (asset.kind === 'scene') return project && sceneNeedsReverse(project, asset.id) ? ['scene', 'scene_reverse', 'plan'] : ['scene', 'plan'];
  return ['ref'];
}

/** 缺失的参考图（道具有任意一张图即可；用户上传的同用途图片也算） */
export function missingImageRoles(asset: Asset, project?: Project): AssetImageRole[] {
  if (asset.kind === 'prop') return asset.images.length ? [] : ['ref'];
  return assetImageRoles(asset, project).filter((r) => !asset.images.some((i) => i.role === r));
}

/** 角色的分层参考图（服装缺失时退回旧版全身照） */
export function characterRefs(asset: Asset): { face?: AssetImage; profile?: AssetImage; outfit?: AssetImage; outfitIsLegacy: boolean; any?: AssetImage } {
  const pick = (r: AssetImageRole) => asset.images.find((i) => i.role === r);
  const outfit = pick('outfit');
  const full = pick('full');
  return { face: pick('face'), profile: pick('profile'), outfit: outfit ?? full, outfitIsLegacy: !outfit && !!full, any: asset.images[0] };
}

function looksOf(asset: Asset) {
  return asset.appearance?.trim() || [asset.features, asset.description].filter(Boolean).join('；');
}

/** 元素参考图 */
export function assetImageJob(project: Project, asset: Asset, role: AssetImageRole, instruction?: string): ImageJob {
  const style = styleOf(project);
  const extra = instruction?.trim() ? `修改要求：${instruction.trim()}。` : '';
  const img = (r: AssetImageRole) => asset.images.find((i) => i.role === r);
  if (asset.kind === 'character') {
    if (role === 'profile') {
      const face = img('face');
      return {
        prompt: `角色面部设定图：${face ? '参考图1中人物的面部特征、发型与发色，生成同一人' : `${asset.name}，${looksOf(asset)}。`}的 90 度正侧面大头照，只拍头部与少许脖颈，面朝画面右侧，表情平静。纯浅灰色背景，柔和均匀的影棚光。风格：${style}。${extra}画面中只有一个人，${NO_TEXT}。`,
        refs: face ? [face.url] : [],
        refLabels: face ? [`${asset.name}（正脸）`] : [],
        size: imageSize('1:1'),
        caption: `${asset.name} · 侧脸`,
      };
    }
    if (role === 'outfit' || role === 'full') {
      const outfit = asset.outfit?.trim() || [asset.features, asset.description].filter(Boolean).join('；');
      const build = asset.build?.trim() ? `按「${asset.build.trim()}」的体型制作的` : '';
      return {
        prompt: `服装设定图：${asset.name}的整套服装——${end(outfit)}服装穿在${build}隐形无头人台上，左边是正面、右边是背面，两个视角并排；鞋子与随身配饰摆在服装下方。画面中不出现人的头部、面部、头发与皮肤。纯浅灰色背景，柔和均匀的影棚光，清楚展示款式、颜色、面料与细节。风格：${style}。${extra}${NO_TEXT}。`,
        refs: [],
        refLabels: [],
        size: imageSize('4:3'),
        caption: `${asset.name} · 服装`,
      };
    }
    // face
    return {
      prompt: `角色面部设定图：${asset.name}的正面大头照，只拍头部与少许脖颈，面部占画面大部分。${end(looksOf(asset))}正面平视，表情平静自然；除设定中写明的头饰外，不戴遮挡面部与发型的帽子、眼镜或口罩。纯浅灰色背景，柔和均匀的影棚光。风格：${style}。原创虚构人物，五官有清晰的个人辨识度，不像任何真实明星或已有影视、动漫、游戏角色。${extra}画面中只有一个人，${NO_TEXT}。`,
      refs: [],
      refLabels: [],
      size: imageSize('1:1'),
      caption: `${asset.name} · 正脸`,
    };
  }
  if (asset.kind === 'scene') {
    const looks = [asset.features, asset.description].filter(Boolean).join('；');
    const layout = asset.layout?.trim() ? `空间布局：${end(asset.layout.trim())}` : '';
    const main = img('scene') ?? asset.images[0];
    if ((role === 'scene_reverse' || role === 'plan') && main) {
      if (role === 'plan') {
        return {
          prompt: `场景俯视平面布局图：参考图1的空间（${asset.name}），从正上方垂直俯视，呈现完整的空间平面：墙体与入口位置、主要陈设与家具的相对位置、通道与空地。${layout}写实的俯视效果图，像拆掉屋顶的建筑模型顶视图，材质与配色和图1一致。画面中没有任何人物，不标注任何文字、编号或尺寸。风格：${style}。${extra}${NO_TEXT}。`,
          refs: [main.url],
          refLabels: [`${asset.name}（主视角空镜）`],
          size: imageSize('1:1'),
          caption: `${asset.name} · 平面图`,
        };
      }
      return {
        prompt: `场景概念设定图（反打视角空镜）：参考图1的同一空间（${asset.name}），机位转到相反方向，拍摄图1中看不到的另一面（例如入口一侧）。建筑结构、材质、陈设风格、光线与色调与图1保持一致。${layout}画面中没有任何人物。风格：${style}。${extra}${NO_TEXT}。`,
        refs: [main.url],
        refLabels: [`${asset.name}（主视角空镜）`],
        size: imageSize(project.settings.ratio),
        caption: `${asset.name} · 反打空镜`,
      };
    }
    return {
      prompt: `场景概念设定图（主视角空镜）：${asset.name}。${end(looks)}${layout}从入口方向看向空间深处的广角全景，完整展示空间结构与标志性陈设。画面中没有任何人物。风格：${style}。${extra}${NO_TEXT}。`,
      refs: [],
      refLabels: [],
      size: imageSize(project.settings.ratio),
      caption: `${asset.name} · 主视角空镜`,
    };
  }
  return {
    prompt: `道具设定图：${asset.name}。${end(looksOf(asset))}单个物体居中完整呈现，纯浅灰色背景，柔和影棚光。风格：${style}。${extra}${NO_TEXT}。`,
    refs: [],
    refLabels: [],
    size: imageSize('1:1'),
    caption: `${asset.name} · 道具`,
  };
}

// ============================ 站位分镜板 ============================

/** 由镜头生成站位板的单格描述：景别机位 + 站位调度 + 动作 */
export function shotPanelText(shot: Shot): string {
  const lens = [shot.shotSize, shot.angle, shot.camera].filter(Boolean).join('，');
  const where = shot.blocking?.trim() || shot.location?.trim() || '';
  return clip([lens, where, shot.action].filter(Boolean).join('；'), 72);
}

/** 站位板的逐格描述（3 个镜头时补一格结束站位） */
export function boardPanels(shots: Shot[]): string[] {
  const panels = shots.slice(0, 4).map(shotPanelText);
  if (panels.length === 3) panels.push('本段结束时人物的站位与姿态定格');
  return panels.length ? panels : ['开场画面的人物站位'];
}

/**
 * 站位分镜板：场景空镜 + 平面图 + 道具做参考，人物一律画成无五官的白模人偶（只表达站位、朝向、姿态与动作），
 * 一格对应一个镜头。不使用人物参考图——构图与外观分开参考，视频模型才不会把参考图融合。
 */
export function boardImageJob(project: Project, node: StoryNode, kf: Keyframe, instruction?: string, maxRefs = 10): ImageJob {
  const seg = kf.segmentId ? node.segments.find((s) => s.id === kf.segmentId) : null;
  const shots = seg?.shots ?? [];
  const panels = kf.panels?.length ? kf.panels : boardPanels(shots);
  const grid = kf.grid ?? boardGrid(panels.length);
  const refs: string[] = [];
  const labels: string[] = [];
  const parts: string[] = [];
  const add = (url: string | undefined, label: string, what: string) => {
    if (!url || refs.length >= maxRefs) return;
    refs.push(url);
    labels.push(label);
    parts.push(`图${refs.length}为${what}`);
  };
  const scene = project.assets.find((a) => a.id === (kf.sceneId ?? node.sceneId));
  if (scene) {
    const main = scene.images.find((i) => i.role === 'scene') ?? scene.images.find((i) => i.role !== 'plan' && i.role !== 'scene_reverse');
    const rev = scene.images.find((i) => i.role === 'scene_reverse');
    const plan = scene.images.find((i) => i.role === 'plan');
    const anyReverse = shots.some((s) => s.reverse);
    const allReverse = shots.length > 0 && shots.every((s) => s.reverse);
    if (!(allReverse && rev)) add(main?.url, `${scene.name}（主视角空镜）`, `「${scene.name}」的主视角空镜`);
    if (anyReverse) add(rev?.url, `${scene.name}（反打空镜）`, `同一空间的反打视角空镜`);
    add(plan?.url, `${scene.name}（平面图）`, `该空间的俯视平面布局`);
  }
  for (const pid of kf.propIds.slice(0, 3)) {
    const prop = project.assets.find((a) => a.id === pid);
    add(prop?.images[0]?.url, `${prop?.name}（道具）`, `道具「${prop?.name}」`);
  }
  const names = kf.characterIds.map((id) => project.assets.find((a) => a.id === id)?.name).filter(Boolean) as string[];
  const reverseIdx = shots.map((s, i) => (s.reverse ? i + 1 : 0)).filter(Boolean);
  const refText = parts.length ? `参考图说明：${parts.join('；')}。场景的建筑结构、陈设、材质与光线严格按参考图，每格按镜头的景别与机位重新取景${reverseIdx.length ? `（第${reverseIdx.join('、')}格为反打视角）` : ''}；道具按参考图原样画出。` : '';
  const sceneText = !refs.length && scene ? `场景：${scene.name}，${clip([scene.features, scene.layout].filter(Boolean).join('；'), 60)}。` : '';
  const layoutText = grid[0] * grid[1] === 1 ? '单幅画面' : `${grid[0] * grid[1]}宫格（${grid[1]}行${grid[0]}列），格与格之间用细白线分隔，按从左到右、从上到下的顺序对应镜头1–${panels.length}`;
  const extra = instruction?.trim() ? `修改要求：${instruction.trim()}。` : '';
  const cells = panels.map((p, i) => `第${i + 1}格：${p.replace(/[。；;]+$/, '')}`).join('；');
  return {
    prompt: `电影分镜站位图，${layoutText}，每格都是${project.settings.ratio}的完整电影画面。${refText}${sceneText}人物${names.length ? `（${names.join('、')}）` : ''}一律画成统一的浅灰色白模人偶：人体比例正常、光滑无五官、没有头发和服装细节，只用来表现站位、朝向、姿态与动作。${cells}。${extra}光影与色调：${styleOf(project)}。不要画出人物的真实外貌，${NO_TEXT}，不要编号或标注。`,
    refs,
    refLabels: labels,
    size: boardSize(project.settings.ratio, grid),
    caption: kf.caption,
    grid,
  };
}

// ============================ 效果画格 ============================

/** 效果画格（抉择瞬间 / 结局 / 渲染首帧）：正脸（+侧脸）+ 服装 + 场景 + 道具，逐一说明每张图只参考什么 */
export function renderImageJob(project: Project, node: StoryNode, kf: Keyframe, instruction?: string, maxRefs = 10): ImageJob {
  const refs: string[] = [];
  const labels: string[] = [];
  const parts: string[] = [];
  const textDefs: string[] = [];
  const add = (url: string, label: string) => {
    if (refs.length >= maxRefs) return 0;
    refs.push(url);
    labels.push(label);
    return refs.length;
  };
  const chars = kf.characterIds.map((id) => project.assets.find((a) => a.id === id)).filter(Boolean).slice(0, 4) as Asset[];
  const few = chars.length <= 2;
  for (const c of chars) {
    const r = characterRefs(c);
    const bits: string[] = [];
    const f = r.face && add(r.face.url, `${c.name}（正脸）`);
    if (f) bits.push(`图${f}为${c.name}的正脸`);
    const pr = few && r.profile && add(r.profile.url, `${c.name}（侧脸）`);
    if (pr) bits.push(`图${pr}为${c.name}的侧脸`);
    const o = r.outfit && add(r.outfit.url, `${c.name}（${r.outfitIsLegacy ? '全身照' : '服装'}）`);
    if (o) bits.push(r.outfitIsLegacy ? `图${o}为${c.name}的全身妆造` : `图${o}为${c.name}的服装（只参考服装款式与颜色，人台不画出）`);
    if (!bits.length && r.any) {
      const a = add(r.any.url, `${c.name}（形象）`);
      if (a) bits.push(`图${a}为${c.name}的形象`);
    }
    if (bits.length) parts.push(bits.join('，'));
    else textDefs.push(`${c.name}：${[c.appearance, c.outfit].filter(Boolean).join('；') || c.features || c.description}`);
  }
  const scene = kf.sceneId ? project.assets.find((a) => a.id === kf.sceneId) : null;
  const sImg = scene?.images.find((i) => i.role === 'scene') ?? scene?.images.find((i) => i.role !== 'plan');
  const s = scene && sImg ? add(sImg.url, `${scene.name}（空镜）`) : 0;
  if (s) parts.push(`图${s}为「${scene!.name}」的场景空镜`);
  for (const pid of kf.propIds.slice(0, 2)) {
    const prop = project.assets.find((a) => a.id === pid);
    const n = prop?.images[0] ? add(prop.images[0].url, `${prop.name}（道具）`) : 0;
    if (n) parts.push(`图${n}为道具「${prop!.name}」`);
  }
  const refText = parts.length ? `参考图说明：${parts.join('；')}。人物的五官与发型严格按各自的脸部参考，服装严格按服装参考${s ? '，场景布局与陈设参考空镜' : ''}。` : '';
  const sceneText = scene && !s ? `场景：${scene.name}，${scene.features || scene.description}。` : '';
  const defs = textDefs.length ? `人物外观：${textDefs.join('；')}。` : '';
  const extra = instruction?.trim() ? `修改要求：${instruction.trim()}。` : '';
  const kindText = kf.kind === 'choice' ? '这是角色面临抉择的悬停瞬间，' : kf.kind === 'ending' ? '这是结局的定格画面，' : '';
  return {
    prompt: `电影分镜画格（单幅横幅画面）。${refText}画面：${kindText}${end(kf.prompt)}${sceneText}${defs}${extra}风格：${styleOf(project)}，电影画面质感，构图完整。同一人物在画面中只出现一次，${NO_TEXT}。`,
    refs,
    refLabels: labels,
    size: imageSize(project.settings.ratio),
    caption: kf.caption,
  };
}

/** 关键帧图片任务：站位板或效果画格 */
export function keyframeImageJob(project: Project, node: StoryNode, kf: Keyframe, instruction?: string, maxRefs = 10): ImageJob {
  return kf.mode === 'board' ? boardImageJob(project, node, kf, instruction, maxRefs) : renderImageJob(project, node, kf, instruction, maxRefs);
}

/** 视频参考方式（默认分层参考 + 站位板） */
export function refStrategyOf(project: Project): 'layered' | 'keyframe' {
  return project.settings.refStrategy ?? 'layered';
}

/** 片段文字里提到的关键道具 */
export function propsMentioned(project: Project, text: string): string[] {
  return project.assets.filter((a) => a.kind === 'prop' && a.name.trim() && text.includes(a.name.trim())).map((a) => a.id);
}
