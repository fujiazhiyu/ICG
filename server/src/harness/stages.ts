// 创作 Harness：策划 → 剧情树 → 分镜 → 视频创作脚本（核心改写引擎）
import type {
  Asset,
  Choice,
  ProjectPlan,
  Project,
  Scale,
  Segment,
  StoryNode,
  TokenizedMaterial,
  Variable,
  VideoModelKey,
  VideoScript,
} from '../../../shared/types';
import { autoLayout, newChoice, newNode, newSegment, newShot, uid } from '../../../shared/graph';
import { autoMaterials, materialsSignature, segmentCharacterIds } from '../../../shared/inputs';
import {
  DEFAULT_PACKS,
  PACK_TEXT,
  PURPOSE_LABEL,
  TASK_LABEL,
  buildRuleScript,
  deriveTaskType,
  effectiveMaterials,
  tokenizeMaterials,
} from '../../../shared/compiler';
import { clampDuration, getModel } from '../../../shared/models';
import { previousSegment } from '../../../shared/graph';
import { llmAvailable, llmJson, type Effort } from '../llm';
import { BLOCKING_RULES, INTERACTIVE_DESIGN_RULES, MAGI_ADAPTATION, SEEDANCE_RULES, WAN_ADAPTATION } from './knowledge';
import { GraphSchema, PlanSchema, ReviseNodeSchema, ScriptSchema, StoryboardSchema } from './schemas';

export type Emit = (ev: { type: 'status' | 'progress'; message?: string; chars?: number; phase?: string }) => void;

const SCALE_SPEC: Record<Scale, string> = {
  mini: '精简版：5–7 个节点，2 个结局，1–2 个关键抉择点',
  standard: '标准版：9–13 个节点，3 个结局（含 1 个隐藏结局），3–4 个关键抉择点',
  epic: '史诗版：15–20 个节点，4–5 个结局（含隐藏结局），5–6 个关键抉择点，使用数值变量驱动条件分支',
};

function progress(emit: Emit) {
  return ({ chars, phase }: { chars: number; phase: string }) => emit({ type: 'progress', chars, phase });
}

const j = (o: unknown) => JSON.stringify(o, null, 1);

// ============ 1. 策划 ============
export interface PlanInput {
  idea: string;
  scale: Scale;
  visualStyle?: string;
  genre?: string;
  ratio?: string;
}

export async function runPlan(input: PlanInput, emit: Emit) {
  emit({ type: 'status', message: '策划 Agent：理解创意，确定基调、视觉风格、梗概与主要人物…' });
  const system = `你是资深互动影游（互动视频游戏）总策划，擅长把一句话创意发展为可拍摄、可分支的互动叙事策划案。本阶段只确定基调、风格、梗概、世界观与主要人物的身份性格；人物外观、场景与道具会在剧本确定后按剧本约束再设计。\n\n${INTERACTIVE_DESIGN_RULES}\n\n只输出符合 JSON Schema 的 JSON。`;
  const user = `【创意】${input.idea}\n【规模】${SCALE_SPEC[input.scale]}\n【视觉风格偏好】${input.visualStyle || '由你根据题材推荐，并写成显式的风格锚定词'}\n【类型偏好】${input.genre || '不限'}\n【画幅】${input.ratio || '16:9'}\n\n请输出策划案：作品名、梗概、类型、主题、世界观、基调、视觉风格锚定词、主要人物（身份、性格与动机）。`;
  const r = await llmJson({ name: 'plan', system, user, schema: PlanSchema, effort: 'medium', onProgress: progress(emit) });
  const d = r.data;
  const assets: Asset[] = d.characters.map((c) => ({ id: uid('asset'), kind: 'character' as const, name: c.name.trim(), features: '', description: `${c.role}｜${c.description}`, voice: '', images: [] }));
  const plan: ProjectPlan = {
    logline: d.logline,
    genre: d.genre,
    theme: d.theme,
    world: d.world,
    tone: d.tone,
    visualStyle: d.visualStyle,
    scale: input.scale,
    idea: input.idea,
  };
  return { title: d.title, plan, assets, llm: r.model };
}

