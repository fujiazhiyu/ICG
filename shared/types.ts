// 共享数据模型：服务端与前端共用（纯 TS，无运行时依赖）
import type { LlmChannelKey, LlmProtocol } from './llm';

export type VideoModelKey = 'seedance-2.0-fast' | 'seedance-2.0-mini' | 'magi-2' | 'wan3.0-video' | 'wan3.0-video-prime' | 'wan2.7';
export type ProviderKey = 'seedance' | 'magi' | 'wan' | 'mock';
export type AspectRatio = '21:9' | '16:9' | '4:3' | '1:1' | '3:4' | '9:16';
export type RatioParam = AspectRatio | 'adaptive';

// ---------- 元素库（资产） ----------
export type AssetKind = 'character' | 'scene' | 'prop';
/**
 * 分层参考图（"绿幕"思路：每张图只承载一个元素的一种属性，避免模型把多张参考图融合）
 * 角色：face=正脸大头照（只有头部） profile=侧脸大头照 outfit=服装（无头人台，不出现人脸） full=全身照（旧版，含人脸）
 * 场景：scene=主视角空镜 scene_reverse=反打视角空镜 plan=俯视平面布局图（只用于生成站位板，不送入视频模型）
 * 道具/其他：ref
 */
export type AssetImageRole = 'face' | 'profile' | 'outfit' | 'full' | 'scene' | 'scene_reverse' | 'plan' | 'ref';

export interface AssetImage {
  id: string;
  url: string; // /files/... 本地可访问地址
  uploadId?: string;
  role: AssetImageRole;
  note?: string;
  /** 来源：用户上传 / AI 生图 / 视频截帧 */
  source?: 'upload' | 'generated' | 'frame';
  /** AI 生图时使用的提示词与模型 */
  prompt?: string;
  model?: string;
  createdAt?: number;
}

export interface Asset {
  id: string;
  kind: AssetKind;
  name: string;
  /** 2–3 个清晰、稳定的静态特征（服饰/发型/外观），用于 Seedance 主体定义 */
  features: string;
  description: string;
  /** 音色描述，如：低厚温润带细碎颗粒感的中年男声 */
  voice: string;
  images: AssetImage[];
  /** 角色：面部与发型设定（年龄感、脸型与五官辨识点、发型发色），用于正脸/侧脸大头照 */
  appearance?: string;
  /** 角色：服装设定（款式、颜色、材质、配饰、鞋），用于人台服装图 */
  outfit?: string;
  /** 角色：身高体型（服装人台按此体型，视频提示词中区分人物） */
  build?: string;
  /** 场景：空间布局（入口、主要陈设与相对方位、光源方向），用于平面图与站位板 */
  layout?: string;
}

// ---------- 数值与分支 ----------
export interface Variable {
  id: string;
  name: string;
  type: 'number' | 'flag';
  initial: number; // flag: 0/1
  min?: number;
  max?: number;
  description: string;
}

export type CondOp = '>=' | '<=' | '>' | '<' | '==' | '!=';
export interface Condition {
  varId: string;
  op: CondOp;
  value: number;
}
export interface Effect {
  varId: string;
  op: 'add' | 'set';
  value: number;
}

export interface Choice {
  id: string;
  label: string;
  targetId: string | null;
  conditions: Condition[];
  condMode: 'all' | 'any';
  /** 条件不满足时：lock=可见不可点  hide=隐藏 */
  lockMode: 'lock' | 'hide';
  effects: Effect[];
}

// ---------- 分镜 ----------
export interface DialogueLine {
  speaker: string; // 角色名
  text: string;
  tone?: string; // 语气/情绪
}

export interface Shot {
  id: string;
  /** 运镜（单镜头只允许一种）：推/拉/摇/移/环绕/跟随/升/降/变焦/固定 */
  camera: string;
  /** 景别：远景/全景/中景/近景/特写 */
  shotSize: string;
  /** 视角：平视/俯拍/仰拍/过肩/航拍/微距/第一人称… */
  angle: string;
  /** 主体动作与表情（肢体细化+程度量化，情绪外化） */
  action: string;
  /** 位置或空间变化 */
  location: string;
  /** 站位与调度：每个人物在画面中的位置（左/中/右 × 前/中/后景）、朝向、移动路线，以及与道具的接触 */
  blocking?: string;
  /** 反打视角（机位朝向场景主视角的反方向），站位板与视频会改用反打空镜做场景参考 */
  reverse?: boolean;
  dialogue: DialogueLine[];
  sfx: string; // 音效
  music: string; // 背景音乐
}

