// 工作台状态：项目文档（自动保存）+ 生成任务 + 创作 Agent 动作与日志
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Asset, Choice, Generation, Project, ProjectPlan, Segment, StoryNode, Variable, VideoScript } from '../../../shared/types';
import { autoLayout } from '../../../shared/graph';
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

  const save = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (!dirty.current) return;
    dirty.current = false;
    setSaveState('saving');
    try {
      await api.saveProject(projectRef.current);
      setSaveState(dirty.current ? 'dirty' : 'saved');
    } catch {
      dirty.current = true;
      setSaveState('error');
    }
  }, []);

  const mutate = useCallback(
    (recipe: (draft: Project) => void) => {
      const next = structuredClone(projectRef.current);
      recipe(next);
      next.updatedAt = Date.now();
      projectRef.current = next;
      setProject(next);
      dirty.current = true;
      setSaveState('dirty');
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void save(), 700);
    },
    [save],
  );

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

  // 片段尚未选定视频时，自动选中最新的成功结果
  useEffect(() => {
    const p = projectRef.current;
    const picks: [string, string, string][] = [];
    for (const n of p.nodes)
      for (const s of n.segments) {
        if (s.selectedTakeId && gens.get(s.selectedTakeId)?.status === 'succeeded') continue;
        const ok = s.takeIds.map((id) => gens.get(id)).filter((g) => g?.status === 'succeeded') as Generation[];
        if (ok.length && s.selectedTakeId !== ok[ok.length - 1].id) picks.push([n.id, s.id, ok.sort((a, b) => a.createdAt - b.createdAt)[ok.length - 1].id]);
      }
    if (picks.length)
      mutate((d) => {
        for (const [nid, sid, gid] of picks) {
          const seg = findSegment(d, nid, sid);
          if (seg) seg.selectedTakeId = gid;
        }
      });
  }, [gens, mutate]);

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
          const r = await runStream<{ title: string; plan: ProjectPlan; assets: Asset[]; variables: Variable[]; llm: string }>('/api/harness/plan', { ...input, ratio: projectRef.current.settings.ratio }, onEv('策划'));
          mutate((d) => {
            d.title = r.title;
            d.plan = r.plan;
            const keep = d.assets.filter((a) => a.images.length > 0);
            d.assets = [...keep, ...r.assets.filter((a) => !keep.some((k) => k.name === a.name && k.kind === a.kind))];
            d.variables = r.variables;
          });
          pushLog('策划', `完成：《${r.title}》，${r.assets.length} 个元素、${r.variables.length} 个变量（${r.llm}）`, 'success');
        } finally {
          clearProgress('策划');
        }
      });

    const runGraph: WorkspaceCtx['actions']['runGraph'] = async (instruction) =>
      withBusy('graph', '搭建剧情树…', async () => {
        try {
          const r = await runStream<{ nodes: StoryNode[]; startNodeId: string; llm: string }>('/api/harness/graph', { project: projectRef.current, instruction }, onEv('剧情树'));
          mutate((d) => {
            d.nodes = r.nodes;
            d.startNodeId = r.startNodeId;
          });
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
          mutate((d) => {
            const n = findNode(d, nodeId);
            if (n) n.segments = r.segments;
          });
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
          if (s) s.takeIds.push(g.id);
        });
        if (g.status === 'failed') pushLog('视频', `「${node.title} / ${seg.title}」提交失败：${g.error}`, 'error');
        else pushLog('视频', `「${node.title} / ${seg.title}」已提交 ${c.spec.label}（${c.params.duration}s · ${c.params.resolution}${g.mock ? ' · 模拟' : ''}）`);
        return g;
      });
    };

    const batch = async (stage: string, items: { label: string; run: () => Promise<unknown> }[]) => {
      stopFlag.current = false;
      if (!items.length) {
        pushLog(stage, '没有需要处理的项目');
        return;
      }
      await withBusy(`batch:${stage}`, `${stage} 0/${items.length}`, async () => {
        let ok = 0;
        for (let i = 0; i < items.length; i++) {
          if (stopFlag.current) {
            pushLog(stage, '已停止批量任务', 'error');
            break;
          }
          setBusy((b) => ({ ...b, [`batch:${stage}`]: `${stage} ${i + 1}/${items.length}` }));
          try {
            await items[i].run();
            ok++;
          } catch (e) {
            pushLog(stage, `${items[i].label} 失败：${(e as Error).message}`, 'error');
          }
        }
        pushLog(stage, `批量完成 ${ok}/${items.length}`, ok === items.length ? 'success' : 'info');
      });
    };

    const batchStoryboards: WorkspaceCtx['actions']['batchStoryboards'] = (onlyMissing) =>
      batch(
        '分镜',
        projectRef.current.nodes.filter((n) => !onlyMissing || n.segments.length === 0).map((n) => ({ label: n.title, run: () => runStoryboard(n.id) })),
      );

    const batchScripts: WorkspaceCtx['actions']['batchScripts'] = (onlyMissing) =>
      batch(
        '脚本',
        projectRef.current.nodes.flatMap((n) =>
          n.segments.filter((s) => !onlyMissing || !s.script).map((s) => ({ label: `${n.title}/${s.title}`, run: () => runScript(n.id, s.id) })),
        ),
      );

    const batchGenerate: WorkspaceCtx['actions']['batchGenerate'] = async (onlyMissing) => {
      // 按剧情顺序（BFS）提交，承接模式需要等待上一片段完成，这里只提交可立即生成的片段
      const p = projectRef.current;
      const order: StoryNode[] = [];
      const seen = new Set<string>();
      const q = [p.startNodeId ?? p.nodes[0]?.id].filter(Boolean) as string[];
      while (q.length) {
        const id = q.shift()!;
        if (seen.has(id)) continue;
        seen.add(id);
        const n = findNode(p, id);
        if (!n) continue;
        order.push(n);
        n.choices.forEach((c) => c.targetId && q.push(c.targetId));
      }
      p.nodes.forEach((n) => !seen.has(n.id) && order.push(n));
      let pending = order.flatMap((n) =>
        n.segments
          .filter((s) => s.script && (!onlyMissing || (!s.selectedTakeId && !s.takeIds.some((t) => isActive(gensRef.current.get(t))))))
          .map((s) => ({ nodeId: n.id, segId: s.id, label: `${n.title}/${s.title}` })),
      );
      if (!pending.length) {
        pushLog('视频', '没有需要生成的片段');
        return;
      }
      stopFlag.current = false;
      const total = pending.length;
      const deadline = Date.now() + 45 * 60_000;
      const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
      await withBusy('batch:视频', `视频 0/${total}`, async () => {
        let ok = 0;
        // 依赖感知：承接模式的片段会等待上一片段生成完成后再提交（尾帧 → 首帧链式生成）
        while (pending.length && !stopFlag.current && Date.now() < deadline) {
          let progressed = false;
          const next: typeof pending = [];
          for (const it of pending) {
            if (stopFlag.current) break;
            const pp = projectRef.current;
            const nn = findNode(pp, it.nodeId);
            const ss = nn && findSegment(pp, it.nodeId, it.segId);
            if (!nn || !ss) continue;
            const c = compileSegment(pp, nn, ss, gensRef.current);
            if (c.waitingPrev) {
              // 上一片段不在本批次且没有进行中的任务时，无法等待
              const prevBusy = c.prev && (c.prev.segment.takeIds.some((t) => isActive(gensRef.current.get(t))) || pending.some((x) => x.segId === c.prev!.segment.id));
              if (prevBusy) next.push(it);
              else pushLog('视频', `${it.label} 跳过：${c.blockers[0]}`, 'error');
              continue;
            }
            if (c.blockers.length) {
              pushLog('视频', `${it.label} 跳过：${c.blockers[0]}`, 'error');
              continue;
            }
            try {
              const g = await generate(it.nodeId, it.segId);
              if (g && g.status !== 'failed') ok++;
              progressed = true;
              setBusy((b) => ({ ...b, 'batch:视频': `视频 ${ok}/${total}` }));
              if (c.spec.provider === 'magi') await sleep(3500); // Sand AI 默认 20 次/分钟创建限额
            } catch (e) {
              pushLog('视频', `${it.label} 失败：${(e as Error).message}`, 'error');
            }
          }
          pending = next;
          if (pending.length && !progressed) {
            setBusy((b) => ({ ...b, 'batch:视频': `视频 ${ok}/${total} · 等待上一片段（${pending.length}）` }));
            await sleep(5000);
            await refreshGens();
            await sleep(300); // 等待自动选中最新结果
          }
        }
        if (stopFlag.current) pushLog('视频', '已停止批量生成', 'error');
        pushLog('视频', `批量提交完成 ${ok}/${total}${pending.length ? `，${pending.length} 个片段仍在等待上一片段` : ''}`, ok === total ? 'success' : 'info');
      });
    };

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
      },
    };
  }, [mutate, onEv, pushLog, withBusy, refreshGens]);

  const value: WorkspaceCtx = {
    project,
    projectRef,
    mutate,
    saveState,
    flush: save,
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
