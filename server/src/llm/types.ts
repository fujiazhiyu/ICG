import type { z } from 'zod';
import type { Effort, LlmChannelKey } from '../../../shared/llm';

export type { Effort };

export interface JsonCall<T> {
  name: string;
  system: string;
  user: string;
  schema: z.ZodType<T>;
  effort?: Effort;
  maxTokens?: number;
  /** 指定渠道（默认使用设置中生效的渠道） */
  channel?: LlmChannelKey;
  onProgress?: (info: { chars: number; phase: string }) => void;
  signal?: AbortSignal;
}

export interface JsonResult<T> {
  data: T;
  provider: string;
  model: string;
  repaired: boolean;
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface CallText {
  text: string;
  model: string;
}

/** 渠道不支持原生 JSON Schema 约束时，把 Schema 写进系统提示词（DeepSeek 的 JSON Output 也要求提示词含 json 字样） */
export function schemaInstruction(schema: Record<string, unknown>): string {
  return `【输出格式】只输出一个 JSON 对象（不要 Markdown 代码块，不要任何解释），必须符合下面的 JSON Schema，所有字段都要出现：\n${JSON.stringify(schema)}`;
}