// ============ 2. 剧情树 / 剧本 ============
function treeDigest(project: Project) {
  const keyOf = new Map(project.nodes.map((n, i) => [n.id, `n${i + 1}`]));
  const varName = (id: string) => project.variables.find((v) => v.id === id)?.name ?? '?';
  return project.nodes.map((n) => ({
    key: keyOf.get(n.id),
    标题: n.title,
    类型: n.kind,
    梗概: n.synopsis,
    结局: n.endingType ?? '',
    选项: n.choices.map((c) => ({
      文案: c.label,
      目标: c.targetId ? keyOf.get(c.targetId) : '',
      条件: c.conditions.map((x) => `${varName(x.varId)}${x.op}${x.value}`).join(c.condMode === 'all' ? ' 且 ' : ' 或 '),
      数值: c.effects.map((x) => `${varName(x.varId)}${x.op === 'add' ? (x.value >= 0 ? '+' : '') : '='}${x.value}`).join('，'),
    })),
  }));
}

export async function runGraph(project: Project, emit: Emit, instruction?: string) {
  emit({ type: 'status', message: '编剧 Agent：搭建剧情树（节点 / 分支 / 条件 / 结局 / 数值变量 / 场景）…' });
  const system = `你是互动影游编剧，负责把策划案落成一棵可玩的剧情树（剧本）。\n\n${INTERACTIVE_DESIGN_RULES}\n\n输出要求：\n- 恰好 1 个 kind=start 的开场节点；结局节点 kind=ending 且 choices 为空数组，endingType 取 good/normal/bad/hidden；非结局节点 endingType=none。\n- choices.target 必须是已存在的节点 key；条件与数值变化只能引用你在 variables 中定义的变量名；无条件时 conditions 为空数组。\n- 节点的 scene 必须是 scenes 中的场景名；人物优先使用人物表中的名字，确需新人物时写入 extraCharacters。\n只输出符合 JSON Schema 的 JSON。`;
  const cast = project.assets.filter((a) => a.kind === 'character');
  const ctx = {
    作品: project.title,
    梗概: project.plan.logline,
    主题: project.plan.theme,
    世界观: project.plan.world,
    基调: project.plan.tone,
    规模: SCALE_SPEC[project.plan.scale],
    人物表: cast.map((a) => `${a.name}：${a.description}`),
    已有场景: project.assets.filter((a) => a.kind === 'scene').map((a) => `${a.name}：${a.description}${a.layout ? `；布局：${a.layout}` : ''}`),
    当前剧情树: instruction && project.nodes.length ? treeDigest(project) : undefined,
  };
  const user = `${j(ctx)}\n\n${instruction ? `【创作者修改要求】${instruction}\n${project.nodes.length ? '请在当前剧情树基础上按要求修改，未提及的部分尽量保持不变。\n' : ''}\n` : ''}请输出完整剧情树。`;
  const r = await llmJson({ name: 'story_graph', system, user, schema: GraphSchema, effort: 'medium', onProgress: progress(emit) });
  const d = r.data;

  const variables: Variable[] = d.variables.map((v) => ({
    id: project.variables.find((x) => x.name === v.name.trim())?.id ?? uid('var'),
    name: v.name.trim(),
    type: v.type,
    initial: v.type === 'flag' ? (v.initial ? 1 : 0) : v.initial,
    min: v.type === 'flag' ? 0 : v.min,
    max: v.type === 'flag' ? 1 : v.max,
    description: v.description,
  }));
  // 场景与新增人物：复用同名元素，缺少的新建（只有文字设定，外观在元素素材阶段设计）
  const newAssets: Asset[] = [];
  const findAsset = (name: string, kind: Asset['kind']) =>
    project.assets.find((a) => a.kind === kind && a.name === name.trim()) ?? newAssets.find((a) => a.kind === kind && a.name === name.trim());
  for (const sc of d.scenes) {
    if (!sc.name.trim() || findAsset(sc.name, 'scene')) continue;
    newAssets.push({ id: uid('asset'), kind: 'scene', name: sc.name.trim(), features: '', description: sc.description, layout: sc.layout, voice: '', images: [] });
  }
  for (const c of d.extraCharacters) {
    if (!c.name.trim() || findAsset(c.name, 'character')) continue;
    newAssets.push({ id: uid('asset'), kind: 'character', name: c.name.trim(), features: '', description: `${c.role}｜${c.description}`, voice: '', images: [] });
  }
  for (const n of d.nodes) {
    if (n.scene.trim() && !findAsset(n.scene, 'scene')) newAssets.push({ id: uid('asset'), kind: 'scene', name: n.scene.trim(), features: '', description: '', voice: '', images: [] });
    for (const c of n.characters) if (c.trim() && !findAsset(c, 'character')) newAssets.push({ id: uid('asset'), kind: 'character', name: c.trim(), features: '', description: '', voice: '', images: [] });
  }

  const keyToId = new Map<string, string>();
  d.nodes.forEach((n) => keyToId.set(n.key, uid('node')));
  const varByName = (name: string) => variables.find((v) => v.name === name.trim());
  const nodes: StoryNode[] = d.nodes.map((n) => {
    const choices: Choice[] = n.kind === 'ending' ? [] : n.choices.map((c) =>
      newChoice({
        label: c.label,
        targetId: keyToId.get(c.target) ?? null,
        conditions: c.conditions.flatMap((x) => { const v = varByName(x.variable); return v ? [{ varId: v.id, op: x.op, value: x.value }] : []; }),
        condMode: c.condMode,
        lockMode: c.lockMode,
        effects: c.effects.flatMap((x) => { const v = varByName(x.variable); return v ? [{ varId: v.id, op: x.op, value: x.value }] : []; }),
      }),
    );
    return newNode({
      id: keyToId.get(n.key)!,
      title: n.title,
      kind: n.kind,
      synopsis: n.synopsis,
      sceneId: n.scene ? findAsset(n.scene, 'scene')?.id ?? null : null,
      characterIds: [...new Set(n.characters.map((c) => findAsset(c, 'character')?.id).filter(Boolean) as string[])],
      endingType: n.kind === 'ending' ? (n.endingType === 'none' ? 'normal' : n.endingType) : undefined,
      choices,
    });
  });
  const start = nodes.find((n) => n.kind === 'start') ?? nodes[0];
  const laid = autoLayout({ ...project, nodes, startNodeId: start?.id ?? null });
  return { nodes: laid.nodes, startNodeId: start?.id ?? null, variables, assets: newAssets, llm: r.model };
}

