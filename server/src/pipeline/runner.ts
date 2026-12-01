// 创作流水线执行器（服务端后台运行，关闭浏览器也会继续）：
// 策划 → 剧情树/剧本 → 检查点1 → 分镜 → 元素素材 → 关键帧 → 检查点2 → 视频脚本 → 生成视频
// 每个阶段都是“补齐缺失”的幂等操作；项目修改通过 updateProject 原子写入并递增修订号，浏览器按修订号同步。
import type { PipelineOptions, PipelineState, Project, StageKey, StageState } from '../../../shared/types';
import { STAGES, STAGE_META, emptyPipeline } from '../../../shared/pipeline';
import { applyAssetDesign, applyGraph, applyKeyframePlan, applyPlan, applyStoryboard } from '../../../shared/apply';
import { ROLE_LABEL, assetImageRoles, missingImageRoles } from '../../../shared/imagePrompts';
import { materialsSignature, syncAutoMaterials } from '../../../shared/inputs';
import { effectiveMaterials } from '../../../shared/compiler';
import { previousSegment } from '../../../shared/graph';
import { getPipeline, getProject, listPipelines, savePipeline, updateProject } from '../db';
import { llmAvailable } from '../llm';
import { settings } from '../config';
import { runGraph, runPlan, runScript, runStoryboard, scriptRequestForSegment, type Emit } from '../harness/stages';
import { ensureRequiredPanels, runAssetDesign, runKeyframePlan } from '../harness/visual';
import { generateAssetImage, generateKeyframeImage } from './images';
import { runVideoQueue } from './queue';

export interface StartOptions {
  /** 从哪个阶段开始（默认从头检查，已完成的阶段会自动跳过） */
  from?: StageKey;
  /** 只运行这一个阶段 */
  single?: boolean;
  /** 强制重做的阶段（否则只补齐缺失） */
  force?: StageKey[];
  /** 给该阶段 Agent 的修改要求 */
  instruction?: string;
  options?: Partial<PipelineOptions>;
}

export interface StageCtx {
  projectId: string;
  state: PipelineState;
  force: boolean;
  instruction?: string;
  emit: Emit;
  log: (message: string, level?: 'info' | 'success' | 'error' | 'warn') => void;
  progress: (done: number, total: number, message?: string) => void;
  stopped: () => boolean;
  project: () => Project;
  startedAt: number;
}

type StageResult = 'done' | 'waiting' | 'skipped' | { status: 'done' | 'skipped'; message: string };

const runs = new Map<string, { stop: boolean }>();
let logSeq = 0;

export function getState(projectId: string): PipelineState {
  const s = getPipeline(projectId) ?? emptyPipeline(projectId);
  // 进程重启后不存在运行实例：把“运行中”标记回来由 resumeAll 恢复；这里只做展示兜底
  return s;
}

function persist(state: PipelineState) {
  state.updatedAt = Date.now();
  savePipeline(state);
}

function addLog(state: PipelineState, stage: string, message: string, level: 'info' | 'success' | 'error' | 'warn' = 'info') {
  state.log.push({ id: ++logSeq + Date.now() * 1000, time: Date.now(), stage, message, level });
  if (state.log.length > 400) state.log = state.log.slice(-400);
}

function setStage(state: PipelineState, key: StageKey, patch: Partial<StageState>) {
  state.stages[key] = { ...state.stages[key], ...patch, updatedAt: Date.now() };
}

export function isRunning(projectId: string) {
  return runs.has(projectId);
}

export function startPipeline(projectId: string, opts: StartOptions = {}): PipelineState {
  if (!getProject(projectId)) throw new Error('项目不存在');
  if (runs.has(projectId)) throw new Error('流水线正在运行，请先停止');
  const state = getState(projectId);
  state.options = { ...state.options, ...opts.options };
  state.status = 'running';
  state.error = null;
  state.startedAt = Date.now();
  state.progress = null;
  const from = opts.from ?? 'plan';
  const list = opts.single ? [from] : STAGES.slice(STAGES.indexOf(from));
  for (const k of list) if (state.stages[k].status !== 'done' || opts.force?.includes(k)) setStage(state, k, { status: 'pending', message: undefined });
  addLog(state, '流水线', opts.single ? `开始：${STAGE_META[from].label}` : `开始一键创作（从「${STAGE_META[from].label}」起${state.options.autoApprove ? '，检查点自动通过' : '，到检查点会暂停等待确认'}）`);
  persist(state);
  const handle = { stop: false };
  runs.set(projectId, handle);
  void runLoop(projectId, list, opts, handle).finally(() => runs.delete(projectId));
  return state;
}

