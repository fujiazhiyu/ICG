// 两个检查点：剧情概览（纯文字，确认剧情走向与抉择）与关键帧画册（漫画式画格，确认画面与演出）
import { ArrowRight, BookOpen, Check, Crown, Flag, ImagePlus, ListChecks, Loader2, Lock, Pencil, RefreshCw, Skull, Star, Upload, Wand2, X } from 'lucide-react';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import type { Keyframe, Project, StoryNode } from '../../../shared/types';
import { describeCondition, describeEffect } from '../../../shared/graph';
import { storyOrder } from '../../../shared/pipeline';
import { patchKeyframe } from '../../../shared/apply';
import { classifyFailure } from '../../../shared/errors';
import { ROLE_LABEL, refStrategyOf } from '../../../shared/imagePrompts';
import { api } from '../lib/api';
import { useWorkspace } from '../lib/workspace';
import { Badge, Button, IconBtn, Input, Textarea, cx, useToast } from './ui';

const ENDING: Record<string, { label: string; icon: ReactNode; tone: 'green' | 'blue' | 'red' | 'accent' }> = {
  good: { label: '好结局', icon: <Crown className="size-3" />, tone: 'green' },
  normal: { label: '普通结局', icon: <Flag className="size-3" />, tone: 'blue' },
  bad: { label: '坏结局', icon: <Skull className="size-3" />, tone: 'red' },
  hidden: { label: '隐藏结局', icon: <Star className="size-3" />, tone: 'accent' },
};

const KIND_LABEL: Record<Keyframe['kind'], string> = { segment: '片段首帧', choice: '抉择瞬间', ending: '结局', beat: '画格' };
const kfLabel = (k: Keyframe) => (k.mode === 'board' ? '站位分镜板' : KIND_LABEL[k.kind]);

function Overlay({ title, icon, onClose, children, footer }: { title: ReactNode; icon: ReactNode; onClose: () => void; children: ReactNode; footer: ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-ink-950/95 backdrop-blur-sm">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-ink-700 px-4">
        <span className="text-accent-300">{icon}</span>
        <div className="text-sm font-semibold">{title}</div>
        <IconBtn title="关闭" className="ml-auto" onClick={onClose}>
          <X className="size-4" />
        </IconBtn>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      <footer className="shrink-0 border-t border-ink-700 bg-ink-900/90 px-4 py-3">{footer}</footer>
    </div>
  );
}

function useOrder(project: Project) {
  return useMemo(() => {
    const order = storyOrder(project);
    const index = new Map(order.map((n, i) => [n.id, i + 1]));
    return { order, index };
  }, [project]);
}

