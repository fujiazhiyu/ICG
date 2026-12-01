import { AlertCircle, ArrowDown, ArrowUp, Check, ChevronDown, Copy, Info, Pencil, RotateCcw, Sparkles, TriangleAlert, Wand2, X } from 'lucide-react';
import { useState } from 'react';
import type { LintIssue, ScriptPacks, TaskType, TokenizedMaterial, VideoModelKey, VideoScript } from '../../../shared/types';
import { adaptPromptForModel, getModel } from '../../../shared/models';
import { CAMERA_MOVES, PURPOSE_LABEL, SHOT_SIZES, TASK_LABEL, promptLength } from '../../../shared/compiler';
import { highlightPrompt, lintCounts } from '../lib/segment';
import { Badge, Button, IconBtn, Input, StringList, Textarea, Toggle, cx, useToast } from './ui';

export function PromptView({ text }: { text: string }) {
  return (
    <div className="prompt-box text-[13px] text-ink-100">
      {highlightPrompt(text).map((p, i) => (
        <span key={i} className={p.c}>
          {p.t}
        </span>
      ))}
    </div>
  );
}

export function LintList({ lint, compact }: { lint: LintIssue[]; compact?: boolean }) {
  if (!lint.length)
    return (
      <div className="flex items-center gap-1.5 text-xs text-emerald-300">
        <Check className="size-3.5" /> 通过全部规范检查
      </div>
    );
  const order = { error: 0, warn: 1, info: 2 };
  return (
    <ul className="space-y-1.5">
      {[...lint]
        .sort((a, b) => order[a.level] - order[b.level])
        .map((l, i) => (
          <li key={i} className="flex gap-2 text-xs leading-snug">
            {l.level === 'error' ? <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-rose-400" /> : l.level === 'warn' ? <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-amber-400" /> : <Info className="mt-0.5 size-3.5 shrink-0 text-sky-400" />}
            <div className="min-w-0">
              <span className="mr-1.5 font-medium text-ink-200">{l.rule}</span>
              <span className="text-ink-300">{l.message}</span>
              {!compact && l.fix && <div className="mt-0.5 text-[11px] text-ink-400">→ {l.fix}</div>}
            </div>
          </li>
        ))}
    </ul>
  );
}

const PACK_LABELS: [keyof Omit<ScriptPacks, 'positional'>, string, string][] = [
  ['quality', '画质包', '高清，细节丰富，电影质感…'],
  ['stability', '稳定包', '面部稳定不变形、动作连贯…'],
  ['noSubtitle', '字幕兜底', '保持无字幕（文字生成任务请关闭）'],
  ['noWatermark', '水印/Logo 兜底', '不要生成水印与 Logo'],
  ['antiTwin', '双胞胎兜底', '多人场景必开'],
];