// ============ 3. 分镜 ============
export async function runStoryboard(project: Project, nodeId: string, emit: Emit, instruction?: string) {
  const node = project.nodes.find((n) => n.id === nodeId);
  if (!node) throw new Error('节点不存在');
  const model = getModel(project.settings.defaultModel);
  const [dMin, dMax] = model.durationRange;
  const charNames = node.characterIds.map((id) => project.assets.find((a) => a.id === id)?.name).filter(Boolean) as string[];
  const scene = project.assets.find((a) => a.id === node.sceneId);

  if (!llmAvailable()) {
    emit({ type: 'status', message: '未配置 LLM：使用规则引擎生成单片段草稿' });
    const seg = newSegment({ title: node.title, beat: node.synopsis, durationSec: project.settings.defaultDuration });
    seg.materials = autoMaterials(project, node.characterIds, node.sceneId);
    return { segments: [seg], llm: 'rules' };
  }

  emit({ type: 'status', message: `分镜 Agent：拆解「${node.title}」的片段与镜头…` });
  const outgoing = node.choices.map((c) => c.label);
  // 连戏：进入本节点前（上游节点最后一个镜头）的人物站位
  const incoming = project.nodes
    .filter((n) => n.choices.some((c) => c.targetId === node.id))
    .slice(0, 2)
    .flatMap((n) => {
      const last = n.segments[n.segments.length - 1];
      const sh = last?.shots[last.shots.length - 1];
      return last ? [`「${n.title}」结尾：${[sh?.blocking, sh?.action].filter(Boolean).join('；') || last.beat}`] : [];
    });
  const system = `你是互动影游分镜导演，负责把一个剧情节点拆成若干"片段"，每个片段对应 AI 视频模型的一次生成（${model.label}：单次 ${dMin}–${dMax} 秒）。每个片段包含 2–4 个镜头。你同时负责调度：每个人物在每个镜头里站在哪、朝哪、怎么移动。\n\n${SEEDANCE_RULES}\n\n${BLOCKING_RULES}\n\n${INTERACTIVE_DESIGN_RULES}\n\n分镜要求：\n- 片段数量 1–3 个；文戏尽量连续，武戏/场景转折拆分片段；片段边界尽量落在转场切镜处（便于拼接）。\n- 每个片段都会先画一张"站位分镜板"（实景空镜 + 白模人偶，一格一个镜头），作为视频模型的构图与站位参考：每个镜头的景别、机位与 blocking 必须具体到可以直接画出来。只有当同一个连续镜头因时长上限被拆成两段（中间没有切镜）时，后一片段的 continuesPrevious 才填 true。\n- 每个镜头只写一种运镜；动作低缓连续、肢体细化、情绪外化；台词短句、语言统一。\n- 若节点有选项，最后一个片段的最后一个镜头停在抉择瞬间。\n- 角色名只能用给定的名字。\n只输出符合 JSON Schema 的 JSON。`;
  const ctx = {
    作品风格: project.plan.visualStyle,
    基调: project.plan.tone,
    节点: { 标题: node.title, 类型: node.kind, 梗概: node.synopsis, 结局类型: node.endingType ?? '' },
    场景: scene ? `${scene.name}：${[scene.features, scene.description].filter(Boolean).join('；')}${scene.layout ? `；空间布局：${scene.layout}` : ''}` : '未指定',
    前情: incoming.length ? incoming : undefined,
    出场角色: charNames.map((n) => {
      const a = project.assets.find((x) => x.name === n)!;
      return `${n}：外观「${a.features}」；音色「${a.voice}」`;
    }),
    出口选项: outgoing,
    已有片段: node.segments.length ? node.segments.map((s) => ({ 标题: s.title, 描述: s.beat })) : undefined,
  };
  const user = `${j(ctx)}\n\n${instruction ? `【创作者修改要求】${instruction}\n\n` : ''}请输出该节点的分镜片段。`;
  const r = await llmJson({ name: 'storyboard', system, user, schema: StoryboardSchema, effort: 'medium', onProgress: progress(emit) });
  const segments: Segment[] = r.data.segments.map((s, i) => {
    const charIds = [...new Set(s.characters.map((n) => project.assets.find((a) => a.kind === 'character' && a.name === n.trim())?.id).filter(Boolean) as string[])];
    const seg = newSegment({
      title: s.title,
      beat: s.beat,
      durationSec: clampDuration(project.settings.defaultModel, s.durationSec),
      shots: s.shots.map((sh) => newShot({ ...sh, reverse: sh.reverse || undefined, dialogue: sh.dialogue.filter((d) => d.text.trim()) })),
      characterIds: charIds,
      startState: s.startState,
      // 每个片段都有自己的关键帧作首帧参考，可以并行生成；只有同一连续镜头被拆开时才承接上一片段的尾帧
      continuity: i > 0 && s.continuesPrevious ? 'reference' : 'none',
    });
    seg.materials = autoMaterials(project, charIds.length ? charIds : node.characterIds, node.sceneId, { reverse: seg.shots.some((x) => x.reverse) });
    return seg;
  });
  return { segments, llm: r.model };
}