// ============================ 检查点 1：剧情概览 ============================
export function StoryReview() {
  const { project, overlay, setOverlay, actions, pipeline, pipelineRunning } = useWorkspace();
  const toast = useToast();
  const [instruction, setInstruction] = useState('');
  const { order, index } = useOrder(project);
  if (overlay !== 'story') return null;
  const waiting = pipeline?.status === 'waiting_review' && pipeline.current === 'review_story';
  const approved = !!project.reviews?.story;
  const name = (id: string | null) => project.assets.find((a) => a.id === id)?.name ?? '';
  const endings = order.filter((n) => n.kind === 'ending');
  const choiceNodes = order.filter((n) => n.choices.length >= 2);
  const busy = pipelineRunning;
  const close = () => setOverlay(null);

  return (
    <Overlay
      title={`检查点 1 · 剧情概览：《${project.title}》`}
      icon={<ListChecks className="size-4" />}
      onClose={close}
      footer={
        <div className="mx-auto flex max-w-5xl items-end gap-2">
          <Textarea value={instruction} onChange={(e) => setInstruction(e.target.value)} minRows={1} placeholder="不满意？写下修改要求，如：第二个抉择改成救人还是追凶；增加一个隐藏结局" className="flex-1 text-xs" />
          <Button
            variant="outline"
            icon={<Wand2 className="size-3.5" />}
            disabled={!instruction.trim() || busy}
            onClick={async () => {
              try {
                await actions.startPipeline({ from: 'story', single: true, force: ['story'], instruction });
                setInstruction('');
                toast('编剧 Agent 正在按要求修改，完成后会自动刷新', 'info');
              } catch (e) {
                toast((e as Error).message, 'error');
              }
            }}
          >
            让编剧 Agent 修改
          </Button>
          <Button
            variant="primary"
            icon={<Check className="size-3.5" />}
            disabled={busy || !order.length}
            onClick={async () => {
              try {
                await actions.approve('review_story', true);
                close();
                toast('已确认剧情，继续分镜 → 元素素材 → 关键帧', 'success');
              } catch (e) {
                toast((e as Error).message, 'error');
              }
            }}
          >
            {approved && !waiting ? '已确认（继续流水线）' : '确认剧情，继续'}
          </Button>
        </div>
      }
    >
      <div className="mx-auto grid max-w-5xl gap-6 p-6 lg:grid-cols-[300px_1fr]">
        <aside className="space-y-4 text-xs">
          <div className="rounded-xl border border-ink-700 bg-ink-850 p-3">
            <div className="text-[11px] text-ink-400">梗概</div>
            <div className="mt-1 text-sm leading-relaxed text-ink-100">{project.plan.logline || '—'}</div>
            <div className="mt-2 flex flex-wrap gap-1">
              {[project.plan.genre, project.plan.tone, project.plan.visualStyle].filter(Boolean).map((t) => (
                <Badge key={t}>{t}</Badge>
              ))}
            </div>
            {project.plan.world && <div className="mt-2 leading-relaxed text-ink-300">{project.plan.world}</div>}
          </div>
          <div className="rounded-xl border border-ink-700 bg-ink-850 p-3">
            <div className="mb-1.5 text-[11px] text-ink-400">人物</div>
            {project.assets.filter((a) => a.kind === 'character').map((a) => (
              <div key={a.id} className="mb-1.5">
                <span className="font-semibold text-ink-100">{a.name}</span> <span className="text-ink-400">{a.description}</span>
              </div>
            ))}
          </div>
          <div className="rounded-xl border border-ink-700 bg-ink-850 p-3">
            <div className="mb-1.5 text-[11px] text-ink-400">结构</div>
            <div className="space-y-1 text-ink-300">
              <div>{order.length} 个节点 · {choiceNodes.length} 个抉择点 · {endings.length} 个结局</div>
              {endings.map((n) => (
                <div key={n.id} className="flex items-center gap-1">
                  <Badge tone={ENDING[n.endingType ?? 'normal'].tone}>
                    {ENDING[n.endingType ?? 'normal'].icon}
                    {ENDING[n.endingType ?? 'normal'].label}
                  </Badge>
                  #{index.get(n.id)} {n.title}
                </div>
              ))}
            </div>
          </div>
          {project.variables.length > 0 && (
            <div className="rounded-xl border border-ink-700 bg-ink-850 p-3">
              <div className="mb-1.5 text-[11px] text-ink-400">数值 / 标记</div>
              {project.variables.map((v) => (
                <div key={v.id} className="mb-1 text-ink-300">
                  <span className="text-ink-100">{v.name}</span>（{v.type === 'flag' ? '标记' : `${v.min}~${v.max}，初始 ${v.initial}`}）{v.description}
                </div>
              ))}
            </div>
          )}
        </aside>

        <ol className="space-y-3">
          {busy && (
            <div className="flex items-center gap-2 rounded-lg border border-accent-500/30 bg-accent-500/5 p-2 text-xs text-accent-200">
              <Loader2 className="size-3.5 animate-spin" /> Agent 正在工作：{pipeline?.progress || pipeline?.current || ''}
            </div>
          )}
          {order.map((n) => (
            <li key={n.id} className={cx('rounded-xl border p-3', n.choices.length >= 2 ? 'border-accent-500/40 bg-accent-500/5' : 'border-ink-700 bg-ink-850')}>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-mono text-xs text-ink-400">#{index.get(n.id)}</span>
                <span className="text-sm font-semibold text-ink-100">{n.title}</span>
                {n.kind === 'start' && <Badge tone="blue">开场</Badge>}
                {n.kind === 'ending' && (
                  <Badge tone={ENDING[n.endingType ?? 'normal'].tone}>
                    {ENDING[n.endingType ?? 'normal'].icon}
                    {ENDING[n.endingType ?? 'normal'].label}
                  </Badge>
                )}
                {n.choices.length >= 2 && <Badge tone="accent">抉择点</Badge>}
                <span className="ml-auto text-[11px] text-ink-400">
                  {[name(n.sceneId), n.characterIds.map(name).filter(Boolean).join('、')].filter(Boolean).join(' · ')}
                </span>
              </div>
              <p className="mt-1.5 text-[13px] leading-relaxed text-ink-200">{n.synopsis}</p>
              {n.choices.length > 0 && (
                <ul className="mt-2 space-y-1">
                  {n.choices.map((c) => (
                    <li key={c.id} className="flex flex-wrap items-center gap-1.5 text-xs">
                      <ArrowRight className="size-3 text-accent-300" />
                      <span className={cx('rounded-md px-1.5 py-0.5', n.choices.length >= 2 ? 'bg-accent-500/15 text-accent-100' : 'text-ink-300')}>{c.label}</span>
                      <span className="text-ink-400">→ {c.targetId ? `#${index.get(c.targetId)} ${project.nodes.find((x) => x.id === c.targetId)?.title ?? ''}` : '（未连接）'}</span>
                      {c.conditions.length > 0 && (
                        <span className="flex items-center gap-0.5 text-amber-300">
                          <Lock className="size-3" />
                          {c.lockMode === 'hide' ? '隐藏' : '锁定'}：{c.conditions.map((x) => describeCondition(x, project.variables)).join(c.condMode === 'all' ? ' 且 ' : ' 或 ')}
                        </span>
                      )}
                      {c.effects.length > 0 && <span className="text-sky-300">{c.effects.map((x) => describeEffect(x, project.variables)).join('，')}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
          {!order.length && <div className="p-10 text-center text-sm text-ink-400">剧情树还没有生成</div>}
        </ol>
      </div>
    </Overlay>
  );
}

// ============================ 关键帧画格 ============================
export function KeyframePanel({ node, kf, compact }: { node: StoryNode; kf: Keyframe; compact?: boolean }) {
  const { project, mutate, actions, busy } = useWorkspace();
  const toast = useToast();
  const [edit, setEdit] = useState(false);
  const [instr, setInstr] = useState('');
  const [askRegen, setAskRegen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const generating = !!busy[`kf:${kf.id}`] || kf.status === 'generating';
  const seg = kf.segmentId ? node.segments.find((s) => s.id === kf.segmentId) : null;
  const [rw0, rh0] = project.settings.ratio.split(':').map(Number);
  const board = kf.mode === 'board';
  const [gc, gr] = board ? kf.grid ?? [Math.min(2, kf.panels?.length || 1), (kf.panels?.length ?? 1) > 2 ? 2 : 1] : [1, 1];
  const [rw, rh] = [rw0 * gc, rh0 * gr];
  const regen = async (instruction?: string) => {
    try {
      await actions.genKeyframeImage(node.id, kf.id, instruction);
      setAskRegen(false);
      setInstr('');
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  return (
    <figure className={cx('group overflow-hidden rounded-lg border bg-ink-900', board && gc > 1 && !compact && 'col-span-2', kf.kind === 'choice' ? 'border-accent-400/60' : kf.kind === 'ending' ? 'border-emerald-400/40' : 'border-ink-700')}>
      <div className="relative w-full bg-ink-850" style={{ aspectRatio: `${rw} / ${rh}` }}>
        {kf.image ? <img src={kf.image.url} className="size-full object-cover" /> : null}
        {!kf.image && !generating && (
          <div className="flex size-full flex-col items-center justify-center gap-1 p-3 text-center text-[11px] text-ink-400">
            {kf.status === 'failed' ? (
              <>
                <span className="text-rose-300">生成失败：{classifyFailure(kf.error).title}</span>
                <span className="line-clamp-2 text-ink-500" title={kf.error ?? ''}>{kf.error}</span>
              </>
            ) : (
              <span className="line-clamp-4">{kf.prompt}</span>
            )}
          </div>
        )}
        {generating && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/50 text-xs text-white">
            <Loader2 className="mr-1.5 size-4 animate-spin" /> 生成中…
          </div>
        )}
        <div className="absolute top-1 left-1 flex gap-1">
          <Badge tone={kf.kind === 'choice' ? 'accent' : kf.kind === 'ending' ? 'green' : 'neutral'} className="bg-black/60">
            {kfLabel(kf)}
            {seg ? ` · ${seg.title}` : ''}
          </Badge>
        </div>
        <div className="absolute top-1 right-1 hidden gap-1 group-hover:flex">
          <IconBtn title="重新生成" className="bg-black/60" disabled={generating} onClick={() => setAskRegen((v) => !v)}>
            <RefreshCw className="size-3.5" />
          </IconBtn>
          <IconBtn title="编辑文字与画面描述" className="bg-black/60" onClick={() => setEdit((v) => !v)}>
            <Pencil className="size-3.5" />
          </IconBtn>
          <IconBtn title="上传图片替换" className="bg-black/60" onClick={() => fileRef.current?.click()}>
            <Upload className="size-3.5" />
          </IconBtn>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            try {
              const u = await api.upload(f);
              mutate((d) => patchKeyframe(d, node.id, kf.id, { image: { url: u.url, model: 'upload', prompt: '', createdAt: Date.now() }, status: 'done', error: null }));
            } catch (err) {
              toast((err as Error).message, 'error');
            } finally {
              e.target.value = '';
            }
          }}
        />
      </div>
      <figcaption className={cx('px-2 py-1.5', compact ? 'text-[11px]' : 'text-xs')}>
        {edit ? (
          <div className="space-y-1">
            <Input value={kf.caption} onChange={(e) => mutate((d) => patchKeyframe(d, node.id, kf.id, { caption: e.target.value }))} placeholder="旁白 / 台词" className="h-7 text-xs" />
            {board ? (
              <Textarea
                value={(kf.panels ?? []).join('\n')}
                onChange={(e) => mutate((d) => patchKeyframe(d, node.id, kf.id, { panels: e.target.value.split('\n') }))}
                minRows={2}
                className="text-xs"
                placeholder="每行一格：景别机位；人物站位与朝向；动作（与镜头一一对应）"
              />
            ) : (
              <Textarea value={kf.prompt} onChange={(e) => mutate((d) => patchKeyframe(d, node.id, kf.id, { prompt: e.target.value }))} minRows={2} className="text-xs" placeholder="画面描述" />
            )}
            <div className="flex justify-end gap-1">
              <Button size="xs" variant="ghost" onClick={() => setEdit(false)}>
                完成
              </Button>
              <Button size="xs" variant="outline" icon={<ImagePlus className="size-3" />} disabled={generating} onClick={() => void regen()}>
                按新描述重画
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="leading-snug text-ink-200">{kf.caption || <span className="text-ink-500">（无文字）</span>}</div>
            {board && !compact && (kf.panels ?? []).length > 0 && (
              <ol className="mt-1 space-y-0.5 text-[11px] leading-snug text-ink-400">
                {(kf.panels ?? []).filter((x) => x.trim()).map((p, i) => (
                  <li key={i} className="line-clamp-2">
                    <span className="text-ink-300">第{i + 1}格</span> {p}
                  </li>
                ))}
              </ol>
            )}
          </>
        )}
        {askRegen && (
          <div className="mt-1 flex gap-1">
            <Input value={instr} onChange={(e) => setInstr(e.target.value)} placeholder="修改要求（可留空），如：人物改为侧脸、光线更暗" className="h-7 flex-1 text-xs" onKeyDown={(e) => e.key === 'Enter' && void regen(instr)} />
            <Button size="xs" variant="primary" loading={generating} onClick={() => void regen(instr)}>
              重画
            </Button>
          </div>
        )}
      </figcaption>
    </figure>
  );
}

// ============================ 检查点 2：关键帧画册 ============================
export function KeyframeBook() {
  const { project, overlay, setOverlay, actions, pipeline, pipelineRunning, busy } = useWorkspace();
  const toast = useToast();
  const { order, index } = useOrder(project);
  const [nodeInstr, setNodeInstr] = useState<Record<string, string>>({});
  if (overlay !== 'keyframes') return null;
  const waiting = pipeline?.status === 'waiting_review' && pipeline.current === 'review_keyframes';
  const all = order.flatMap((n) => n.keyframes ?? []);
  const missing = all.filter((k) => !k.image).length;
  const close = () => setOverlay(null);
  const chars = project.assets.filter((a) => a.images.length);

  return (
    <Overlay
      title={`检查点 2 · 关键帧画册：《${project.title}》`}
      icon={<BookOpen className="size-4" />}
      onClose={close}
      footer={
        <div className="mx-auto flex max-w-6xl items-center gap-2">
          <span className="text-xs text-ink-400">
            {all.length} 张画格{missing ? <span className="text-amber-300"> · {missing} 张还没有图片</span> : ''}
            {pipelineRunning && pipeline?.current && <span className="text-accent-300"> · 后台：{pipeline.progress || pipeline.stages[pipeline.current].message || '进行中'}</span>}
          </span>
          <Button className="ml-auto" variant="outline" icon={<RefreshCw className="size-3.5" />} disabled={!missing || pipelineRunning} onClick={() => void actions.startPipeline({ from: 'keyframes', single: true }).catch((e) => toast(e.message, 'error'))}>
            补全缺失画格
          </Button>
          <Button
            variant="primary"
            icon={<Check className="size-3.5" />}
            disabled={pipelineRunning || !all.length}
            onClick={async () => {
              if (missing && !confirm(`还有 ${missing} 张画格没有图片，对应片段会只用角色/场景参考图生成视频。继续？`)) return;
              try {
                await actions.approve('review_keyframes', true);
                close();
                toast('已确认关键帧：开始写视频脚本并按依赖排队生成视频', 'success');
              } catch (e) {
                toast((e as Error).message, 'error');
              }
            }}
          >
            {waiting || !project.reviews?.keyframes ? '确认关键帧，开始生成视频' : '已确认（继续流水线）'}
          </Button>
        </div>
      }
    >
      <div className="mx-auto max-w-6xl space-y-6 p-6">
        <div className="rounded-xl border border-accent-500/25 bg-accent-500/5 p-3 text-xs leading-relaxed text-ink-300">
          {refStrategyOf(project) === 'layered' ? (
            <>
              <b className="text-ink-100">站位分镜板</b>：每个片段一张，实景空镜 + 道具 + 浅灰色白模人偶，一格对应一个镜头——只看站位、朝向、动作和机位对不对，人物长相不在这里体现。视频生成时它和角色的
              <b className="text-ink-100">正脸、服装</b>、场景<b className="text-ink-100">空镜</b>一起作为分层参考，各管一件事。<b className="text-ink-100">抉择瞬间与结局</b>是带真实人物形象的效果画格，用于试玩展示。
            </>
          ) : (
            <>每个片段的首帧画格会作为该片段视频的首帧参考；抉择节点有抉择瞬间，结局有定格画面。</>
          )}
        </div>
        {chars.length > 0 && (
          <div className="flex gap-3 overflow-x-auto rounded-xl border border-ink-700 bg-ink-850 p-3">
            {chars.map((a) => (
              <div key={a.id} className="shrink-0 text-center">
                <div className="flex gap-1">
                  {a.images
                    .filter((im) => im.role !== 'plan' && im.role !== 'profile')
                    .slice(0, 3)
                    .map((im) => (
                      <img key={im.id} src={im.url} className="h-20 w-auto rounded-md border border-ink-700 object-cover" title={`${a.name}（${ROLE_LABEL[im.role]}）`} />
                    ))}
                </div>
                <div className="mt-1 text-[11px] text-ink-300">{a.name}</div>
              </div>
            ))}
          </div>
        )}
        {order.map((n) => (
          <section key={n.id} className="rounded-2xl border border-ink-700 bg-ink-850/70 p-4">
            <div className="mb-3 flex items-center gap-2">
              <span className="font-mono text-xs text-ink-400">#{index.get(n.id)}</span>
              <span className="text-sm font-semibold">{n.title}</span>
              {n.kind === 'ending' && (
                <Badge tone={ENDING[n.endingType ?? 'normal'].tone}>
                  {ENDING[n.endingType ?? 'normal'].icon}
                  {ENDING[n.endingType ?? 'normal'].label}
                </Badge>
              )}
              <span className="line-clamp-1 min-w-0 flex-1 text-[11px] text-ink-400">{n.synopsis}</span>
              <div className="w-60 shrink-0">
                <Input value={nodeInstr[n.id] ?? ''} onChange={(e) => setNodeInstr((m) => ({ ...m, [n.id]: e.target.value }))} placeholder="重新规划画格的要求（可留空）" className="h-7 text-xs" />
              </div>
              <Button
                size="xs"
                variant="outline"
                loading={!!busy[`kfplan:${n.id}`]}
                disabled={!n.segments.length}
                onClick={() => void actions.replanKeyframes(n.id, nodeInstr[n.id]).catch((e) => toast(e.message, 'error'))}
              >
                重新规划本节点
              </Button>
            </div>
            {(n.keyframes ?? []).length ? (
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
                {(n.keyframes ?? []).map((k) => (
                  <KeyframePanel key={k.id} node={n} kf={k} />
                ))}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-ink-700 p-6 text-center text-xs text-ink-400">{n.segments.length ? '还没有画格' : '该节点还没有分镜'}</div>
            )}
            {n.choices.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {n.choices.map((c) => (
                  <span key={c.id} className={cx('flex items-center gap-1 rounded-lg px-2 py-1 text-xs', n.choices.length >= 2 ? 'bg-accent-500/15 text-accent-100' : 'bg-ink-800 text-ink-300')}>
                    {c.conditions.length > 0 && <Lock className="size-3 text-amber-300" />}
                    {c.label}
                    <ArrowRight className="size-3" />#{c.targetId ? index.get(c.targetId) : '?'} {project.nodes.find((x) => x.id === c.targetId)?.title}
                  </span>
                ))}
              </div>
            )}
          </section>
        ))}
      </div>
    </Overlay>
  );
}