export function ScriptEditor({
  script,
  onChange,
  prompt,
  lint,
  onRewrite,
  busy,
  busyLabel,
  llm,
  softLimit,
  materials,
  taskType,
  emptyHint,
  model,
}: {
  script: VideoScript | null;
  onChange: (s: VideoScript) => void;
  prompt: string;
  lint: LintIssue[];
  onRewrite: (opts: { instruction?: string; answers?: { question: string; answer: string }[] }) => Promise<void> | void;
  busy?: boolean;
  busyLabel?: string;
  llm: { available: boolean; label: string };
  softLimit: number;
  materials: TokenizedMaterial[];
  taskType: TaskType;
  emptyHint?: string;
  /** 当前视频模型；万相会在发送前把素材写法转成「图N」 */
  model?: VideoModelKey;
}) {
  const toast = useToast();
  const [instruction, setInstruction] = useState('');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [showStruct, setShowStruct] = useState(true);
  const len = promptLength(prompt);
  const counts = lintCounts(lint);
  const set = (patch: Partial<VideoScript>) => script && onChange({ ...script, ...patch, updatedAt: Date.now() });

  return (
    <div className="space-y-3">
      {/* 改写入口 */}
      <div className="rounded-xl border border-accent-500/25 bg-gradient-to-br from-accent-500/10 to-transparent p-3">
        <div className="mb-2 flex items-center gap-2">
          <Wand2 className="size-4 text-accent-300" />
          <div className="text-xs font-semibold text-ink-100">提示词导演 Agent</div>
          <Badge tone={llm.available ? 'accent' : 'amber'}>{llm.available ? llm.label : '规则引擎（未配置 LLM）'}</Badge>
          <div className="ml-auto flex items-center gap-1.5 text-[11px] text-ink-400">
            任务：<Badge tone="blue">{TASK_LABEL[taskType]}</Badge>
          </div>
        </div>
        <div className="flex gap-2">
          <Textarea value={instruction} onChange={(e) => setInstruction(e.target.value)} minRows={1} placeholder={script ? '修改要求（可选）：如「镜头2改成过肩镜头」「节奏再慢一些」「台词改成更克制」' : '补充要求（可选）'} />
          <Button
            variant="primary"
            loading={busy}
            icon={<Sparkles className="size-3.5" />}
            onClick={async () => {
              await onRewrite({ instruction: instruction.trim() || undefined });
              setInstruction('');
            }}
            className="shrink-0 self-start"
          >
            {script ? '重新改写' : '改写为标准化脚本'}
          </Button>
        </div>
        {busy && busyLabel && <div className="mt-2 text-[11px] text-accent-300">{busyLabel}</div>}
        <div className="mt-2 text-[10px] leading-snug text-ink-400">
          流程：任务分类 → 复杂度判定（路径 A 一段式 / 路径 B 三段论）→ 素材映射（@图片N）→ 八大要素审查与补全 → 分镜四要素重写 → 约束包挂载 → 规范 Lint
        </div>
      </div>

      {!script ? (
        <div className="rounded-xl border border-dashed border-ink-700 px-4 py-8 text-center text-xs text-ink-400">{emptyHint ?? '还没有视频创作脚本'}</div>
      ) : (
        <>
          {/* 最终提示词 */}
          <div className="rounded-xl border border-ink-700 bg-ink-850">
            <div className="flex flex-wrap items-center gap-1.5 border-b border-ink-700 px-3 py-2">
              <div className="text-xs font-semibold">最终提示词</div>
              <Badge tone="pink">路径 {script.path === 'A' ? 'A · 一段式' : 'B · 三段论'}</Badge>
              {script.promptOverride && <Badge tone="amber">已手动改写</Badge>}
              <span className={cx('ml-auto text-[11px]', len > softLimit ? 'text-amber-300' : 'text-ink-400')}>
                {len} / {softLimit} 字
              </span>
              <IconBtn
                title="复制"
                onClick={() => {
                  void navigator.clipboard.writeText(prompt);
                  toast('已复制提示词', 'success');
                }}
              >
                <Copy className="size-3.5" />
              </IconBtn>
              {script.promptOverride ? (
                <IconBtn title="恢复自动拼装" onClick={() => set({ promptOverride: null })}>
                  <RotateCcw className="size-3.5" />
                </IconBtn>
              ) : null}
              <IconBtn
                title={editing ? '完成' : '手动编辑最终提示词'}
                active={editing}
                onClick={() => {
                  if (editing) {
                    set({ promptOverride: draft.trim() && draft.trim() !== prompt.trim() ? draft : script.promptOverride ?? null });
                    setEditing(false);
                  } else {
                    setDraft(prompt);
                    setEditing(true);
                  }
                }}
              >
                {editing ? <Check className="size-3.5" /> : <Pencil className="size-3.5" />}
              </IconBtn>
            </div>
            <div className="max-h-[420px] overflow-y-auto p-3">
              {editing ? <Textarea value={draft} onChange={(e) => setDraft(e.target.value)} minRows={8} /> : <PromptView text={prompt} />}
            </div>
            {model && getModel(model).refSyntax === '图N' && prompt.trim() && (
              <details className="border-t border-ink-700 px-3 py-2 text-xs">
                <summary className="cursor-pointer text-ink-300">实际发送给 {getModel(model).label} 的写法（@图片N → 图N，{'{台词}'} → ：“台词”，&lt;音效&gt; → 音效：…）</summary>
                <div className="mt-2 whitespace-pre-wrap text-ink-200">{adaptPromptForModel(prompt, model)}</div>
              </details>
            )}
            {materials.length > 0 && (
              <div className="flex flex-wrap gap-1.5 border-t border-ink-700 px-3 py-2">
                {materials.map((m) => (
                  <Badge key={m.id} tone="accent" title={m.label}>
                    @{m.token} · {PURPOSE_LABEL[m.purpose]}
                  </Badge>
                ))}
              </div>
            )}
          </div>

          {/* Lint */}
          <div className="rounded-xl border border-ink-700 bg-ink-850 p-3">
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold">
              规范检查
              {counts.error > 0 && <Badge tone="red">{counts.error} 错误</Badge>}
              {counts.warn > 0 && <Badge tone="amber">{counts.warn} 警告</Badge>}
              {counts.info > 0 && <Badge tone="blue">{counts.info} 建议</Badge>}
            </div>
            <LintList lint={lint} />
          </div>

          {/* 关键歧义 */}
          {script.questions.length > 0 && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
              <div className="mb-2 text-xs font-semibold text-amber-200">关键歧义 · 请确认后重写</div>
              <div className="space-y-3">
                {script.questions.map((q) => (
                  <div key={q.id}>
                    <div className="mb-1.5 text-xs text-ink-100">{q.question}</div>
                    <div className="flex flex-wrap gap-1.5">
                      {q.options.map((o) => (
                        <button
                          key={o}
                          onClick={() => setAnswers((a) => ({ ...a, [q.id]: o }))}
                          className={cx('rounded-md border px-2 py-1 text-[11px]', answers[q.id] === o ? 'border-amber-400 bg-amber-400/15 text-amber-100' : 'border-ink-600 text-ink-300 hover:border-ink-500')}
                        >
                          {o}
                        </button>
                      ))}
                    </div>
                    <Input className="mt-1.5 h-7 text-xs" placeholder="或自定义回答…" value={q.options.includes(answers[q.id] ?? '') ? '' : (answers[q.id] ?? '')} onChange={(e) => setAnswers((a) => ({ ...a, [q.id]: e.target.value }))} />
                  </div>
                ))}
              </div>
              <div className="mt-3 flex gap-2">
                <Button
                  size="sm"
                  variant="primary"
                  loading={busy}
                  disabled={!Object.values(answers).some(Boolean)}
                  onClick={async () => {
                    await onRewrite({ answers: script.questions.filter((q) => answers[q.id]).map((q) => ({ question: q.question, answer: answers[q.id] })) });
                    setAnswers({});
                  }}
                >
                  确认并重写
                </Button>
                <Button size="sm" variant="ghost" onClick={() => set({ questions: [] })}>
                  忽略
                </Button>
              </div>
            </div>
          )}

          {/* 结构化脚本 */}
          <div className="rounded-xl border border-ink-700 bg-ink-850">
            <button className="flex w-full items-center gap-2 px-3 py-2 text-xs font-semibold" onClick={() => setShowStruct((v) => !v)}>
              <ChevronDown className={cx('size-3.5 transition-transform', !showStruct && '-rotate-90')} />
              标准化视频创作脚本（结构化，可直接编辑）
              <span className="ml-auto font-normal text-ink-400">{script.engine === 'rules' ? '规则引擎' : 'LLM'} 生成</span>
            </button>
            {showStruct && (
              <div className="space-y-3 border-t border-ink-700 p-3">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-ink-300">结构</span>
                  {(['A', 'B'] as const).map((p) => (
                    <button key={p} onClick={() => set({ path: p })} className={cx('rounded-md border px-2 py-0.5 text-[11px]', script.path === p ? 'border-accent-400 bg-accent-500/15 text-accent-200' : 'border-ink-600 text-ink-300')}>
                      {p === 'A' ? '路径 A · 一段式' : '路径 B · 三段论'}
                    </button>
                  ))}
                </div>
                {script.path === 'B' && (
                  <Block title="① 总体设定（一句话定调）">
                    <Textarea value={script.setting} onChange={(e) => set({ setting: e.target.value })} minRows={1} placeholder="如：傍晚悬崖竹林，烟雨江湖电影感" />
                  </Block>
                )}
                <Block title={script.path === 'B' ? '① 主体定义' : '主体定义'}>
                  <StringList value={script.subjectDefs} onChange={(v) => set({ subjectDefs: v })} placeholder="将@图片1中穿红色连衣裙、戴草帽的女人定义为张红" addLabel="主体" />
                </Block>
                <Block title="素材用途声明">
                  <StringList value={script.materialNotes} onChange={(v) => set({ materialNotes: v })} placeholder="运镜参考@视频1的中景推拉" addLabel="声明" />
                </Block>
                {script.path === 'A' ? (
                  <Block title="主体句">
                    <Textarea value={script.body} onChange={(e) => set({ body: e.target.value })} minRows={3} />
                  </Block>
                ) : (
                  <Block title="② 镜头分镜（一镜一运镜 · 运镜→动作表情→位置→音频）">
                    <div className="space-y-2">
                      {script.shots.map((s, i) => (
                        <div key={i} className="rounded-lg border border-ink-700 bg-ink-900/60 p-2">
                          <div className="mb-1.5 flex items-center gap-1.5">
                            <Badge tone="pink">镜头{i + 1}</Badge>
                            <Input list="camera-moves" value={s.camera} onChange={(e) => set({ shots: script.shots.map((x, j) => (j === i ? { ...x, camera: e.target.value } : x)) })} placeholder="运镜" className="h-6 w-28 text-[11px]" />
                            <Input list="shot-sizes" value={s.shotSize} onChange={(e) => set({ shots: script.shots.map((x, j) => (j === i ? { ...x, shotSize: e.target.value } : x)) })} placeholder="景别" className="h-6 w-20 text-[11px]" />
                            <div className="ml-auto flex">
                              <IconBtn title="上移" disabled={i === 0} onClick={() => { const a = [...script.shots]; [a[i - 1], a[i]] = [a[i], a[i - 1]]; set({ shots: a }); }}>
                                <ArrowUp className="size-3.5" />
                              </IconBtn>
                              <IconBtn title="下移" disabled={i === script.shots.length - 1} onClick={() => { const a = [...script.shots]; [a[i + 1], a[i]] = [a[i], a[i + 1]]; set({ shots: a }); }}>
                                <ArrowDown className="size-3.5" />
                              </IconBtn>
                              <IconBtn title="删除镜头" onClick={() => set({ shots: script.shots.filter((_, j) => j !== i) })}>
                                <X className="size-3.5" />
                              </IconBtn>
                            </div>
                          </div>
                          <Textarea value={s.text} onChange={(e) => set({ shots: script.shots.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)) })} minRows={2} />
                        </div>
                      ))}
                      <Button size="xs" variant="ghost" onClick={() => set({ shots: [...script.shots, { camera: '', shotSize: '', text: '' }] })}>
                        + 镜头
                      </Button>
                    </div>
                  </Block>
                )}
                <Block title={script.path === 'B' ? '③ 风格 + 约束包' : '风格 + 约束包'}>
                  <div className="space-y-2">
                    <Input value={script.style} onChange={(e) => set({ style: e.target.value })} placeholder="整体美术调性与光影色调，如：冷调低饱和，电影胶片质感（动漫风格必须显式写出）" />
                    <Input value={script.quality} onChange={(e) => set({ quality: e.target.value })} placeholder="画质描述" />
                    <div className="grid grid-cols-2 gap-2">
                      {PACK_LABELS.map(([k, label, desc]) => (
                        <div key={k} title={desc}>
                          <Toggle checked={script.packs[k]} onChange={(v) => set({ packs: { ...script.packs, [k]: v } })} label={label} />
                        </div>
                      ))}
                    </div>
                    <Input value={script.packs.positional} onChange={(e) => set({ packs: { ...script.packs, positional: e.target.value } })} placeholder="强方位约束（多人正面动态）：左侧为…，右侧为…，固定机位" />
                    <StringList value={script.extraConstraints} onChange={(v) => set({ extraConstraints: v })} placeholder="其他约束" addLabel="约束" />
                  </div>
                </Block>
              </div>
            )}
          </div>

          {/* 优化报告 */}
          {(script.report.filled.length > 0 || script.report.issues.length > 0 || script.report.principles.length > 0) && (
            <div className="rounded-xl border border-ink-700 bg-ink-850 p-3 text-xs">
              <div className="mb-2 font-semibold">优化报告</div>
              {script.report.issues.length > 0 && (
                <div className="mb-2">
                  <div className="mb-1 text-[11px] text-ink-400">检出的病灶</div>
                  <ul className="list-disc space-y-0.5 pl-4 text-ink-200">{script.report.issues.map((x, i) => <li key={i}>{x}</li>)}</ul>
                </div>
              )}
              {script.report.filled.length > 0 && (
                <div className="mb-2">
                  <div className="mb-1 text-[11px] text-ink-400">已自动补全</div>
                  <ul className="list-disc space-y-0.5 pl-4 text-ink-200">{script.report.filled.map((x, i) => <li key={i}>{x}</li>)}</ul>
                </div>
              )}
              {script.report.principles.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {script.report.principles.map((x, i) => (
                    <Badge key={i} tone="green">
                      {x}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
      <datalist id="camera-moves">{CAMERA_MOVES.map((c) => <option key={c} value={c} />)}</datalist>
      <datalist id="shot-sizes">{SHOT_SIZES.map((c) => <option key={c} value={c} />)}</datalist>
    </div>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1 text-[11px] font-medium text-ink-300">{title}</div>
      {children}
    </div>
  );
}