// ============ 4. 视频创作脚本（核心：朴素描述 → 标准化脚本） ============
export interface ScriptRequest {
  model: VideoModelKey;
  durationSec: number;
  visualStyle: string;
  beat: string;
  shots?: Segment['shots'];
  materials: TokenizedMaterial[];
  taskType: VideoScript['taskType'];
  characters: { name: string; features: string; voice: string }[];
  scene?: { name: string; features: string; description: string; layout?: string } | null;
  /** 开场状态（连戏表） */
  startState?: string;
  context?: Record<string, unknown>;
  answers?: { question: string; answer: string }[];
  instruction?: string;
  previous?: VideoScript | null;
  effort?: Effort;
  /** 素材签名（写入脚本，素材变化后需要重写） */
  materialsSig?: string;
}

function scriptSystem(model: VideoModelKey) {
  const spec = getModel(model);
  return `你是 ${spec.label} 多模态 AI 导演与提示词优化专家。你的任务：把用户/编剧给出的朴素描述（可能只是堆砌形容词），按官方规范重写为"标准化视频创作脚本"（结构化 JSON），平台渲染器会据此拼装最终提示词。\n\n${SEEDANCE_RULES}\n${spec.provider === 'magi' ? `\n${MAGI_ADAPTATION}\n` : spec.provider === 'wan' ? `\n${WAN_ADAPTATION}\n` : ''}\n工作流：\n1. 保持平台给定的 taskType（由素材与承接方式决定）。\n2. 判定路径 A/B：编辑/延长一律 A；全模态参考与文生视频按时间、空间两个维度判断，若已提供 ≥2 个分镜镜头则用 B。\n3. 素材映射：只使用素材清单中的编号（@图片N/@视频N/@音频N）；角色素材（大头照/服装/全身照）写入 subjectDefs（主体定义，同一角色的脸和服装写在一句里），其他素材写入 materialNotes（用途声明）；用途为"首帧"的素材必须写"首帧为@图片N"；用途为"分镜站位图"的素材按规范写用途声明，并让每个镜头的站位与对应格一致；有"开场状态"时，镜头1 必须从这个状态开始。\n4. 八大要素自检，缺失项按默认策略补全并写入 report.filled；原始输入的问题写入 report.issues；应用的原则名写入 report.principles。\n5. 路径 B：setting 一句话定调；shots 每个镜头按"运镜→动作表情→位置空间→音频"组织，一镜一运镜；台词用{}，音效用<>，音乐用（）。\n6. 路径 A：body 写成一段式主体句；setting 可为空、shots 为空数组。\n7. style 只写美术调性/光影色调/风格锚定词，约束包通过 packs 开关控制，不要把约束包原文写进 style 或 shots。\n8. 全文（不含约束包）控制在 ${spec.promptSoftLimit} 字以内，精简冗余。\n9. 只有出现关键歧义时才填写 questions（并给 2–4 个可选项），同时仍输出基于最合理假设的完整脚本。\n10. 合规：不得出现知名影视/动漫/游戏作品名、角色名、招式名、品牌或真实人名，也不要用可能让模型联想到它们的称呼（例如把"火影"改成"火光映出的影子"）；暴力与血腥用暗示、留白和情绪外化表现。\n只输出符合 JSON Schema 的 JSON。`;
}

