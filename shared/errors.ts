// 生成失败的错误分类：把火山方舟（Seedance / Seedream）、Sand AI 与阿里云百炼（万相）返回的错误码翻译成中文原因与修复方向。
// 错误码来源：火山方舟官方《错误码》文档（docs.volcengine.com/docs/zh/ark/error-codes.md）、
// 阿里云百炼《错误码》文档（help.aliyun.com/zh/model-studio/error-code）。
import type { RepairActionType } from './types';

export type FailureCategory =
  | 'auth' // 鉴权失败
  | 'billing' // 欠费 / 额度用尽 / 安心体验模式暂停
  | 'model_access' // 模型未开通 / 不存在 / 无权限
  | 'rate_limit' // 限流、并发、排队上限、服务繁忙
  | 'server' // 服务端临时错误
  | 'network' // 网络/超时
  | 'input_text' // 输入文本审核未通过
  | 'input_text_copyright'
  | 'input_image' // 输入图片审核未通过
  | 'input_image_copyright'
  | 'input_real_person' // 输入图片/视频含真人
  | 'input_media' // 输入视频/音频审核未通过
  | 'output_moderation' // 生成结果审核未通过
  | 'output_copyright' // 生成结果疑似涉及版权
  | 'task_type' // 任务类型判定冲突
  | 'invalid_param' // 参数不合法
  | 'reference' // 平台侧：引用的尾帧/视频不可用
  | 'unknown';

export interface FailureInfo {
  code: string | null;
  category: FailureCategory;
  /** 一句话中文原因 */
  title: string;
  /** 详细解释（为什么会出现、和什么有关） */
  explain: string;
  /** 可以原样重试（临时错误） */
  retryable: boolean;
  /** 必须由创作者处理（账号、额度、模型开通等），自动修复无意义 */
  humanRequired: boolean;
  /** 建议的修复方向（自动修复可选用的动作） */
  actions: RepairActionType[];
  /** 给创作者的中文建议 */
  tips: string[];
}

