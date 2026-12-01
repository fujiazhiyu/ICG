// 视频创作脚本编译器：标准化脚本 → 最终提示词，以及提示词 Lint。
// 规则来源：《Doubao Seedance 2.0 系列提示词指南》与官方 sd2-pe 提示词优化技能（docs/reference/）。
import type {
  Asset,
  Continuity,
  LintIssue,
  Material,
  ScriptPacks,
  Shot,
  TaskType,
  TokenizedMaterial,
  VideoModelKey,
  VideoScript,
} from './types';
import { getModel } from './models';

// ---------------- 标准约束包 ----------------
export const PACK_TEXT = {
  quality: '高清，细节丰富，电影质感，色彩自然，光影柔和',
  qualityShort: '高清电影质感',
  stability: '人物面部稳定不变形、五官清晰、动作连贯自然，不僵硬，无穿模无卡顿',
  stabilityShort: '画面稳定无变形',
  noSubtitle: '保持无字幕，避免生成任何文字或字幕',
  noSubtitleShort: '保持无字幕',
  noWatermark: '不要生成水印，不要生成 Logo',
  antiTwin:
    '视频全程禁止出现外形、着装、配饰完全一致的人物，禁止生成同款分身、双胞胎效果，同一画面中仅保留单个对应人物，不出现人物重复复刻',
};

export const DEFAULT_PACKS: ScriptPacks = {
  quality: true,
  stability: true,
  noSubtitle: true,
  noWatermark: true,
  antiTwin: false,
  positional: '',
};

export const CAMERA_MOVES = ['固定镜头', '缓慢推近', '快速推近', '缓慢拉远', '快速拉远', '向左摇', '向右摇', '向上摇', '向下摇', '向左平移', '向右平移', '环绕', '跟随', '手持跟拍', '升镜头', '降镜头', '变焦推近', '俯冲'];
export const SHOT_SIZES = ['远景', '全景', '中景', '中近景', '近景', '特写', '大特写'];
export const ANGLES = ['平视', '高机位俯拍', '低机位仰拍', '过肩镜头', '航拍', '微距', '第一人称视角', '侧面', '背面', '以物体为前景'];

export const PURPOSE_LABEL: Record<string, string> = {
  face: '人脸特写',
  outfit: '服装（人台）',
  full: '全身/妆造',
  character: '角色',
  scene: '场景',
  prop: '道具',
  style: '风格',
  camera: '运镜参考',
  motion: '动作参考',
  effect: '特效参考',
  voice: '音色参考',
  music: '背景音乐',
  first_frame: '首帧',
  last_frame: '尾帧',
  edit_target: '待编辑视频',
  extend_target: '待延长视频',
  storyboard: '分镜站位图',
  other: '其他',
};

/** 站位分镜板的用途声明（视频模型只从中取构图与站位，不取人物外观） */
export function boardNote(token: string, shotCount: number): string {
  const seq = shotCount > 1 ? `各格按顺序对应镜头1–${Math.min(shotCount, 4)}` : '对应本段开场构图';
  return `@${token} 为本段分镜站位图，只作分镜指导，不要把整张宫格当作单个画面生成；${seq}；图中浅灰色白模人偶只表示人物的站位、朝向与动作，人物外观一律以各自的面部与服装参考为准，画面中不出现白模人偶`;
}

const KIND_TOKEN: Record<string, string> = { image: '图片', video: '视频', audio: '音频' };

/** 按同类素材出现顺序编号：图片1、图片2、视频1… —— 与请求 content 数组顺序一致 */
export function tokenizeMaterials(materials: Material[]): TokenizedMaterial[] {
  const counters: Record<string, number> = { image: 0, video: 0, audio: 0 };
  return materials.map((m) => {
    counters[m.kind] += 1;
    return { ...m, token: `${KIND_TOKEN[m.kind]}${counters[m.kind]}` };
  });
}

