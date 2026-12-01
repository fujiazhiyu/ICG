// LLM 各阶段输出结构（全部字段必填，便于各渠道 JSON Schema 严格模式（strict））
import { z } from 'zod';

export const PlanSchema = z.object({
  title: z.string().describe('作品名，2–12 字'),
  logline: z.string().describe('一句话梗概，40 字以内'),
  genre: z.string(),
  theme: z.string().describe('主题表达'),
  world: z.string().describe('世界观与时代背景，80 字以内'),
  tone: z.string().describe('情绪基调'),
  visualStyle: z.string().describe('显式的视觉风格锚定词，如"电影写实，冷调低饱和"、"3D 国漫 CG 仙侠风格"、"2D 日漫风格"'),
  characters: z
    .array(
      z.object({
        name: z.string(),
        role: z.string().describe('主角/对手/配角…'),
        description: z.string().describe('身份、性格与动机，60 字以内（外观在剧本确定后由元素设计阶段给出）'),
      }),
    )
    .describe('2–5 个主要人物'),
});
export type PlanOutput = z.infer<typeof PlanSchema>;

const CondSchema = z.object({ variable: z.string().describe('变量名'), op: z.enum(['>=', '<=', '>', '<', '==', '!=']), value: z.number() });
const EffectSchema = z.object({ variable: z.string(), op: z.enum(['add', 'set']), value: z.number() });

export const GraphSchema = z.object({
  variables: z
    .array(
      z.object({
        name: z.string(),
        type: z.enum(['number', 'flag']),
        initial: z.number(),
        min: z.number(),
        max: z.number(),
        description: z.string().describe('用途说明'),
      }),
    )
    .describe('驱动分支的数值/标记变量，0–3 个'),
  scenes: z
    .array(
      z.object({
        name: z.string(),
        description: z.string().describe('时间与氛围，40 字以内'),
        layout: z.string().describe('空间布局：入口位置、主要陈设与相对方位、光源方向，60 字以内'),
      }),
    )
    .describe('剧情用到的主要场景，2–6 个'),
  extraCharacters: z
    .array(z.object({ name: z.string(), role: z.string(), description: z.string() }))
    .describe('剧情需要、但人物表里没有的新人物；没有则为空数组'),
  nodes: z.array(
    z.object({
      key: z.string().describe('唯一键，如 n1、n2'),
      title: z.string().describe('节点标题，10 字以内'),
      kind: z.enum(['start', 'story', 'ending']),
      synopsis: z.string().describe('视觉化的事件梗概，60–150 字'),
      scene: z.string().describe('主要场景名（来自 scenes），没有则为空字符串'),
      characters: z.array(z.string()).describe('出场人物名'),
      endingType: z.enum(['good', 'normal', 'bad', 'hidden', 'none']),
      choices: z.array(
        z.object({
          label: z.string().describe('选项文案，15 字以内'),
          target: z.string().describe('目标节点 key'),
          conditions: z.array(CondSchema),
          condMode: z.enum(['all', 'any']),
          lockMode: z.enum(['lock', 'hide']),
          effects: z.array(EffectSchema),
        }),
      ),
    }),
  ),
});
export type GraphOutput = z.infer<typeof GraphSchema>;

const ShotSchema = z.object({
  camera: z.string().describe('唯一一种运镜：固定镜头/缓慢推近/缓慢拉远/向右摇/向左平移/环绕/跟随/升镜头/变焦…'),
  shotSize: z.string().describe('远景/全景/中景/近景/特写'),
  angle: z.string().describe('视角，如平视/过肩/低机位仰拍/航拍，可为空字符串'),
  action: z.string().describe('主体动作与表情：肢体细化+程度量化，情绪外化'),
  location: z.string().describe('场景内的位置或空间变化，可为空字符串'),
  blocking: z.string().describe('站位与调度：每个出镜人物的画面位置（左/中/右 × 前/中/后景）、朝向、移动路线、与道具的接触；用人物名，不写外貌'),
  reverse: z.boolean().describe('是否为反打视角（机位朝向场景主视角的反方向，例如从店内看向门口）'),
  dialogue: z.array(z.object({ speaker: z.string(), text: z.string(), tone: z.string() })),
  sfx: z.string().describe('音效，可为空字符串'),
  music: z.string().describe('背景音乐，可为空字符串'),
});

export const StoryboardSchema = z.object({
  segments: z.array(
    z.object({
      title: z.string(),
      beat: z.string().describe('本片段发生了什么（朴素描述，40–120 字）'),
      durationSec: z.number().describe('建议时长（秒）'),
      characters: z.array(z.string()).describe('本片段出场人物名'),
      continuesPrevious: z.boolean().describe('是否与同节点上一片段是同一个连续镜头（中间没有切镜/转场）；第一个片段填 false'),
      startState: z.string().describe('开场状态（连戏表）：每个出场人物的位置、朝向、姿态、手持道具、服装/妆容状态，承接上一片段结束时的状态，80 字以内'),
      shots: z.array(ShotSchema).describe('2–4 个镜头'),
    }),
  ),
});
export type StoryboardOutput = z.infer<typeof StoryboardSchema>;

