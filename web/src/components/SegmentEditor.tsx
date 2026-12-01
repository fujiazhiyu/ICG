import { ArrowDown, ArrowUp, Check, ChevronRight, Clapperboard, Film, ImagePlus, Library, Play, RefreshCw, Trash2, Wand2, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Continuity, DialogueLine, Material, Segment, Shot, StoryNode, VideoModelKey } from '../../../shared/types';
import { ANGLES, CAMERA_MOVES, SHOT_SIZES, TASK_LABEL, effectiveMaterials } from '../../../shared/compiler';
import { MODEL_LIST } from '../../../shared/models';
import { newShot, uid } from '../../../shared/graph';
import { syncAutoMaterials } from '../../../shared/inputs';
import { CATEGORY_LABEL, REPAIR_LABEL, type FailureCategory } from '../../../shared/errors';
import { api } from '../lib/api';
import { useMeta } from '../lib/meta';
import { STATUS_LABEL, compileSegment, isActive, lintCounts } from '../lib/segment';
import { findSegment, useWorkspace } from '../lib/workspace';
import { MaterialsEditor } from './MaterialsEditor';
import { ScriptEditor } from './ScriptEditor';
import { TakePlayer } from './TakePlayer';
import { Badge, Button, Field, IconBtn, Input, Select, Tabs, Textarea, Toggle, cx, useToast } from './ui';

type Sub = 'board' | 'materials' | 'script' | 'gen';

const CONTINUITY: { value: Continuity; label: string; desc: string }[] = [
  { value: 'none', label: '独立生成', desc: '不承接上一片段；有关键帧时用本片段关键帧作首帧参考，可与其他片段并行生成' },
  { value: 'reference', label: '参考承接', desc: '上一片段尾帧作为 @图片1 参考首帧，可与角色/场景参考共存' },
  { value: 'first_frame', label: '首帧承接（严格）', desc: '上一片段尾帧作为首帧（图生视频），画面衔接最稳，但会忽略其他参考素材' },
];

