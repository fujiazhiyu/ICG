// 创作 Harness 的视觉阶段：元素设计（剧本确定后按剧本约束设计外观/音色/场景/道具）与关键帧画格规划
import type { Asset, Keyframe, Project, StoryNode } from '../../../shared/types';
import { uid } from '../../../shared/graph';
import { boardGrid } from '../../../shared/images';
import { boardPanels, propsMentioned, refStrategyOf } from '../../../shared/imagePrompts';
import { llmJson } from '../llm';
import { INTERACTIVE_DESIGN_RULES, LAYERED_REFERENCE_RULES, SEEDREAM_RULES, VISUAL_CONSISTENCY_RULES } from './knowledge';
import { AssetDesignSchema, KeyframePlanSchema } from './schemas';
import type { Emit } from './stages';

const j = (o: unknown) => JSON.stringify(o, null, 1);
const progress = (emit: Emit) => ({ chars, phase }: { chars: number; phase: string }) => emit({ type: 'progress', chars, phase });
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

function storyDigest(project: Project) {
  const name = (id: string | null) => project.assets.find((a) => a.id === id)?.name ?? '';
  return project.nodes.map((n) => ({
    节点: n.title,
    梗概: clip(n.synopsis, 150),
    场景: name(n.sceneId),
    人物: n.characterIds.map(name),
    片段: n.segments.map((s) => ({
      标题: s.title,
      内容: clip(s.beat, 100),
      开场状态: s.startState ? clip(s.startState, 80) : undefined,
      镜头: s.shots.map((sh) => clip([sh.shotSize, sh.blocking, sh.action].filter(Boolean).join('，'), 100)),
    })),
  }));
}

export interface AssetDesignResult {
  /** 按名称匹配到的已有元素的更新 */
  updates: { id: string; features: string; appearance?: string; outfit?: string; build?: string; layout?: string; voice?: string; description?: string }[];
  /** 新增元素（道具，以及剧本中出现但元素库缺失的场景） */
  added: Asset[];
  llm: string;
}

/** 元素设计：按剧本与分镜约束，给出角色外观与音色、场景与道具设定 */
export async function runAssetDesign(project: Project, emit: Emit): Promise<AssetDesignResult> {
  emit({ type: 'status', message: '美术设计 Agent：按剧本约束设计角色外观与音色、场景与关键道具…' });
  const system = `你是互动影游的美术与选角设计师。剧本与分镜已经确定，请根据剧情需要（人物身份、出场场景、动作戏份、时代背景）设计元素库：角色的稳定外观与音色、场景的空间与光线、在多个镜头中反复出现的关键道具。这些设定会被拆成分层参考图（正脸、侧脸、人台服装、空镜、平面图、道具），并在之后的每一张站位板、画格与每一段视频中保持一致。\n\n${LAYERED_REFERENCE_RULES}\n\n${VISUAL_CONSISTENCY_RULES}\n\n${INTERACTIVE_DESIGN_RULES}\n\n要求：characters 必须覆盖人物表中的全部人物（名字原样照抄）；scenes 覆盖场景表中的全部场景（名字原样照抄）；props 只列真正关键、会被反复看到的道具。只输出符合 JSON Schema 的 JSON。`;
  const ctx = {
    作品: project.title,
    梗概: project.plan.logline,
    世界观: project.plan.world,
    基调: project.plan.tone,
    视觉风格: project.plan.visualStyle,
    人物表: project.assets.filter((a) => a.kind === 'character').map((a) => `${a.name}：${a.description}${a.features ? `；现有特征：${a.features}` : ''}`),
    场景表: project.assets.filter((a) => a.kind === 'scene').map((a) => `${a.name}：${a.description}${a.layout ? `；布局：${a.layout}` : ''}`),
    已有道具: project.assets.filter((a) => a.kind === 'prop').map((a) => `${a.name}：${a.features}`),
    剧本与分镜: storyDigest(project),
  };
  const r = await llmJson({ name: 'asset_design', system, user: `${j(ctx)}\n\n请输出元素设计。`, schema: AssetDesignSchema, effort: 'medium', onProgress: progress(emit) });
  const d = r.data;
  const updates: AssetDesignResult['updates'] = [];
  const added: Asset[] = [];
  const find = (name: string, kind: Asset['kind']) => project.assets.find((a) => a.kind === kind && a.name === name.trim());
  for (const c of d.characters) {
    const a = find(c.name, 'character');
    if (a) updates.push({ id: a.id, features: c.features, appearance: c.appearance, outfit: c.outfit, build: c.build, voice: c.voice });
  }
  for (const sc of d.scenes) {
    const a = find(sc.name, 'scene');
    if (a) updates.push({ id: a.id, features: sc.features, description: sc.description, layout: sc.layout });
    else if (sc.name.trim()) added.push({ id: uid('asset'), kind: 'scene', name: sc.name.trim(), features: sc.features, description: sc.description, layout: sc.layout, voice: '', images: [] });
  }
  for (const p of d.props) {
    const a = find(p.name, 'prop');
    if (a) updates.push({ id: a.id, features: p.features, description: p.description });
    else if (p.name.trim()) added.push({ id: uid('asset'), kind: 'prop', name: p.name.trim(), features: p.features, description: p.description, voice: '', images: [] });
  }
  return { updates, added, llm: r.model };
}

