// 视频失败诊断 Agent：结合错误码分类、提示词、素材与上下文判断失败原因，给出可执行的修复动作
import type { RepairAction, RepairActionType, RepairRecord } from '../../../shared/types';
import type { FailureInfo } from '../../../shared/errors';
import { REPAIR_LABEL } from '../../../shared/errors';
import { llmJson } from '../llm';
import { DiagnoseSchema } from './schemas';

export interface DiagnoseInput {
  error: string;
  info: FailureInfo;
  prompt: string;
  taskType: string;
  materials: { token: string; purpose: string; label: string; source: string }[];
  continuity: string;
  hasKeyframe: boolean;
  segment: { node: string; title: string; beat: string };
  visualStyle: string;
  history: RepairRecord[];
  allowed: RepairActionType[];
}

const ACTION_DESC: Record<RepairActionType, string> = {
  retry: '原样重试（只适用于限流、服务繁忙、网络等临时错误）',
  rewrite_script: '按 instruction 重写该片段的视频创作脚本（instruction 写清要删改的词语、要弱化或替换的表现）',
  regenerate_keyframe: '按 instruction 重新生成该片段的关键帧（首帧参考图），如让人物面孔更具原创辨识度、改变构图或去掉敏感元素',
  drop_continuity: '取消承接上一片段的尾帧，改为用本片段自己的关键帧独立生成（上一片段尾帧可能含有问题画面时使用）',
  drop_media_refs: '去掉参考视频/音频与非必要的参考图，只保留首帧、角色与场景图',
  shorten: '缩短片段时长（动作过多或参数超限时）',
  manual: '无法自动修复，需要创作者处理（instruction 写清处理建议）',
};

export async function runDiagnose(input: DiagnoseInput): Promise<{ summary: string; actions: RepairAction[] }> {
  const system = `你是 AI 视频生成（Seedance 2.0 / MAGI-2）的故障诊断专家。一个片段的视频生成失败了，请结合错误码、提示词、素材与上下文判断最可能的原因，并从允许的修复动作中选择 1–3 个按顺序执行，让下一次生成成功。

诊断要点：
- 输出审核类错误（OutputVideo…）说明视频已经生成，是画面/声音被判定有问题：版权类（PolicyViolation）多因写实人脸像真实演员、画面像已有影视/动漫作品，或提示词含知名 IP 联想词；同样的首帧和提示词重试几乎一定会再次失败，必须改变输入。
- 若片段承接了上一片段的尾帧，有问题的画面（例如“撞脸”的人物）会被一路继承，优先考虑 drop_continuity，并配合重新生成关键帧。
- 输入审核类错误（Input…）指出了是哪种输入（文本/图片/视频/音频）出了问题，针对那一类输入修改。
- 参考修复历史：已经尝试过且仍然失败的动作不要原样重复，要升级修改力度（例如更换更原创的面孔描述、换掉可能敏感的情节表现）。
- 修改脚本时保持剧情含义不变，只调整表现方式与措辞。

允许的修复动作：
${input.allowed.map((a) => `- ${a}：${ACTION_DESC[a]}`).join('\n')}

只输出符合 JSON Schema 的 JSON。`;
  const user = JSON.stringify(
    {
      错误原文: input.error,
      错误码: input.info.code ?? '（未识别）',
      错误分类: `${input.info.title}：${input.info.explain}`,
      任务类型: input.taskType,
      承接方式: input.continuity,
      是否有本片段关键帧: input.hasKeyframe,
      作品视觉风格: input.visualStyle,
      片段: input.segment,
      提示词: input.prompt,
      素材: input.materials,
      修复历史: input.history.map((h) => ({ 错误: h.category, 诊断: h.summary, 动作: h.actions.map((a) => `${REPAIR_LABEL[a.type]}${a.instruction ? `：${a.instruction}` : ''}`) })),
    },
    null,
    1,
  );
  const r = await llmJson({ name: 'diagnose', system, user, schema: DiagnoseSchema, effort: 'low' });
  const actions = r.data.actions.filter((a) => input.allowed.includes(a.type)).slice(0, 3);
  return { summary: r.data.summary, actions: actions.length ? actions : [{ type: 'manual', instruction: r.data.summary }] };
}

/** 无 LLM 或诊断失败时的规则修复方案 */
export function ruleRepair(info: FailureInfo, allowed: RepairActionType[], attempt: number): { summary: string; actions: RepairAction[] } {
  const ip = '去掉可能联想到知名影视、动漫、游戏作品或真实人物的称呼与造型描述，换成原创的描述';
  const face = '人物面孔更具原创辨识度（加入独特的面部特征），避免与真实演员或已有角色相似，光影更电影美术化';
  const soften = '弱化暴力、血腥、惊吓等直接表现，改用暗示、留白与情绪外化，保持剧情含义不变';
  const plans: Record<string, RepairAction[]> = {
    output_copyright: [
      { type: 'drop_continuity', instruction: '' },
      { type: 'regenerate_keyframe', instruction: face },
      { type: 'rewrite_script', instruction: ip },
    ],
    input_text_copyright: [{ type: 'rewrite_script', instruction: ip }],
    input_image_copyright: [
      { type: 'drop_continuity', instruction: '' },
      { type: 'regenerate_keyframe', instruction: face },
    ],
    input_real_person: [
      { type: 'drop_continuity', instruction: '' },
      { type: 'regenerate_keyframe', instruction: `${face}；画面更具绘画质感，不像实拍照片` },
    ],
    output_moderation: [
      { type: 'rewrite_script', instruction: soften },
      { type: 'regenerate_keyframe', instruction: '去掉画面中的血迹、武器特写等敏感元素' },
    ],
    input_text: [{ type: 'rewrite_script', instruction: `${soften}；替换可能被判定为敏感的词语` }],
    input_image: [
      { type: 'drop_continuity', instruction: '' },
      { type: 'regenerate_keyframe', instruction: '去掉画面中可能敏感的元素' },
      { type: 'drop_media_refs', instruction: '' },
    ],
    input_media: [{ type: 'drop_media_refs', instruction: '' }],
    task_type: [{ type: 'rewrite_script', instruction: '严格按平台给定的任务类型书写，检查素材引用写法（编辑/延长任务不要写“参考@视频N”）' }],
    invalid_param: [
      { type: 'drop_media_refs', instruction: '' },
      { type: 'shorten', instruction: '' },
    ],
    reference: [{ type: 'drop_continuity', instruction: '' }],
  };
  let actions = (plans[info.category] ?? (attempt === 0 ? [{ type: 'retry', instruction: '' }] : [{ type: 'rewrite_script', instruction: '精简提示词，减少同时发生的动作' }])) as RepairAction[];
  actions = actions.filter((a) => allowed.includes(a.type));
  if (!actions.length) actions = [{ type: 'manual', instruction: info.tips.join('；') }];
  return { summary: `${info.title}。${info.explain}`, actions };
}