function scriptUser(req: ScriptRequest) {
  const spec = getModel(req.model);
  const mats = req.materials.map((m) => `@${m.token}：用途=${PURPOSE_LABEL[m.purpose] || m.purpose}${m.label ? `；内容=${m.label}` : ''}`);
  const parts: string[] = [];
  parts.push(`【目标模型】${spec.label}（时长 ${req.durationSec === -1 ? '模型自选' : req.durationSec + ' 秒'}）`);
  parts.push(`【任务类型】${req.taskType}（${TASK_LABEL[req.taskType]}）`);
  parts.push(`【作品视觉风格】${req.visualStyle || '未指定'}`);
  if (req.context) parts.push(`【剧情上下文】\n${j(req.context)}`);
  if (req.scene) parts.push(`【场景】${req.scene.name}：${req.scene.features}；${req.scene.description}${req.scene.layout ? `；空间布局：${req.scene.layout}` : ''}`);
  if (req.startState) parts.push(`【开场状态（连戏）】${req.startState}`);
  if (req.characters.length) parts.push(`【出场角色】\n${req.characters.map((c) => `- ${c.name}：外观「${c.features}」；音色「${c.voice}」`).join('\n')}`);
  parts.push(`【素材清单】${mats.length ? '\n' + mats.join('\n') : '无（文生视频）'}`);
  parts.push(`【朴素描述】${req.beat || '（无）'}`);
  if (req.shots?.length) {
    parts.push(
      `【分镜草稿】\n${req.shots
        .map((s, i) => `镜头${i + 1}：运镜=${s.camera}；景别=${s.shotSize}；视角=${s.angle}${s.reverse ? '（反打）' : ''}；站位=${s.blocking ?? ''}；动作=${s.action}；位置=${s.location}；台词=${s.dialogue.map((d) => `${d.speaker}${d.tone ? `（${d.tone}）` : ''}：${d.text}`).join(' / ')}；音效=${s.sfx}；音乐=${s.music}`)
        .join('\n')}`,
    );
  }
  if (req.previous) parts.push(`【上一版脚本】\n${j({ ...req.previous, report: undefined, questions: undefined })}`);
  if (req.answers?.length) parts.push(`【创作者对歧义的确认】\n${req.answers.map((a) => `- ${a.question} → ${a.answer}`).join('\n')}`);
  if (req.instruction) parts.push(`【创作者修改要求】${req.instruction}`);
  parts.push('请输出标准化视频创作脚本。');
  return parts.join('\n\n');
}