// ---------- 素材（多模态参考） ----------
export type MaterialKind = 'image' | 'video' | 'audio';
export type MaterialPurpose =
  | 'face' // 人脸特写
  | 'outfit' // 服装（人台，不含人脸）
  | 'full' // 全身/妆造
  | 'character'
  | 'scene'
  | 'prop'
  | 'style'
  | 'camera' // 运镜参考
  | 'motion' // 动作参考
  | 'effect' // 特效参考
  | 'voice' // 音色参考
  | 'music' // 背景音乐/节奏
  | 'first_frame'
  | 'last_frame'
  | 'edit_target' // 被编辑视频
  | 'extend_target' // 被延长视频
  | 'storyboard' // 分镜图
  | 'other';

export type MaterialSource =
  | { type: 'asset'; assetId: string; imageId: string }
  | { type: 'upload'; uploadId: string; url: string; mime: string; name: string; durationSec?: number }
  | { type: 'prevLastFrame' } // 承接上一片段尾帧
  | { type: 'generation'; generationId: string; what: 'video' | 'lastFrame' }
  | { type: 'keyframe'; nodeId: string; keyframeId: string } // 关键帧画格（重新生成后自动跟随）
  | { type: 'url'; url: string };

export interface Material {
  id: string;
  kind: MaterialKind;
  source: MaterialSource;
  purpose: MaterialPurpose;
  /** 对素材内容的说明，帮助改写 Agent 理解（如：穿红裙戴草帽的女人） */
  label: string;
  /** 由平台根据元素库与关键帧自动带入（素材同步时会被刷新；用户手动添加的素材不带此标记） */
  auto?: boolean;
}

/** 素材在请求中的编号（图片N/视频N/音频N），由 content 数组同类顺序决定 */
export interface TokenizedMaterial extends Material {
  token: string; // 图片1 / 视频2 / 音频1
}

// ---------- 标准化视频创作脚本（Harness 产物） ----------
export type TaskType = 't2v' | 'reference' | 'first_frame' | 'first_last_frame' | 'edit' | 'extend';

export interface ScriptShot {
  camera: string;
  shotSize: string;
  /** 完整分镜描述：运镜 → 主体动作与表情 → 位置/空间 → 音频 */
  text: string;
}

export interface ClarifyQuestion {
  id: string;
  question: string;
  options: string[];
}

export interface ScriptPacks {
  quality: boolean; // 画质包
  stability: boolean; // 稳定包
  noSubtitle: boolean; // 字幕兜底
  noWatermark: boolean; // 水印/Logo 兜底
  antiTwin: boolean; // 双胞胎兜底
  positional: string; // 强方位约束（多人正面动态）
}

export interface VideoScript {
  taskType: TaskType;
  /** A=简单视频一段式；B=复杂影视化三段论 */
  path: 'A' | 'B';
  setting: string;
  subjectDefs: string[];
  materialNotes: string[];
  body: string;
  shots: ScriptShot[];
  style: string;
  quality: string;
  packs: ScriptPacks;
  extraConstraints: string[];
  report: { filled: string[]; issues: string[]; principles: string[] };
  questions: ClarifyQuestion[];
  /** 用户手动改写后的最终提示词（非空时优先使用） */
  promptOverride?: string | null;
  /** 生成该脚本时使用的引擎 */
  engine?: 'llm' | 'rules';
  updatedAt?: number;
  /** 写脚本时的素材签名（素材编号变化后脚本需要重写） */
  materialsSig?: string;
}

export interface VideoParams {
  model: VideoModelKey;
  duration: number; // -1 = 模型智能选择（Seedance）
  ratio: RatioParam;
  resolution: string;
  generateAudio: boolean;
  watermark: boolean;
  seed?: number;
  enhancePrompt?: boolean; // MAGI-2 enhancePrompt / 万相 prompt_extend
}

export type Continuity = 'none' | 'first_frame' | 'reference';

export interface Segment {
  id: string;
  title: string;
  /** 朴素描述：本片段发生了什么（用户/编剧 Agent 输入） */
  beat: string;
  durationSec: number;
  shots: Shot[];
  materials: Material[];
  continuity: Continuity;
  script: VideoScript | null;
  params: Partial<VideoParams>;
  takeIds: string[];
  selectedTakeId: string | null;
  /** 本片段出场角色（分镜 Agent 给出；为空时取节点角色） */
  characterIds?: string[];
  /** 开场状态（连戏表）：每个人物的位置、朝向、姿态、手持道具与服装/妆容状态，承接上一片段的结束状态 */
  startState?: string;
  /** 视频失败后的自动诊断与修复记录 */
  repairs?: RepairRecord[];
  /** 自动队列无法继续处理、需要创作者介入的原因 */
  attention?: string | null;
}

