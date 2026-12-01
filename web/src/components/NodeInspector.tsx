import { ChevronDown, Flag, Plus, Sparkles, Trash2, Wand2, X } from 'lucide-react';
import { useState } from 'react';
import type { Choice, CondOp, StoryNode } from '../../../shared/types';
import { describeCondition, describeEffect, newChoice, newSegment } from '../../../shared/graph';
import { refStrategyOf } from '../../../shared/imagePrompts';
import { autoMaterials } from '../../../shared/inputs';
import { findNode, useWorkspace } from '../lib/workspace';
import { SegmentEditor } from './SegmentEditor';
import { KeyframePanel } from './Reviews';
import { Badge, Button, Field, IconBtn, Input, Select, Tabs, Textarea, cx, useToast } from './ui';

type Tab = 'story' | 'segments' | 'keyframes';

export function NodeInspector({ nodeId }: { nodeId: string }) {
  const { project, mutate, setSelectedNodeId, actions, busy } = useWorkspace();
  const toast = useToast();
  const node = findNode(project, nodeId);
  const [tab, setTab] = useState<Tab>('segments');
  const [openSeg, setOpenSeg] = useState<string | null>(null);
  const [instruction, setInstruction] = useState('');
  const [sbInstruction, setSbInstruction] = useState('');
  const [kfInstruction, setKfInstruction] = useState('');
  if (!node) return null;

  const upd = (fn: (n: StoryNode) => void) =>
    mutate((d) => {
      const n = findNode(d, nodeId);
      if (n) fn(n);
    });
  const scenes = project.assets.filter((a) => a.kind === 'scene');
  const chars = project.assets.filter((a) => a.kind === 'character');
  const hasWork = node.segments.some((s) => s.script || s.takeIds.length);

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-ink-700 p-3">
        <div className="flex items-center gap-2">
          <Input value={node.title} onChange={(e) => upd((n) => (n.title = e.target.value))} className="h-8 flex-1 text-sm font-semibold" />
          {project.startNodeId === node.id ? (
            <Badge tone="blue">
              <Flag className="size-3" /> 开场
            </Badge>
          ) : (
            node.kind !== 'ending' && (
              <Button size="xs" variant="ghost" onClick={() => mutate((d) => { d.nodes.forEach((n) => n.kind === 'start' && (n.kind = 'story')); const n = findNode(d, nodeId)!; n.kind = 'start'; d.startNodeId = nodeId; })}>
                设为开场
              </Button>
            )
          )}
          <IconBtn
            title="删除节点"
            onClick={() => {
              if (!confirm(`删除节点「${node.title}」及其所有片段？指向它的选项会断开。`)) return;
              mutate((d) => {
                d.nodes = d.nodes.filter((n) => n.id !== nodeId);
                d.nodes.forEach((n) => n.choices.forEach((c) => c.targetId === nodeId && (c.targetId = null)));
                if (d.startNodeId === nodeId) d.startNodeId = d.nodes[0]?.id ?? null;
              });
              setSelectedNodeId(null);
            }}
          >
            <Trash2 className="size-4" />
          </IconBtn>
          <IconBtn title="关闭" onClick={() => setSelectedNodeId(null)}>
            <X className="size-4" />
          </IconBtn>
        </div>
        <Tabs<Tab>
          value={tab}
          onChange={setTab}
          className="mt-2.5"
          items={[
            { value: 'story', label: '剧情与分支' },
            { value: 'segments', label: '分镜 · 脚本 · 视频', badge: <span className="text-[10px] text-ink-400">{node.segments.length}</span> },
            { value: 'keyframes', label: '关键帧', badge: <span className="text-[10px] text-ink-400">{node.keyframes?.length ?? 0}</span> },
          ]}
        />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {tab === 'keyframes' ? (
          <div className="space-y-3">
            <div className="rounded-lg bg-ink-850 p-2 text-[11px] leading-relaxed text-ink-400">
              {refStrategyOf(project) === 'layered' ? (
                <>每个片段一张<b className="text-ink-200">站位分镜板</b>（白模人偶 + 实景，一格一个镜头，作为视频的构图/站位参考）；抉择节点有<b className="text-ink-200">抉择瞬间</b>、结局有<b className="text-ink-200">定格画面</b>（真实人物形象）。悬停画格可重画、编辑或上传替换。</>
              ) : (
                <>漫画式画格：每个片段的<b className="text-ink-200">首帧</b>（也是该片段视频的首帧参考）、抉择节点的<b className="text-ink-200">抉择瞬间</b>、结局的<b className="text-ink-200">定格画面</b>。悬停画格可重画、编辑描述或上传替换。</>
              )}
            </div>
            <div className="flex gap-1.5">
              <Input value={kfInstruction} onChange={(e) => setKfInstruction(e.target.value)} placeholder="重新规划画格的要求（可留空）" className="h-7 flex-1 text-xs" />
              <Button size="xs" variant="outline" loading={!!busy[`kfplan:${node.id}`]} disabled={!node.segments.length} onClick={() => void actions.replanKeyframes(node.id, kfInstruction).catch((e) => toast(e.message, 'error'))}>
                {(node.keyframes ?? []).length ? '重新规划' : '生成画格'}
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {(node.keyframes ?? []).map((k) => (
                <KeyframePanel key={k.id} node={node} kf={k} compact />
              ))}
            </div>
            {!(node.keyframes ?? []).length && <div className="rounded-lg border border-dashed border-ink-700 p-6 text-center text-xs text-ink-400">{node.segments.length ? '还没有关键帧画格' : '先生成分镜，再规划关键帧'}</div>}
          </div>
        ) : tab === 'story' ? (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <Field label="节点类型">
                <Select
                  value={node.kind}
                  onChange={(e) =>
                    upd((n) => {
                      n.kind = e.target.value as StoryNode['kind'];
                      if (n.kind === 'ending') {
                        n.endingType = n.endingType ?? 'normal';
                        n.choices = [];
                      }
                    })
                  }
                >
                  <option value="start">开场</option>
                  <option value="story">剧情</option>
                  <option value="ending">结局</option>
                </Select>
              </Field>
              {node.kind === 'ending' ? (
                <Field label="结局类型">
                  <Select value={node.endingType ?? 'normal'} onChange={(e) => upd((n) => (n.endingType = e.target.value as StoryNode['endingType']))}>
                    <option value="good">好结局</option>
                    <option value="normal">普通结局</option>
                    <option value="bad">坏结局</option>
                    <option value="hidden">隐藏结局</option>
                  </Select>
                </Field>
              ) : (
                <Field label="场景">
                  <Select value={node.sceneId ?? ''} onChange={(e) => upd((n) => (n.sceneId = e.target.value || null))}>
                    <option value="">（未指定）</option>
                    {scenes.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
            </div>
            {node.kind === 'ending' && (
              <Field label="场景">
                <Select value={node.sceneId ?? ''} onChange={(e) => upd((n) => (n.sceneId = e.target.value || null))}>
                  <option value="">（未指定）</option>
                  {scenes.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <Field label="出场角色">
              <div className="flex flex-wrap gap-1.5">
                {chars.map((c) => {
                  const on = node.characterIds.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      onClick={() => upd((n) => (n.characterIds = on ? n.characterIds.filter((x) => x !== c.id) : [...n.characterIds, c.id]))}
                      className={cx('rounded-full border px-2.5 py-0.5 text-[11px]', on ? 'border-accent-400 bg-accent-500/15 text-accent-100' : 'border-ink-600 text-ink-300')}
                    >
                      {c.name}
                    </button>
                  );
                })}
                {!chars.length && <span className="text-[11px] text-ink-400">元素库中还没有角色</span>}
              </div>
            </Field>
            <Field label="剧情梗概（视觉化的事件描述）">
              <Textarea value={node.synopsis} onChange={(e) => upd((n) => (n.synopsis = e.target.value))} minRows={4} />
            </Field>

            {node.kind !== 'ending' && <ChoicesEditor node={node} />}

            <div className="rounded-xl border border-accent-500/25 bg-accent-500/5 p-3">
              <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold">
                <Wand2 className="size-3.5 text-accent-300" />
                编剧 Agent · 改写本节点
              </div>
              <Textarea value={instruction} onChange={(e) => setInstruction(e.target.value)} minRows={2} placeholder="如：让冲突更激烈一点，加一个需要信任值≥3 才能解锁的选项" />
              <Button
                size="sm"
                variant="primary"
                className="mt-2"
                icon={<Sparkles className="size-3.5" />}
                loading={!!busy[`revise:${nodeId}`]}
                disabled={!instruction.trim()}
                onClick={() =>
                  void actions
                    .reviseNode(nodeId, instruction)
                    .then(() => setInstruction(''))
                    .catch((e) => toast(e.message, 'error'))
                }
              >
                AI 改写
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="rounded-xl border border-ink-700 bg-ink-800/60 p-3">
              <div className="mb-2 flex items-center gap-2 text-xs font-semibold">
                <Sparkles className="size-3.5 text-accent-300" /> 分镜 Agent
                <span className="font-normal text-ink-400">把节点拆成片段（每段 = 一次视频生成）与镜头</span>
              </div>
              <div className="flex gap-2">
                <Input value={sbInstruction} onChange={(e) => setSbInstruction(e.target.value)} placeholder="补充要求（可选）：如「拆成两个片段，第二段节奏更紧张」" />
                <Button
                  size="md"
                  variant="primary"
                  loading={!!busy[`sb:${nodeId}`]}
                  onClick={() => {
                    if (hasWork && !confirm('重新生成分镜会替换现有片段（已生成的视频仍保留在任务列表中），继续？')) return;
                    void actions
                      .runStoryboard(nodeId, sbInstruction || undefined)
                      .then(() => setSbInstruction(''))
                      .catch((e) => toast(e.message, 'error'));
                  }}
                >
                  {node.segments.length ? '重新分镜' : '生成分镜'}
                </Button>
              </div>
              {busy['progress:分镜'] && busy[`sb:${nodeId}`] && <div className="mt-1.5 text-[11px] text-accent-300">{busy['progress:分镜']}</div>}
            </div>

            {node.segments.map((s, i) => (
              <SegmentEditor key={s.id} node={node} seg={s} index={i} open={openSeg === s.id || node.segments.length === 1} onToggle={() => setOpenSeg((o) => (o === s.id ? null : s.id))} />
            ))}
            <Button
              size="sm"
              variant="outline"
              icon={<Plus className="size-3.5" />}
              onClick={() => {
                const seg = newSegment({ title: `片段${node.segments.length + 1}`, durationSec: project.settings.defaultDuration, continuity: node.segments.length ? 'reference' : 'none' });
                seg.materials = autoMaterials(project, node.characterIds, node.sceneId);
                upd((n) => n.segments.push(seg));
                setOpenSeg(seg.id);
              }}
            >
              添加片段
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

const OPS: CondOp[] = ['>=', '>', '==', '!=', '<', '<='];

function ChoicesEditor({ node }: { node: StoryNode }) {
  const { project, mutate } = useWorkspace();
  const [open, setOpen] = useState<string | null>(null);
  const updChoice = (id: string, fn: (c: Choice) => void) =>
    mutate((d) => {
      const c = findNode(d, node.id)?.choices.find((x) => x.id === id);
      if (c) fn(c);
    });
  const targets = project.nodes.filter((n) => n.id !== node.id);
  const vars = project.variables;
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between">
        <span className="text-[11px] font-medium text-ink-300">出口选项（{node.choices.length === 1 ? '单出口 = 自动推进' : '玩家抉择'}）</span>
        <Button size="xs" variant="ghost" onClick={() => mutate((d) => findNode(d, node.id)!.choices.push(newChoice({ label: `选项${node.choices.length + 1}` })))}>
          + 选项
        </Button>
      </div>
      <div className="space-y-2">
        {node.choices.map((c) => (
          <div key={c.id} className="rounded-lg border border-ink-700 bg-ink-850 p-2">
            <div className="grid grid-cols-[1fr_140px_auto] items-center gap-1.5">
              <Input value={c.label} onChange={(e) => updChoice(c.id, (x) => (x.label = e.target.value))} placeholder="选项文案" className="h-7 text-xs" />
              <Select value={c.targetId ?? ''} onChange={(e) => updChoice(c.id, (x) => (x.targetId = e.target.value || null))} className={cx('h-7 text-xs', !c.targetId && 'border-rose-500/50')}>
                <option value="">→ 未连接</option>
                {targets.map((t) => (
                  <option key={t.id} value={t.id}>
                    → {t.title}
                  </option>
                ))}
              </Select>
              <div className="flex">
                <IconBtn title="条件与数值" active={open === c.id} onClick={() => setOpen((o) => (o === c.id ? null : c.id))}>
                  <ChevronDown className={cx('size-3.5 transition-transform', open === c.id && 'rotate-180')} />
                </IconBtn>
                <IconBtn title="删除选项" onClick={() => mutate((d) => { const n = findNode(d, node.id)!; n.choices = n.choices.filter((x) => x.id !== c.id); })}>
                  <X className="size-3.5" />
                </IconBtn>
              </div>
            </div>
            {(c.conditions.length > 0 || c.effects.length > 0) && open !== c.id && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {c.conditions.map((x, i) => (
                  <Badge key={i} tone={c.lockMode === 'hide' ? 'accent' : 'amber'}>
                    {c.lockMode === 'hide' ? '隐藏' : '锁定'}：{describeCondition(x, vars)}
                  </Badge>
                ))}
                {c.effects.map((x, i) => (
                  <Badge key={i} tone="green">
                    {describeEffect(x, vars)}
                  </Badge>
                ))}
              </div>
            )}
            {open === c.id && (
              <div className="mt-2 space-y-2 border-t border-ink-700 pt-2">
                {!vars.length && <div className="text-[11px] text-ink-400">先在左侧「数值」面板创建变量（如好感度、是否拿到钥匙），再设置条件与数值变化。</div>}
                {vars.length > 0 && (
                  <>
                    <div className="flex items-center gap-2 text-[11px] text-ink-300">
                      显示条件
                      <Select value={c.condMode} onChange={(e) => updChoice(c.id, (x) => (x.condMode = e.target.value as Choice['condMode']))} className="h-6 w-28 text-[11px]">
                        <option value="all">同时满足</option>
                        <option value="any">满足任意</option>
                      </Select>
                      不满足时
                      <Select value={c.lockMode} onChange={(e) => updChoice(c.id, (x) => (x.lockMode = e.target.value as Choice['lockMode']))} className="h-6 w-24 text-[11px]">
                        <option value="lock">锁定可见</option>
                        <option value="hide">隐藏</option>
                      </Select>
                    </div>
                    {c.conditions.map((cond, i) => (
                      <div key={i} className="grid grid-cols-[1fr_64px_70px_24px] gap-1.5">
                        <Select value={cond.varId} onChange={(e) => updChoice(c.id, (x) => (x.conditions[i].varId = e.target.value))} className="h-6 text-[11px]">
                          {vars.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.name}
                            </option>
                          ))}
                        </Select>
                        <Select value={cond.op} onChange={(e) => updChoice(c.id, (x) => (x.conditions[i].op = e.target.value as CondOp))} className="h-6 text-[11px]">
                          {OPS.map((o) => (
                            <option key={o}>{o}</option>
                          ))}
                        </Select>
                        <Input type="number" value={cond.value} onChange={(e) => updChoice(c.id, (x) => (x.conditions[i].value = Number(e.target.value)))} className="h-6 text-[11px]" />
                        <IconBtn title="删除" onClick={() => updChoice(c.id, (x) => x.conditions.splice(i, 1))}>
                          <X className="size-3" />
                        </IconBtn>
                      </div>
                    ))}
                    <button className="text-[11px] text-ink-400 hover:text-ink-200" onClick={() => updChoice(c.id, (x) => x.conditions.push({ varId: vars[0].id, op: '>=', value: 1 }))}>
                      + 条件
                    </button>
                    <div className="text-[11px] text-ink-300">选择后数值变化</div>
                    {c.effects.map((ef, i) => (
                      <div key={i} className="grid grid-cols-[1fr_64px_70px_24px] gap-1.5">
                        <Select value={ef.varId} onChange={(e) => updChoice(c.id, (x) => (x.effects[i].varId = e.target.value))} className="h-6 text-[11px]">
                          {vars.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.name}
                            </option>
                          ))}
                        </Select>
                        <Select value={ef.op} onChange={(e) => updChoice(c.id, (x) => (x.effects[i].op = e.target.value as 'add' | 'set'))} className="h-6 text-[11px]">
                          <option value="add">增减</option>
                          <option value="set">设为</option>
                        </Select>
                        <Input type="number" value={ef.value} onChange={(e) => updChoice(c.id, (x) => (x.effects[i].value = Number(e.target.value)))} className="h-6 text-[11px]" />
                        <IconBtn title="删除" onClick={() => updChoice(c.id, (x) => x.effects.splice(i, 1))}>
                          <X className="size-3" />
                        </IconBtn>
                      </div>
                    ))}
                    <button className="text-[11px] text-ink-400 hover:text-ink-200" onClick={() => updChoice(c.id, (x) => x.effects.push({ varId: vars[0].id, op: 'add', value: 1 }))}>
                      + 数值变化
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        ))}
        {!node.choices.length && <div className="rounded-lg border border-dashed border-rose-500/40 py-3 text-center text-[11px] text-rose-300">非结局节点需要至少一个出口</div>}
      </div>
    </div>
  );
}