export async function runScript(req: ScriptRequest, emit: Emit): Promise<{ script: VideoScript; llm: string }> {
  if (!llmAvailable()) {
    emit({ type: 'status', message: '未配置 LLM：使用规则引擎改写（结构化拼装 + 约束包）' });
    const script = buildRuleScript({
      beat: req.beat,
      shots: req.shots,
      materials: req.materials,
      characters: req.characters,
      sceneName: req.scene?.name,
      visualStyle: req.visualStyle,
      taskType: req.taskType,
    });
    script.updatedAt = Date.now();
    script.materialsSig = req.materialsSig;
    return { script, llm: 'rules' };
  }
  emit({ type: 'status', message: '提示词导演 Agent：任务分类 → 复杂度判定 → 素材映射 → 八要素审查 → 结构化重写…' });
  const r = await llmJson({ name: 'video_script', system: scriptSystem(req.model), user: scriptUser(req), schema: ScriptSchema, effort: req.effort ?? 'medium', onProgress: progress(emit) });
  const d = r.data;
  const script: VideoScript = {
    ...d,
    taskType: req.taskType, // 以平台判定为准
    packs: { ...DEFAULT_PACKS, ...d.packs, antiTwin: d.packs.antiTwin || req.characters.length >= 2 },
    quality: d.quality || PACK_TEXT.quality,
    questions: d.questions.map((q) => ({ id: uid('q'), question: q.question, options: q.options })),
    promptOverride: null,
    engine: 'llm',
    updatedAt: Date.now(),
    materialsSig: req.materialsSig,
  };
  return { script, llm: r.model };
}

