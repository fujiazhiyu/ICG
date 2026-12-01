// 视频生成队列（服务端无人值守）：
// - 按剧情顺序扫描片段；承接上一片段的片段自动等待上一片段完成，其余片段并行提交（受并发上限约束）
// - 失败后先按错误码分类：账号/额度类直接停下提示；限流/繁忙类退避重试；内容类交给诊断 Agent 给出修复动作并执行，再重新提交
// - 每个片段自动修复次数有上限，超过后标记为“需要人工处理”，不阻塞其他片段
import type { Generation, Project, RepairAction, RepairActionType, RepairRecord, Segment, StoryNode } from '../../../shared/types';
import { classifyFailure, REPAIR_LABEL, type FailureInfo } from '../../../shared/errors';
import { compileSegment, isActive, selectedTake } from '../../../shared/segment';
import { segmentKeyframe, syncAutoMaterials } from '../../../shared/inputs';
import { clampDuration, getModel } from '../../../shared/models';
import { storyOrder } from '../../../shared/pipeline';
import { listGenerations, updateProject } from '../db';
import { llmAvailable } from '../llm';
import { settings } from '../config';
import { createGeneration } from '../video/service';
import { runScript, scriptRequestForSegment } from '../harness/stages';
import { ruleRepair, runDiagnose } from '../harness/diagnose';
import { generateKeyframeImage } from './images';
import type { StageCtx } from './runner';

const MAX_ACTIVE = 4;
const TICK_MS = Number(process.env.PIPELINE_TICK_MS || 3000);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function findSeg(p: Project, nodeId: string, segId: string): { node: StoryNode; seg: Segment } | null {
  const node = p.nodes.find((n) => n.id === nodeId);
  const seg = node?.segments.find((s) => s.id === segId);
  return node && seg ? { node, seg } : null;
}

function updSeg(projectId: string, nodeId: string, segId: string, fn: (seg: Segment, d: Project, node: StoryNode) => void | boolean) {
  updateProject(projectId, (d) => {
    const f = findSeg(d, nodeId, segId);
    if (!f) return false;
    return fn(f.seg, d, f.node);
  });
}

const FAILED = new Set(['failed', 'expired', 'cancelled']);

function latestTake(seg: Segment, gens: Map<string, Generation>): Generation | null {
  const list = seg.takeIds.map((id) => gens.get(id)).filter(Boolean) as Generation[];
  return list.sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;
}

/** 片段可选用的修复动作（按当前条件过滤） */
function allowedActions(p: Project, node: StoryNode, seg: Segment, info: FailureInfo): RepairActionType[] {
  const hasPrev = seg.continuity !== 'none';
  const kf = segmentKeyframe(node, seg.id);
  const canImage = settings().imageMode !== 'off' && !!kf;
  const all: RepairActionType[] = ['rewrite_script', 'manual'];
  if (canImage) all.push('regenerate_keyframe');
  if (hasPrev) all.push('drop_continuity');
  if (seg.materials.some((m) => m.kind !== 'image') || seg.materials.length > 6) all.push('drop_media_refs');
  if ((seg.params.duration ?? seg.durationSec) > getModel(seg.params.model ?? p.settings.defaultModel).durationRange[0] + 2) all.push('shorten');
  if (info.retryable || info.category === 'unknown') all.push('retry');
  return all;
}

/** 执行修复动作，返回实际执行的动作（无法执行的动作会被跳过） */
async function applyActions(ctx: StageCtx, nodeId: string, segId: string, actions: RepairAction[]): Promise<RepairAction[]> {
  const done: RepairAction[] = [];
  let needRewrite = false;
  const rewrite: string[] = [];
  for (const a of actions) {
    if (a.type === 'retry') done.push(a);
    else if (a.type === 'manual') {
      updSeg(ctx.projectId, nodeId, segId, (s) => void (s.attention = a.instruction || '需要人工处理'));
      done.push(a);
    } else if (a.type === 'drop_continuity') {
      updSeg(ctx.projectId, nodeId, segId, (s, d, n) => {
        if (s.continuity === 'none') return false;
        s.continuity = 'none';
        s.materials = syncAutoMaterials(d, n, s);
      });
      needRewrite = true;
      rewrite.push('承接方式已改为独立生成（不再引用上一片段尾帧），按新的素材清单书写首帧与主体定义');
      done.push(a);
    } else if (a.type === 'drop_media_refs') {
      updSeg(ctx.projectId, nodeId, segId, (s) => {
        const keep = new Set(['first_frame', 'last_frame', 'face', 'full', 'character', 'scene']);
        const before = s.materials.length;
        s.materials = s.materials.filter((m) => m.kind === 'image' && keep.has(m.purpose)).slice(0, 6);
        return s.materials.length !== before;
      });
      needRewrite = true;
      rewrite.push('参考素材已精简，按新的素材清单书写');
      done.push(a);
    } else if (a.type === 'shorten') {
      updSeg(ctx.projectId, nodeId, segId, (s, d) => {
        const model = s.params.model ?? d.settings.defaultModel;
        const cur = s.params.duration ?? s.durationSec;
        s.params.duration = clampDuration(model, cur - 3);
      });
      done.push(a);
    } else if (a.type === 'regenerate_keyframe') {
      const p = ctx.project();
      const f = findSeg(p, nodeId, segId);
      const kf = f && segmentKeyframe(f.node, segId);
      if (!kf) continue;
      try {
        await generateKeyframeImage(ctx.projectId, nodeId, kf.id, a.instruction);
        done.push(a);
      } catch (e) {
        ctx.log(`关键帧重新生成失败：${(e as Error).message}`, 'warn');
      }
    } else if (a.type === 'rewrite_script') {
      needRewrite = true;
      if (a.instruction) rewrite.push(a.instruction);
      done.push(a);
    }
  }
  if (needRewrite) {
    const p = ctx.project();
    const req = scriptRequestForSegment(p, nodeId, segId, { instruction: rewrite.join('；') });
    const r = await runScript(req, () => {});
    updSeg(ctx.projectId, nodeId, segId, (s) => void (s.script = { ...r.script, promptOverride: null }));
  }
  return done;
}

