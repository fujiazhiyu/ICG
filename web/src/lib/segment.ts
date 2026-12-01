// 片段编译（实现位于 shared/segment.ts，前端与服务端队列共用）+ 前端展示工具
export { compileSegment, isActive, lintCounts, segmentParams, selectedTake, type SegmentCompiled } from '../../../shared/segment';

export const STATUS_LABEL: Record<string, string> = {
  submitting: '提交中',
  queued: '排队中',
  running: '生成中',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消',
  expired: '已超时',
};

/** 高亮提示词中的引用与特殊符号 */
export function highlightPrompt(text: string): { t: string; c?: string }[] {
  const re = /(镜头\s*\d+\s*[:：])|(@?(?:图片|视频|音频)\s*\d+)|(\{[^}]*\})|(<[^>]*>)|(（[^）]*）)|(【[^】]*】)/g;
  const out: { t: string; c?: string }[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) out.push({ t: text.slice(last, m.index) });
    const c = m[1] ? 'tok-shot' : m[2] ? 'tok-ref' : m[3] ? 'tok-line' : m[4] ? 'tok-sfx' : m[5] ? 'tok-music' : 'tok-sub';
    out.push({ t: m[0], c });
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push({ t: text.slice(last) });
  return out;
}