/** 从项目中组装片段的脚本请求 */
export function scriptRequestForSegment(project: Project, nodeId: string, segmentId: string, extra: Partial<ScriptRequest> = {}): ScriptRequest {
  const node = project.nodes.find((n) => n.id === nodeId);
  const seg = node?.segments.find((s) => s.id === segmentId);
  if (!node || !seg) throw new Error('片段不存在');
  const model = (seg.params.model ?? project.settings.defaultModel) as VideoModelKey;
  const prev = previousSegment(project, nodeId, segmentId);
  const hasPrev = !!prev;
  const eff = effectiveMaterials(seg.materials, seg.continuity, hasPrev);
  const materials = tokenizeMaterials(eff);
  const charIds = new Set<string>(segmentCharacterIds(node, seg));
  for (const m of seg.materials) if (m.source.type === 'asset') {
    const a = project.assets.find((x) => x.id === (m.source as { assetId: string }).assetId);
    if (a?.kind === 'character') charIds.add(a.id);
  }
  const speakers = new Set(seg.shots.flatMap((s) => s.dialogue.map((d) => d.speaker)));
  const characters = project.assets
    .filter((a) => a.kind === 'character' && (charIds.has(a.id) || speakers.has(a.name)))
    .map((a) => ({ name: a.name, features: a.features, voice: a.voice }));
  const scene = project.assets.find((a) => a.id === node.sceneId);
  return {
    model,
    durationSec: seg.params.duration ?? seg.durationSec,
    visualStyle: project.plan.visualStyle,
    beat: seg.beat,
    shots: seg.shots,
    materials,
    taskType: deriveTaskType(seg.materials, seg.continuity, hasPrev),
    characters,
    scene: scene ? { name: scene.name, features: scene.features, description: scene.description, layout: scene.layout } : null,
    startState: seg.startState,
    context: {
      作品: project.title,
      节点: node.title,
      节点梗概: node.synopsis,
      片段: seg.title,
      上一片段: prev ? `${prev.node.title} / ${prev.segment.title}：${prev.segment.beat}` : '无',
      承接方式: !hasPrev || seg.continuity === 'none' ? (materials.some((m) => m.purpose === 'storyboard') ? '独立生成：分层参考（正脸 + 服装 + 空镜 + 站位分镜板）' : materials.some((m) => m.source.type === 'keyframe') ? '独立生成：本片段关键帧作为首帧参考' : '独立生成') : seg.continuity === 'first_frame' ? '上一片段尾帧作为首帧（严格）' : '上一片段尾帧作为参考首帧',
    },
    previous: seg.script,
    materialsSig: materialsSignature(eff),
    ...extra,
  };
}

// ============ 5. 节点 AI 改写 ============
export async function runReviseNode(project: Project, nodeId: string, instruction: string, emit: Emit) {
  const node = project.nodes.find((n) => n.id === nodeId);
  if (!node) throw new Error('节点不存在');
  emit({ type: 'status', message: `编剧 Agent：按要求改写「${node.title}」…` });
  const keys = project.nodes.map((n, i) => ({ key: `n${i + 1}`, id: n.id, title: n.title }));
  const keyOf = (id: string | null) => keys.find((k) => k.id === id)?.key ?? '';
  const system = `你是互动影游编剧。根据创作者要求改写指定节点的标题、梗概与出口选项（选项目标只能是已有节点的 key）。\n\n${INTERACTIVE_DESIGN_RULES}\n只输出符合 JSON Schema 的 JSON。`;
  const user = `${j({
    作品: project.title,
    梗概: project.plan.logline,
    全部节点: keys.map((k) => `${k.key}：${k.title}`),
    当前节点: { key: keyOf(node.id), 标题: node.title, 梗概: node.synopsis, 选项: node.choices.map((c) => ({ 文案: c.label, 目标: keyOf(c.targetId) })) },
  })}\n\n【修改要求】${instruction}`;
  const r = await llmJson({ name: 'revise_node', system, user, schema: ReviseNodeSchema, effort: 'low', onProgress: progress(emit) });
  const choices: Choice[] = node.kind === 'ending' ? [] : r.data.choices.map((c, i) => {
    const old = node.choices[i];
    const target = keys.find((k) => k.key === c.target)?.id ?? null;
    return old ? { ...old, label: c.label, targetId: target } : newChoice({ label: c.label, targetId: target });
  });
  return { title: r.data.title, synopsis: r.data.synopsis, choices, llm: r.model };
}
