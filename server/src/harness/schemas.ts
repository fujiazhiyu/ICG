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
        features: z.string().describe('2–3 个稳定静态视觉特征，逗号分隔，如"齐肩黑短发，米白色风衣，银色细框眼镜"'),
        description: z.string().describe('性格与背景，60 字以内'),
        voice: z.string().describe('音色描述，如"清亮带一点沙哑的青年女声，语速偏快"'),
      }),
    )
    .describe('2–5 个角色'),
  scenes: z
    .array(z.object({ name: z.string(), features: z.string().describe('空间结构与标志性陈设，2–3 个特征'), description: z.string().describe('光线、时间与氛围') }))
    .describe('2–6 个主要场景'),
  props: z.array(z.object({ name: z.string(), features: z.string(), description: z.string() })).describe('0–3 个关键道具'),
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
    .describe('0–3 个数值/标记变量'),
});
export type PlanOutput = z.infer<typeof PlanSchema>;

const CondSchema = z.object({ variable: z.string().describe('变量名'), op: z.enum(['>=', '<=', '>', '<', '==', '!=']), value: z.number() });
const EffectSchema = z.object({ variable: z.string(), op: z.enum(['add', 'set']), value: z.number() });

export const GraphSchema = z.object({
  nodes: z.array(
    z.object({
      key: z.string().describe('唯一键，如 n1、n2'),
      title: z.string().describe('节点标题，10 字以内'),
      kind: z.enum(['start', 'story', 'ending']),
      synopsis: z.string().describe('视觉化的事件梗概，60–150 字'),
      scene: z.string().describe('主要场景名（来自元素库），没有则为空字符串'),
      characters: z.array(z.string()).describe('出场角色名（来自元素库）'),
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
  location: z.string().describe('位置或空间变化，可为空字符串'),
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
      characters: z.array(z.string()),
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