const INFO: Record<FailureCategory, Omit<FailureInfo, 'code' | 'category'>> = {
  auth: {
    title: 'API Key 无效或缺失',
    explain: '渠道拒绝了请求携带的凭证。',
    retryable: false,
    humanRequired: true,
    actions: ['manual'],
    tips: ['到「设置」检查对应渠道的 API Key 并点击测试连接'],
  },
  billing: {
    title: '账号欠费或额度已用尽',
    explain: '账号余额不足、免费额度耗尽，或触发了「安心体验模式」的用量上限，模型服务已暂停。',
    retryable: false,
    humanRequired: true,
    actions: ['manual'],
    tips: ['到火山方舟控制台充值，或在「开通管理」中调整 / 关闭安心体验模式后重试', '万相：到阿里云账户充值，或在百炼控制台关闭「免费额度用完即停」'],
  },
  model_access: {
    title: '模型未开通或无权访问',
    explain: '账号尚未开通该模型服务，或 Model ID / Endpoint ID 填写有误。',
    retryable: false,
    humanRequired: true,
    actions: ['manual'],
    tips: ['到火山方舟控制台「开通管理」或百炼模型广场开通对应模型', '到「设置」核对模型 ID 与百炼业务空间 / 地域'],
  },
  rate_limit: {
    title: '请求过于频繁或排队任务过多',
    explain: '触发了 RPM / IPM / 并发 / 排队任务数等限流，属于临时状态。',
    retryable: true,
    humanRequired: false,
    actions: ['retry'],
    tips: ['稍后自动重试即可'],
  },
  server: {
    title: '服务端繁忙或临时错误',
    explain: '服务资源紧张或内部错误，属于临时状态。',
    retryable: true,
    humanRequired: false,
    actions: ['retry'],
    tips: ['稍后自动重试即可'],
  },
  network: {
    title: '网络错误或请求超时',
    explain: '与模型服务的连接中断或超时。',
    retryable: true,
    humanRequired: false,
    actions: ['retry'],
    tips: ['检查网络后重试'],
  },
  input_text: {
    title: '提示词审核未通过',
    explain: '输入文本中可能有被判定为敏感的词语（暴力、血腥、违规等）。',
    retryable: false,
    humanRequired: false,
    actions: ['rewrite_script'],
    tips: ['改写可能触发审核的词语，用更含蓄的视觉化描述代替直白的暴力/血腥描写'],
  },
  input_text_copyright: {
    title: '提示词疑似涉及版权',
    explain: '输入文本中出现了知名作品、角色、品牌或真实人物等可能涉及版权的内容。',
    retryable: false,
    humanRequired: false,
    actions: ['rewrite_script'],
    tips: ['去掉知名作品名、角色名、招式名、品牌与真实人名，改成原创描述'],
  },
  input_image: {
    title: '参考图审核未通过',
    explain: '某张参考图（关键帧、角色图或上一片段尾帧）被判定为可能含敏感内容。',
    retryable: false,
    humanRequired: false,
    actions: ['regenerate_keyframe', 'drop_continuity', 'drop_media_refs'],
    tips: ['替换或重新生成相关参考图'],
  },
  input_image_copyright: {
    title: '参考图疑似涉及版权',
    explain: '某张参考图与已有作品（影视剧照、动漫角色等）过于相似。',
    retryable: false,
    humanRequired: false,
    actions: ['regenerate_keyframe', 'drop_continuity'],
    tips: ['重新生成更具原创辨识度的关键帧 / 角色图'],
  },
  input_real_person: {
    title: '参考图疑似包含真人',
    explain: 'Seedance 不接受含真人人脸的参考图；写实风格的生成图也可能被误判为真人照片。',
    retryable: false,
    humanRequired: false,
    actions: ['regenerate_keyframe', 'drop_continuity'],
    tips: ['使用模型生成的虚拟形象，或把视觉风格调整得不那么像实拍照片'],
  },
  input_media: {
    title: '参考视频或音频审核未通过',
    explain: '参考视频 / 音频可能含敏感内容、真人或受版权保护的内容。',
    retryable: false,
    humanRequired: false,
    actions: ['drop_media_refs', 'drop_continuity'],
    tips: ['替换或去掉参考视频 / 音频'],
  },
  output_moderation: {
    title: '生成的视频审核未通过',
    explain: '视频已生成，但输出审核认为画面或声音可能含敏感内容（多与打斗、血腥、惊悚表现有关）。',
    retryable: false,
    humanRequired: false,
    actions: ['rewrite_script', 'regenerate_keyframe'],
    tips: ['弱化暴力、血腥、惊吓等表现，改用暗示、留白与情绪外化'],
  },
  output_copyright: {
    title: '生成的视频疑似涉及版权',
    explain:
      '视频已生成，但输出审核认为画面可能与已有作品或真人相似（常见于写实人脸像某位演员、画面像某部影视剧/动漫，或脚本里出现了知名 IP 的词语）。同样的首帧和脚本重试通常还会被拦。',
    retryable: false,
    humanRequired: false,
    actions: ['drop_continuity', 'regenerate_keyframe', 'rewrite_script'],
    tips: ['不再沿用可能“撞脸”的上一片段尾帧', '重新生成更具原创辨识度的关键帧/角色形象', '去掉可能联想到知名作品的词语与造型'],
  },
  task_type: {
    title: '任务类型判定冲突',
    explain: '提示词写法与素材组合让模型判定出的任务类型和请求不一致（例如编辑任务里写了“参考@视频1”）。',
    retryable: false,
    humanRequired: false,
    actions: ['rewrite_script', 'drop_media_refs'],
    tips: ['按平台判定的任务类型重写提示词，检查素材引用写法'],
  },
  invalid_param: {
    title: '请求参数不合法',
    explain: '时长、分辨率、素材数量或格式不符合模型要求。',
    retryable: false,
    humanRequired: false,
    actions: ['drop_media_refs', 'shorten', 'rewrite_script'],
    tips: ['检查片段参数与素材数量'],
  },
  reference: {
    title: '引用的素材不可用',
    explain: '上一片段的尾帧或引用的视频已失效 / 尚未生成成功。',
    retryable: false,
    humanRequired: false,
    actions: ['drop_continuity'],
    tips: ['改为独立生成，或先重新生成上一片段'],
  },
  unknown: {
    title: '未知错误',
    explain: '无法从错误信息判断原因。',
    retryable: true,
    humanRequired: false,
    actions: ['retry', 'rewrite_script'],
    tips: ['查看原始错误信息'],
  },
};

