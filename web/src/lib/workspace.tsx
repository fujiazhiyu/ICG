// 工作台状态：项目文档（自动保存）+ 生成任务 + 创作 Agent 动作与日志
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AssetImageRole, Choice, Generation, PipelineOptions, PipelineState, Project, ProjectPlan, Segment, StageKey, StoryNode, VideoScript } from '../../../shared/types';
import { autoLayout } from '../../../shared/graph';
import { applyGraph, applyPlan, applyStoryboard, type GraphResult, type PlanResult } from '../../../shared/apply';
import { api, runStream, type StreamEvent } from './api';
import { compileSegment, isActive } from './segment';

export interface LogEntry {
  id: number;
  time: number;
  stage: string;
  message: string;
  level: 'info' | 'success' | 'error' | 'progress';
}

export type SaveState = 'saved' | 'saving' | 'dirty' | 'error';

interface WorkspaceCtx {
  project: Project;
  projectRef: React.MutableRefObject<Project>;
  mutate: (recipe: (draft: Project) => void) => void;
  saveState: SaveState;
  flush: () => Promise<void>;
  /** 拉取服务端最新版本（后台流水线 / 生图写入后） */
  sync: () => Promise<void>;
  pipeline: PipelineState | null;
  pipelineRunning: boolean;
  /** 检查点浮层：剧情概览 / 关键帧画册 */
  overlay: 'story' | 'keyframes' | null;
  setOverlay: (v: 'story' | 'keyframes' | null) => void;
  gens: Map<string, Generation>;
  refreshGens: () => Promise<void>;
  selectedNodeId: string | null;
  setSelectedNodeId: (id: string | null) => void;
  log: LogEntry[];
  pushLog: (stage: string, message: string, level?: LogEntry['level']) => void;
  busy: Record<string, string>;
  actions: {
    runPlanRefresh: (input: { idea: string; scale: ProjectPlan['scale']; visualStyle?: string }) => Promise<void>;
    runGraph: (instruction?: string) => Promise<void>;
    runStoryboard: (nodeId: string, instruction?: string) => Promise<void>;
    runScript: (nodeId: string, segmentId: string, opts?: { instruction?: string; answers?: { question: string; answer: string }[] }) => Promise<void>;
    reviseNode: (nodeId: string, instruction: string) => Promise<void>;
    generate: (nodeId: string, segmentId: string) => Promise<Generation | null>;
    batchStoryboards: (onlyMissing: boolean) => Promise<void>;
    batchScripts: (onlyMissing: boolean) => Promise<void>;
    batchGenerate: (onlyMissing: boolean) => Promise<void>;
    stop: () => void;
    startPipeline: (opts?: { from?: StageKey; single?: boolean; force?: StageKey[]; instruction?: string; options?: Partial<PipelineOptions> }) => Promise<void>;
    stopPipeline: () => Promise<void>;
    approve: (stage: 'review_story' | 'review_keyframes', resume?: boolean) => Promise<void>;
    setPipelineOptions: (o: Partial<PipelineOptions>) => Promise<void>;
    genAssetImage: (assetId: string, role: AssetImageRole, instruction?: string) => Promise<void>;
    genKeyframeImage: (nodeId: string, keyframeId: string, instruction?: string) => Promise<void>;
    replanKeyframes: (nodeId: string, instruction?: string) => Promise<void>;
    designAssets: () => Promise<void>;
  };
}

const Ctx = createContext<WorkspaceCtx | null>(null);
export function useWorkspace() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useWorkspace outside provider');
  return c;
}

export function findNode(p: Project, id: string | null | undefined): StoryNode | undefined {
  return p.nodes.find((n) => n.id === id);
}
export function findSegment(p: Project, nodeId: string, segId: string): Segment | undefined {
  return findNode(p, nodeId)?.segments.find((s) => s.id === segId);
}