export function SegmentEditor({ node, seg, index, open, onToggle }: { node: StoryNode; seg: Segment; index: number; open: boolean; onToggle: () => void }) {
  const { project, mutate, gens, actions, busy, refreshGens } = useWorkspace();
  const { meta } = useMeta();
  const toast = useToast();
  const [sub, setSub] = useState<Sub>(seg.script ? 'script' : 'board');
  const c = useMemo(() => compileSegment(project, node, seg, gens), [project, node, seg, gens]);
  const counts = lintCounts(c.lint);
  const selected = seg.selectedTakeId ? gens.get(seg.selectedTakeId) : null;
  const running = seg.takeIds.map((id) => gens.get(id)).filter(isActive).length;
  const chars = project.assets.filter((a) => a.kind === 'character');

  const upd = (fn: (s: Segment) => void) =>
    mutate((d) => {
      const s = findSegment(d, node.id, seg.id);
      if (s) fn(s);
    });
  const updShot = (shotId: string, patch: Partial<Shot>) => upd((s) => {
    const sh = s.shots.find((x) => x.id === shotId);
    if (sh) Object.assign(sh, patch);
  });

  const prefix: Material[] = useMemo(() => {
    const eff = effectiveMaterials(seg.materials, seg.continuity, !!c.prev);
    return eff.filter((m) => m.source.type === 'prevLastFrame');
  }, [seg.materials, seg.continuity, c.prev]);

  const doGenerate = async () => {
    try {
      await actions.generate(node.id, seg.id);
      setSub('gen');
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  return (
    <div className={cx('rounded-xl border bg-ink-800/70', open ? 'border-ink-600' : 'border-ink-700')}>
      {/* 头部 */}
      <div className="flex items-center gap-2 px-2.5 py-2">
        <button onClick={onToggle} className="flex min-w-0 flex-1 items-center gap-2 text-left">
          <ChevronRight className={cx('size-4 shrink-0 text-ink-400 transition-transform', open && 'rotate-90')} />
          <Badge tone="neutral">#{index + 1}</Badge>
          <span className="truncate text-[13px] font-medium">{seg.title}</span>
          <span className="shrink-0 text-[11px] text-ink-400">{c.params.duration === -1 ? '自动' : `${c.params.duration}s`} · {seg.shots.length} 镜</span>
        </button>
        <div className="flex shrink-0 items-center gap-1">
          {seg.continuity !== 'none' && <Badge tone="blue">{seg.continuity === 'first_frame' ? '首帧承接' : '参考承接'}</Badge>}
          {seg.script ? (
            counts.error ? <Badge tone="red">脚本 {counts.error} 错</Badge> : counts.warn ? <Badge tone="amber">脚本 {counts.warn} 警</Badge> : <Badge tone="green">脚本 ✓</Badge>
          ) : (
            <Badge>无脚本</Badge>
          )}
          {running > 0 ? <Badge tone="accent">生成中</Badge> : selected?.status === 'succeeded' ? <Badge tone="green">视频 ✓</Badge> : null}
          {busy[`script:${seg.id}`] && <Badge tone="accent">改写中…</Badge>}
          {seg.attention && <Badge tone="red">需处理</Badge>}
        </div>
      </div>
      {open && (seg.attention || (seg.repairs ?? []).length > 0) && (
        <div className="mx-2.5 mb-2 space-y-1.5">
          {seg.attention && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/5 p-2 text-[11px] text-rose-200">
              <span className="flex-1">需要人工处理：{seg.attention}</span>
              <Button size="xs" variant="outline" onClick={() => upd((s) => (s.attention = null))}>
                已处理，交回自动队列
              </Button>
            </div>
          )}
          {(seg.repairs ?? []).length > 0 && (
            <details className="rounded-lg border border-ink-700 bg-ink-850/60 p-2 text-[11px] text-ink-300">
              <summary className="cursor-pointer text-ink-200">自动诊断与修复记录（{seg.repairs!.length}）</summary>
              <ol className="mt-1.5 space-y-1.5">
                {[...seg.repairs!].reverse().map((r, i) => (
                  <li key={i} className="border-l-2 border-ink-600 pl-2">
                    <div className="text-ink-400">
                      {new Date(r.at).toLocaleString('zh-CN', { hour12: false })} · {CATEGORY_LABEL[r.category as FailureCategory] ?? r.category} · {r.by === 'llm' ? '诊断 Agent' : '规则'}
                    </div>
                    <div className="text-ink-200">{r.summary}</div>
                    <div className="text-accent-300">→ {r.actions.map((a) => `${REPAIR_LABEL[a.type]}${a.instruction ? `（${a.instruction}）` : ''}`).join('；')}</div>
                    <div className="truncate text-ink-500" title={r.error}>{r.error}</div>
                  </li>
                ))}
              </ol>
            </details>
          )}
        </div>
      )}

      {open && (
        <div className="space-y-3 border-t border-ink-700 p-3">
          <div className="flex items-center gap-2">
            <Tabs<Sub>
              value={sub}
              onChange={setSub}
              size="sm"
              className="flex-1"
              items={[
                { value: 'board', label: '① 分镜' },
                { value: 'materials', label: '② 素材', badge: c.materials.length ? <span className="text-[10px] text-ink-400">{c.materials.length}</span> : undefined },
                { value: 'script', label: '③ 视频脚本' },
                { value: 'gen', label: '④ 生成', badge: seg.takeIds.length ? <span className="text-[10px] text-ink-400">{seg.takeIds.length}</span> : undefined },
              ]}
            />
            <IconBtn title="上移" disabled={index === 0} onClick={() => mutate((d) => { const n = d.nodes.find((x) => x.id === node.id)!; const a = n.segments; [a[index - 1], a[index]] = [a[index], a[index - 1]]; })}>
              <ArrowUp className="size-3.5" />
            </IconBtn>
            <IconBtn title="下移" disabled={index === node.segments.length - 1} onClick={() => mutate((d) => { const n = d.nodes.find((x) => x.id === node.id)!; const a = n.segments; [a[index + 1], a[index]] = [a[index], a[index + 1]]; })}>
              <ArrowDown className="size-3.5" />
            </IconBtn>
            <IconBtn title="删除片段" onClick={() => confirm(`删除片段「${seg.title}」？`) && mutate((d) => { const n = d.nodes.find((x) => x.id === node.id)!; n.segments = n.segments.filter((s) => s.id !== seg.id); })}>
              <Trash2 className="size-3.5" />
            </IconBtn>
          </div>

          {sub === 'board' && (
            <div className="space-y-3">
              <div className="grid grid-cols-[1fr_90px] gap-2">
                <Field label="片段标题">
                  <Input value={seg.title} onChange={(e) => upd((s) => (s.title = e.target.value))} />
                </Field>
                <Field label="时长（秒）">
                  <Input type="number" value={seg.durationSec} min={-1} max={30} onChange={(e) => upd((s) => (s.durationSec = Number(e.target.value)))} />
                </Field>
              </div>
              <Field label="朴素描述（本片段发生了什么）" hint="可以只写一句大白话，提示词导演 Agent 会把它改写成标准化视频创作脚本">
                <Textarea value={seg.beat} onChange={(e) => upd((s) => (s.beat = e.target.value))} minRows={2} placeholder="如：林夏递出雨伞，男人留下一把铜钥匙后走进雨里" />
              </Field>
              <Field label="开场状态（连戏）" hint="每个人物的位置、朝向、手里拿着什么、服装/妆容状态；承接上一片段结束时的状态">
                <Textarea value={seg.startState ?? ''} onChange={(e) => upd((s) => (s.startState = e.target.value))} minRows={1} placeholder="如：林夏站在收银台后，右手握着雨伞；男人在门口，风衣滴水" />
              </Field>
              <Field label="与上一片段的承接" hint={c.prev ? `上一片段：${c.prev.node.title} / ${c.prev.segment.title}` : '无可承接的上一片段（首片段且父节点不唯一时不承接）'}>
                <div className="grid grid-cols-3 gap-1.5">
                  {CONTINUITY.map((o) => (
                    <button
                      key={o.value}
                      title={o.desc}
                      disabled={!c.prev && o.value !== 'none'}
                      onClick={() => upd((s) => (s.continuity = o.value))}
                      className={cx('rounded-lg border px-2 py-1.5 text-left text-[11px] disabled:opacity-40', seg.continuity === o.value ? 'border-accent-400 bg-accent-500/12 text-ink-100' : 'border-ink-700 text-ink-300 hover:border-ink-500')}
                    >
                      <div className="font-medium">{o.label}</div>
                      <div className="mt-0.5 line-clamp-2 text-[10px] text-ink-400">{o.desc}</div>
                    </button>
                  ))}
                </div>
              </Field>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[11px] font-medium text-ink-300">镜头（一镜一运镜 · 动作低缓连续 · 情绪外化）</span>
                  <Button size="xs" variant="ghost" onClick={() => upd((s) => s.shots.push(newShot()))}>
                    + 镜头
                  </Button>
                </div>
                <div className="space-y-2">
                  {seg.shots.map((sh, i) => (
                    <ShotEditor key={sh.id} shot={sh} index={i} chars={chars.map((a) => a.name)} onChange={(p) => updShot(sh.id, p)} onRemove={() => upd((s) => (s.shots = s.shots.filter((x) => x.id !== sh.id)))} />
                  ))}
                  {!seg.shots.length && <div className="rounded-lg border border-dashed border-ink-700 py-3 text-center text-[11px] text-ink-400">没有分镜也可以直接改写：Agent 会根据朴素描述自行拆分镜头</div>}
                </div>
              </div>
              <div className="flex justify-end">
                <Button size="sm" variant="primary" icon={<Wand2 className="size-3.5" />} loading={!!busy[`script:${seg.id}`]} onClick={() => { setSub('script'); void actions.runScript(node.id, seg.id).catch((e) => toast(e.message, 'error')); }}>
                  改写为视频脚本
                </Button>
              </div>
            </div>
          )}

          {sub === 'materials' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="text-[11px] text-ink-400">任务类型：<Badge tone="blue">{TASK_LABEL[c.taskType]}</Badge></div>
                <Button size="xs" variant="outline" icon={<Library className="size-3" />} onClick={() => upd((s) => (s.materials = syncAutoMaterials(project, node, s)))}>
                  按元素库自动配置
                </Button>
              </div>
              <MaterialsEditor materials={seg.materials} onChange={(m) => upd((s) => (s.materials = m))} spec={c.spec} project={project} gens={gens} prefix={prefix} prevTake={c.prevTake} />
            </div>
          )}

          {sub === 'script' && (
            <ScriptEditor
              script={seg.script}
              onChange={(sc) => upd((s) => (s.script = sc))}
              prompt={c.prompt}
              lint={c.lint}
              onRewrite={(opts) => actions.runScript(node.id, seg.id, opts).catch((e) => toast(e.message, 'error'))}
              busy={!!busy[`script:${seg.id}`]}
              busyLabel={busy['progress:脚本']}
              llm={meta?.llm ?? { available: false, label: '' }}
              softLimit={c.spec.promptSoftLimit}
              materials={c.materials}
              taskType={c.taskType}
              emptyHint="点击上方按钮，把分镜与朴素描述改写为标准化视频创作脚本"
              model={c.spec.key}
            />
          )}

          {sub === 'gen' && (
            <div className="space-y-3">
              <ParamsEditor seg={seg} onChange={(p) => upd((s) => (s.params = { ...s.params, ...p }))} compiled={c} />
              {c.blockers.length > 0 && (
                <div className="rounded-lg border border-rose-500/30 bg-rose-500/5 p-2 text-[11px] text-rose-200">
                  {c.blockers.map((b, i) => (
                    <div key={i}>· {b}</div>
                  ))}
                </div>
              )}
              <div className="flex items-center gap-2">
                <Button variant="primary" icon={<Play className="size-3.5" />} loading={!!busy[`gen:${seg.id}`]} disabled={c.blockers.length > 0} onClick={doGenerate}>
                  生成视频
                </Button>
                <span className="text-[11px] text-ink-400">
                  {c.spec.label} · {TASK_LABEL[c.taskType]} · {c.inputs.length} 个素材
                  {meta?.settings.mockVideo && <span className="ml-1 text-amber-300">（模拟模式）</span>}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {[...seg.takeIds].reverse().map((id) => {
                  const g = gens.get(id);
                  const isSel = seg.selectedTakeId === id;
                  return (
                    <div key={id} className={cx('rounded-lg border p-1.5', isSel ? 'border-accent-400 bg-accent-500/8' : 'border-ink-700')}>
                      <TakePlayer gen={g} ratio={project.settings.ratio} onRefresh={() => g && void api.refreshGeneration(g.id).then(refreshGens)} />
                      <div className="mt-1.5 flex items-center gap-1">
                        <span className="text-[10px] text-ink-400">{g ? `${STATUS_LABEL[g.status]} · ${g.model}${g.mock ? ' · 模拟' : ''}` : '加载中'}</span>
                        <div className="ml-auto flex items-center">
                          {g?.status === 'succeeded' && (
                            <IconBtn title={isSel ? '当前选用' : '设为选用版本'} active={isSel} onClick={() => upd((s) => (s.selectedTakeId = id))}>
                              <Check className="size-3.5" />
                            </IconBtn>
                          )}
                          {g?.lastFrameUrl && <SaveFrameAsAsset url={g.lastFrameUrl} />}
                          <IconBtn title="移除" onClick={() => upd((s) => { s.takeIds = s.takeIds.filter((x) => x !== id); if (s.selectedTakeId === id) s.selectedTakeId = null; })}>
                            <X className="size-3.5" />
                          </IconBtn>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
              {!seg.takeIds.length && (
                <div className="flex flex-col items-center gap-1 rounded-lg border border-dashed border-ink-700 py-6 text-[11px] text-ink-400">
                  <Film className="size-5" />
                  还没有生成记录
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ShotEditor({ shot, index, chars, onChange, onRemove }: { shot: Shot; index: number; chars: string[]; onChange: (p: Partial<Shot>) => void; onRemove: () => void }) {
  const setLine = (i: number, p: Partial<DialogueLine>) => onChange({ dialogue: shot.dialogue.map((d, j) => (j === i ? { ...d, ...p } : d)) });
  return (
    <div className="rounded-lg border border-ink-700 bg-ink-900/50 p-2">
      <div className="mb-1.5 flex items-center gap-1.5">
        <Badge tone="pink">
          <Clapperboard className="size-3" />
          镜头{index + 1}
        </Badge>
        <Input list="sb-camera" value={shot.camera} onChange={(e) => onChange({ camera: e.target.value })} placeholder="运镜（仅一种）" className="h-6 w-28 text-[11px]" />
        <Input list="sb-size" value={shot.shotSize} onChange={(e) => onChange({ shotSize: e.target.value })} placeholder="景别" className="h-6 w-16 text-[11px]" />
        <Input list="sb-angle" value={shot.angle} onChange={(e) => onChange({ angle: e.target.value })} placeholder="视角" className="h-6 w-24 text-[11px]" />
        <label className="flex items-center gap-1 text-[11px] text-ink-400" title="机位朝向场景主视角的反方向，站位板与视频会改用反打空镜">
          <input type="checkbox" checked={!!shot.reverse} onChange={(e) => onChange({ reverse: e.target.checked || undefined })} />
          反打
        </label>
        <IconBtn title="删除镜头" onClick={onRemove} className="ml-auto">
          <X className="size-3.5" />
        </IconBtn>
      </div>
      <Textarea value={shot.blocking ?? ''} onChange={(e) => onChange({ blocking: e.target.value })} minRows={1} placeholder="站位与调度：谁在画面左/中/右、前/中/后景，朝向，从哪走到哪，与道具的接触" className="mb-1.5" />
      <Textarea value={shot.action} onChange={(e) => onChange({ action: e.target.value })} minRows={1} placeholder="主体动作与表情：肢体细化+程度量化，如「缓慢抬手、肩膀微微颤抖」" />
      <div className="mt-1.5 grid grid-cols-3 gap-1.5">
        <Input value={shot.location} onChange={(e) => onChange({ location: e.target.value })} placeholder="位置/空间变化" className="h-7 text-[11px]" />
        <Input value={shot.sfx} onChange={(e) => onChange({ sfx: e.target.value })} placeholder="<音效>" className="h-7 text-[11px]" />
        <Input value={shot.music} onChange={(e) => onChange({ music: e.target.value })} placeholder="（背景音乐）" className="h-7 text-[11px]" />
      </div>
      {shot.dialogue.map((d, i) => (
        <div key={i} className="mt-1.5 grid grid-cols-[90px_70px_1fr_24px] items-center gap-1.5">
          <Input list="sb-chars" value={d.speaker} onChange={(e) => setLine(i, { speaker: e.target.value })} placeholder="角色" className="h-7 text-[11px]" />
          <Input value={d.tone ?? ''} onChange={(e) => setLine(i, { tone: e.target.value })} placeholder="语气" className="h-7 text-[11px]" />
          <Input value={d.text} onChange={(e) => setLine(i, { text: e.target.value })} placeholder="{台词}" className="h-7 text-[11px]" />
          <IconBtn title="删除台词" onClick={() => onChange({ dialogue: shot.dialogue.filter((_, j) => j !== i) })}>
            <X className="size-3" />
          </IconBtn>
        </div>
      ))}
      <button className="mt-1.5 text-[11px] text-ink-400 hover:text-ink-200" onClick={() => onChange({ dialogue: [...shot.dialogue, { speaker: chars[0] ?? '', text: '', tone: '' }] })}>
        + 台词
      </button>
      <datalist id="sb-camera">{CAMERA_MOVES.map((c) => <option key={c} value={c} />)}</datalist>
      <datalist id="sb-size">{SHOT_SIZES.map((c) => <option key={c} value={c} />)}</datalist>
      <datalist id="sb-angle">{ANGLES.map((c) => <option key={c} value={c} />)}</datalist>
      <datalist id="sb-chars">{chars.map((c) => <option key={c} value={c} />)}</datalist>
    </div>
  );
}

function ParamsEditor({ seg, onChange, compiled }: { seg: Segment; onChange: (p: Segment['params']) => void; compiled: ReturnType<typeof compileSegment> }) {
  const p = compiled.params;
  const spec = compiled.spec;
  return (
    <div className="grid grid-cols-3 gap-2 rounded-lg border border-ink-700 bg-ink-850 p-2.5">
      <Field label="视频模型">
        <Select value={p.model} onChange={(e) => onChange({ model: e.target.value as VideoModelKey })}>
          {MODEL_LIST.map((m) => (
            <option key={m.key} value={m.key}>
              {m.label}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={`时长 ${spec.durationRange[0]}–${spec.durationRange[1]}s`}>
        <Input type="number" value={seg.params.duration ?? seg.durationSec} onChange={(e) => onChange({ duration: Number(e.target.value) })} />
      </Field>
      <Field label="分辨率">
        <Select value={p.resolution} onChange={(e) => onChange({ resolution: e.target.value })}>
          {spec.resolutions.map((r) => (
            <option key={r}>{r}</option>
          ))}
        </Select>
      </Field>
      <Field label="画幅">
        <Select value={p.ratio} onChange={(e) => onChange({ ratio: e.target.value as Segment['params']['ratio'] })}>
          {spec.ratios.map((r) => (
            <option key={r}>{r}</option>
          ))}
          {spec.adaptiveRatio && <option value="adaptive">自适应</option>}
        </Select>
      </Field>
      <div className="col-span-2 flex flex-wrap items-end gap-3 pb-1">
        <Toggle checked={p.generateAudio} onChange={(v) => onChange({ generateAudio: v })} label="音视频联合生成" />
        {spec.watermark && <Toggle checked={p.watermark} onChange={(v) => onChange({ watermark: v })} label="AI 水印" />}
        {spec.enhancePrompt && <Toggle checked={!!p.enhancePrompt} onChange={(v) => onChange({ enhancePrompt: v })} label="模型提示词增强" />}
      </div>
    </div>
  );
}

/** 把生成视频的尾帧保存为元素库参考图（Seedance 信任本账号模型产物作为含人脸素材） */
function SaveFrameAsAsset({ url }: { url: string }) {
  const { project, mutate } = useWorkspace();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <IconBtn title="尾帧存入元素库" onClick={() => setOpen((v) => !v)}>
        <ImagePlus className="size-3.5" />
      </IconBtn>
      {open && (
        <div className="absolute right-0 bottom-8 z-20 w-48 rounded-lg border border-ink-600 bg-ink-800 p-1 shadow-xl">
          {project.assets.map((a) => (
            <button
              key={a.id}
              className="block w-full truncate rounded px-2 py-1 text-left text-[11px] hover:bg-ink-700"
              onClick={() => {
                mutate((d) => {
                  const asset = d.assets.find((x) => x.id === a.id);
                  asset?.images.push({ id: uid('img'), url, role: a.kind === 'scene' ? 'scene' : 'ref', note: '来自生成尾帧' });
                });
                setOpen(false);
                toast(`已存入「${a.name}」`, 'success');
              }}
            >
              {a.name}
            </button>
          ))}
          {!project.assets.length && <div className="p-2 text-[11px] text-ink-400">元素库为空</div>}
          <button className="mt-1 flex w-full items-center gap-1 rounded px-2 py-1 text-[11px] text-ink-400 hover:bg-ink-700" onClick={() => setOpen(false)}>
            <RefreshCw className="size-3" /> 取消
          </button>
        </div>
      )}
    </div>
  );
}