// ---------- 失败诊断与自动修复 ----------
export type RepairActionType =
  | 'retry' // 原样重试（限流、服务繁忙等临时错误）
  | 'rewrite_script' // 按修改要求重写视频创作脚本
  | 'regenerate_keyframe' // 按修改要求重新生成该片段的关键帧
  | 'drop_continuity' // 取消承接上一片段（改为独立生成）
  | 'drop_media_refs' // 去掉参考视频/音频与非必要参考图
  | 'shorten' // 缩短时长
  | 'manual'; // 需要创作者介入

export interface RepairAction {
  type: RepairActionType;
  instruction: string;
}

export interface RepairRecord {
  at: number;
  takeId: string | null;
  /** 原始错误 */
  error: string;
  /** 错误分类（shared/errors.ts） */
  category: string;
  /** 面向创作者的中文诊断 */
  summary: string;
  actions: RepairAction[];
  by: 'llm' | 'rules';
}

// ---------- 关键帧（漫画式剧情预览） ----------
/** segment=片段首帧（同时作为该片段视频的首帧参考） choice=抉择瞬间 ending=结局定格 beat=辅助剧情画格 */
export type KeyframeKind = 'segment' | 'choice' | 'ending' | 'beat';

export interface Keyframe {
  id: string;
  kind: KeyframeKind;
  /**
   * board=站位分镜板（实景 + 道具，人物用无五官的白模人偶表示，一格对应一个镜头；送入视频模型做构图/站位参考）
   * render=效果画格（真实人物形象，用于抉择/结局展示；旧版片段首帧也是这种）
   */
  mode?: 'board' | 'render';
  /** 站位板：逐格描述（与片段镜头一一对应） */
  panels?: string[];
  /** 站位板：宫格列数与行数 */
  grid?: [number, number];
  /** kind=segment 时对应的片段 */
  segmentId: string | null;
  /** 画格旁白/对白（漫画文字，展示用） */
  caption: string;
  /** 画面描述（主体 + 动作 + 环境 + 景别构图 + 光影），平台会拼接参考图说明与风格 */
  prompt: string;
  characterIds: string[];
  sceneId: string | null;
  propIds: string[];
  image: { url: string; model: string; prompt: string; createdAt: number } | null;
  status: 'pending' | 'generating' | 'done' | 'failed';
  error?: string | null;
}

// ---------- 剧情树 ----------
export type NodeKind = 'start' | 'story' | 'ending';
export type EndingType = 'good' | 'normal' | 'bad' | 'hidden';

export interface StoryNode {
  id: string;
  title: string;
  kind: NodeKind;
  synopsis: string;
  sceneId: string | null;
  characterIds: string[];
  segments: Segment[];
  choices: Choice[];
  endingType?: EndingType;
  position: { x: number; y: number };
  /** 关键帧画格（漫画式剧情预览；抉择节点必含 choice 画格） */
  keyframes?: Keyframe[];
}

export type Scale = 'mini' | 'standard' | 'epic';

export interface ProjectPlan {
  logline: string;
  genre: string;
  theme: string;
  world: string;
  tone: string;
  /** 视觉风格锚定词，如：3D 国漫 CG 仙侠风格 / 电影写实 / 2D 日漫 */
  visualStyle: string;
  scale: Scale;
  idea: string;
}

export interface ProjectSettings {
  ratio: AspectRatio;
  defaultModel: VideoModelKey;
  resolution: string;
  defaultDuration: number;
  generateAudio: boolean;
  watermark: boolean;
  /**
   * 视频参考方式：layered=分层参考（正脸 + 服装 + 空镜 + 道具 + 站位分镜板，全模态参考生成，默认）
   * keyframe=渲染首帧（先画出完整的首帧画面，再以它为首帧参考生成）
   */
  refStrategy?: 'layered' | 'keyframe';
}

export interface Project {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  plan: ProjectPlan;
  settings: ProjectSettings;
  assets: Asset[];
  variables: Variable[];
  nodes: StoryNode[];
  startNodeId: string | null;
  cover?: string | null;
  /** 服务端修订号：每次保存 +1，用于浏览器与后台流水线之间的并发合并 */
  rev?: number;
  /** 检查点确认时间（剧情或关键帧重新生成后会清空） */
  reviews?: { story?: number | null; keyframes?: number | null };
}

// ---------- 创作流水线（服务端后台执行） ----------
export type StageKey = 'plan' | 'story' | 'review_story' | 'storyboard' | 'assets' | 'keyframes' | 'review_keyframes' | 'scripts' | 'videos';
export type StageStatus = 'pending' | 'running' | 'done' | 'waiting' | 'error' | 'skipped';