export function WorkspaceProvider({ initial, children }: { initial: Project; children: ReactNode }) {
  const [project, setProject] = useState<Project>(initial);
  const projectRef = useRef(initial);
  projectRef.current = project;
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [gens, setGens] = useState<Map<string, Generation>>(new Map());
  const gensRef = useRef(gens);
  gensRef.current = gens;
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [busy, setBusy] = useState<Record<string, string>>({});
  const stopFlag = useRef(false);

  const pushLog = useCallback((stage: string, message: string, level: LogEntry['level'] = 'info') => {
    setLog((l) => [...l.slice(-300), { id: Date.now() + Math.random(), time: Date.now(), stage, message, level }]);
  }, []);

  // ---------- 保存：按修订号乐观并发；冲突时把本地尚未保存的修改重放到服务端最新版本上 ----------
  const pending = useRef<{ seq: number; recipe: (d: Project) => void }[]>([]);
  const seq = useRef(0);
  const saving = useRef<Promise<void> | null>(null);

  const replace = useCallback((next: Project) => {
    projectRef.current = next;
    setProject(next);
  }, []);

  const save = useCallback(async (): Promise<void> => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (saving.current) {
      await saving.current;
      if (!pending.current.length) return;
    }
    if (!pending.current.length) {
      dirty.current = false;
      return;
    }
    const run = (async () => {
      setSaveState('saving');
      try {
        for (let attempt = 0; attempt < 6 && pending.current.length; attempt++) {
          const sentSeq = seq.current;
          const r = await api.saveProject(projectRef.current);
          if (r.ok) {
            pending.current = pending.current.filter((x) => x.seq > sentSeq);
            replace({ ...projectRef.current, rev: r.rev });
          } else {
            const rebased = structuredClone(r.conflict);
            for (const x of pending.current) {
              try {
                x.recipe(rebased);
              } catch {
                /* 该修改在新版本上已不适用 */
              }
            }
            rebased.rev = r.conflict.rev;
            replace(rebased);
          }
        }
        dirty.current = pending.current.length > 0;
        setSaveState(dirty.current ? 'dirty' : 'saved');
      } catch {
        dirty.current = true;
        setSaveState('error');
      }
    })();
    saving.current = run;
    try {
      await run;
    } finally {
      saving.current = null;
    }
  }, [replace]);

  const mutate = useCallback(
    (recipe: (draft: Project) => void) => {
      const next = structuredClone(projectRef.current);
      recipe(next);
      next.updatedAt = Date.now();
      pending.current.push({ seq: ++seq.current, recipe });
      replace(next);
      dirty.current = true;
      setSaveState('dirty');
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void save(), 700);
    },
    [save, replace],
  );

  /** 拉取服务端最新版本：有未保存修改时走保存（冲突自动合并），否则直接替换 */
  const sync = useCallback(async () => {
    if (pending.current.length || saving.current) {
      await save();
      // 保存成功但服务端版本可能更新（例如只有 rev 不同），继续检查
    }
    try {
      const latest = await api.project(projectRef.current.id);
      if (!pending.current.length && (latest.rev ?? 0) !== (projectRef.current.rev ?? 0)) replace(latest);
    } catch {
      /* ignore */
    }
  }, [save, replace]);

  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      if (dirty.current) {
        void save();
        e.preventDefault();
      }
    };
    window.addEventListener('beforeunload', h);
    return () => {
      window.removeEventListener('beforeunload', h);
      void save();
    };
  }, [save]);

  // ---------- 生成任务轮询 ----------
  const refreshGens = useCallback(async () => {
    try {
      const list = await api.generations({ projectId: projectRef.current.id });
      setGens(new Map(list.map((g) => [g.id, g])));
    } catch {
      /* ignore */
    }
  }, []);
  const anyActive = useMemo(() => [...gens.values()].some(isActive), [gens]);
  useEffect(() => {
    void refreshGens();
    const t = setInterval(() => void refreshGens(), anyActive ? 2500 : 12000);
    return () => clearInterval(t);
  }, [refreshGens, anyActive]);

  // ---------- 流水线状态与服务端修订号轮询 ----------
  const [pipeline, setPipeline] = useState<PipelineState | null>(null);
  const [overlay, setOverlay] = useState<'story' | 'keyframes' | null>(null);
  const lastWaiting = useRef<string | null>(null);
  // 流水线停在检查点时自动打开对应的检查视图
  useEffect(() => {
    const w = pipeline?.status === 'waiting_review' ? pipeline.current : null;
    if (w && w !== lastWaiting.current) setOverlay(w === 'review_story' ? 'story' : 'keyframes');
    lastWaiting.current = w;
  }, [pipeline?.status, pipeline?.current]);
  const [pipelineRunning, setPipelineRunning] = useState(false);
  const pollPipeline = useCallback(async () => {
    try {
      const r = await api.pipeline(projectRef.current.id);
      setPipeline(r.pipeline);
      setPipelineRunning(r.running);
      if (r.rev !== (projectRef.current.rev ?? 0)) await sync();
    } catch {
      /* ignore */
    }
  }, [sync]);
  useEffect(() => {
    void pollPipeline();
    const t = setInterval(() => void pollPipeline(), pipelineRunning || anyActive ? 2000 : 6000);
    return () => clearInterval(t);
  }, [pollPipeline, pipelineRunning, anyActive]);

  // ---------- Harness 动作 ----------
  const withBusy = useCallback(async <T,>(key: string, label: string, fn: () => Promise<T>): Promise<T> => {
    setBusy((b) => ({ ...b, [key]: label }));
    try {
      return await fn();
    } finally {
      setBusy((b) => {
        const n = { ...b };
        delete n[key];
        return n;
      });
    }
  }, []);

  const onEv = useCallback(
    (stage: string) => (e: StreamEvent) => {
      if (e.type === 'status' && e.message) pushLog(stage, e.message);
      if (e.type === 'progress') {
        const key = `progress:${stage}`;
        const label = e.phase === 'thinking' ? `思考中 ${e.chars} 字` : e.phase === 'repairing' ? '结构校验未通过，自动修复中…' : `输出中 ${e.chars} 字`;
        setBusy((b) => (b[key] === label ? b : { ...b, [key]: label }));
      }
    },
    [pushLog],
  );
  const clearProgress = (stage: string) =>
    setBusy((b) => {
      const n = { ...b };
      delete n[`progress:${stage}`];
      return n;
    });

  const actions = useMemo<WorkspaceCtx['actions']>(() => {
    const runPlanRefresh: WorkspaceCtx['actions']['runPlanRefresh'] = async (input) =>
      withBusy('plan', '策划中…', async () => {
        try {
          const r = await runStream<PlanResult & { llm: string }>('/api/harness/plan', { ...input, ratio: projectRef.current.settings.ratio }, onEv('策划'));
          mutate((d) => applyPlan(d, r));
          pushLog('策划', `完成：《${r.title}》，${r.assets.length} 个主要人物（${r.llm}）`, 'success');
        } finally {
          clearProgress('策划');
        }
      });

    const runGraph: WorkspaceCtx['actions']['runGraph'] = async (instruction) =>
      withBusy('graph', '搭建剧情树…', async () => {
        try {
          const r = await runStream<GraphResult & { llm: string }>('/api/harness/graph', { project: projectRef.current, instruction }, onEv('剧情树'));
          mutate((d) => applyGraph(d, r));
          const endings = r.nodes.filter((n) => n.kind === 'ending').length;
          pushLog('剧情树', `完成：${r.nodes.length} 个节点、${endings} 个结局（${r.llm}）`, 'success');
        } finally {
          clearProgress('剧情树');
        }
      });

    const runStoryboard: WorkspaceCtx['actions']['runStoryboard'] = async (nodeId, instruction) => {
      const node = findNode(projectRef.current, nodeId);
      if (!node) return;
      await withBusy(`sb:${nodeId}`, '分镜中…', async () => {
        try {
          const r = await runStream<{ segments: Segment[]; llm: string }>('/api/harness/storyboard', { project: projectRef.current, nodeId, instruction }, onEv('分镜'));
          mutate((d) => applyStoryboard(d, nodeId, r.segments));
          pushLog('分镜', `「${node.title}」→ ${r.segments.length} 个片段、${r.segments.reduce((a, s) => a + s.shots.length, 0)} 个镜头（${r.llm}）`, 'success');
        } finally {
          clearProgress('分镜');
        }
      });
    };

    const runScript: WorkspaceCtx['actions']['runScript'] = async (nodeId, segmentId, opts) => {
      const seg = findSegment(projectRef.current, nodeId, segmentId);
      if (!seg) return;
      await withBusy(`script:${segmentId}`, '改写中…', async () => {
        try {
          const r = await runStream<{ script: VideoScript; llm: string }>('/api/harness/script', { project: projectRef.current, nodeId, segmentId, ...opts }, onEv('脚本'));
          mutate((d) => {
            const s = findSegment(d, nodeId, segmentId);
            if (s) s.script = r.script;
          });
          const node = findNode(projectRef.current, nodeId);
          pushLog('脚本', `「${node?.title} / ${seg.title}」→ 路径 ${r.script.path}，${r.script.shots.length || 1} 段（${r.llm === 'rules' ? '规则引擎' : r.llm}）${r.script.questions.length ? `，${r.script.questions.length} 个待确认歧义` : ''}`, 'success');
        } finally {
          clearProgress('脚本');
        }
      });
    };

    const reviseNode: WorkspaceCtx['actions']['reviseNode'] = async (nodeId, instruction) =>
      withBusy(`revise:${nodeId}`, '改写中…', async () => {
        try {
          const r = await runStream<{ title: string; synopsis: string; choices: Choice[]; llm: string }>('/api/harness/revise-node', { project: projectRef.current, nodeId, instruction }, onEv('改写'));
          mutate((d) => {
            const n = findNode(d, nodeId);
            if (n) {
              n.title = r.title;
              n.synopsis = r.synopsis;
              n.choices = r.choices;
            }
          });
          pushLog('改写', `「${r.title}」已按要求改写`, 'success');
        } finally {
          clearProgress('改写');
        }
      });

    const generate: WorkspaceCtx['actions']['generate'] = async (nodeId, segmentId) => {
      const p = projectRef.current;
      const node = findNode(p, nodeId);
      const seg = findSegment(p, nodeId, segmentId);
      if (!node || !seg) return null;
      const c = compileSegment(p, node, seg, gensRef.current);
      if (c.blockers.length) {
        pushLog('视频', `「${node.title} / ${seg.title}」无法生成：${c.blockers[0]}`, 'error');
        throw new Error(c.blockers[0]);
      }
      return withBusy(`gen:${segmentId}`, '提交中…', async () => {
        const g = await api.createGeneration({ projectId: p.id, nodeId, segmentId, prompt: c.prompt, taskType: c.taskType, params: { ...c.params }, inputs: c.inputs });
        setGens((m) => new Map(m).set(g.id, g));
        mutate((d) => {
          const s = findSegment(d, nodeId, segmentId);
          if (s && !s.takeIds.includes(g.id)) s.takeIds.push(g.id);
          if (s) s.attention = null;
        });
        if (g.status === 'failed') pushLog('视频', `「${node.title} / ${seg.title}」提交失败：${g.error}`, 'error');
        else pushLog('视频', `「${node.title} / ${seg.title}」已提交 ${c.spec.label}（${c.params.duration}s · ${c.params.resolution}${g.mock ? ' · 模拟' : ''}）`);
        return g;
      });
    };

    const startPipeline: WorkspaceCtx['actions']['startPipeline'] = async (opts = {}) => {
      await save();
      const st = await api.startPipeline(projectRef.current.id, opts);
      setPipeline(st);
      setPipelineRunning(true);
    };
    const stopPipeline = async () => {
      setPipeline(await api.stopPipeline(projectRef.current.id));
    };
    const approve: WorkspaceCtx['actions']['approve'] = async (stage, resume = true) => {
      await save();
      const st = await api.approve(projectRef.current.id, stage, resume);
      setPipeline(st);
      await sync();
    };
    const setPipelineOptions = async (o: Partial<PipelineOptions>) => {
      setPipeline(await api.pipelineOptions(projectRef.current.id, o));
    };
    const batchStoryboards: WorkspaceCtx['actions']['batchStoryboards'] = (onlyMissing) => startPipeline({ from: 'storyboard', single: true, force: onlyMissing ? [] : ['storyboard'] });
    const batchScripts: WorkspaceCtx['actions']['batchScripts'] = (onlyMissing) => startPipeline({ from: 'scripts', single: true, force: onlyMissing ? [] : ['scripts'] });
    const batchGenerate: WorkspaceCtx['actions']['batchGenerate'] = () => startPipeline({ from: 'videos', single: true });

    const genAssetImage: WorkspaceCtx['actions']['genAssetImage'] = async (assetId, role, instruction) =>
      withBusy(`img:${assetId}:${role}`, '生成中…', async () => {
        await save();
        await api.genAssetImage(projectRef.current.id, assetId, role, instruction);
        await sync();
      });
    const genKeyframeImage: WorkspaceCtx['actions']['genKeyframeImage'] = async (nodeId, keyframeId, instruction) =>
      withBusy(`kf:${keyframeId}`, '生成中…', async () => {
        await save();
        try {
          await api.genKeyframeImage(projectRef.current.id, nodeId, keyframeId, instruction);
        } finally {
          await sync();
        }
      });
    const replanKeyframes: WorkspaceCtx['actions']['replanKeyframes'] = async (nodeId, instruction) =>
      withBusy(`kfplan:${nodeId}`, '规划画格…', async () => {
        await save();
        try {
          await runStream('/api/projects/' + projectRef.current.id + '/keyframes/plan', { nodeId, instruction }, onEv('关键帧'));
          pushLog('关键帧', '画格已重新规划并生成', 'success');
        } finally {
          clearProgress('关键帧');
          await sync();
        }
      });
    const designAssets = async () =>
      withBusy('design', '设计中…', async () => {
        await save();
        try {
          const r = await runStream<{ updated: number; added: number; llm: string }>('/api/projects/' + projectRef.current.id + '/assets/design', {}, onEv('元素设计'));
          pushLog('元素设计', `完成：${r.updated} 个元素更新、${r.added} 个新增（${r.llm}）`, 'success');
        } finally {
          clearProgress('元素设计');
          await sync();
        }
      });

    return {
      runPlanRefresh,
      runGraph,
      runStoryboard,
      runScript,
      reviseNode,
      generate,
      batchStoryboards,
      batchScripts,
      batchGenerate,
      stop: () => {
        stopFlag.current = true;
        void stopPipeline();
      },
      startPipeline,
      stopPipeline,
      approve,
      setPipelineOptions,
      genAssetImage,
      genKeyframeImage,
      replanKeyframes,
      designAssets,
    };
  }, [mutate, onEv, pushLog, withBusy, save, sync]);

  const value: WorkspaceCtx = {
    project,
    projectRef,
    mutate,
    saveState,
    flush: save,
    sync,
    pipeline,
    pipelineRunning,
    overlay,
    setOverlay,
    gens,
    refreshGens,
    selectedNodeId,
    setSelectedNodeId,
    log,
    pushLog,
    busy,
    actions,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function relayout(mutate: WorkspaceCtx['mutate']) {
  mutate((d) => {
    const laid = autoLayout(d);
    d.nodes = laid.nodes;
  });
}
