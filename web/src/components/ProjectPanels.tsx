import { AlertCircle, ImagePlus, Info, Plus, Sparkles, Trash2, TriangleAlert, UserRound, X } from 'lucide-react';
import { useRef, useState } from 'react';
import type { Asset, AssetImageRole, AssetKind, AspectRatio, ValidationIssue, Variable, VideoModelKey } from '../../../shared/types';
import { MODEL_LIST, getModel, normalizeResolution } from '../../../shared/models';
import { uid } from '../../../shared/graph';
import { ROLE_HINT, ROLE_LABEL, assetImageRoles } from '../../../shared/imagePrompts';
import { api } from '../lib/api';
import { useMeta } from '../lib/meta';
import { useWorkspace } from '../lib/workspace';
import { Badge, Button, Empty, Field, IconBtn, Input, Select, Tabs, Textarea, Toggle, cx, useToast } from './ui';

export const STYLE_PRESETS = ['电影写实风格，自然光影', '2D 日漫风格', '3D 国漫 CG 风格', '赛博朋克冷蓝紫色调', '水墨国风', '复古胶片质感', '皮克斯风 3D 动画', '日系清新'];

// ================= 策划 =================
export function PlanPanel() {
  const { project, mutate, actions, busy } = useWorkspace();
  const { meta } = useMeta();
  const toast = useToast();
  const [idea, setIdea] = useState(project.plan.idea);
  const p = project.plan;
  const s = project.settings;
  const set = (patch: Partial<typeof p>) => mutate((d) => Object.assign(d.plan, patch));
  const setS = (patch: Partial<typeof s>) => mutate((d) => Object.assign(d.settings, patch));
  const spec = getModel(s.defaultModel);
  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-accent-500/25 bg-accent-500/5 p-3">
        <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold">
          <Sparkles className="size-3.5 text-accent-300" /> 策划 Agent
        </div>
        <Textarea value={idea} onChange={(e) => setIdea(e.target.value)} minRows={2} placeholder="一句话创意，如：暴雨夜的便利店来了一个浑身湿透的陌生人" />
        <div className="mt-2 flex items-center gap-2">
          <Select value={p.scale} onChange={(e) => set({ scale: e.target.value as typeof p.scale })} className="w-32">
            <option value="mini">精简（5–7 节点）</option>
            <option value="standard">标准（9–13 节点）</option>
            <option value="epic">史诗（15–20 节点）</option>
          </Select>
          <Button
            variant="primary"
            size="md"
            loading={!!busy.plan}
            disabled={!idea.trim() || !meta?.llm.available}
            onClick={() => void actions.runPlanRefresh({ idea, scale: p.scale, visualStyle: p.visualStyle }).catch((e) => toast(e.message, 'error'))}
          >
            {p.logline ? '重新策划' : '生成策划案'}
          </Button>
        </div>
        {!meta?.llm.available && <div className="mt-1.5 text-[11px] text-amber-300">需要在「设置」中配置创作 Agent 的 LLM 渠道</div>}
      </div>

      <Field label="作品名">
        <Input value={project.title} onChange={(e) => mutate((d) => (d.title = e.target.value))} />
      </Field>
      <Field label="一句话梗概">
        <Textarea value={p.logline} onChange={(e) => set({ logline: e.target.value })} minRows={2} />
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="类型">
          <Input value={p.genre} onChange={(e) => set({ genre: e.target.value })} />
        </Field>
        <Field label="基调">
          <Input value={p.tone} onChange={(e) => set({ tone: e.target.value })} />
        </Field>
      </div>
      <Field label="主题表达">
        <Input value={p.theme} onChange={(e) => set({ theme: e.target.value })} />
      </Field>
      <Field label="世界观">
        <Textarea value={p.world} onChange={(e) => set({ world: e.target.value })} minRows={2} />
      </Field>
      <Field label="视觉风格锚定词" hint="会挂载到每个片段的风格段。动漫/非写实风格务必显式写出，防止漂移成真人写实">
        <Input value={p.visualStyle} onChange={(e) => set({ visualStyle: e.target.value })} />
        <div className="mt-1.5 flex flex-wrap gap-1">
          {STYLE_PRESETS.map((x) => (
            <button key={x} onClick={() => set({ visualStyle: x })} className={cx('rounded-md border px-1.5 py-0.5 text-[10px]', p.visualStyle === x ? 'border-accent-400 text-accent-200' : 'border-ink-600 text-ink-400 hover:text-ink-200')}>
              {x}
            </button>
          ))}
        </div>
      </Field>

      <div className="border-t border-ink-700 pt-3">
        <div className="mb-2 text-xs font-semibold">默认生成参数</div>
        <div className="grid grid-cols-2 gap-2">
          <Field label="默认视频模型">
            <Select value={s.defaultModel} onChange={(e) => { const m = e.target.value as VideoModelKey; setS({ defaultModel: m, resolution: normalizeResolution(m, s.resolution) }); }}>
              {MODEL_LIST.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="画幅">
            <Select value={s.ratio} onChange={(e) => setS({ ratio: e.target.value as AspectRatio })}>
              {spec.ratios.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </Select>
          </Field>
          <Field label="分辨率">
            <Select value={s.resolution} onChange={(e) => setS({ resolution: e.target.value })}>
              {spec.resolutions.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </Select>
          </Field>
          <Field label={`默认片段时长 ${spec.durationRange.join('–')}s`}>
            <Input type="number" value={s.defaultDuration} onChange={(e) => setS({ defaultDuration: Number(e.target.value) })} />
          </Field>
        </div>
        <Field label="视频参考方式" hint={(s.refStrategy ?? 'layered') === 'layered' ? '每张参考图只管一件事：正脸管长相、服装图管穿着、空镜管环境、站位板管构图与走位，视频模型独立参考、不会融合。切换后需在 Agent 面板重做「关键帧」' : '先画出完整的首帧画面，再以它为首帧参考生成（构图最准，但人物外观依赖首帧，参考图易融合）。切换后需重做「关键帧」'}>
          <Select value={s.refStrategy ?? 'layered'} onChange={(e) => setS({ refStrategy: e.target.value as 'layered' | 'keyframe' })}>
            <option value="layered">分层参考 + 站位分镜板（推荐）</option>
            <option value="keyframe">渲染首帧</option>
          </Select>
        </Field>
        <div className="mt-2 flex flex-wrap gap-4">
          <Toggle checked={s.generateAudio} onChange={(v) => setS({ generateAudio: v })} label="音视频联合生成" />
          <Toggle checked={s.watermark} onChange={(v) => setS({ watermark: v })} label="AI 水印" />
        </div>
        <div className="mt-2 rounded-lg bg-ink-850 p-2 text-[11px] leading-relaxed text-ink-400">
          <span className="text-ink-200">{spec.label}</span>：{spec.tagline}。{spec.notes[0]}
        </div>
      </div>
    </div>
  );
}

// ================= 元素库 =================
const KIND_LABEL: Record<AssetKind, string> = { character: '角色', scene: '场景', prop: '道具' };

export function AssetPanel() {
  const { project, mutate, actions, busy, pipelineRunning } = useWorkspace();
  const { meta } = useMeta();
  const toast = useToast();
  const [kind, setKind] = useState<AssetKind>('character');
  const list = project.assets.filter((a) => a.kind === kind);
  const imageMode = meta?.settings.image?.mode ?? 'off';
  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-accent-500/25 bg-accent-500/5 p-2.5">
        <div className="text-[11px] leading-relaxed text-ink-300">
          元素素材在<b className="text-ink-100">剧本与分镜确定后</b>设计：美术 Agent 按剧情需要给出角色外观与音色、场景与关键道具，再用 {imageMode === 'real' ? `Seedream（${meta?.settings.image.modelId}）` : imageMode === 'mock' ? '模拟模式（占位图）' : '生图模型（需配置火山方舟 Key）'} 生成参考图。
        </div>
        <div className="mt-2 flex gap-1.5">
          <Button size="xs" variant="outline" icon={<Sparkles className="size-3" />} loading={!!busy.design} disabled={!meta?.llm.available || !project.nodes.length} onClick={() => void actions.designAssets().catch((e) => toast(e.message, 'error'))}>
            按剧本设计元素
          </Button>
          <Button size="xs" variant="outline" icon={<ImagePlus className="size-3" />} disabled={imageMode === 'off' || pipelineRunning || !project.assets.length} onClick={() => void actions.startPipeline({ from: 'assets', single: true }).catch((e) => toast(e.message, 'error'))}>
            生成缺失参考图
          </Button>
        </div>
      </div>
      <Tabs<AssetKind>
        value={kind}
        onChange={setKind}
        items={(['character', 'scene', 'prop'] as AssetKind[]).map((k) => ({ value: k, label: KIND_LABEL[k], badge: <span className="text-[10px] text-ink-400">{project.assets.filter((a) => a.kind === k).length}</span> }))}
      />
      {kind === 'character' && (
        <div className="rounded-lg bg-ink-850 p-2 text-[11px] leading-relaxed text-ink-400">
          <b className="text-ink-200">分层参考</b>：每张图只承载一种属性——<b className="text-ink-200">正脸</b>只有头部，<b className="text-ink-200">服装</b>穿在无头人台上（不出现人脸），<b className="text-ink-200">侧脸</b>只用于画格。视频模型收到「正脸 + 服装 + 空镜 + 站位板」，各自独立参考，不会融合成一张图；不要用三视图（易出现双胞胎）。Seedance 不支持上传真人人脸，可用 AI 生成的原创形象、方舟预置虚拟人像或已授权素材。
        </div>
      )}
      {kind === 'scene' && (
        <div className="rounded-lg bg-ink-850 p-2 text-[11px] leading-relaxed text-ink-400">
          场景是<b className="text-ink-200">没有人的空镜</b>：主视角 + 反打（分镜里有反打镜头时）+ 俯视<b className="text-ink-200">平面图</b>（只用于画站位板）。「空间布局」写清入口、陈设方位与光源，导演 Agent 按它安排站位。
        </div>
      )}
      {list.map((a) => (
        <AssetCard key={a.id} asset={a} />
      ))}
      {!list.length && <Empty icon={<UserRound className="size-6" />} title={`还没有${KIND_LABEL[kind]}`} desc="由策划 Agent 自动提取，或手动添加" />}
      <Button
        size="sm"
        variant="outline"
        icon={<Plus className="size-3.5" />}
        onClick={() => mutate((d) => d.assets.push({ id: uid('asset'), kind, name: `新${KIND_LABEL[kind]}`, features: '', description: '', voice: '', images: [] }))}
      >
        添加{KIND_LABEL[kind]}
      </Button>
    </div>
  );
}

function AssetCard({ asset }: { asset: Asset }) {
  const { mutate, project, actions, busy } = useWorkspace();
  const { meta } = useMeta();
  const imageOn = (meta?.settings.image?.mode ?? 'off') !== 'off';
  const [instr, setInstr] = useState('');
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [role, setRole] = useState<AssetImageRole>(asset.kind === 'scene' ? 'scene' : asset.kind === 'prop' ? 'ref' : 'face');
  const [uploading, setUploading] = useState(false);
  const upd = (fn: (a: Asset) => void) =>
    mutate((d) => {
      const a = d.assets.find((x) => x.id === asset.id);
      if (a) fn(a);
    });
  const used = project.nodes.filter((n) => n.characterIds.includes(asset.id) || n.sceneId === asset.id).length;
  return (
    <div className="rounded-xl border border-ink-700 bg-ink-800/60 p-2.5">
      <div className="flex items-center gap-2">
        <Input value={asset.name} onChange={(e) => upd((a) => (a.name = e.target.value))} className="h-7 flex-1 font-medium" />
        <span className="text-[10px] text-ink-400">{used} 个节点</span>
        <IconBtn
          title="删除"
          onClick={() => {
            if (!confirm(`删除「${asset.name}」？`)) return;
            mutate((d) => {
              d.assets = d.assets.filter((x) => x.id !== asset.id);
              d.nodes.forEach((n) => {
                n.characterIds = n.characterIds.filter((x) => x !== asset.id);
                if (n.sceneId === asset.id) n.sceneId = null;
              });
            });
          }}
        >
          <Trash2 className="size-3.5" />
        </IconBtn>
      </div>
      <div className="mt-2 space-y-1.5">
        <Input value={asset.features} onChange={(e) => upd((a) => (a.features = e.target.value))} placeholder="2–3 个稳定静态特征：服饰、发型、标志配饰" className="h-7 text-xs" />
        <Textarea value={asset.description} onChange={(e) => upd((a) => (a.description = e.target.value))} minRows={1} placeholder="描述" className="text-xs" />
        {asset.kind === 'character' && (
          <>
            <div className="-mb-1 text-[10px] text-ink-500">面部与发型 → 正脸 / 侧脸</div>
            <Textarea value={asset.appearance ?? ''} onChange={(e) => upd((a) => (a.appearance = e.target.value))} minRows={1} placeholder="面部与发型（正脸/侧脸用）：年龄感、脸型与五官辨识点、发型发色、妆容；不写服装" className="text-xs" />
            <div className="-mb-1 text-[10px] text-ink-500">服装 → 人台服装图</div>
            <Textarea value={asset.outfit ?? ''} onChange={(e) => upd((a) => (a.outfit = e.target.value))} minRows={1} placeholder="服装（人台服装图用）：款式、颜色、材质、配饰、鞋；不写面部" className="text-xs" />
            <div className="-mb-1 text-[10px] text-ink-500">身高体型</div>
            <Input value={asset.build ?? ''} onChange={(e) => upd((a) => (a.build = e.target.value))} placeholder="身高体型：如「偏瘦高挑，约 175cm」" className="h-7 text-xs" />
          </>
        )}
        {asset.kind === 'scene' && <div className="-mb-1 text-[10px] text-ink-500">空间布局 → 平面图 / 站位板</div>}
        {asset.kind === 'scene' && (
          <Textarea value={asset.layout ?? ''} onChange={(e) => upd((a) => (a.layout = e.target.value))} minRows={1} placeholder="空间布局：入口位置、主要陈设与相对方位、光源方向" className="text-xs" />
        )}
        {asset.kind === 'character' && <Input value={asset.voice} onChange={(e) => upd((a) => (a.voice = e.target.value))} placeholder="音色：如「低沉温润带颗粒感的中年男声」" className="h-7 text-xs" />}
      </div>
      {imageOn && (
        <div className="mt-2 flex flex-wrap items-center gap-1">
          <Input value={instr} onChange={(e) => setInstr(e.target.value)} placeholder="生图修改要求（可留空）" className="h-6 min-w-0 flex-1 text-[11px]" />
          {assetImageRoles(asset, project).map((r) => (
            <Button
              key={r}
              size="xs"
              variant="outline"
              icon={<Sparkles className="size-3" />}
              loading={!!busy[`img:${asset.id}:${r}`]}
              onClick={() => void actions.genAssetImage(asset.id, r, instr).catch((e) => toast(e.message, 'error'))}
              title={`AI 生成${ROLE_LABEL[r]}：${ROLE_HINT[r]}（替换之前生成的同类图片，上传的图片保留）`}
            >
              {asset.images.some((i) => i.role === r) ? '重画' : '生成'}
              {ROLE_LABEL[r]}
            </Button>
          ))}
        </div>
      )}
      <div className="mt-2 flex flex-wrap gap-1.5">
        {asset.images.map((img) => (
          <div key={img.id} className="group relative size-16 overflow-hidden rounded-md border border-ink-600">
            <img src={img.url} className={cx('size-full', img.role === 'outfit' || img.role === 'plan' ? 'object-contain bg-ink-900' : 'object-cover')} title={`${ROLE_LABEL[img.role]}：${ROLE_HINT[img.role]}${img.prompt ? `\n\n${img.prompt}` : ''}`} />
            {img.source === 'generated' && <span className="absolute top-0.5 left-0.5 rounded bg-black/70 px-1 text-[9px] text-accent-200">AI</span>}
            <select
              value={img.role}
              onChange={(e) => upd((a) => { const im = a.images.find((x) => x.id === img.id); if (im) im.role = e.target.value as AssetImageRole; })}
              className="absolute inset-x-0 bottom-0 bg-black/70 text-[10px] text-white outline-none"
            >
              {(Object.keys(ROLE_LABEL) as AssetImageRole[]).map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </select>
            <button className="absolute top-0.5 right-0.5 hidden rounded bg-black/70 p-0.5 group-hover:block" onClick={() => upd((a) => (a.images = a.images.filter((x) => x.id !== img.id)))}>
              <X className="size-3" />
            </button>
          </div>
        ))}
        <div className="flex flex-col gap-1">
          <select value={role} onChange={(e) => setRole(e.target.value as AssetImageRole)} className="h-6 rounded border border-ink-700 bg-ink-850 text-[10px]">
            {(Object.keys(ROLE_LABEL) as AssetImageRole[]).map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
          <Button size="xs" variant="outline" loading={uploading} icon={<ImagePlus className="size-3" />} onClick={() => fileRef.current?.click()}>
            上传
          </Button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          multiple
          onChange={async (e) => {
            const files = Array.from(e.target.files ?? []);
            if (!files.length) return;
            setUploading(true);
            try {
              const ups = await Promise.all(files.map((f) => api.upload(f)));
              upd((a) => a.images.push(...ups.map((u) => ({ id: uid('img'), url: u.url, uploadId: u.id, role }))));
            } catch (err) {
              toast((err as Error).message, 'error');
            } finally {
              setUploading(false);
              e.target.value = '';
            }
          }}
        />
      </div>
    </div>
  );
}

// ================= 数值 =================
export function VariablesPanel() {
  const { project, mutate } = useWorkspace();
  const upd = (id: string, fn: (v: Variable) => void) =>
    mutate((d) => {
      const v = d.variables.find((x) => x.id === id);
      if (v) fn(v);
    });
  const usage = (id: string) => project.nodes.flatMap((n) => n.choices).filter((c) => c.conditions.some((x) => x.varId === id) || c.effects.some((x) => x.varId === id)).length;
  return (
    <div className="space-y-3">
      <div className="rounded-lg bg-ink-850 p-2 text-[11px] leading-relaxed text-ink-400">
        两类变量：<b className="text-ink-200">数值</b>（如好感度、信任值，可增减，带上下限）与 <b className="text-ink-200">标记</b>（是/否，记录某事是否发生）。在选项上设置条件（锁定/隐藏）与数值变化，驱动分支与隐藏结局。
      </div>
      {project.variables.map((v) => (
        <div key={v.id} className="rounded-xl border border-ink-700 bg-ink-800/60 p-2.5">
          <div className="flex items-center gap-2">
            <Input value={v.name} onChange={(e) => upd(v.id, (x) => (x.name = e.target.value))} className="h-7 flex-1 font-medium" />
            <Badge tone={v.type === 'flag' ? 'accent' : 'amber'}>{v.type === 'flag' ? '标记' : '数值'}</Badge>
            <span className="text-[10px] text-ink-400">{usage(v.id)} 处引用</span>
            <IconBtn
              title="删除"
              onClick={() => {
                if (usage(v.id) && !confirm('该变量仍被选项引用，删除后这些条件会失效，继续？')) return;
                mutate((d) => {
                  d.variables = d.variables.filter((x) => x.id !== v.id);
                  d.nodes.forEach((n) => n.choices.forEach((c) => { c.conditions = c.conditions.filter((x) => x.varId !== v.id); c.effects = c.effects.filter((x) => x.varId !== v.id); }));
                });
              }}
            >
              <Trash2 className="size-3.5" />
            </IconBtn>
          </div>
          {v.type === 'number' ? (
            <div className="mt-2 grid grid-cols-3 gap-1.5">
              <Field label="初始">
                <Input type="number" value={v.initial} onChange={(e) => upd(v.id, (x) => (x.initial = Number(e.target.value)))} className="h-7" />
              </Field>
              <Field label="最小">
                <Input type="number" value={v.min ?? ''} onChange={(e) => upd(v.id, (x) => (x.min = e.target.value === '' ? undefined : Number(e.target.value)))} className="h-7" />
              </Field>
              <Field label="最大">
                <Input type="number" value={v.max ?? ''} onChange={(e) => upd(v.id, (x) => (x.max = e.target.value === '' ? undefined : Number(e.target.value)))} className="h-7" />
              </Field>
            </div>
          ) : (
            <div className="mt-2">
              <Toggle checked={!!v.initial} onChange={(b) => upd(v.id, (x) => (x.initial = b ? 1 : 0))} label="初始为「是」" />
            </div>
          )}
          <Input value={v.description} onChange={(e) => upd(v.id, (x) => (x.description = e.target.value))} placeholder="用途说明" className="mt-1.5 h-7 text-xs" />
        </div>
      ))}
      <div className="flex gap-1.5">
        <Button size="sm" variant="outline" icon={<Plus className="size-3.5" />} onClick={() => mutate((d) => d.variables.push({ id: uid('var'), name: '好感度', type: 'number', initial: 0, min: 0, max: 10, description: '' }))}>
          数值变量
        </Button>
        <Button size="sm" variant="outline" icon={<Plus className="size-3.5" />} onClick={() => mutate((d) => d.variables.push({ id: uid('var'), name: '新标记', type: 'flag', initial: 0, min: 0, max: 1, description: '' }))}>
          标记变量
        </Button>
      </div>
    </div>
  );
}

// ================= 校验 =================
export function ValidationPanel({ issues }: { issues: ValidationIssue[] }) {
  const { setSelectedNodeId } = useWorkspace();
  const order = { error: 0, warn: 1, info: 2 };
  if (!issues.length) return <Empty title="没有发现问题" desc="剧情树结构完整，所有片段都已就绪" />;
  return (
    <ul className="space-y-1">
      {[...issues]
        .sort((a, b) => order[a.level] - order[b.level])
        .map((i, k) => (
          <li key={k}>
            <button onClick={() => i.nodeId && setSelectedNodeId(i.nodeId)} className="flex w-full gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-ink-750">
              {i.level === 'error' ? <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-rose-400" /> : i.level === 'warn' ? <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-amber-400" /> : <Info className="mt-0.5 size-3.5 shrink-0 text-sky-400" />}
              <span className="text-ink-200">{i.message}</span>
            </button>
          </li>
        ))}
    </ul>
  );
}