export const ScriptSchema = z.object({
  taskType: z.enum(['t2v', 'reference', 'first_frame', 'first_last_frame', 'edit', 'extend']),
  path: z.enum(['A', 'B']),
  setting: z.string().describe('路径B第一段的一句话总体设定（场景+氛围+光影）；路径A可为空'),
  subjectDefs: z.array(z.string()).describe('主体定义句，如"将@图片1中穿米白色风衣、齐肩短发的女人定义为林夏"'),
  materialNotes: z.array(z.string()).describe('素材用途声明，如"运镜参考@视频1的中景推拉"、"环境音色参考@音频1"'),
  body: z.string().describe('路径A的主体句（任务句式+场景+动作）；路径B为空字符串'),
  shots: z.array(z.object({ camera: z.string(), shotSize: z.string(), text: z.string().describe('不含"镜头N："前缀的完整镜头描述') })),
  style: z.string().describe('整体美术调性与光影色调，如"全程烟雨江湖电影感，冷调低饱和，电影胶片质感"；不要写约束包'),
  quality: z.string().describe('画质描述，默认"高清，细节丰富，电影质感，色彩自然，光影柔和"'),
  packs: z.object({
    quality: z.boolean(),
    stability: z.boolean(),
    noSubtitle: z.boolean(),
    noWatermark: z.boolean(),
    antiTwin: z.boolean(),
    positional: z.string(),
  }),
  extraConstraints: z.array(z.string()),
  report: z.object({
    filled: z.array(z.string()).describe('已自动补全的非关键缺失'),
    issues: z.array(z.string()).describe('原始输入中检出的病灶'),
    principles: z.array(z.string()).describe('应用的优化原则名'),
  }),
  questions: z.array(z.object({ question: z.string(), options: z.array(z.string()) })).describe('仅关键歧义时提出，否则为空数组'),
});
export type ScriptOutput = z.infer<typeof ScriptSchema>;

export const ReviseNodeSchema = z.object({
  title: z.string(),
  synopsis: z.string(),
  choices: z.array(z.object({ label: z.string(), target: z.string().describe('目标节点 key，必须是已有节点') })),
});
export type ReviseNodeOutput = z.infer<typeof ReviseNodeSchema>;

// ============ 元素设计（剧本确定后，按剧本约束设计外观与音色） ============
export const AssetDesignSchema = z.object({
  characters: z.array(
    z.object({
      name: z.string(),
      features: z.string().describe('2–3 个清晰、稳定的静态视觉特征（服饰/发型/标志配饰），逗号分隔，供视频提示词做主体定义'),
      appearance: z
        .string()
        .describe('面部与发型设定 50–100 字（不写服装）：年龄感、脸型与五官的原创辨识点（如眉尾浅疤、左眼下小痣）、发型发色、妆容；原创面孔，不像任何真实明星或已有角色'),
      outfit: z.string().describe('服装设定 40–100 字（不写面部）：上装/下装/外套的款式、颜色与材质，配饰与鞋；整部作品中保持不变的那一套'),
      build: z.string().describe('身高体型，如"偏瘦高挑，约 175cm"'),
      voice: z.string().describe('音色描述，如"清亮带一点沙哑的青年女声，语速偏快"'),
    }),
  ),
  scenes: z.array(
    z.object({
      name: z.string(),
      features: z.string().describe('空间结构与标志性陈设，2–3 个特征'),
      description: z.string().describe('光线、时间与氛围，60 字以内'),
      layout: z.string().describe('空间布局：入口位置、主要陈设与相对方位、光源方向，60 字以内（与分镜中的站位一致）'),
    }),
  ),
  props: z
    .array(z.object({ name: z.string(), features: z.string().describe('材质、颜色、形状等稳定特征'), description: z.string() }))
    .describe('0–4 个在多个镜头中出现、需要保持外观一致的关键道具'),
});
export type AssetDesignOutput = z.infer<typeof AssetDesignSchema>;

// ============ 关键帧画格（漫画式剧情预览） ============
export const KeyframePlanSchema = z.object({
  panels: z.array(
    z.object({
      kind: z.enum(['segment', 'choice', 'ending', 'beat']).describe('站位板模式下不要输出 segment（站位板由分镜自动生成）'),
      segment: z.number().describe('所在片段序号（从 1 开始）；kind=segment 时表示该画格是这个片段的首帧'),
      caption: z.string().describe('画格文字：旁白或一句台词，30 字以内'),
      prompt: z
        .string()
        .describe('画面描述 80–180 字：人物（用名字）+ 动作姿态与表情 + 人物位置关系 + 环境与道具 + 景别/机位 + 光影；不写画风，不写参考图编号'),
      characters: z.array(z.string()).describe('画面中出现的人物名'),
      scene: z.string().describe('场景名，没有则为空字符串'),
      props: z.array(z.string()).describe('画面中出现的关键道具名'),
    }),
  ),
});
export type KeyframePlanOutput = z.infer<typeof KeyframePlanSchema>;

// ============ 视频失败诊断 ============
export const DiagnoseSchema = z.object({
  summary: z.string().describe('面向创作者的中文诊断：最可能的失败原因（结合错误码、提示词、素材与上下文），60–150 字'),
  actions: z
    .array(
      z.object({
        type: z.enum(['retry', 'rewrite_script', 'regenerate_keyframe', 'drop_continuity', 'drop_media_refs', 'shorten', 'manual']),
        instruction: z.string().describe('具体修改要求（给脚本改写 Agent / 生图 Agent 的指令；manual 时写给创作者的处理建议；其他可为空字符串）'),
      }),
    )
    .describe('1–3 个修复动作，按执行顺序排列'),
});
export type DiagnoseOutput = z.infer<typeof DiagnoseSchema>;