/** 结合承接方式计算真正送入模型的素材列表 */
export function effectiveMaterials(materials: Material[], continuity: Continuity, hasPrev: boolean): Material[] {
  if (continuity === 'none' || !hasPrev) return materials;
  const prev: Material = {
    id: 'prev-last-frame',
    kind: 'image',
    source: { type: 'prevLastFrame' },
    purpose: 'first_frame',
    label: '上一片段的尾帧画面',
  };
  if (continuity === 'first_frame') {
    // 首帧模式与全模态参考互斥：只能保留尾帧约束
    return [prev, ...materials.filter((m) => m.purpose === 'last_frame')];
  }
  // 参考承接：上一片段尾帧作为首帧参考，替代片段自身的首帧/关键帧
  return [prev, ...materials.filter((m) => m.purpose !== 'first_frame')];
}

export function deriveTaskType(materials: Material[], continuity: Continuity = 'none', hasPrev = false): TaskType {
  const eff = effectiveMaterials(materials, continuity, hasPrev);
  if (eff.some((m) => m.purpose === 'edit_target')) return 'edit';
  if (eff.some((m) => m.purpose === 'extend_target')) return 'extend';
  if (continuity === 'first_frame' && hasPrev) {
    return eff.some((m) => m.purpose === 'last_frame') ? 'first_last_frame' : 'first_frame';
  }
  // 参考承接始终走全模态参考（即使只有尾帧一张图），不悄悄退化成严格首帧
  if (continuity === 'reference' && hasPrev) return 'reference';
  const frameOnly = eff.length > 0 && eff.every((m) => m.kind === 'image' && (m.purpose === 'first_frame' || m.purpose === 'last_frame'));
  if (frameOnly) return eff.some((m) => m.purpose === 'last_frame') ? 'first_last_frame' : 'first_frame';
  if (eff.length > 0) return 'reference';
  return 't2v';
}

export const TASK_LABEL: Record<TaskType, string> = {
  t2v: '文生视频',
  reference: '全模态参考',
  first_frame: '图生视频·首帧',
  first_last_frame: '图生视频·首尾帧',
  edit: '编辑视频',
  extend: '延长视频',
};

// ---------------- 分镜 → 文本 ----------------
export function shotToText(shot: Shot): string {
  const parts: string[] = [];
  const lens = [shot.shotSize, shot.angle].filter(Boolean).join('、');
  if (shot.camera || lens) parts.push([lens, shot.camera].filter(Boolean).join('，'));
  if (shot.blocking?.trim()) parts.push(shot.blocking.trim());
  if (shot.action) parts.push(shot.action);
  if (shot.location && !shot.blocking?.trim()) {
    const loc = shot.location.trim();
    parts.push(/^(在|于|从|向|朝|往|位于|来到|进入|走|穿|沿|绕|到|背景|画面)/.test(loc) ? loc : `位于${loc}`);
  }
  for (const d of shot.dialogue || []) {
    if (!d.text) continue;
    parts.push(`${d.speaker || '角色'}${d.tone ? d.tone : ''}说{${d.text}}`);
  }
  if (shot.sfx) parts.push(`<${shot.sfx.replace(/[<>]/g, '')}>`);
  if (shot.music) parts.push(`（${shot.music.replace(/[（）()]/g, '')}）`);
  return parts.join('，').replace(/，+/g, '，');
}

// ---------------- 渲染最终提示词 ----------------
function joinSentences(items: string[], sep = '；'): string {
  return items
    .map((s) => s.trim().replace(/[。；;，,]+$/, ''))
    .filter(Boolean)
    .join(sep);
}

function packList(script: VideoScript, short: boolean): string[] {
  const p = script.packs;
  const out: string[] = [];
  if (p.quality) out.push(short ? PACK_TEXT.qualityShort : script.quality?.trim() || PACK_TEXT.quality);
  if (p.stability) out.push(short ? PACK_TEXT.stabilityShort : PACK_TEXT.stability);
  if (p.positional?.trim()) out.push(p.positional.trim());
  if (p.noSubtitle) out.push(short ? PACK_TEXT.noSubtitleShort : PACK_TEXT.noSubtitle);
  if (p.noWatermark) out.push(PACK_TEXT.noWatermark);
  if (p.antiTwin) out.push(PACK_TEXT.antiTwin);
  for (const c of script.extraConstraints || []) if (c.trim()) out.push(c.trim());
  return out;
}