/** 诊断并修复一个失败的片段 */
async function repair(ctx: StageCtx, nodeId: string, segId: string, take: Generation | null, error: string, attempt: number): Promise<RepairRecord> {
  const p = ctx.project();
  const f = findSeg(p, nodeId, segId)!;
  const info = classifyFailure(error);
  const allowed = allowedActions(p, f.node, f.seg, info);
  let plan: { summary: string; actions: RepairAction[] };
  let by: RepairRecord['by'] = 'rules';
  if (llmAvailable() && !info.retryable) {
    try {
      const gens = new Map(listGenerations({ projectId: ctx.projectId }).map((g) => [g.id, g]));
      const c = compileSegment(p, f.node, f.seg, gens);
      plan = await runDiagnose({
        error,
        info,
        prompt: take?.prompt || c.prompt,
        taskType: take?.taskType || c.taskType,
        materials: c.materials.map((m) => ({ token: m.token, purpose: m.purpose, label: m.label, source: m.source.type })),
        continuity: f.seg.continuity === 'none' ? '独立生成' : f.seg.continuity === 'reference' ? '参考承接上一片段尾帧' : '严格首帧承接上一片段尾帧',
        hasKeyframe: !!segmentKeyframe(f.node, segId),
        segment: { node: f.node.title, title: f.seg.title, beat: f.seg.beat },
        visualStyle: p.plan.visualStyle,
        history: f.seg.repairs ?? [],
        allowed,
      });
      by = 'llm';
    } catch (e) {
      ctx.log(`诊断 Agent 调用失败，改用规则修复：${(e as Error).message}`, 'warn');
      plan = ruleRepair(info, allowed, attempt);
    }
  } else plan = ruleRepair(info, allowed, attempt);
  const applied = await applyActions(ctx, nodeId, segId, plan.actions);
  const rec: RepairRecord = { at: Date.now(), takeId: take?.id ?? null, error, category: info.category, summary: plan.summary, actions: applied.length ? applied : plan.actions, by };
  updSeg(ctx.projectId, nodeId, segId, (s) => {
    s.repairs = [...(s.repairs ?? []), rec].slice(-12);
  });
  return rec;
}

async function dropContinuity(ctx: StageCtx, nodeId: string, segId: string, reason: string) {
  const actions = await applyActions(ctx, nodeId, segId, [{ type: 'drop_continuity', instruction: '' }]);
  const rec: RepairRecord = { at: Date.now(), takeId: null, error: reason, category: 'reference', summary: `${reason}，改为用本片段关键帧独立生成。`, actions, by: 'rules' };
  updSeg(ctx.projectId, nodeId, segId, (s) => {
    s.continuity = 'none';
    s.repairs = [...(s.repairs ?? []), rec].slice(-12);
  });
}