export interface StageState {
  status: StageStatus;
  message?: string;
  done?: number;
  total?: number;
  updatedAt?: number;
}

export interface PipelineLog {
  id: number;
  time: number;
  stage: string;
  message: string;
  level: 'info' | 'success' | 'error' | 'warn';
}

export interface PipelineOptions {
  /** 检查点自动通过（不暂停等待确认） */
  autoApprove: boolean;
  /** 是否生成视频（关闭时停在视频脚本阶段） */
  generateVideos: boolean;
  /** 每个片段最多自动修复次数 */
  maxRepairs: number;
}

export interface PipelineState {
  projectId: string;
  status: 'idle' | 'running' | 'waiting_review' | 'stopping' | 'done' | 'error';
  current: StageKey | null;
  stages: Record<StageKey, StageState>;
  options: PipelineOptions;
  log: PipelineLog[];
  error: string | null;
  startedAt: number | null;
  updatedAt: number;
  /** 进行中的 LLM 输出进度（展示用） */
  progress?: string | null;
}

export interface ProjectSummary {
  id: string;
  title: string;
  logline: string;
  updatedAt: number;
  nodeCount: number;
  cover?: string | null;
}

// ---------- 生成任务 ----------
export type GenerationStatus = 'submitting' | 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'expired';

export interface Generation {
  id: string;
  projectId: string | null;
  nodeId: string | null;
  segmentId: string | null;
  provider: ProviderKey;
  model: VideoModelKey;
  modelId: string;
  status: GenerationStatus;
  prompt: string;
  params: VideoParams;
  taskType: TaskType;
  providerTaskId: string | null;
  videoUrl: string | null; // 本地 /files/... 地址
  lastFrameUrl: string | null;
  remoteVideoUrl: string | null;
  remoteExpiresAt: number | null;
  durationSec: number | null;
  error: string | null;
  createdAt: number;
  updatedAt: number;
  mock: boolean;
}

// ---------- Lint / 校验 ----------
export type IssueLevel = 'error' | 'warn' | 'info';
export interface LintIssue {
  level: IssueLevel;
  rule: string;
  message: string;
  fix?: string;
}

export interface ValidationIssue {
  level: IssueLevel;
  nodeId?: string;
  segmentId?: string;
  message: string;
}

// ---------- 设置 ----------
/** 某个 LLM 渠道当前选用的模型；protocol / endpoint 仅在自定义模型或修正 Endpoint 时填写 */
export interface LlmModelChoice {
  model: string;
  protocol?: LlmProtocol;
  endpoint?: string;
}

/** 凭证字段（只回传"是否已配置"，不回传明文） */
export type LlmKeyField = 'arkApiKey' | 'anthropicApiKey' | 'deepseekApiKey' | 'moonshotApiKey' | 'geziApiKey' | 'bedrockApiKey' | 'awsAccessKeyId' | 'awsSecretAccessKey' | 'awsSessionToken';

export interface PublicLlmChannelState {
  configured: boolean;
  /** 各协议生效的 Endpoint（已替换区域） */
  endpoints: Partial<Record<LlmProtocol, string>>;
  /** 用户填写的 Endpoint 覆盖值 */
  endpointOverrides: Partial<Record<LlmProtocol, string>>;
  choice: LlmModelChoice;
}

export interface PublicLlmSettings {
  /** 用户设定：指定渠道 / 自动 / 不使用 */
  mode: LlmChannelKey | 'auto' | 'none';
  /** 实际生效的渠道 */
  channel: LlmChannelKey | null;
  model: string;
  protocol: LlmProtocol | null;
  label: string;
  channels: Record<LlmChannelKey, PublicLlmChannelState>;
  regions: { mantle: string; runtime: string };
  keys: Record<LlmKeyField, boolean>;
}

export interface PublicSettings {
  llm: PublicLlmSettings;
  /** 生图模型（方舟 Seedream）的 Model ID；mode=off 表示未配置方舟 Key，mock 表示模拟模式 */
  image: { modelId: string; mode: 'real' | 'mock' | 'off' };
  hasArkKey: boolean;
  hasSandKey: boolean;
  hasDashscopeKey: boolean;
  /** 百炼（万相）任务接口 Base URL（已按业务空间与地域解析） */
  dashscopeBaseUrl: string;
  dashscopeWorkspaceId: string;
  dashscopeRegion: string;
  /** 用户手动覆盖的 Base URL（为空表示按业务空间与地域自动生成） */
  dashscopeBaseUrlOverride: string;
  arkBaseUrl: string;
  sandBaseUrl: string;
  publicBaseUrl: string;
  modelIds: Record<VideoModelKey, string>;
  mockVideo: boolean; // 强制使用模拟视频
  ffmpeg: boolean;
}