export interface RenderContext {
  materials: TokenizedMaterial[];
}

/** 若参考模式下存在首/尾帧语义素材，但正文没写出来，自动补一句 */
function frameNotes(script: VideoScript, ctx: RenderContext, text: string): string[] {
  if (script.taskType !== 'reference') return [];
  const notes: string[] = [];
  for (const m of ctx.materials) {
    if (m.purpose === 'first_frame' && !new RegExp(`首帧[^。]{0,8}${m.token}|${m.token}[^。]{0,8}首帧`).test(text)) {
      notes.push(`首帧为@${m.token}，画面自然承接`);
    }
    if (m.purpose === 'last_frame' && !new RegExp(`尾帧[^。]{0,8}${m.token}|${m.token}[^。]{0,8}尾帧`).test(text)) {
      notes.push(`尾帧定格为@${m.token}`);
    }
    if (m.purpose === 'storyboard' && !new RegExp(`@${m.token}(?!\\d)`).test(text)) {
      notes.push(boardNote(m.token, script.shots.length || 1));
    }
  }
  return notes;
}

export function renderPrompt(script: VideoScript, ctx: RenderContext): string {
  if (script.promptOverride && script.promptOverride.trim()) return script.promptOverride.trim();
  const usePathA = script.path === 'A' || script.taskType === 'edit' || script.taskType === 'extend' || script.shots.length === 0;
  if (usePathA) {
    const head = joinSentences([...script.subjectDefs, ...script.materialNotes, script.setting], '，');
    const draft = [head, script.body].filter(Boolean).join('，');
    const notes = frameNotes(script, ctx, draft);
    const main = joinSentences([...notes, draft], '，');
    const tail = joinSentences([script.style, ...packList(script, true)], '，');
    return [main, tail].filter(Boolean).map((s) => s + '。').join('');
  }
  const draftHead = [script.setting, ...script.subjectDefs, ...script.materialNotes].join('；');
  const shotTextAll = script.shots.map((s) => s.text).join('');
  const notes = frameNotes(script, ctx, draftHead + shotTextAll);
  const p1Parts = [script.setting, ...notes, ...script.subjectDefs, ...script.materialNotes];
  const p1 = joinSentences(p1Parts) + '。';
  const p2 = script.shots
    .map((s, i) => `镜头${i + 1}：${s.text.trim().replace(/^镜头\s*\d+\s*[:：]\s*/, '').replace(/[。；;]+$/, '')}。`)
    .join('\n');
  const p3 = joinSentences([script.style, ...packList(script, false)]) + '。';
  return [p1, p2, p3].filter((x) => x.replace(/[。\s]/g, '')).join('\n\n');
}

// ---------------- 计数 ----------------
export function promptLength(text: string): number {
  const cjk = (text.match(/[㐀-鿿豈-﫿]/g) || []).length;
  const words = (text.replace(/[㐀-鿿豈-﫿]/g, ' ').match(/[A-Za-z0-9]+/g) || []).length;
  return cjk + words;
}

// ---------------- Lint ----------------
export interface LintContext {
  model: VideoModelKey;
  materials: TokenizedMaterial[];
  taskType: TaskType;
  characterCount: number;
  visualStyle: string;
  durationSec: number;
  resolution?: string;
  /** 是否为文字生成类任务（广告语/字幕/气泡） */
  textGeneration?: boolean;
  continuity?: Continuity;
  droppedForFirstFrame?: number;
}