export async function runVideoQueue(ctx: StageCtx): Promise<{ status: 'done' | 'skipped'; message: string }> {
  const retryAt = new Map<string, number>();
  const blockerTried = new Set<string>();
  let submitted = 0;
  let repaired = 0;
  for (;;) {
    if (ctx.stopped()) return { status: 'skipped', message: `已停止（本轮提交 ${submitted} 个，修复 ${repaired} 次；已提交的任务会继续生成）` };
    const p = ctx.project();
    const gens = new Map(listGenerations({ projectId: ctx.projectId }).map((g) => [g.id, g]));
    let active = [...gens.values()].filter(isActive).length;
    const order = storyOrder(p).flatMap((n) => n.segments.map((s) => ({ n, s })));
    let pending = 0;
    let done = 0;
    let attention = 0;
    for (const { n, s } of order) {
      if (ctx.stopped()) break;
      if (selectedTake(s, gens)) {
        done++;
        continue;
      }
      if (s.takeIds.some((id) => isActive(gens.get(id)))) {
        pending++;
        continue;
      }
      if (s.attention) {
        attention++;
        continue;
      }
      // ---- 上一次失败：诊断与修复 ----
      const last = latestTake(s, gens);
      if (last && FAILED.has(last.status) && !(s.repairs ?? []).some((r) => r.takeId === last.id)) {
        const info = classifyFailure(last.error);
        const label = `「${n.title} / ${s.title}」`;
        if (info.humanRequired) {
          throw new Error(`${info.title}：${info.tips.join('；')}（原始错误：${last.error}）`);
        }
        const recent = (s.repairs ?? []).filter((r) => r.at >= ctx.startedAt);
        const attempts = recent.filter((r) => r.category !== 'rate_limit' && r.category !== 'server' && r.category !== 'network').length;
        if ((!info.retryable && attempts >= ctx.state.options.maxRepairs) || recent.length >= ctx.state.options.maxRepairs + 6) {
          updSeg(ctx.projectId, n.id, s.id, (seg) => void (seg.attention = `已自动修复 ${attempts} 次仍失败：${info.title}。${info.tips[0] ?? ''}`));
          ctx.log(`${label}已自动修复 ${attempts} 次仍失败（${info.title}），标记为需要人工处理`, 'error');
          attention++;
          continue;
        }
        ctx.log(`${label}生成失败：${info.title}（${info.code ?? '未识别错误码'}）`, 'warn');
        const rec = await repair(ctx, n.id, s.id, last, last.error ?? '', attempts);
        repaired++;
        if (info.retryable) retryAt.set(s.id, Date.now() + Math.min(120_000, 15_000 * (attempts + 1)));
        ctx.log(`${label}诊断（${rec.by === 'llm' ? '诊断 Agent' : '规则'}）：${rec.summary} → ${rec.actions.map((a) => REPAIR_LABEL[a.type]).join(' + ')}`, 'info');
        pending++;
        continue;
      }
      if ((retryAt.get(s.id) ?? 0) > Date.now()) {
        pending++;
        continue;
      }
      if (!s.script) {
        updSeg(ctx.projectId, n.id, s.id, (seg) => void (seg.attention = '尚未生成视频脚本'));
        attention++;
        continue;
      }
      const c = compileSegment(p, n, s, gens);
      if (c.waitingPrev && c.prev) {
        const prev = c.prev.segment;
        if (prev.attention) {
          // 上一片段需要人工处理：不再等待，改为用本片段关键帧独立生成
          ctx.log(`「${n.title} / ${s.title}」的上一片段无法自动完成，改为独立生成`, 'warn');
          await dropContinuity(ctx, n.id, s.id, '承接的上一片段需要人工处理，尾帧不可用');
          repaired++;
        }
        pending++;
        continue;
      }
      if (c.blockers.some((b) => b.includes('尾帧不可用'))) {
        ctx.log(`「${n.title} / ${s.title}」上一片段的尾帧不可用，改为独立生成`, 'warn');
        await dropContinuity(ctx, n.id, s.id, '上一片段的尾帧不可用');
        repaired++;
        pending++;
        continue;
      }
      if (c.blockers.length) {
        const key = `${s.id}:${c.blockers.join('|')}`;
        if (!blockerTried.has(key)) {
          blockerTried.add(key);
          ctx.log(`「${n.title} / ${s.title}」无法提交：${c.blockers[0]}，尝试修复`, 'warn');
          updSeg(ctx.projectId, n.id, s.id, (seg, d, node) => void (seg.materials = syncAutoMaterials(d, node, seg)));
          await applyActions(ctx, n.id, s.id, [{ type: 'rewrite_script', instruction: `修复以下问题：${c.blockers.join('；')}` }]);
          repaired++;
          pending++;
        } else {
          updSeg(ctx.projectId, n.id, s.id, (seg) => void (seg.attention = c.blockers.join('；')));
          attention++;
        }
        continue;
      }
      if (active >= MAX_ACTIVE) {
        pending++;
        continue;
      }
      const g = await createGeneration({ projectId: p.id, nodeId: n.id, segmentId: s.id, prompt: c.prompt, taskType: c.taskType, params: { ...c.params }, inputs: c.inputs });
      updSeg(ctx.projectId, n.id, s.id, (seg) => {
        if (!seg.takeIds.includes(g.id)) seg.takeIds.push(g.id);
      });
      submitted++;
      if (g.status !== 'failed') {
        active++;
        ctx.log(`「${n.title} / ${s.title}」已提交 ${c.spec.label}（${c.params.duration}s · ${c.params.resolution} · ${c.taskType}${g.mock ? ' · 模拟' : ''}）`);
      }
      pending++;
      if (c.spec.provider === 'magi') await sleep(3500); // Sand AI 默认 20 次/分钟创建限额
    }
    ctx.progress(done, order.length, `${done}/${order.length} 个片段完成${attention ? ` · ${attention} 个需要处理` : ''}${active ? ` · ${active} 个生成中` : ''}`);
    if (!pending) {
      const msg = `${done}/${order.length} 个片段已有视频${attention ? `，${attention} 个需要人工处理（见片段上的提示）` : ''}；本轮提交 ${submitted} 个，自动修复 ${repaired} 次`;
      if (attention) ctx.log(msg, 'warn');
      return { status: 'done', message: msg };
    }
    await sleep(TICK_MS);
  }
}

