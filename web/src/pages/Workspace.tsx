import { ArrowLeft, BookOpen, Check, CloudOff, Download, ListChecks, Loader2, PanelLeftClose, PanelLeftOpen, Play, Video } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { Project } from '../../../shared/types';
import { validateProject } from '../../../shared/graph';
import { api } from '../lib/api';
import { useMeta } from '../lib/meta';
import { STATUS_LABEL, isActive } from '../lib/segment';
import { WorkspaceProvider, useWorkspace } from '../lib/workspace';
import { AgentPanel } from '../components/AgentPanel';
import { NodeInspector } from '../components/NodeInspector';
import { AssetPanel, PlanPanel, ValidationPanel, VariablesPanel } from '../components/ProjectPanels';
import { StoryCanvas } from '../components/StoryCanvas';
import { KeyframeBook, StoryReview } from '../components/Reviews';
import { Badge, Button, Spinner, Tabs, cx, useToast } from '../components/ui';

export default function WorkspacePage() {
  const { id } = useParams();
  const [project, setProject] = useState<Project | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api.project(id!).then(setProject).catch((e) => setError(e.message));
  }, [id]);
  if (error)
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-ink-300">
        {error}
        <Link to="/" className="text-accent-300">
          返回首页
        </Link>
      </div>
    );
  if (!project)
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner className="size-6" />
      </div>
    );
  return (
    <WorkspaceProvider initial={project}>
      <Shell />
    </WorkspaceProvider>
  );
}

type LeftTab = 'plan' | 'assets' | 'vars' | 'check';

