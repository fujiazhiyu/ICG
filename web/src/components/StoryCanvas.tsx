import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  applyNodeChanges,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
  type NodeChange,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Clapperboard, Crown, Flag, LayoutGrid, Lock, Maximize, Plus, Sparkles, Skull, Star } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Generation, Project, StoryNode, ValidationIssue } from '../../../shared/types';
import { describeCondition, newChoice, newNode } from '../../../shared/graph';
import { useWorkspace, relayout } from '../lib/workspace';
import { Badge, Button, cx } from './ui';

type StoryNodeData = {
  node: StoryNode;
  isStart: boolean;
  issues: ValidationIssue[];
  cover: string | null;
  stats: { segs: number; scripts: number; videos: number; running: number };
};

const ENDING_STYLE: Record<string, { label: string; tone: 'green' | 'neutral' | 'red' | 'accent'; icon: React.ReactNode }> = {
  good: { label: '好结局', tone: 'green', icon: <Crown className="size-3" /> },
  normal: { label: '普通结局', tone: 'neutral', icon: <Flag className="size-3" /> },
  bad: { label: '坏结局', tone: 'red', icon: <Skull className="size-3" /> },
  hidden: { label: '隐藏结局', tone: 'accent', icon: <Star className="size-3" /> },
};

const StoryNodeCard = memo(function StoryNodeCard({ data, selected }: NodeProps<Node<StoryNodeData>>) {
  const { node, isStart, issues, cover, stats } = data;
  const err = issues.some((i) => i.level === 'error');
  const warn = issues.some((i) => i.level === 'warn');
  const ending = node.kind === 'ending' ? ENDING_STYLE[node.endingType ?? 'normal'] : null;
  return (
    <div
      className={cx(
        'w-[260px] overflow-hidden rounded-xl border bg-ink-800 shadow-lg transition-shadow',
        selected ? 'border-accent-400 shadow-[0_0_0_3px_rgba(124,92,255,0.35)]' : err ? 'border-rose-500/60' : warn ? 'border-amber-500/40' : 'border-ink-600',
      )}
    >
      <Handle type="target" position={Position.Left} className="!size-2.5 !border-2 !border-ink-900 !bg-ink-400" />
      {cover && (
        <div className="relative h-20 w-full overflow-hidden bg-black">
          <img src={cover} className="size-full object-cover opacity-90" />
          <div className="absolute inset-0 bg-gradient-to-t from-ink-800 to-transparent" />
        </div>
      )}
      <div className="p-2.5">
        <div className="mb-1 flex items-center gap-1.5">
          {isStart && (
            <Badge tone="blue">
              <Flag className="size-3" />
              开场
            </Badge>
          )}
          {ending && (
            <Badge tone={ending.tone}>
              {ending.icon}
              {ending.label}
            </Badge>
          )}
          <div className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink-100">{node.title}</div>
        </div>
        <div className="line-clamp-2 min-h-[2.4em] text-[11px] leading-snug text-ink-300">{node.synopsis || '（暂无梗概）'}</div>
        <div className="mt-2 flex items-center gap-1.5 text-[10px] text-ink-400">
          <span className="inline-flex items-center gap-0.5">
            <Clapperboard className="size-3" />
            {stats.segs} 片段
          </span>
          <span>·</span>
          <span className={stats.scripts === stats.segs && stats.segs ? 'text-emerald-300' : ''}>脚本 {stats.scripts}/{stats.segs}</span>
          <span>·</span>
          <span className={stats.videos === stats.segs && stats.segs ? 'text-emerald-300' : ''}>视频 {stats.videos}/{stats.segs}</span>
          {stats.running > 0 && <span className="ml-auto animate-pulse text-accent-300">生成中 {stats.running}</span>}
        </div>
      </div>
      {node.kind !== 'ending' && <Handle type="source" position={Position.Right} className="!size-2.5 !border-2 !border-ink-900 !bg-accent-400" />}
    </div>
  );
});

const nodeTypes = { story: StoryNodeCard };

