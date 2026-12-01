import { ArrowLeft, Crown, Flag, Lock, RotateCcw, Skull, SkipForward, Star, Undo2, Variable as VarIcon } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { Generation, Keyframe, Project, StoryNode } from '../../../shared/types';
import { applyEffects, choiceAvailable, describeCondition, initVars, type VarState } from '../../../shared/graph';
import { renderPrompt, tokenizeMaterials } from '../../../shared/compiler';
import { api } from '../lib/api';
import { MockVideo, TakePlayer } from '../components/TakePlayer';
import { Badge, Button, Spinner, cx } from '../components/ui';

interface Step {
  nodeId: string;
  vars: VarState;
  choiceLabel?: string;
}

const ENDING: Record<string, { label: string; icon: React.ReactNode; cls: string }> = {
  good: { label: '好结局', icon: <Crown className="size-5" />, cls: 'from-emerald-400/30' },
  normal: { label: '普通结局', icon: <Flag className="size-5" />, cls: 'from-sky-400/25' },
  bad: { label: '坏结局', icon: <Skull className="size-5" />, cls: 'from-rose-500/30' },
  hidden: { label: '隐藏结局', icon: <Star className="size-5" />, cls: 'from-accent-400/35' },
};

export default function Player() {
  const { id } = useParams();
  const [project, setProject] = useState<Project | null>(null);
  const [gens, setGens] = useState<Map<string, Generation>>(new Map());
  const [history, setHistory] = useState<Step[]>([]);
  const [segIdx, setSegIdx] = useState(0);
  const [phase, setPhase] = useState<'play' | 'choice' | 'end'>('play');
  const [showVars, setShowVars] = useState(false);

  useEffect(() => {
    void (async () => {
      const p = await api.project(id!);
      const list = await api.generations({ projectId: p.id });
      setGens(new Map(list.map((g) => [g.id, g])));
      setProject(p);
      if (p.startNodeId) setHistory([{ nodeId: p.startNodeId, vars: initVars(p.variables) }]);
    })();
  }, [id]);

  const cur = history[history.length - 1];
  const node: StoryNode | undefined = project?.nodes.find((n) => n.id === cur?.nodeId);
  const seg = node?.segments[segIdx];
  const take = seg?.selectedTakeId ? gens.get(seg.selectedTakeId) : undefined;

  const restart = () => {
    if (!project?.startNodeId) return;
    setHistory([{ nodeId: project.startNodeId, vars: initVars(project.variables) }]);
    setSegIdx(0);
    setPhase('play');
  };

  const endOfNode = () => {
    if (!node) return;
    if (node.kind === 'ending' || node.choices.length === 0) setPhase('end');
    else setPhase('choice');
  };
  const nextSeg = () => {
    if (!node) return;
    if (segIdx + 1 < node.segments.length) setSegIdx(segIdx + 1);
    else endOfNode();
  };
  useEffect(() => {
    if (node && node.segments.length === 0 && phase === 'play') endOfNode();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [node, phase]);

  const okTake = (id: string | null | undefined) => {
    const g = id ? gens.get(id) : undefined;
    return g?.status === 'succeeded' && (g.videoUrl || g.mock) ? g : undefined;
  };
  const nodeHasVideo = !!node?.segments.some((s) => okTake(s.selectedTakeId));
  /** 没有任何视频的节点：按漫画画格播放（抉择/结局画格留给抉择与结局画面） */
  const comic = useMemo(() => (node && !nodeHasVideo ? (node.keyframes ?? []).filter((k) => k.kind !== 'choice' && k.kind !== 'ending') : []), [node, nodeHasVideo]);
  const segKf = seg && node ? node.keyframes?.find((k) => k.kind === 'segment' && k.segmentId === seg.id) : undefined;
  const choiceKf = node?.keyframes?.find((k) => k.kind === 'choice' || k.kind === 'ending');

  const fallbackPrompt = useMemo(() => {
    if (!seg) return '';
    if (seg.script) return renderPrompt(seg.script, { materials: tokenizeMaterials(seg.materials) });
    return seg.beat || node?.synopsis || '';
  }, [seg, node]);

  if (!project)
    return (
      <div className="flex h-full items-center justify-center bg-black">
        <Spinner className="size-6" />
      </div>
    );
  if (!project.startNodeId || !node)
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-black text-sm text-ink-300">
        该作品还没有开场节点
        <Link to={`/project/${project.id}`} className="text-accent-300">
          返回编辑
        </Link>
      </div>
    );

  const visibleChoices = node.choices.filter((c) => choiceAvailable(c, cur.vars) || c.lockMode === 'lock');
  const ending = ENDING[node.endingType ?? 'normal'];
  const [rw, rh] = project.settings.ratio.split(':').map(Number);

  return (
    <div className="flex h-full flex-col bg-black text-white">
      <header className="flex h-11 shrink-0 items-center gap-3 border-b border-white/10 px-3">
        <Link to={`/project/${project.id}`} className="flex items-center gap-1 text-xs text-white/60 hover:text-white">
          <ArrowLeft className="size-4" /> 编辑
        </Link>
        <div className="text-sm font-semibold">{project.title}</div>
        <Badge tone="neutral">{node.title}</Badge>
        {node.segments.length > 0 && phase === 'play' && (
          <span className="text-[11px] text-white/50">
            片段 {segIdx + 1}/{node.segments.length}
          </span>
        )}
        <div className="ml-auto flex items-center gap-1">
          <Button size="sm" variant="ghost" icon={<Undo2 className="size-3.5" />} disabled={history.length < 2} onClick={() => { setHistory((h) => h.slice(0, -1)); setSegIdx(0); setPhase('choice'); }}>
            上一步
          </Button>
          <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3.5" />} onClick={restart}>
            重新开始
          </Button>
          <Button size="sm" variant="ghost" icon={<VarIcon className="size-3.5" />} onClick={() => setShowVars((v) => !v)}>
            调试面板
          </Button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <div className="relative flex min-w-0 flex-1 items-center justify-center p-6">
          <div className="relative max-h-full w-full" style={{ aspectRatio: `${rw} / ${rh}`, maxWidth: `calc((100vh - 120px) * ${rw / rh})` }}>
            {phase === 'play' && comic.length > 0 ? (
              <Slides key={`comic-${node.id}`} slides={comic} onEnded={endOfNode} />
            ) : phase === 'play' && seg ? (
              take?.status === 'succeeded' && take.videoUrl ? (
                <TakePlayer key={`${node.id}-${seg.id}`} gen={take} autoPlay controls={false} onEnded={nextSeg} ratio={project.settings.ratio} className="size-full rounded-xl" />
              ) : segKf?.image ? (
                <Slides key={`kf-${node.id}-${seg.id}`} slides={[segKf]} perSlideMs={Math.min(seg.durationSec > 0 ? seg.durationSec : 6, 7) * 1000} onEnded={nextSeg} />
              ) : (
                <div className="size-full overflow-hidden rounded-xl">
                  <MockVideo key={`${node.id}-${seg.id}`} text={fallbackPrompt} duration={Math.min(seg.durationSec > 0 ? seg.durationSec : 6, 8)} autoPlay onEnded={nextSeg} />
                </div>
              )
            ) : (
              <div className="size-full overflow-hidden rounded-xl bg-black">
                {(() => {
                  const last = node.segments[node.segments.length - 1];
                  const g = last?.selectedTakeId ? gens.get(last.selectedTakeId) : null;
                  const url = g?.lastFrameUrl || choiceKf?.image?.url;
                  return url ? <img src={url} className="size-full object-contain opacity-60" /> : <div className="size-full bg-gradient-to-br from-ink-800 to-black" />;
                })()}
                {choiceKf?.caption && !g0(node, gens) && <div className="absolute inset-x-0 top-6 text-center text-sm text-white/80">{choiceKf.caption}</div>}
              </div>
            )}

            {phase === 'play' && (
              <button onClick={nextSeg} className="absolute top-3 right-3 flex items-center gap-1 rounded-full bg-black/50 px-2.5 py-1 text-[11px] text-white/70 hover:text-white">
                <SkipForward className="size-3.5" /> 跳过
              </button>
            )}

            {phase === 'choice' && (
              <div className="absolute inset-x-0 bottom-0 flex flex-col items-center gap-2.5 bg-gradient-to-t from-black/90 via-black/60 to-transparent px-6 pt-16 pb-8">
                <div className="fadein mb-1 text-sm text-white/70">{node.choices.length === 1 ? '' : '你的选择是？'}</div>
                {visibleChoices.map((c, i) => {
                  const ok = choiceAvailable(c, cur.vars);
                  return (
                    <button
                      key={c.id}
                      disabled={!ok || !c.targetId}
                      style={{ animationDelay: `${i * 80}ms` }}
                      onClick={() => {
                        const vars = applyEffects(c.effects, cur.vars, project.variables);
                        setHistory((h) => [...h, { nodeId: c.targetId!, vars, choiceLabel: c.label }]);
                        setSegIdx(0);
                        setPhase('play');
                      }}
                      className={cx(
                        'fadein flex w-full max-w-md items-center justify-center gap-2 rounded-xl border px-5 py-3 text-sm font-medium backdrop-blur transition-all',
                        ok ? 'border-white/25 bg-white/10 hover:scale-[1.02] hover:border-white/60 hover:bg-white/20' : 'cursor-not-allowed border-white/10 bg-white/5 text-white/40',
                      )}
                    >
                      {!ok && <Lock className="size-4" />}
                      {c.label}
                      {!ok && <span className="text-[11px] font-normal">（{c.conditions.map((x) => describeCondition(x, project.variables)).join(c.condMode === 'all' ? ' 且 ' : ' 或 ')}）</span>}
                    </button>
                  );
                })}
              </div>
            )}

            {phase === 'end' && (
              <div className={cx('absolute inset-0 flex flex-col items-center justify-center rounded-xl bg-gradient-to-t to-black/70 text-center', ending.cls)}>
                <div className="fadein flex items-center gap-2 text-white/80">
                  {ending.icon}
                  <span className="text-sm tracking-widest">{node.kind === 'ending' ? ending.label : '剧情到此结束'}</span>
                </div>
                <div className="fadein mt-2 text-3xl font-bold">{node.title}</div>
                <div className="fadein mt-3 max-w-lg px-6 text-sm text-white/70">{node.synopsis}</div>
                <div className="mt-6 flex gap-2">
                  <Button variant="primary" icon={<RotateCcw className="size-4" />} onClick={restart}>
                    重新开始
                  </Button>
                  <Button variant="outline" icon={<Undo2 className="size-4" />} disabled={history.length < 2} onClick={() => { setHistory((h) => h.slice(0, -1)); setSegIdx(0); setPhase('choice'); }}>
                    回到上一个选择
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
        {showVars && (
          <aside className="w-72 shrink-0 overflow-y-auto border-l border-white/10 p-4 text-xs">
            <div className="mb-2 font-semibold text-white/80">变量</div>
            {project.variables.map((v) => (
              <div key={v.id} className="mb-1.5 flex justify-between rounded bg-white/5 px-2 py-1.5">
                <span className="text-white/70">{v.name}</span>
                <span className="font-mono">{v.type === 'flag' ? (cur.vars[v.id] ? '是' : '否') : cur.vars[v.id]}</span>
              </div>
            ))}
            {!project.variables.length && <div className="text-white/40">无变量</div>}
            <div className="mt-5 mb-2 font-semibold text-white/80">路径</div>
            <ol className="space-y-1">
              {history.map((h, i) => (
                <li key={i} className="text-white/60">
                  {h.choiceLabel && <span className="text-accent-300">「{h.choiceLabel}」→ </span>}
                  {project.nodes.find((n) => n.id === h.nodeId)?.title}
                </li>
              ))}
            </ol>
          </aside>
        )}
      </div>
    </div>
  );
}

function g0(node: StoryNode, gens: Map<string, Generation>) {
  const last = node.segments[node.segments.length - 1];
  return last?.selectedTakeId ? gens.get(last.selectedTakeId)?.lastFrameUrl : null;
}

/** 关键帧画格幻灯（无视频时的剧情预演）：缓慢推近 + 旁白字幕 */
function Slides({ slides, perSlideMs = 4200, onEnded }: { slides: Keyframe[]; perSlideMs?: number; onEnded: () => void }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => {
      if (i + 1 < slides.length) setI(i + 1);
      else onEnded();
    }, perSlideMs);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i, slides.length, perSlideMs]);
  const k = slides[Math.min(i, slides.length - 1)];
  return (
    <div className="relative size-full overflow-hidden rounded-xl bg-black">
      {k.image ? (
        <img key={k.id} src={k.image.url} className="kenburns size-full object-cover" style={{ animationDuration: `${perSlideMs}ms` }} />
      ) : (
        <div className="flex size-full items-center justify-center p-10 text-center text-sm leading-relaxed text-white/70">{k.prompt}</div>
      )}
      {k.caption && (
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 to-transparent px-8 pt-12 pb-6 text-center text-base text-white">{k.caption}</div>
      )}
      <div className="absolute top-3 left-3 rounded-full bg-black/50 px-2 py-0.5 text-[10px] text-white/70">
        关键帧预演 {i + 1}/{slides.length}
      </div>
    </div>
  );
}