function Shell() {
  const { project, mutate, saveState, selectedNodeId, gens, actions, pushLog, flush, setOverlay, pipeline } = useWorkspace();
  const { meta } = useMeta();
  const toast = useToast();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const [left, setLeft] = useState<LeftTab>('plan');
  const [leftOpen, setLeftOpen] = useState(true);
  const [queueOpen, setQueueOpen] = useState(false);
  const issues = useMemo(() => validateProject(project), [project]);
  const errCount = issues.filter((i) => i.level === 'error').length;
  const warnCount = issues.filter((i) => i.level === 'warn').length;
  const active = [...gens.values()].filter(isActive);
  const autoran = useRef(false);

  // 新项目：交给服务端流水线一键创作（关闭页面也会继续；到检查点暂停等待确认）
  useEffect(() => {
    if (params.get('autorun') !== '1' || autoran.current || !meta) return;
    autoran.current = true;
    const auto = params.get('auto') === '1';
    setParams({}, { replace: true });
    if (!meta.llm.available) {
      pushLog('Agent', '未配置 LLM，无法自动创作。请在「设置」中配置 LLM 渠道，或手动搭建剧情树。', 'error');
      return;
    }
    actions.startPipeline({ from: 'plan', options: { autoApprove: auto } }).catch((e) => {
      pushLog('Agent', `启动失败：${(e as Error).message}`, 'error');
      toast((e as Error).message, 'error');
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta]);

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${project.title}.json`;
    a.click();
  };

  return (
    <div className="flex h-full flex-col">
      {/* 顶栏 */}
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-ink-700 bg-ink-850 px-3">
        <Link to="/" className="flex items-center gap-1 rounded-md px-1.5 py-1 text-ink-300 hover:bg-ink-750 hover:text-ink-100" title="返回首页">
          <ArrowLeft className="size-4" />
        </Link>
        <input value={project.title} onChange={(e) => mutate((d) => (d.title = e.target.value))} className="w-56 rounded-md bg-transparent px-1.5 py-1 text-sm font-semibold outline-none hover:bg-ink-750 focus:bg-ink-750" />
        <span className="flex items-center gap-1 text-[11px] text-ink-400">
          {saveState === 'saving' ? <Loader2 className="size-3 animate-spin" /> : saveState === 'error' ? <CloudOff className="size-3 text-rose-400" /> : saveState === 'saved' ? <Check className="size-3 text-emerald-400" /> : null}
          {{ saved: '已保存', saving: '保存中…', dirty: '未保存', error: '保存失败' }[saveState]}
        </span>
        {meta?.settings.mockVideo && (
          <Badge tone="amber" title="未配置视频模型 Key 或已在设置中开启模拟模式">
            模拟视频模式
          </Badge>
        )}
        <div className="ml-auto flex items-center gap-1.5">
          <button onClick={() => setOverlay('story')} disabled={!project.nodes.length} className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-ink-300 hover:bg-ink-750 disabled:opacity-40">
            <ListChecks className="size-3.5" />
            剧情概览
            {pipeline?.status === 'waiting_review' && pipeline.current === 'review_story' && <Badge tone="amber">待确认</Badge>}
          </button>
          <button onClick={() => setOverlay('keyframes')} disabled={!project.nodes.some((n) => (n.keyframes ?? []).length)} className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-ink-300 hover:bg-ink-750 disabled:opacity-40">
            <BookOpen className="size-3.5" />
            关键帧画册
            {pipeline?.status === 'waiting_review' && pipeline.current === 'review_keyframes' && <Badge tone="amber">待确认</Badge>}
          </button>
          <button
            onClick={() => {
              setLeft('check');
              setLeftOpen(true);
            }}
            className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-ink-300 hover:bg-ink-750"
          >
            <ListChecks className="size-3.5" />
            校验
            {errCount > 0 && <Badge tone="red">{errCount}</Badge>}
            {warnCount > 0 && <Badge tone="amber">{warnCount}</Badge>}
          </button>
          <div className="relative">
            <button onClick={() => setQueueOpen((v) => !v)} className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-ink-300 hover:bg-ink-750">
              <Video className="size-3.5" />
              任务
              {active.length > 0 ? <Badge tone="accent">{active.length} 进行中</Badge> : <span className="text-ink-500">{gens.size}</span>}
            </button>
            {queueOpen && <GenQueue onClose={() => setQueueOpen(false)} />}
          </div>
          <Button size="sm" variant="ghost" icon={<Download className="size-3.5" />} onClick={exportJson}>
            导出
          </Button>
          <Button
            size="sm"
            variant="primary"
            icon={<Play className="size-3.5" />}
            disabled={!project.startNodeId}
            onClick={async () => {
              await flush();
              nav(`/play/${project.id}`);
            }}
          >
            试玩
          </Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* 左栏 */}
        {leftOpen ? (
          <aside className="flex w-[340px] shrink-0 flex-col border-r border-ink-700 bg-ink-850/60">
            <div className="flex items-center gap-1 p-2">
              <Tabs<LeftTab>
                value={left}
                onChange={setLeft}
                size="sm"
                className="flex-1"
                items={[
                  { value: 'plan', label: '策划' },
                  { value: 'assets', label: '元素库' },
                  { value: 'vars', label: '数值' },
                  { value: 'check', label: '校验', badge: errCount ? <span className="text-[10px] text-rose-300">{errCount}</span> : undefined },
                ]}
              />
              <button onClick={() => setLeftOpen(false)} className="rounded p-1 text-ink-400 hover:text-ink-100" title="收起">
                <PanelLeftClose className="size-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-6">
              {left === 'plan' && <PlanPanel />}
              {left === 'assets' && <AssetPanel />}
              {left === 'vars' && <VariablesPanel />}
              {left === 'check' && <ValidationPanel issues={issues} />}
            </div>
          </aside>
        ) : (
          <button onClick={() => setLeftOpen(true)} className="flex w-8 shrink-0 items-start justify-center border-r border-ink-700 pt-3 text-ink-400 hover:text-ink-100" title="展开">
            <PanelLeftOpen className="size-4" />
          </button>
        )}

        {/* 画布 */}
        <main className="relative min-w-0 flex-1 bg-ink-900">
          <StoryCanvas issues={issues} />
        </main>

        {/* 右栏 */}
        <aside className={cx('shrink-0 border-l border-ink-700 bg-ink-850/60 transition-[width]', selectedNodeId ? 'w-[580px]' : 'w-[400px]')}>
          {selectedNodeId ? <NodeInspector key={selectedNodeId} nodeId={selectedNodeId} /> : <AgentPanel />}
        </aside>
      </div>
      {queueOpen && <div className="fixed inset-0 z-30" onClick={() => setQueueOpen(false)} />}
      <StoryReview />
      <KeyframeBook />
    </div>
  );
}

function GenQueue({ onClose }: { onClose: () => void }) {
  const { gens, project, setSelectedNodeId } = useWorkspace();
  const list = [...gens.values()].sort((a, b) => b.createdAt - a.createdAt).slice(0, 40);
  const label = (nodeId: string | null, segId: string | null) => {
    const n = project.nodes.find((x) => x.id === nodeId);
    const s = n?.segments.find((x) => x.id === segId);
    return n ? `${n.title}${s ? ` / ${s.title}` : ''}` : '（已删除）';
  };
  return (
    <div className="absolute top-9 right-0 z-40 w-96 overflow-hidden rounded-xl border border-ink-600 bg-ink-800 shadow-2xl">
      <div className="border-b border-ink-700 px-3 py-2 text-xs font-semibold">视频生成任务</div>
      <div className="max-h-[60vh] overflow-y-auto">
        {list.map((g) => (
          <button
            key={g.id}
            onClick={() => {
              if (g.nodeId) setSelectedNodeId(g.nodeId);
              onClose();
            }}
            className="flex w-full items-center gap-2 border-b border-ink-700/60 px-3 py-2 text-left hover:bg-ink-750"
          >
            <div className="size-10 shrink-0 overflow-hidden rounded bg-ink-900">{g.lastFrameUrl && <img src={g.lastFrameUrl} className="size-full object-cover" />}</div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs text-ink-100">{label(g.nodeId, g.segmentId)}</div>
              <div className="truncate text-[10px] text-ink-400">
                {g.model} · {g.params.duration}s · {new Date(g.createdAt).toLocaleTimeString('zh-CN', { hour12: false })}
                {g.error && g.status === 'failed' && <span className="text-rose-300"> · {g.error}</span>}
              </div>
            </div>
            <Badge tone={g.status === 'succeeded' ? 'green' : g.status === 'failed' || g.status === 'expired' ? 'red' : 'accent'}>{STATUS_LABEL[g.status]}</Badge>
          </button>
        ))}
        {!list.length && <div className="p-6 text-center text-xs text-ink-400">暂无任务</div>}
      </div>
    </div>
  );
}