const CAMERA_GROUPS: [string, RegExp][] = [
  ['推', /推近|推进|前推|推镜|推向|推到|推至/],
  ['拉', /拉远|后拉|拉开|拉镜|拉出/],
  ['摇', /[左右上下]摇|摇摄|摇镜|横摇|竖摇|甩镜/],
  ['移', /平移|横移|[左右]移|移镜/],
  ['环绕', /环绕/],
  ['跟随', /跟随|跟拍|跟镜/],
  ['升降', /升起|上升镜头|升镜头|降镜头|下降镜头|摇臂/],
  ['变焦', /变焦/],
];

const ANIME_STYLE = /动漫|动画|二次元|日漫|国漫|漫画|卡通|手绘|像素|水墨|3D|CG|皮克斯|黏土|赛博朋克|Q版/i;
const ABSTRACT_EMOTION = /(很|非常|十分|特别|极其)(悲伤|难过|伤心|愤怒|生气|开心|高兴|紧张|焦虑|害怕|激动|兴奋)/;
const VIOLENT_MOTION = /狂奔|大跳|飞踢|剧烈翻滚|空翻|连续翻滚|爆炸式|疯狂挥舞|高速旋转/;

export function lintPrompt(prompt: string, ctx: LintContext): LintIssue[] {
  const issues: LintIssue[] = [];
  const spec = getModel(ctx.model);
  const push = (level: LintIssue['level'], rule: string, message: string, fix?: string) => issues.push({ level, rule, message, fix });

  const len = promptLength(prompt);
  if (!prompt.trim() && ctx.taskType === 't2v') push('error', '空提示词', '文生视频必须提供文本提示词');
  if (len > spec.promptHardLimit) push('error', '长度上限', `提示词约 ${len} 字，超过 ${spec.label} 上限 ${spec.promptHardLimit}`);
  else if (len > spec.promptSoftLimit)
    push('warn', '提示词过长', `提示词约 ${len} 字，建议不超过 ${spec.promptSoftLimit} 字，过长易导致模型忽略细节`, '精简冗余描述，不要把完整剧本直接当提示词');

  // 绝对时间
  if (/\d+(\.\d+)?\s*[-–—~～到至]\s*\d+(\.\d+)?\s*(s|秒)|第\s*\d+\s*秒|\[\s*\d+\s*s/i.test(prompt))
    push('warn', '镜头顺序优先于绝对时间', '检测到绝对秒数（如 0–3s），模型对精确时间支持不稳定', '改用「镜头1/镜头2/…」按事件顺序组织');

  // 一镜一运镜
  const shotBlocks = prompt.split(/镜头\s*\d+\s*[:：]/).slice(1);
  shotBlocks.forEach((block, i) => {
    const body = block.split(/\n\n/)[0];
    const hits = CAMERA_GROUPS.filter(([, re]) => re.test(body)).map(([n]) => n);
    if (hits.length > 1)
      push('warn', '一镜一运镜', `镜头${i + 1} 同时出现 ${hits.join(' + ')} 多种运镜，会增加画面不稳定性`, '一个镜头只保留一种运镜，或拆成多个镜头');
    else if (hits.length === 0 && !/固定|定格|静止|机位|视角|镜头(切|给|对准|聚焦)/.test(body))
      push('info', '运镜缺失', `镜头${i + 1} 未指定运镜，模型会自行决定镜头运动`, '补充一种运镜，如「固定镜头」「缓慢推近」「跟随」');
  });

  // 断句防歧义：@图片1跑 / 图片2位于
  const glued = prompt.match(/@?(图片|视频|音频)\s*\d+(?=[跑走站坐看拿抬转说笑哭跳飞冲位在向朝从把将])/g);
  if (glued)
    push('warn', '断句防歧义', `「${[...new Set(glued)].join('、')}」后直接接动词/方位词，易产生数字粘连歧义`, '改写为「<主体名>@图片N」或「@图片N 中的女子」');

  // Asset ID 裸写
  if (/asset[-_:/]+[A-Za-z0-9]+/i.test(prompt))
    push('error', 'Asset ID 屏蔽', '提示词中出现 Asset ID，模型无法关联 Asset ID 与参考内容', '用 @图片N/@视频N 指代素材');

  // 任务误判
  if ((ctx.taskType === 'edit' || ctx.taskType === 'extend') && /参考\s*@?视频\s*\d/.test(prompt))
    push('error', '任务类型误判', '编辑/延长任务中出现「参考@视频N」，会被误判为参考任务', ctx.taskType === 'edit' ? '改为「严格编辑 @视频N，…」' : '改为「向后延长 @视频N，…」');

  // 素材引用越界 / 未引用
  const counts = { 图片: 0, 视频: 0, 音频: 0 } as Record<string, number>;
  for (const m of ctx.materials) counts[m.token.replace(/\d+$/, '')] += 1;
  const refs = [...prompt.matchAll(/(图片|视频|音频)\s*(\d+)/g)];
  for (const r of refs) {
    const n = Number(r[2]);
    if (n > (counts[r[1]] || 0)) push('error', '素材引用越界', `提示词引用了「${r[1]}${n}」，但只提供了 ${counts[r[1]] || 0} 个${r[1]}`);
  }
  if (ctx.taskType === 'reference') {
    for (const m of ctx.materials) {
      if (!new RegExp(m.token.replace(/(\D+)(\d+)/, '$1\\s*$2') + '(?!\\d)').test(prompt))
        push('info', '素材未引用', `素材「${m.token}」（${PURPOSE_LABEL[m.purpose] || m.purpose}）未在提示词中被引用，模型难以判断其用途`, `在提示词中写明「参考@${m.token}的…」`);
    }
  }

  // 素材数量与组合
  const imgs = ctx.materials.filter((m) => m.kind === 'image').length;
  const vids = ctx.materials.filter((m) => m.kind === 'video').length;
  const auds = ctx.materials.filter((m) => m.kind === 'audio').length;
  if (imgs > spec.maxImages) push('error', '素材超限', `参考图片 ${imgs} 张，超过 ${spec.label} 上限 ${spec.maxImages}`);
  if (vids > spec.maxVideos) push('error', '素材超限', `参考视频 ${vids} 个，超过上限 ${spec.maxVideos}`);
  if (auds > spec.maxAudios) push('error', '素材超限', `参考音频 ${auds} 段，超过上限 ${spec.maxAudios}`);
  if (auds > 0 && imgs === 0 && vids === 0 && !spec.audioOnly)
    push('error', '素材组合', `${spec.label} 不支持「文本+音频」或纯音频输入，至少需要 1 张图片或 1 个视频`);
  if (imgs + vids + auds > 5 && ctx.taskType === 'reference')
    push('info', '素材配置策略', `共 ${imgs + vids + auds} 个素材，官方建议 4–5 个（角色图1–2 + 场景图1 + 运镜视频1 + 音频1），过多易导致特征优先级混乱`);
  if (ctx.droppedForFirstFrame)
    push('warn', '首帧模式互斥', `首帧承接模式下，${ctx.droppedForFirstFrame} 个参考素材被忽略（首帧/首尾帧与全模态参考互斥）`, '如需同时保留角色参考，改用「参考承接」模式');

  // 兜底包
  if (!/水印/.test(prompt) || !/logo/i.test(prompt)) push('warn', '水印/Logo 兜底', '缺少水印 / Logo 兜底约束', '追加「不要生成水印，不要生成 Logo」');
  if (!ctx.textGeneration && !/无字幕|不要.{0,4}字幕|避免.{0,8}字幕/.test(prompt))
    push('warn', '字幕兜底', '缺少字幕兜底约束（模型可能自动生成字幕）', '追加「保持无字幕，避免生成任何文字或字幕」；横屏比竖屏更少出现字幕');
  if (ctx.characterCount >= 2 && !/双胞胎|分身/.test(prompt))
    push('warn', '双胞胎兜底', '多人场景未添加双胞胎兜底约束', '追加「禁止生成同款分身、双胞胎效果」');
  if (ctx.characterCount > 4) push('warn', '参考人物过多', `参考人物 ${ctx.characterCount} 人，超过 4 人时稳定性下降`, '先分组生图（每组≤4人），再图生视频');
  if (!/高清|细节|质感|画质/.test(prompt)) push('info', '画质包', '未声明画质要求', `追加「${PACK_TEXT.quality}」`);
  if (ANIME_STYLE.test(ctx.visualStyle) && !ANIME_STYLE.test(prompt))
    push('warn', '风格锚定', `项目风格为「${ctx.visualStyle}」，提示词未显式写出风格词，易漂移成真人写实`, `在提示词中写明「${ctx.visualStyle}」`);
  if (/三视图|多视图|四视图/.test(prompt)) push('warn', '人脸参考最佳实践', '不建议使用人物三视图/多视图，易引发 ID 漂移与双胞胎', '改用大头照 + 全身照');

  // 动作/情绪
  const abs = prompt.match(ABSTRACT_EMOTION);
  if (abs) push('info', '情绪外化', `「${abs[0]}」是抽象情绪词`, '用具体身体细节替代，如：肩膀微微颤抖、眼眶泛红、手指攥紧衣角');
  const vio = prompt.match(VIOLENT_MOTION);
  if (vio) push('info', '低缓连续动作', `「${vio[0]}」属于高爆发大动态动作，易崩坏`, '优先缓慢、轻柔、连贯的细微动作；复杂武戏建议分段生成再剪辑');

  // 台词语言混用
  const lines = [...prompt.matchAll(/\{([^}]*)\}/g)].map((m) => m[1]);
  for (const l of lines) {
    if (/[一-鿿]/.test(l) && /[A-Za-z]{3,}/.test(l))
      push('info', '台词语种统一', `台词「${l.slice(0, 16)}…」中英文混用`, '台词语言统一（专有名词除外）');
  }

  // 参数
  const [dMin, dMax] = spec.durationRange;
  if (!(ctx.durationSec === -1 && spec.smartDuration) && (ctx.durationSec < dMin || ctx.durationSec > dMax))
    push('error', '时长', `时长 ${ctx.durationSec}s 超出 ${spec.label} 支持范围 ${dMin}–${dMax}s`);
  if (ctx.resolution && !spec.resolutions.includes(ctx.resolution))
    push('error', '分辨率', `${spec.label} 不支持 ${ctx.resolution}，可选：${spec.resolutions.join(' / ')}`);
  if (shotBlocks.length > 0 && ctx.durationSec > 0 && shotBlocks.length > Math.max(2, Math.ceil(ctx.durationSec / 2.5)))
    push('info', '分镜密度', `${ctx.durationSec}s 内安排了 ${shotBlocks.length} 个镜头，节奏可能过于拥挤`);

  return issues;
}

