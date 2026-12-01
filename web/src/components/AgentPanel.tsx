import { AlertCircle, BookOpen, Bot, CheckCircle2, Circle, CircleDot, Clapperboard, FileText, GitBranch, Image as ImageIcon, Library, ListChecks, Loader2, PauseCircle, Play, RotateCcw, Square, Video, Wand2 } from 'lucide-react';
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import type { StageKey, StageStatus } from '../../../shared/types';
import { STAGES, STAGE_META, stageProgress } from '../../../shared/pipeline';
import { useMeta } from '../lib/meta';
import { useWorkspace } from '../lib/workspace';
import { Badge, Button, Toggle, cx, useToast } from './ui';

const ICON: Record<StageKey, ReactNode> = {
  plan: <FileText className="size-4" />,
  story: <GitBranch className="size-4" />,
  review_story: <ListChecks className="size-4" />,
  storyboard: <Clapperboard className="size-4" />,
  assets: <Library className="size-4" />,
  keyframes: <ImageIcon className="size-4" />,
  review_keyframes: <BookOpen className="size-4" />,
  scripts: <Wand2 className="size-4" />,
  videos: <Video className="size-4" />,
};

const STATUS_TEXT: Partial<Record<StageStatus, string>> = { running: '进行中', waiting: '待确认', error: '失败', skipped: '跳过' };