/** 按错误码前缀匹配（先长后短） */
const CODE_RULES: [RegExp, FailureCategory][] = [
  [/^OutputVideoSensitiveContentDetected\.PolicyViolation|^OutputAudioSensitiveContentDetected\.PolicyViolation|^OutputImageSensitiveContentDetected\.PolicyViolation/, 'output_copyright'],
  [/^Output(Video|Audio|Image|Text)SensitiveContentDetected|^Output(Image|Text|Video)RiskDetection/, 'output_moderation'],
  [/^Input(Image|Video)SensitiveContentDetected\.PrivacyInformation/, 'input_real_person'],
  [/^InputImageSensitiveContentDetected\.PolicyViolation/, 'input_image_copyright'],
  [/^InputImageSensitiveContentDetected|^InputImageRiskDetection/, 'input_image'],
  [/^Input(Video|Audio)SensitiveContentDetected/, 'input_media'],
  [/^InputTextSensitiveContentDetected\.PolicyViolation/, 'input_text_copyright'],
  [/^InputTextSensitiveContentDetected|^SensitiveContentDetected|^InputTextRiskDetection/, 'input_text'],
  [/^InvalidParameter\.TaskType/, 'task_type'],
  [/^InvalidParameter|^MissingParameter|^InvalidImageURL/, 'invalid_param'],
  [/^AuthenticationError|^InvalidAccountStatus/, 'auth'],
  [/^AccountOverdueError|^OperationDenied\.ServiceOverdue|^SetLimitExceeded|^AccountQuotaExceeded|^ModelAccountTpdRateLimitExceeded/, 'billing'],
  [/^ModelNotOpen|^InvalidEndpointOrModel|^OperationDenied\.ServiceNotOpen|^OperationDenied\.PermissionDenied|^AccessDenied/, 'model_access'],
  [/RateLimitExceeded|^ServerOverloaded|^RequestBurstTooFast|ConcurrentRequestsLimitExceeded|^TooManyRequests/, 'rate_limit'],
  [/^InternalServiceError|^ServiceUnavailable|^InternalError/, 'server'],
  // 阿里云百炼（万相）
  [/^DataInspectionFailed|^InvalidParameter\.DataInspection/, 'input_text'], // 输入/输出由 classifyFailure 按错误信息再区分
  [/^IPInfringementSuspect/, 'input_text_copyright'],
  [/^InvalidApiKey/, 'auth'],
  [/^Arrearage|^AllocationQuota\.FreeTierOnly|^PrepaidBillOverdue|^PostpaidBillOverdue|^CommodityNotPurchased/, 'billing'],
  [/^ModelNotFound|^Model\.AccessDenied/, 'model_access'],
  [/^Throttling/, 'rate_limit'],
  [/^RequestTimeOut|^ResponseTimeout/, 'server'],
  [/^InvalidFile|^InvalidFileUrl|^BadRequest/, 'invalid_param'],
];

const CODE_RE = /\b((?:[A-Z][a-zA-Z]+)(?:\.[A-Z][a-zA-Z]+)*)\b/g;

/** 从错误文本中提取最可能的错误码（如 OutputVideoSensitiveContentDetected.PolicyViolation） */
export function extractErrorCode(error: string): string | null {
  for (const m of error.matchAll(CODE_RE)) {
    const c = m[1];
    if (CODE_RULES.some(([re]) => re.test(c)) || /^QuotaExceeded$/.test(c)) return c;
  }
  return null;
}

export function classifyFailure(error: string | null | undefined): FailureInfo {
  const text = String(error ?? '');
  const code = extractErrorCode(text);
  let category: FailureCategory = 'unknown';
  if (code) {
    if (code === 'QuotaExceeded') category = /排队|queue/i.test(text) ? 'rate_limit' : 'billing';
    else if (/^DataInspectionFailed|DataInspection$/.test(code)) category = /Output data/i.test(text) ? 'output_moderation' : /image|图/i.test(text) ? 'input_image' : 'input_text';
    else category = CODE_RULES.find(([re]) => re.test(code))?.[1] ?? 'unknown';
  } else if (/尾帧不可用|引用的视频不可用|引用的生成结果不存在|必须是公网 URL|素材文件不存在/.test(text)) category = 'reference';
  else if (/copyright|版权/i.test(text)) category = /output|生成的/i.test(text) ? 'output_copyright' : 'input_text_copyright';
  else if (/real person|真人/i.test(text)) category = 'input_real_person';
  else if (/sensitive|敏感|审核/i.test(text)) category = /output|生成的/i.test(text) ? 'output_moderation' : 'input_text';
  else if (/\b401\b|unauthori[sz]ed|鉴权/i.test(text)) category = 'auth';
  else if (/\b403\b|forbidden/i.test(text)) category = 'model_access';
  else if (/\b429\b|rate limit|too many/i.test(text)) category = 'rate_limit';
  else if (/\b5\d\d\b|overload|internal/i.test(text)) category = 'server';
  else if (/timeout|timed out|ECONN|ETIMEDOUT|fetch failed|socket|network|超时/i.test(text)) category = 'network';
  else if (/expired|超时未完成/i.test(text)) category = 'server';
  return { code, category, ...INFO[category] };
}

export const CATEGORY_LABEL: Record<FailureCategory, string> = Object.fromEntries(Object.entries(INFO).map(([k, v]) => [k, v.title])) as Record<FailureCategory, string>;

export const REPAIR_LABEL: Record<RepairActionType, string> = {
  retry: '原样重试',
  rewrite_script: '重写视频脚本',
  regenerate_keyframe: '重新生成关键帧',
  drop_continuity: '取消承接上一片段',
  drop_media_refs: '精简参考素材',
  shorten: '缩短时长',
  manual: '需要人工处理',
};