export function stopPipeline(projectId: string): PipelineState {
  const h = runs.get(projectId);
  const state = getState(projectId);
  if (h) {
    h.stop = true;
    state.status = 'stopping';
    addLog(state, '流水线', '正在停止：当前步骤完成后停下（已提交的视频任务会继续生成）', 'warn');
  } else if (state.status === 'running' || state.status === 'stopping') {
    state.status = 'idle';
  }
  persist(state);
  return state;
}

export function updateOptions(projectId: string, options: Partial<PipelineOptions>): PipelineState {
  const state = getState(projectId);
  state.options = { ...state.options, ...options };
  persist(state);
  return state;
}

/** 检查点确认：写入项目并继续执行 */
export function approve(projectId: string, stage: 'review_story' | 'review_keyframes', resume = true): PipelineState {
  updateProject(projectId, (d) => {
    d.reviews = { ...d.reviews, [stage === 'review_story' ? 'story' : 'keyframes']: Date.now() };
  });
  const state = getState(projectId);
  setStage(state, stage, { status: 'done', message: '已确认' });
  addLog(state, STAGE_META[stage].label, '创作者已确认', 'success');
  persist(state);
  if (resume && !runs.has(projectId)) {
    const next = STAGES[STAGES.indexOf(stage) + 1];
    if (next) return startPipeline(projectId, { from: next });
  }
  return getState(projectId);
}

/** 服务启动时恢复中断的流水线 */
export function resumeAll() {
  for (const s of listPipelines()) {
    if (s.status !== 'running' && s.status !== 'stopping') continue;
    if (!getProject(s.projectId)) continue;
    const from = s.current ?? 'plan';
    s.status = 'idle';
    addLog(s, '流水线', '服务重启，自动从中断处继续', 'warn');
    savePipeline(s);
    try {
      startPipeline(s.projectId, { from });
    } catch (e) {
      console.error('恢复流水线失败', e);
    }
  }
}

async function runLoop(projectId: string, list: StageKey[], opts: StartOptions, handle: { stop: boolean }) {
  const state = getState(projectId);
  let lastSave = 0;
  const save = (force = false) => {
    const now = Date.now();
    if (!force && now - lastSave < 800) return;
    lastSave = now;
    persist(state);
  };
  for (const key of list) {
    if (handle.stop) {
      state.status = 'idle';
      state.current = null;
      state.progress = null;
      addLog(state, '流水线', '已停止', 'warn');
      save(true);
      return;
    }
    const label = STAGE_META[key].label;
    state.current = key;
    setStage(state, key, { status: 'running', message: undefined, done: undefined, total: undefined });
    save(true);
    const ctx: StageCtx = {
      projectId,
      state,
      force: !!opts.force?.includes(key),
      instruction: key === list[0] ? opts.instruction : undefined,
      emit: (ev) => {
        if (ev.type === 'status' && ev.message) {
          addLog(state, label, ev.message);
          save(true);
        } else if (ev.type === 'progress') {
          state.progress = ev.phase === 'thinking' ? `思考中 ${ev.chars} 字` : ev.phase === 'repairing' ? '结构校验未通过，自动修复中…' : `输出中 ${ev.chars} 字`;
          save();
        }
      },
      log: (message, level = 'info') => {
        addLog(state, label, message, level);
        save(true);
      },
      progress: (done, total, message) => {
        setStage(state, key, { done, total, message });
        save();
      },
      stopped: () => handle.stop,
      project: () => {
        const p = getProject(projectId);
        if (!p) throw new Error('项目已被删除');
        return p;
      },
      startedAt: state.startedAt ?? Date.now(),
    };
    try {
      const r = await STAGE_FN[key](ctx);
      state.progress = null;
      if (r === 'waiting') {
        setStage(state, key, { status: 'waiting', message: '等待创作者确认' });
        state.status = 'waiting_review';
        addLog(state, label, '已暂停：请检查后点击「确认，继续」', 'warn');
        save(true);
        return;
      }
      const status = typeof r === 'string' ? (r === 'skipped' ? 'skipped' : 'done') : r.status;
      const message = typeof r === 'string' ? state.stages[key].message : r.message;
      setStage(state, key, { status, message });
      if (typeof r !== 'string') addLog(state, label, r.message, r.status === 'done' ? 'success' : 'info');
      save(true);
    } catch (e) {
      state.progress = null;
      const msg = (e as Error).message;
      setStage(state, key, { status: 'error', message: msg });
      state.status = 'error';
      state.error = `${label}：${msg}`;
      addLog(state, label, `失败：${msg}`, 'error');
      save(true);
      return;
    }
  }
  state.current = null;
  state.progress = null;
  if (handle.stop) {
    state.status = 'idle';
    addLog(state, '流水线', '已停止', 'warn');
  } else {
    state.status = 'done';
    addLog(state, '流水线', opts.single ? '完成' : '全部阶段已完成 🎬', 'success');
  }
  save(true);
}