/** 创作 Agent 面板：服务端流水线（策划 → 剧本 → 检查点1 → 分镜 → 元素素材 → 关键帧 → 检查点2 → 视频脚本 → 视频）与运行日志 */
export function AgentPanel() {
  const { project, gens, actions, busy, log, pipeline, pipelineRunning, setOverlay } = useWorkspace();
  const { meta } = useMeta();
  const toast = useToast();
  const nav = useNavigate();
  const logRef = useRef<HTMLDivElement>(null);
  const prog = useMemo(() => stageProgress(project, gens), [project, gens]);

  const merged = useMemo(() => {
    const server = (pipeline?.log ?? []).map((l) => ({ id: `s${l.id}`, time: l.time, stage: l.stage, message: l.message, level: l.level }));
    const local = log.map((l) => ({ id: `l${l.id}`, time: l.time, stage: l.stage, message: l.message, level: l.level === 'progress' ? 'info' : l.level }));
    return [...server, ...local].sort((a, b) => a.time - b.time).slice(-400);
  }, [pipeline?.log, log]);
  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: 'smooth' });
  }, [merged.length]);

  const llmOk = !!meta?.llm.available;
  const run = (p: Promise<unknown>) => void p.catch((e) => toast((e as Error).message, 'error'));
  const status = pipeline?.status ?? 'idle';
  const busyPipeline = pipelineRunning || status === 'running' || status === 'stopping';
  const firstIncomplete = STAGES.find((k) => !prog[k].complete && pipeline?.stages[k].status !== 'skipped') ?? 'videos';
  const imageMode = meta?.settings.image?.mode ?? 'off';

  const stageStatus = (k: StageKey): StageStatus => {
    const st = pipeline?.stages[k]?.status;
    if (st === 'running' || st === 'waiting' || st === 'error') return st;
    if (prog[k].complete || (st === 'done' && prog[k].done > 0)) return 'done';
    return st === 'skipped' ? 'skipped' : 'pending';
  };

  const single = (k: StageKey, force = false, confirmText?: string) => {
    if (confirmText && !confirm(confirmText)) return;
    run(actions.startPipeline({ from: k, single: true, force: force ? [k] : [] }));
  };

  const stageActions = (k: StageKey): ReactNode => {
    if (busyPipeline) return null;
    switch (k) {
      case 'plan':
        return (
          <Button size="xs" variant="ghost" disabled={!llmOk || !project.plan.idea} onClick={() => single('plan', true, project.plan.logline ? '重新策划会更新作品名、梗概与人物表，继续？' : undefined)}>
            {project.plan.logline ? '重新策划' : '生成'}
          </Button>
        );
      case 'story':
        return (
          <Button size="xs" variant="ghost" disabled={!llmOk} onClick={() => single('story', true, project.nodes.length ? '重建剧情树会替换所有节点（分镜、关键帧、脚本都会清空），继续？' : undefined)}>
            {project.nodes.length ? '重建' : '生成'}
          </Button>
        );
      case 'review_story':
        return (
          <Button size="xs" variant={stageStatus(k) === 'waiting' ? 'primary' : 'outline'} disabled={!project.nodes.length} onClick={() => setOverlay('story')}>
            剧情概览
          </Button>
        );
      case 'storyboard':
        return (
          <div className="flex gap-1">
            <Button size="xs" variant="ghost" disabled={!project.nodes.length || !llmOk} onClick={() => single('storyboard')}>
              补全
            </Button>
            <Button size="xs" variant="ghost" disabled={!project.nodes.length || !llmOk} onClick={() => single('storyboard', true, '重做全部分镜会清空所有片段、关键帧与脚本，继续？')}>
              重做
            </Button>
          </div>
        );
      case 'assets':
        return (
          <div className="flex gap-1">
            <Button size="xs" variant="ghost" disabled={!project.assets.length} onClick={() => single('assets')}>
              补全
            </Button>
            <Button size="xs" variant="ghost" disabled={!project.assets.length} onClick={() => single('assets', true, '重新设计全部元素并重新生成所有 AI 参考图（上传的图片保留），继续？')}>
              重做
            </Button>
          </div>
        );
      case 'keyframes':
        return (
          <div className="flex gap-1">
            <Button size="xs" variant="ghost" disabled={!prog.storyboard.done} onClick={() => single('keyframes')}>
              补全
            </Button>
            <Button size="xs" variant="ghost" disabled={!prog.storyboard.done} onClick={() => single('keyframes', true, '重新规划并重画全部关键帧，继续？')}>
              重做
            </Button>
          </div>
        );
      case 'review_keyframes':
        return (
          <Button size="xs" variant={stageStatus(k) === 'waiting' ? 'primary' : 'outline'} disabled={!prog.keyframes.total} onClick={() => setOverlay('keyframes')}>
            关键帧画册
          </Button>
        );
      case 'scripts':
        return (
          <div className="flex gap-1">
            <Button size="xs" variant="ghost" disabled={!prog.scripts.total} onClick={() => single('scripts')}>
              补全
            </Button>
            <Button size="xs" variant="ghost" disabled={!prog.scripts.total} onClick={() => single('scripts', true, '重写全部片段脚本？手动修改会被覆盖')}>
              重写
            </Button>
          </div>
        );
      case 'videos':
        return (
          <Button size="xs" variant="outline" disabled={!prog.scripts.done} onClick={() => single('videos')}>
            生成缺失
          </Button>
        );
    }
  };

  const waitingStage = status === 'waiting_review' ? pipeline?.current : null;

  return (
    <div className="flex h-full flex-col">
      <div className="space-y-2 border-b border-ink-700 p-3">
        <div className="flex items-center gap-2">
          <div className="flex size-7 items-center justify-center rounded-lg bg-accent-500/20 text-accent-300">
            <Bot className="size-4" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold">创作 Agent</div>
            <div className="truncate text-[11px] text-ink-400">
              {meta?.llm.available ? meta.llm.label : 'LLM 未配置'} · 生图 {imageMode === 'real' ? 'Seedream' : imageMode === 'mock' ? '模拟' : '未配置'}
            </div>
          </div>
          <div className="ml-auto flex items-center gap-1.5">
            {busyPipeline ? (
              <Button size="xs" variant="danger" icon={<Square className="size-3" />} disabled={status === 'stopping'} onClick={() => run(actions.stopPipeline())}>
                {status === 'stopping' ? '停止中…' : '停止'}
              </Button>
            ) : waitingStage ? (
              <Button size="xs" variant="primary" icon={<CheckCircle2 className="size-3" />} onClick={() => setOverlay(waitingStage === 'review_story' ? 'story' : 'keyframes')}>
                去确认
              </Button>
            ) : (
              <Button size="xs" variant="primary" icon={<Play className="size-3" />} disabled={!llmOk && firstIncomplete !== 'videos'} onClick={() => run(actions.startPipeline({ from: firstIncomplete }))}>
                {prog.plan.complete ? '一键继续' : '一键创作'}
              </Button>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <Toggle checked={!!pipeline?.options.autoApprove} onChange={(v) => run(actions.setPipelineOptions({ autoApprove: v }))} label={<span className="text-[11px]">检查点自动通过</span>} />
          <Toggle checked={pipeline?.options.generateVideos ?? true} onChange={(v) => run(actions.setPipelineOptions({ generateVideos: v }))} label={<span className="text-[11px]">自动生成视频</span>} />
        </div>
        {busyPipeline && pipeline?.current && (
          <div className="flex items-center gap-1.5 text-[11px] text-accent-300">
            <Loader2 className="size-3 animate-spin" />
            {STAGE_META[pipeline.current].label}
            {pipeline.progress ? ` · ${pipeline.progress}` : pipeline.stages[pipeline.current].message ? ` · ${pipeline.stages[pipeline.current].message}` : ''}
          </div>
        )}
        {status === 'error' && pipeline?.error && (
          <div className="flex items-start gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/5 p-2 text-[11px] text-rose-200">
            <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
            <span className="flex-1">{pipeline.error}</span>
            <Button size="xs" variant="outline" icon={<RotateCcw className="size-3" />} onClick={() => run(actions.startPipeline({ from: pipeline.current ?? firstIncomplete }))}>
              重试
            </Button>
          </div>
        )}
        {!llmOk && <div className="text-[11px] text-amber-300">需要在「设置」中配置创作 Agent 的 LLM 渠道</div>}
      </div>

      <div className="space-y-0.5 overflow-y-auto p-2" style={{ maxHeight: '58%' }}>
        {STAGES.map((k, i) => {
          const st = stageStatus(k);
          const meta2 = STAGE_META[k];
          const ps = pipeline?.stages[k];
          const showBar = st === 'running' && ps?.total;
          return (
            <div key={k} className={cx('flex gap-2.5 rounded-lg px-2 py-1.5', st === 'running' && 'bg-accent-500/8', st === 'waiting' && 'bg-amber-500/8', meta2.review && 'border border-dashed border-ink-700')}>
              <div className="flex flex-col items-center pt-0.5">
                {st === 'done' ? (
                  <CheckCircle2 className="size-4 text-emerald-400" />
                ) : st === 'running' ? (
                  <Loader2 className="size-4 animate-spin text-accent-300" />
                ) : st === 'waiting' ? (
                  <PauseCircle className="size-4 text-amber-300" />
                ) : st === 'error' ? (
                  <AlertCircle className="size-4 text-rose-400" />
                ) : k === firstIncomplete ? (
                  <CircleDot className="size-4 text-accent-400" />
                ) : (
                  <Circle className="size-4 text-ink-500" />
                )}
                {i < STAGES.length - 1 && <div className="mt-1 w-px flex-1 bg-ink-700" />}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-ink-100">
                  <span className="text-ink-400">{ICON[k]}</span>
                  {meta2.label}
                  {STATUS_TEXT[st] && <Badge tone={st === 'error' ? 'red' : st === 'waiting' ? 'amber' : st === 'running' ? 'accent' : 'neutral'}>{STATUS_TEXT[st]}</Badge>}
                  <div className="ml-auto">{stageActions(k)}</div>
                </div>
                <div className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-ink-400" title={meta2.desc}>
                  {st === 'error' && ps?.message ? <span className="text-rose-300">{ps.message}</span> : st === 'running' && ps?.message ? ps.message : prog[k].text || meta2.desc}
                </div>
                {showBar ? (
                  <div className="mt-1 h-1 overflow-hidden rounded bg-ink-700">
                    <div className="h-full bg-accent-400 transition-all" style={{ width: `${Math.round(((ps!.done ?? 0) / ps!.total!) * 100)}%` }} />
                  </div>
                ) : null}
              </div>
            </div>
          );
        })}
        <div className="flex gap-2.5 px-2 py-1.5">
          <Play className="size-4 text-ink-500" />
          <div className="flex flex-1 items-center text-xs font-semibold text-ink-100">
            试玩
            <span className="ml-2 text-[11px] font-normal text-ink-400">没有视频的片段用关键帧画格代替</span>
            <Button size="xs" variant="primary" className="ml-auto" disabled={!project.startNodeId} onClick={() => nav(`/play/${project.id}`)}>
              试玩
            </Button>
          </div>
        </div>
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
        {merged.map((l) => (
          <div key={l.id} className="fadein flex gap-2 leading-snug">
            <span className="shrink-0 text-ink-500">{new Date(l.time).toLocaleTimeString('zh-CN', { hour12: false })}</span>
            <span className={cx('shrink-0', l.level === 'error' ? 'text-rose-400' : l.level === 'success' ? 'text-emerald-400' : l.level === 'warn' ? 'text-amber-300' : 'text-accent-300')}>[{l.stage}]</span>
            <span className={cx(l.level === 'error' ? 'text-rose-200' : 'text-ink-200')}>{l.message}</span>
          </div>
        ))}
        {!merged.length && <div className="pt-4 text-center text-ink-500">点击「一键创作」，Agent 会在后台推进；到两个检查点时会暂停等你确认</div>}
      </div>
    </div>
  );
}
