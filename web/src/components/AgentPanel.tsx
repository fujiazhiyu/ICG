import { Bot, CheckCircle2, Circle, CircleDot, Clapperboard, FileText, GitBranch, Library, Play, Square, Users, Video } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMeta } from '../lib/meta';
import { compileSegment, isActive, lintCounts } from '../lib/segment';
import { useWorkspace } from '../lib/workspace';
import { Badge, Button, cx, useToast } from './ui';

/** 创作 Agent 面板：可视化 Harness 管线（策划 → 元素库 → 剧情树 → 分镜 → 脚本 → 视频 → 试玩）与运行日志 */
export function AgentPanel() {
  const { project, gens, actions, busy, log } = useWorkspace();
  const { meta } = useMeta();
  const toast = useToast();
  const nav = useNavigate();
  const logRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: 'smooth' });
  }, [log.length]);

  const stats = useMemo(() => {
    const segs = project.nodes.flatMap((n) => n.segments.map((s) => ({ n, s })));
    let err = 0;
    let warn = 0;
    for (const { n, s } of segs) {
      if (!s.script) continue;
      const c = lintCounts(compileSegment(project, n, s, gens).lint);
      err += c.error;
      warn += c.warn;
    }
    return {
      nodes: project.nodes.length,
      endings: project.nodes.filter((n) => n.kind === 'ending').length,
      nodesWithSegs: project.nodes.filter((n) => n.segments.length).length,
      segs: segs.length,
      scripts: segs.filter(({ s }) => s.script).length,
      videos: segs.filter(({ s }) => s.selectedTakeId && gens.get(s.selectedTakeId)?.status === 'succeeded').length,
      running: [...gens.values()].filter(isActive).length,
      assets: project.assets.length,
      assetImages: project.assets.reduce((a, x) => a + x.images.length, 0),
      err,
      warn,
    };
  }, [project, gens]);

  const batchKey = Object.keys(busy).find((k) => k.startsWith('batch:'));
  const llmOk = !!meta?.llm.available;
  const run = (p: Promise<unknown>) => void p.catch((e) => toast((e as Error).message, 'error'));

  const steps = [
    {
      icon: <FileText className="size-4" />,
      title: '策划案',
      done: !!project.plan.logline,
      desc: project.plan.logline || '一句话创意 → 主题 / 世界观 / 风格锚定 / 角色',
      actions: null,
    },
    {
      icon: <Library className="size-4" />,
      title: '元素库',
      done: stats.assets > 0,
      desc: `${stats.assets} 个角色/场景/道具 · ${stats.assetImages} 张参考图${stats.assets && !stats.assetImages ? '（建议上传参考图以锁定角色样貌）' : ''}`,
      actions: null,
    },
    {
      icon: <GitBranch className="size-4" />,
      title: '剧情树',
      done: stats.nodes > 0,
      desc: stats.nodes ? `${stats.nodes} 个节点 · ${stats.endings} 个结局` : '节点 / 分支选项 / 条件 / 结局',
      actions: (
        <Button size="xs" variant="outline" disabled={!llmOk} loading={!!busy.graph} onClick={() => stats.nodes && !confirm('重建剧情树会替换所有节点，继续？') ? undefined : run(actions.runGraph())}>
          {stats.nodes ? '重建' : 'AI 生成'}
        </Button>
      ),
    },
    {
      icon: <Clapperboard className="size-4" />,
      title: '分镜',
      done: stats.nodes > 0 && stats.nodesWithSegs === stats.nodes,
      desc: `${stats.nodesWithSegs}/${stats.nodes} 个节点已拆分为 ${stats.segs} 个片段`,
      actions: (
        <Button size="xs" variant="outline" disabled={!stats.nodes || !!batchKey} onClick={() => run(actions.batchStoryboards(true))}>
          补全缺失
        </Button>
      ),
    },
    {
      icon: <Bot className="size-4" />,
      title: '视频创作脚本',
      done: stats.segs > 0 && stats.scripts === stats.segs,
      desc: (
        <>
          {stats.scripts}/{stats.segs} 个片段已标准化
          {stats.err > 0 && <Badge tone="red" className="ml-1">{stats.err} 错误</Badge>}
          {stats.warn > 0 && <Badge tone="amber" className="ml-1">{stats.warn} 警告</Badge>}
        </>
      ),
      actions: (
        <div className="flex gap-1">
          <Button size="xs" variant="outline" disabled={!stats.segs || !!batchKey} onClick={() => run(actions.batchScripts(true))}>
            补全缺失
          </Button>
          <Button size="xs" variant="ghost" disabled={!stats.segs || !!batchKey} onClick={() => confirm('重写全部片段脚本？手动修改会被覆盖') && run(actions.batchScripts(false))}>
            全部重写
          </Button>
        </div>
      ),
    },
    {
      icon: <Video className="size-4" />,
      title: '视频生成',
      done: stats.segs > 0 && stats.videos === stats.segs,
      desc: (
        <>
          {stats.videos}/{stats.segs} 个片段已有视频{stats.running > 0 && <span className="ml-1 text-accent-300">· {stats.running} 个生成中</span>}
          {meta?.settings.mockVideo && <span className="ml-1 text-amber-300">· 模拟模式</span>}
        </>
      ),
      actions: (
        <Button size="xs" variant="outline" disabled={!stats.scripts || !!batchKey} onClick={() => run(actions.batchGenerate(true))}>
          生成缺失
        </Button>
      ),
    },
    {
      icon: <Users className="size-4" />,
      title: '试玩',
      done: false,
      desc: '按剧情树逐节点播放，在抉择点做选择，验证分支与数值',
      actions: (
        <Button size="xs" variant="primary" icon={<Play className="size-3" />} disabled={!project.startNodeId} onClick={() => nav(`/play/${project.id}`)}>
          试玩
        </Button>
      ),
    },
  ];

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-ink-700 p-3">
        <div className="flex items-center gap-2">
          <div className="flex size-7 items-center justify-center rounded-lg bg-accent-500/20 text-accent-300">
            <Bot className="size-4" />
          </div>
          <div>
            <div className="text-sm font-semibold">创作 Agent</div>
            <div className="text-[11px] text-ink-400">{meta?.llm.available ? meta.llm.label : 'LLM 未配置 · 脚本使用规则引擎'}</div>
          </div>
          {batchKey && (
            <div className="ml-auto flex items-center gap-2">
              <Badge tone="accent">{busy[batchKey]}</Badge>
              <Button size="xs" variant="danger" icon={<Square className="size-3" />} onClick={actions.stop}>
                停止
              </Button>
            </div>
          )}
        </div>
      </div>
      <div className="space-y-1 p-3">
        {steps.map((s, i) => (
          <div key={i} className="flex gap-2.5 rounded-lg px-2 py-2 hover:bg-ink-800/60">
            <div className="flex flex-col items-center">
              {s.done ? <CheckCircle2 className="size-4 text-emerald-400" /> : i === steps.findIndex((x) => !x.done) ? <CircleDot className="size-4 text-accent-400" /> : <Circle className="size-4 text-ink-500" />}
              {i < steps.length - 1 && <div className="mt-1 w-px flex-1 bg-ink-700" />}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-ink-100">
                <span className="text-ink-400">{s.icon}</span>
                {s.title}
                <div className="ml-auto">{s.actions}</div>
              </div>
              <div className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-ink-400">{s.desc}</div>
            </div>
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between border-t border-ink-700 px-3 py-2 text-[11px] font-semibold text-ink-300">
        运行日志
        {Object.entries(busy)
          .filter(([k]) => k.startsWith('progress:'))
          .map(([k, v]) => (
            <span key={k} className="font-normal text-accent-300">
              {k.slice(9)} · {v}
            </span>
          ))}
      </div>
      <div ref={logRef} className="min-h-0 flex-1 space-y-1 overflow-y-auto px-3 pb-3 font-mono text-[11px]">
        {log.map((l) => (
          <div key={l.id} className="fadein flex gap-2 leading-snug">
            <span className="shrink-0 text-ink-500">{new Date(l.time).toLocaleTimeString('zh-CN', { hour12: false })}</span>
            <span className={cx('shrink-0', l.level === 'error' ? 'text-rose-400' : l.level === 'success' ? 'text-emerald-400' : 'text-accent-300')}>[{l.stage}]</span>
            <span className={cx(l.level === 'error' ? 'text-rose-200' : 'text-ink-200')}>{l.message}</span>
          </div>
        ))}
        {!log.length && <div className="pt-4 text-center text-ink-500">选中画布中的节点进行编辑；或使用上方按钮让 Agent 批量推进</div>}
      </div>
    </div>
  );
}