// ============================ 各阶段 ============================
function needLlm(what: string) {
  if (!llmAvailable()) throw new Error(`${what}需要创作 Agent 的 LLM，请先在「设置」中配置 LLM 渠道`);
}

async function mapLimit<T>(items: T[], limit: number, fn: (item: T, i: number) => Promise<void>, stopped: () => boolean) {
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length && !stopped()) {
      const idx = i++;
      await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
}

const STAGE_FN: Record<StageKey, (ctx: StageCtx) => Promise<StageResult>> = {
  async plan(ctx) {
    const p = ctx.project();
    if (p.plan.logline && !ctx.force) return { status: 'skipped', message: '已有策划案' };
    if (!p.plan.idea.trim()) throw new Error('缺少一句话创意');
    needLlm('策划');
    const r = await runPlan({ idea: ctx.instruction ? `${p.plan.idea}\n（修改要求：${ctx.instruction}）` : p.plan.idea, scale: p.plan.scale, visualStyle: p.plan.visualStyle, ratio: p.settings.ratio }, ctx.emit);
    updateProject(ctx.projectId, (d) => applyPlan(d, r));
    return { status: 'done', message: `《${r.title}》· ${r.assets.length} 个主要人物（${r.llm}）` };
  },

  async story(ctx) {
    const p = ctx.project();
    if (p.nodes.length && !ctx.force) return { status: 'skipped', message: `已有 ${p.nodes.length} 个节点` };
    needLlm('剧情树');
    const r = await runGraph(p, ctx.emit, ctx.instruction);
    updateProject(ctx.projectId, (d) => applyGraph(d, r));
    const endings = r.nodes.filter((n) => n.kind === 'ending').length;
    return { status: 'done', message: `${r.nodes.length} 个节点 · ${endings} 个结局 · ${r.variables.length} 个变量（${r.llm}）` };
  },

  async review_story(ctx) {
    const p = ctx.project();
    if (p.reviews?.story) return { status: 'done', message: '已确认' };
    if (ctx.state.options.autoApprove) {
      updateProject(ctx.projectId, (d) => void (d.reviews = { ...d.reviews, story: Date.now() }));
      return { status: 'done', message: '已自动通过' };
    }
    return 'waiting';
  },

  async storyboard(ctx) {
    const p = ctx.project();
    const todo = p.nodes.filter((n) => ctx.force || n.segments.length === 0);
    if (!todo.length) return { status: 'skipped', message: '所有节点都已有分镜' };
    let done = 0;
    let failed = 0;
    ctx.progress(0, todo.length);
    await mapLimit(
      todo,
      2,
      async (n) => {
        try {
          const r = await runStoryboard(ctx.project(), n.id, ctx.emit, ctx.instruction);
          updateProject(ctx.projectId, (d) => applyStoryboard(d, n.id, r.segments));
          ctx.log(`「${n.title}」→ ${r.segments.length} 个片段、${r.segments.reduce((a, s) => a + s.shots.length, 0)} 个镜头`, 'success');
        } catch (e) {
          failed++;
          ctx.log(`「${n.title}」分镜失败：${(e as Error).message}`, 'error');
        }
        ctx.progress(++done, todo.length);
      },
      ctx.stopped,
    );
    if (failed && failed === todo.length) throw new Error('全部节点分镜失败');
    return { status: 'done', message: `${todo.length - failed}/${todo.length} 个节点完成分镜${failed ? `，${failed} 个失败` : ''}` };
  },

  async assets(ctx) {
    let p = ctx.project();
    const chars = p.assets.filter((a) => a.kind === 'character');
    const needDesign = ctx.force || chars.some((a) => !a.features || !a.voice || !a.appearance || !a.outfit) || p.assets.some((a) => a.kind === 'scene' && (!a.features || !a.layout));
    if (needDesign) {
      if (llmAvailable()) {
        const r = await runAssetDesign(p, ctx.emit);
        updateProject(ctx.projectId, (d) => applyAssetDesign(d, r));
        ctx.log(`元素设计完成：${r.updates.length} 个元素更新、${r.added.length} 个新增（${r.llm}）`, 'success');
      } else ctx.log('未配置 LLM，跳过元素设计（沿用现有文字设定）', 'warn');
    }
    const mode = settings().imageMode;
    if (mode === 'off') return { status: 'done', message: '未配置火山方舟 Key，跳过参考图生成（可在元素库上传图片）' };
    p = ctx.project();
    // 分层参考图：角色 正脸 → 服装（人台）→ 侧脸（参考正脸）；场景 主视角空镜 → 反打空镜 / 平面图（参考主视角）；不同元素并行
    const jobs = p.assets.map((a) => ({ a, roles: ctx.force ? assetImageRoles(a, p) : missingImageRoles(a, p) })).filter((x) => x.roles.length);
    const total = jobs.reduce((n, x) => n + x.roles.length, 0);
    if (!total) return { status: 'done', message: '所有元素都已有参考图' };
    let done = 0;
    let failed = 0;
    ctx.progress(0, total, mode === 'mock' ? '模拟模式：生成占位图' : undefined);
    await mapLimit(
      jobs,
      3,
      async ({ a, roles }) => {
        for (const role of roles) {
          if (ctx.stopped()) return;
          try {
            await generateAssetImage(ctx.projectId, a.id, role);
          } catch (e) {
            failed++;
            ctx.log(`「${a.name}」${ROLE_LABEL[role]}生成失败：${(e as Error).message}`, 'error');
          }
          ctx.progress(++done, total);
        }
      },
      ctx.stopped,
    );
    if (failed === total) throw new Error('参考图全部生成失败，请检查生图模型是否已开通（设置 → 生图模型）');
    return { status: 'done', message: `${total - failed}/${total} 张参考图${mode === 'mock' ? '（模拟占位图）' : ''}${failed ? `，${failed} 张失败` : ''}` };
  },

  async keyframes(ctx) {
    let p = ctx.project();
    const planNodes = p.nodes.filter((n) => n.segments.length && (ctx.force || !(n.keyframes ?? []).length));
    if (planNodes.length) {
      let done = 0;
      ctx.progress(0, planNodes.length, '规划画格');
      await mapLimit(
        planNodes,
        2,
        async (n) => {
          try {
            const kfs = llmAvailable() ? (await runKeyframePlan(ctx.project(), n.id, ctx.emit, ctx.instruction)).keyframes : ensureRequiredPanels(ctx.project(), n, []);
            updateProject(ctx.projectId, (d) => applyKeyframePlan(d, n.id, kfs));
          } catch (e) {
            ctx.log(`「${n.title}」画格规划失败，改用规则生成：${(e as Error).message}`, 'warn');
            updateProject(ctx.projectId, (d) => applyKeyframePlan(d, n.id, ensureRequiredPanels(d, d.nodes.find((x) => x.id === n.id)!, [])));
          }
          ctx.progress(++done, planNodes.length, '规划画格');
        },
        ctx.stopped,
      );
    }
    const mode = settings().imageMode;
    p = ctx.project();
    const panels = p.nodes.flatMap((n) => (n.keyframes ?? []).filter((k) => !k.image || (ctx.force && !planNodes.length)).map((k) => ({ n, k })));
    if (mode === 'off') return { status: 'done', message: `已规划 ${p.nodes.reduce((a, n) => a + (n.keyframes?.length ?? 0), 0)} 个画格；未配置火山方舟 Key，画格只有文字` };
    if (!panels.length) return { status: 'done', message: '所有画格都已有图片' };
    let done = 0;
    let failed = 0;
    ctx.progress(0, panels.length, '生成画格图片');
    await mapLimit(
      panels,
      3,
      async ({ n, k }) => {
        try {
          await generateKeyframeImage(ctx.projectId, n.id, k.id);
        } catch (e) {
          failed++;
          ctx.log(`「${n.title}」画格「${k.caption.slice(0, 16)}」生成失败：${(e as Error).message}`, 'error');
        }
        ctx.progress(++done, panels.length, '生成画格图片');
      },
      ctx.stopped,
    );
    if (failed === panels.length) throw new Error('画格图片全部生成失败，请检查生图模型是否已开通');
    return { status: 'done', message: `${panels.length - failed}/${panels.length} 张画格${mode === 'mock' ? '（模拟占位图）' : ''}${failed ? `，${failed} 张失败（可在关键帧画册中重新生成）` : ''}` };
  },

  async review_keyframes(ctx) {
    const p = ctx.project();
    if (p.reviews?.keyframes) return { status: 'done', message: '已确认' };
    if (ctx.state.options.autoApprove) {
      updateProject(ctx.projectId, (d) => void (d.reviews = { ...d.reviews, keyframes: Date.now() }));
      return { status: 'done', message: '已自动通过' };
    }
    return 'waiting';
  },

  async scripts(ctx) {
    // 1) 素材同步：正脸 + 服装 + 站位分镜板 + 空镜 + 道具（渲染首帧方式下关键帧作为首帧参考）
    const changed = new Set<string>();
    updateProject(ctx.projectId, (d) => {
      for (const n of d.nodes)
        for (const s of n.segments) {
          const before = materialsSignature(s.materials);
          s.materials = syncAutoMaterials(d, n, s);
          if (materialsSignature(s.materials) !== before) changed.add(s.id);
        }
      return changed.size > 0;
    });
    const p = ctx.project();
    const todo = p.nodes.flatMap((n) =>
      n.segments
        .filter((s) => {
          if (ctx.force || !s.script) return true;
          if (s.script.promptOverride) return false; // 手动改写过的提示词不覆盖
          if (s.script.materialsSig === undefined) return changed.has(s.id);
          const eff = effectiveMaterials(s.materials, s.continuity, !!previousSegment(p, n.id, s.id));
          return s.script.materialsSig !== materialsSignature(eff);
        })
        .map((s) => ({ n, s })),
    );
    if (!todo.length) return { status: 'done', message: '素材已同步，所有片段脚本都是最新的' };
    let done = 0;
    let failed = 0;
    ctx.progress(0, todo.length);
    await mapLimit(
      todo,
      2,
      async ({ n, s }) => {
        try {
          const req = scriptRequestForSegment(ctx.project(), n.id, s.id, { instruction: ctx.instruction });
          const r = await runScript(req, ctx.emit);
          updateProject(ctx.projectId, (d) => {
            const seg = d.nodes.find((x) => x.id === n.id)?.segments.find((x) => x.id === s.id);
            if (seg) seg.script = r.script;
          });
        } catch (e) {
          failed++;
          ctx.log(`「${n.title} / ${s.title}」脚本失败：${(e as Error).message}`, 'error');
        }
        ctx.progress(++done, todo.length);
      },
      ctx.stopped,
    );
    if (failed && failed === todo.length) throw new Error('全部片段脚本生成失败');
    return { status: 'done', message: `${todo.length - failed}/${todo.length} 个片段脚本${failed ? `，${failed} 个失败` : ''}` };
  },

  async videos(ctx) {
    if (!ctx.state.options.generateVideos) return { status: 'skipped', message: '已关闭自动生成视频' };
    return runVideoQueue(ctx);
  },
};