function coverOf(n: StoryNode, gens: Map<string, Generation>): string | null {
  for (const s of n.segments) {
    const g = s.selectedTakeId ? gens.get(s.selectedTakeId) : null;
    if (g?.lastFrameUrl) return g.lastFrameUrl;
  }
  return null;
}

function buildNodes(project: Project, gens: Map<string, Generation>, issues: ValidationIssue[], selectedId: string | null): Node<StoryNodeData>[] {
  return project.nodes.map((n) => ({
    id: n.id,
    type: 'story',
    position: n.position,
    selected: n.id === selectedId,
    data: {
      node: n,
      isStart: project.startNodeId === n.id,
      issues: issues.filter((i) => i.nodeId === n.id),
      cover: coverOf(n, gens),
      stats: {
        segs: n.segments.length,
        scripts: n.segments.filter((s) => s.script).length,
        videos: n.segments.filter((s) => s.selectedTakeId && gens.get(s.selectedTakeId)?.status === 'succeeded').length,
        running: n.segments.flatMap((s) => s.takeIds).filter((id) => ['queued', 'running', 'submitting'].includes(gens.get(id)?.status ?? '')).length,
      },
    },
  }));
}

function Inner({ issues }: { issues: ValidationIssue[] }) {
  const { project, mutate, gens, selectedNodeId, setSelectedNodeId, actions, busy } = useWorkspace();
  const rf = useReactFlow();
  const [nodes, setNodes] = useState<Node<StoryNodeData>[]>(() => buildNodes(project, gens, issues, selectedNodeId));
  const dragging = useRef(false);
  useEffect(() => {
    // 拖拽过程中不要用项目数据覆盖本地位置（生成任务轮询会频繁触发重渲染）
    if (!dragging.current) setNodes(buildNodes(project, gens, issues, selectedNodeId));
  }, [project, gens, issues, selectedNodeId]);

  const edges: Edge[] = useMemo(
    () =>
      project.nodes.flatMap((n) =>
        n.choices
          .filter((c) => c.targetId)
          .map((c) => {
            const cond = c.conditions.length > 0;
            const hidden = cond && c.lockMode === 'hide';
            const condText = cond ? c.conditions.map((x) => describeCondition(x, project.variables)).join(c.condMode === 'all' ? ' 且 ' : ' 或 ') : '';
            return {
              id: c.id,
              source: n.id,
              target: c.targetId!,
              label: `${cond ? (hidden ? '◇ ' : '🔒 ') : ''}${c.label}${condText ? `（${condText}）` : ''}`,
              animated: n.choices.length === 1,
              style: { stroke: hidden ? '#9a82ff' : cond ? '#f5b74a' : '#5d6788', strokeDasharray: cond ? '6 4' : undefined },
              labelStyle: { fill: '#e3e6f2', fontSize: 11 },
              labelBgStyle: { fill: '#141823', fillOpacity: 0.95 },
              labelBgPadding: [6, 3] as [number, number],
              labelBgBorderRadius: 6,
              markerEnd: { type: MarkerType.ArrowClosed, color: hidden ? '#9a82ff' : cond ? '#f5b74a' : '#5d6788' },
            } satisfies Edge;
          }),
      ),
    [project.nodes, project.variables],
  );

  const onNodesChange = useCallback((changes: NodeChange<Node<StoryNodeData>>[]) => setNodes((ns) => applyNodeChanges(changes, ns)), []);

  const onConnect = useCallback(
    (c: Connection) => {
      if (!c.source || !c.target || c.source === c.target) return;
      mutate((d) => {
        const n = d.nodes.find((x) => x.id === c.source);
        if (!n || n.kind === 'ending') return;
        const target = d.nodes.find((x) => x.id === c.target);
        n.choices.push(newChoice({ label: n.choices.length ? `选项${n.choices.length + 1}` : '继续', targetId: c.target, ...(target ? {} : {}) }));
      });
    },
    [mutate],
  );

  const addNode = (kind: StoryNode['kind']) => {
    const center = rf.screenToFlowPosition({ x: window.innerWidth / 2 - 200, y: window.innerHeight / 2 });
    const n = newNode({ kind, title: kind === 'ending' ? '新结局' : '新节点', endingType: kind === 'ending' ? 'normal' : undefined, position: center });
    mutate((d) => {
      d.nodes.push(n);
      if (!d.startNodeId) {
        d.startNodeId = n.id;
        n.kind = 'start';
      }
    });
    setSelectedNodeId(n.id);
  };

  return (
    <div className="relative size-full">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onNodeClick={(_, n) => setSelectedNodeId(n.id)}
        onPaneClick={() => setSelectedNodeId(null)}
        onNodeDragStart={() => (dragging.current = true)}
        onNodeDragStop={(_, node) => {
          dragging.current = false;
          mutate((d) => {
            const n = d.nodes.find((x) => x.id === node.id);
            if (n) n.position = { x: Math.round(node.position.x), y: Math.round(node.position.y) };
          });
        }}
        onConnect={onConnect}
        onEdgesDelete={(es) =>
          mutate((d) => {
            const ids = new Set(es.map((e) => e.id));
            d.nodes.forEach((n) => (n.choices = n.choices.filter((c) => !ids.has(c.id))));
          })
        }
        deleteKeyCode={['Backspace', 'Delete']}
        onNodesDelete={() => undefined}
        nodesConnectable
        fitView
        fitViewOptions={{ padding: 0.2 }}
        minZoom={0.15}
        maxZoom={1.6}
        proOptions={{ hideAttribution: true }}
        colorMode="dark"
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1} color="#2c3347" />
        <MiniMap pannable zoomable className="!bg-ink-850" maskColor="rgba(7,8,12,0.7)" nodeColor={(n) => ((n.data as StoryNodeData).node.kind === 'ending' ? '#7c5cff' : '#3b4460')} />
        <Controls showInteractive={false} className="!border-ink-600 !bg-ink-800" />
      </ReactFlow>
      <div className="absolute top-3 left-3 flex flex-wrap items-center gap-1.5">
        <Button size="sm" variant="secondary" icon={<Plus className="size-3.5" />} onClick={() => addNode('story')}>
          剧情节点
        </Button>
        <Button size="sm" variant="secondary" icon={<Flag className="size-3.5" />} onClick={() => addNode('ending')}>
          结局
        </Button>
        <Button size="sm" variant="ghost" icon={<LayoutGrid className="size-3.5" />} onClick={() => { relayout(mutate); setTimeout(() => rf.fitView({ padding: 0.2, duration: 400 }), 50); }}>
          自动布局
        </Button>
        <Button size="sm" variant="ghost" icon={<Maximize className="size-3.5" />} onClick={() => rf.fitView({ padding: 0.2, duration: 400 })}>
          适配
        </Button>
      </div>
      {project.nodes.length === 0 && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="pointer-events-auto rounded-2xl border border-ink-700 bg-ink-800/90 p-6 text-center shadow-2xl backdrop-blur">
            <div className="text-sm font-semibold">剧情树还是空的</div>
            <div className="mt-1.5 max-w-xs text-xs text-ink-400">让编剧 Agent 根据策划案搭建分支剧情树，或手动添加节点并拖拽连线。</div>
            <div className="mt-4 flex justify-center gap-2">
              <Button variant="primary" icon={<Sparkles className="size-3.5" />} loading={!!busy.graph} onClick={() => void actions.runGraph().catch(() => undefined)}>
                AI 生成剧情树
              </Button>
              <Button onClick={() => addNode('story')}>手动添加</Button>
            </div>
          </div>
        </div>
      )}
      <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-ink-800/80 px-3 py-1 text-[10px] text-ink-400 backdrop-blur">
        从节点右侧圆点拖拽到另一节点即可新建选项 · 选中连线按 Delete 删除 · <Lock className="inline size-3" /> 条件锁定 · ◇ 隐藏选项
      </div>
    </div>
  );
}

export function StoryCanvas({ issues }: { issues: ValidationIssue[] }) {
  return (
    <ReactFlowProvider>
      <Inner issues={issues} />
    </ReactFlowProvider>
  );
}