// ---------------- 规则引擎（无 LLM 时的离线改写） ----------------
export interface RuleScriptInput {
  beat: string;
  shots?: Shot[];
  materials: TokenizedMaterial[];
  characters: Pick<Asset, 'name' | 'features'>[];
  sceneName?: string;
  visualStyle: string;
  taskType: TaskType;
}

const SEQ_SPLIT = /(?:。|；|;|\n)+|(?:，)?(?=然后|接着|随后|紧接着|最后|之后|镜头切)/;

/** 官方「情绪具象外化」对照表 */
export const EMOTION_TABLE: [RegExp, string][] = [
  [/(很|非常|十分|特别|极其)?(悲伤|难过|伤心)/, '低头、肩膀微微颤抖、眼眶泛红，泪水在眼眶里打转但没有落下'],
  [/(很|非常|十分|特别|极其)?(开心|高兴|喜悦|快乐)/, '嘴角抑制不住地上扬、眉眼舒展，脚步变得轻快'],
  [/(很|非常|十分|特别|极其)?(紧张|焦虑|不安)/, '频繁地看手表、手指不停敲击桌面、眼神闪躲'],
  [/(很|非常|十分|特别|极其)?(愤怒|生气|恼火)/, '双拳紧握、下颌线紧绷、胸口剧烈起伏'],
  [/(很|非常|十分|特别|极其)?(释然|放松)/, '长长地舒了一口气、紧绷的肩膀完全放松下来，脸上露出淡淡的微笑'],
];