/** 片段的站位分镜板（由分镜直接生成：一格一个镜头） */
export function boardKeyframe(project: Project, node: StoryNode, seg: StoryNode['segments'][number]): Keyframe {
  const panels = boardPanels(seg.shots);
  const text = [seg.beat, seg.startState, ...seg.shots.flatMap((s) => [s.action, s.blocking ?? '', s.location])].join(' ');
  const line = seg.shots.flatMap((s) => s.dialogue)[0];
  return {
    id: uid('kf'),
    kind: 'segment',
    mode: 'board',
    segmentId: seg.id,
    caption: line ? `${seg.title}｜${line.speaker}：${line.text}` : seg.title,
    prompt: seg.beat,
    panels,
    grid: boardGrid(panels.length),
    characterIds: seg.characterIds?.length ? seg.characterIds : node.characterIds,
    sceneId: node.sceneId,
    propIds: propsMentioned(project, text),
    image: null,
    status: 'pending',
  };
}

/** 补齐必需画格：每个片段一个站位板（或渲染首帧）；有 ≥2 个选项的节点一个抉择画格；结局节点一个结局画格 */
export function ensureRequiredPanels(project: Project, node: StoryNode, panels: Keyframe[]): Keyframe[] {
  const layered = refStrategyOf(project) === 'layered';
  const out = layered ? panels.filter((k) => k.kind !== 'segment') : [...panels];
  for (const seg of node.segments) {
    if (layered) {
      out.push(boardKeyframe(project, node, seg));
      continue;
    }
    if (out.some((k) => k.kind === 'segment' && k.segmentId === seg.id)) continue;
    const sh = seg.shots[0];
    out.push({
      id: uid('kf'),
      kind: 'segment',
      segmentId: seg.id,
      caption: seg.title,
      mode: 'render',
      prompt: [sh?.shotSize, sh?.angle, sh?.blocking, sh?.action || seg.beat, sh?.location].filter(Boolean).join('，') || node.synopsis,
      characterIds: seg.characterIds?.length ? seg.characterIds : node.characterIds,
      sceneId: node.sceneId,
      propIds: [],
      image: null,
      status: 'pending',
    });
  }
  const needChoice = node.kind !== 'ending' && node.choices.length >= 2;
  if (needChoice && !out.some((k) => k.kind === 'choice')) {
    const last = node.segments[node.segments.length - 1];
    const sh = last?.shots[last.shots.length - 1];
    out.push({
      id: uid('kf'),
      kind: 'choice',
      mode: 'render',
      segmentId: null,
      caption: `抉择：${node.choices.map((c) => c.label).join(' / ')}`,
      prompt: [sh?.shotSize, sh?.action || node.synopsis, sh?.location].filter(Boolean).join('，'),
      characterIds: node.characterIds,
      sceneId: node.sceneId,
      propIds: [],
      image: null,
      status: 'pending',
    });
  }
  if (node.kind === 'ending' && !out.some((k) => k.kind === 'ending')) {
    out.push({
      id: uid('kf'),
      kind: 'ending',
      mode: 'render',
      segmentId: null,
      caption: node.title,
      prompt: node.synopsis,
      characterIds: node.characterIds,
      sceneId: node.sceneId,
      propIds: [],
      image: null,
      status: 'pending',
    });
  }
  // 排序：按片段顺序，抉择/结局画格放最后
  const segIdx = (k: Keyframe) => (k.segmentId ? node.segments.findIndex((s) => s.id === k.segmentId) : -1);
  const rank = (k: Keyframe, i: number) => (k.kind === 'choice' || k.kind === 'ending' ? 1e6 + i : k.kind === 'segment' ? segIdx(k) * 1000 : ((k as Keyframe & { _seg?: number })._seg ?? 0) * 1000 + 500 + i);
  return out.map((k, i) => ({ k, r: rank(k, i) })).sort((a, b) => a.r - b.r).map(({ k }) => {
    delete (k as Keyframe & { _seg?: number })._seg;
    return k;
  });
}

