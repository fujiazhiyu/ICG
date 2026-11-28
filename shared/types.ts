// 共享数据模型：服务端与前端共用（纯 TS，无运行时依赖）
import type { LlmChannelKey, LlmProtocol } from './llm';

export type VideoModelKey = 'seedance-2.0-fast' | 'seedance-2.0-mini' | 'magi-2';
export type ProviderKey = 'seedance' | 'magi' | 'mock';
export type AspectRatio = '21:9' | '16:9' | '4:3' | '1:1' | '3:4' | '9:16';
export type RatioParam = AspectRatio | 'adaptive';

// ---------- 元素库（资产） ----------
export type AssetKind = 'character' | 'scene' | 'prop';
/** face=人脸大头照 full=全身/妆造 scene=场景图 ref=其他参考 */
export type AssetImageRole = 'face' | 'full' | 'scene' | 'ref';

export interface AssetImage {
  id: string;
  url: string; // /files/... 本地可访问地址
  uploadId?: string;
  role: AssetImageRole;
  note?: string;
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
  dialogue: DialogueLine[];
  sfx: string; // 音效
  music: string; // 背景音乐
}

// ---------- 素材（多模态参考） ----------
export type MaterialKind = 'image' | 'video' | 'audio';
export type MaterialPurpose =
  | 'face' // 人脸特写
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
  | { type: 'url'; url: string };

export interface Material {
  id: string;
  kind: MaterialKind;
  source: MaterialSource;
  purpose: MaterialPurpose;
  /** 对素材内容的说明，帮助改写 Agent 理解（如：穿红裙戴草帽的女人） */
  label: string;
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
}

export interface VideoParams {
  model: VideoModelKey;
  duration: number; // -1 = 模型智能选择（Seedance）
  ratio: RatioParam;
  resolution: string;
  generateAudio: boolean;
  watermark: boolean;
  seed?: number;
  enhancePrompt?: boolean; // MAGI-2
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
  hasArkKey: boolean;
  hasSandKey: boolean;
  arkBaseUrl: string;
  sandBaseUrl: string;
  publicBaseUrl: string;
  modelIds: Record<VideoModelKey, string>;
  mockVideo: boolean; // 强制使用模拟视频
  ffmpeg: boolean;
}