export function externalizeEmotion(text: string): { text: string; changed: string[] } {
  const changed: string[] = [];
  let out = text;
  for (const [re, rep] of EMOTION_TABLE) {
    const m = out.match(re);
    if (m && (m[1] || /^(悲伤|难过|伤心|开心|高兴|喜悦|快乐|紧张|焦虑|不安|愤怒|生气|恼火|释然|放松)$/.test(m[0]))) {
      out = out.replace(re, rep);
      changed.push(`「${m[0]}」→ 情绪外化`);
    }
  }
  // 去掉空泛的风格形容（交给 style 与画质包）
  out = out.replace(/[，,]?\s*画面(很|非常)?(有)?(电影感|好看|唯美|高级)/g, '');
  return { text: out, changed };
}

export function emptyScript(taskType: TaskType = 't2v'): VideoScript {
  return {
    taskType,
    path: 'A',
    setting: '',
    subjectDefs: [],
    materialNotes: [],
    body: '',
    shots: [],
    style: '',
    quality: PACK_TEXT.quality,
    packs: { ...DEFAULT_PACKS },
    extraConstraints: [],
    report: { filled: [], issues: [], principles: [] },
    questions: [],
    promptOverride: null,
  };
}

export function buildRuleScript(input: RuleScriptInput): VideoScript {
  const s = emptyScript(input.taskType);
  s.engine = 'rules';
  const filled: string[] = [];
  const principles = new Set<string>();

  // 主体与素材绑定
  const byPurpose = (p: string) => input.materials.filter((m) => m.purpose === p);
  const faces = byPurpose('face');
  const outfits = byPurpose('outfit');
  const fulls = byPurpose('full');
  const used = new Set<string>();
  for (const c of input.characters) {
    const f = faces.find((m) => m.label.includes(c.name));
    const o = outfits.find((m) => m.label.includes(c.name));
    const b = fulls.find((m) => m.label.includes(c.name));
    const g = input.materials.find((m) => m.purpose === 'character' && m.label.includes(c.name));
    if (f && o) {
      s.subjectDefs.push(`${c.name}的面部特征参考@${f.token}（大头照），服装参考@${o.token}（人台服装图，只取服装款式与颜色）`);
      used.add(f.id).add(o.id);
      principles.add('人脸参考最佳实践').add('分层参考');
    } else if (f && b) {
      s.subjectDefs.push(`${c.name}的面部特征参考@${f.token}（大头照），妆造参考@${b.token}（全身照）`);
      used.add(f.id).add(b.id);
      principles.add('人脸参考最佳实践');
    } else if (f || b || g) {
      const m = (f || b || g)!;
      s.subjectDefs.push(`将@${m.token}中${c.features ? c.features + '的' : ''}人物定义为${c.name}`);
      used.add(m.id);
    } else if (c.features) {
      // 无参考图：用 2–3 个稳定静态特征做文字主体定义，全程使用同一称呼
      s.subjectDefs.push(`${c.name}为${c.features.replace(/[，,、]\s*/g, '、')}的人物`);
    }
  }
  const frameTask = input.taskType === 'first_frame' || input.taskType === 'first_last_frame';
  for (const m of input.materials) {
    if (used.has(m.id)) continue;
    // 图生视频（首帧/首尾帧）任务：图片作为帧直接传入，提示词无需再引用
    if (frameTask && m.kind === 'image') continue;
    const label = m.label ? `（${m.label}）` : '';
    switch (m.purpose) {
      case 'scene':
        s.materialNotes.push(`场景参考@${m.token}${label}`);
        break;
      case 'camera':
        s.materialNotes.push(`运镜参考@${m.token}`);
        break;
      case 'motion':
        s.materialNotes.push(`人物动作参考@${m.token}`);
        break;
      case 'effect':
        s.materialNotes.push(`特效参考@${m.token}${label}`);
        break;
      case 'voice':
        s.materialNotes.push(`音色参考@${m.token}${label}`);
        break;
      case 'music':
        s.materialNotes.push(`背景音乐与节奏参考@${m.token}`);
        break;
      case 'style':
        s.materialNotes.push(`整体画面风格参考@${m.token}`);
        break;
      case 'first_frame':
        s.materialNotes.push(`首帧为@${m.token}`);
        break;
      case 'last_frame':
        s.materialNotes.push(`尾帧定格为@${m.token}`);
        break;
      case 'storyboard':
        s.materialNotes.push(boardNote(m.token, input.shots?.length || 1));
        principles.add('构图与外观分开参考');
        break;
      case 'outfit':
        s.materialNotes.push(`服装参考@${m.token}${label}`);
        break;
      case 'edit_target':
      case 'extend_target':
        break;
      default:
        s.materialNotes.push(`参考@${m.token}${label}`);
    }
  }
  if (s.subjectDefs.length || s.materialNotes.length) filled.push('自动建立主体与素材绑定（@图片N/@视频N/@音频N）');

  const edit = input.materials.find((m) => m.purpose === 'edit_target');
  const extend = input.materials.find((m) => m.purpose === 'extend_target');
  if (input.taskType === 'edit' && edit) {
    s.path = 'A';
    s.body = `严格编辑@${edit.token}，${input.beat.replace(/。$/, '')}，未提及的内容保持不变`;
    principles.add('任务类型优先');
  } else if (input.taskType === 'extend' && extend) {
    s.path = 'A';
    s.body = `向后延长@${extend.token}，${input.beat.replace(/。$/, '')}`;
    principles.add('任务类型优先');
  } else if (input.shots && input.shots.length > 0) {
    s.path = input.shots.length >= 2 ? 'B' : 'A';
    if (s.path === 'B') {
      s.setting = input.sceneName ? `场景设定在${input.sceneName}，${input.beat}`.slice(0, 80) : input.beat.slice(0, 80);
      s.shots = input.shots.map((sh) => ({ camera: sh.camera, shotSize: sh.shotSize, text: shotToText(sh) }));
      principles.add('镜头顺序优先于绝对时间').add('一镜一运镜');
    } else {
      s.body = [input.beat, shotToText(input.shots[0])].filter(Boolean).join('，');
    }
  } else {
    const ext = externalizeEmotion(input.beat);
    if (ext.changed.length) {
      filled.push(...ext.changed);
      principles.add('情绪具象外化');
    }
    const parts = ext.text.split(SEQ_SPLIT).map((x) => x.trim().replace(/^[，,]+|[，,]+$/g, '')).filter((x) => x.length > 1);
    if (parts.length >= 2) {
      s.path = 'B';
      s.setting = input.sceneName ? `场景设定在${input.sceneName}` : '';
      s.shots = parts.map((p) => ({ camera: '', shotSize: '', text: p.replace(/^(然后|接着|随后|紧接着|最后|之后)/, '') }));
      filled.push('按事件顺序拆分为分镜（镜头1/镜头2/…）');
      s.report.issues.push('未指定运镜与景别，建议为每个镜头补充一种运镜（规则引擎不臆造运镜）');
      principles.add('镜头顺序优先于绝对时间');
    } else {
      s.path = 'A';
      s.body = ext.text;
    }
  }

  s.style = input.visualStyle || '';
  if (input.visualStyle) filled.push(`挂载风格锚定：${input.visualStyle}`);
  s.packs.antiTwin = input.characters.length >= 2;
  filled.push('挂载画质包、稳定包、字幕兜底与水印/Logo 兜底');
  if (s.packs.antiTwin) {
    filled.push('多人场景挂载双胞胎兜底');
    principles.add('双胞胎兜底原则');
  }
  s.report = { filled, issues: s.report.issues, principles: [...principles] };
  return s;
}