/** 关键帧规划：把节点的分镜转成漫画式画格（首帧 / 抉择 / 结局 / 辅助画格） */
export async function runKeyframePlan(project: Project, nodeId: string, emit: Emit, instruction?: string): Promise<{ keyframes: Keyframe[]; llm: string }> {
  const node = project.nodes.find((n) => n.id === nodeId);
  if (!node) throw new Error('节点不存在');
  const layered = refStrategyOf(project) === 'layered';
  const needRender = node.kind === 'ending' || node.choices.length >= 2;
  // 站位板直接由分镜生成；没有抉择/结局的节点不需要调用 LLM
  if (layered && !needRender && !instruction) return { keyframes: ensureRequiredPanels(project, node, []), llm: 'rules' };
  emit({ type: 'status', message: `分镜画师 Agent：为「${node.title}」规划${layered ? '抉择/结局效果画格' : '关键帧画格'}…` });
  const byName = (name: string, kind: Asset['kind']) => project.assets.find((a) => a.kind === kind && a.name === name.trim())?.id;
  const name = (id: string | null) => project.assets.find((a) => a.id === id)?.name ?? '';
  const segRule = layered
    ? '1. 每个片段的站位分镜板已由分镜自动生成（白模人偶 + 实景，一格一个镜头），你不要输出 kind=segment 的画格。'
    : '1. 每个片段必须有且只有 1 个 kind=segment 的画格，画的是该片段第一个镜头的开场画面（它也会作为该片段视频的首帧参考），构图、景别与机位要和第一个镜头一致。';
  const system = `你是互动影游的分镜画师。请把一个剧情节点的分镜转成"漫画式关键帧画格"（效果画格：真实的人物形象），用于在生成视频之前预览剧情走向与演出。\n\n画格规则：\n${segRule}\n2. 节点有 2 个及以上选项时，必须有 1 个 kind=choice 的画格：主角面对抉择的悬停瞬间（通常是最后一个镜头），caption 写出抉择的问题或心声。\n3. 结局节点必须有 1 个 kind=ending 的画格：结局的定格画面。\n4. 可以再加 0–${layered ? 1 : 2} 个 kind=beat 的辅助画格，画出推动剧情的关键瞬间（像漫画一样让人一眼看懂发生了什么）。\n5. prompt 是给生图模型的画面描述：用人物名字指代人物，写清动作姿态与表情、人物站位（与分镜的 blocking 一致）、环境与道具、景别机位、光影；不写画风（平台统一挂载），不写参考图编号。\n6. 只使用给定的人物名、场景名与道具名。\n\n${SEEDREAM_RULES}\n\n${VISUAL_CONSISTENCY_RULES}\n\n只输出符合 JSON Schema 的 JSON。`;
  const ctx = {
    作品风格: project.plan.visualStyle,
    节点: { 标题: node.title, 类型: node.kind, 梗概: node.synopsis, 结局类型: node.endingType ?? '' },
    场景: name(node.sceneId),
    选项: node.choices.map((c) => c.label),
    片段: node.segments.map((s, i) => ({
      序号: i + 1,
      标题: s.title,
      内容: s.beat,
      出场人物: (s.characterIds?.length ? s.characterIds : node.characterIds).map(name),
      镜头: s.shots.map((sh, k) => `镜头${k + 1}：${[sh.camera, sh.shotSize, sh.angle].filter(Boolean).join('/')}；${sh.blocking ? `站位：${sh.blocking}；` : ''}${sh.action}${sh.location ? `；${sh.location}` : ''}${sh.dialogue.length ? `；台词：${sh.dialogue.map((d) => `${d.speaker}：${d.text}`).join(' / ')}` : ''}`),
    })),
    人物: project.assets.filter((a) => a.kind === 'character').map((a) => `${a.name}：${a.features || a.description}`),
    场景表: project.assets.filter((a) => a.kind === 'scene').map((a) => a.name),
    道具表: project.assets.filter((a) => a.kind === 'prop').map((a) => `${a.name}：${a.features}`),
    已有画格: instruction && node.keyframes?.length ? node.keyframes.map((k) => ({ 类型: k.kind, 文字: k.caption, 画面: k.prompt })) : undefined,
  };
  const user = `${j(ctx)}\n\n${instruction ? `【创作者修改要求】${instruction}\n\n` : ''}请输出该节点的关键帧画格。`;
  const r = await llmJson({ name: 'keyframe_plan', system, user, schema: KeyframePlanSchema, effort: 'low', onProgress: progress(emit) });
  const usedSeg = new Set<string>();
  const panels: Keyframe[] = [];
  for (const p of r.data.panels) {
    const seg = node.segments[p.segment - 1];
    let kind = p.kind;
    if (layered && kind === 'segment') continue;
    if (kind === 'segment' && (!seg || usedSeg.has(seg.id))) kind = 'beat';
    if (kind === 'segment' && seg) usedSeg.add(seg.id);
    if (kind === 'choice' && node.choices.length < 2) kind = 'beat';
    if (kind === 'ending' && node.kind !== 'ending') kind = 'beat';
    const chars = [...new Set(p.characters.map((c) => byName(c, 'character')).filter(Boolean) as string[])];
    const kf: Keyframe & { _seg?: number } = {
      id: uid('kf'),
      kind,
      mode: 'render',
      segmentId: kind === 'segment' && seg ? seg.id : null,
      caption: p.caption,
      prompt: p.prompt,
      characterIds: chars,
      sceneId: (p.scene && byName(p.scene, 'scene')) || node.sceneId,
      propIds: [...new Set(p.props.map((x) => byName(x, 'prop')).filter(Boolean) as string[])],
      image: null,
      status: 'pending',
      _seg: Math.max(0, p.segment - 1),
    };
    panels.push(kf);
  }
  return { keyframes: ensureRequiredPanels(project, node, panels), llm: r.model };
}
