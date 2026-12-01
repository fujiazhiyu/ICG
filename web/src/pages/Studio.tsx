import { Play, Plus, RefreshCw, Trash2, Wand2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Generation, Material, RatioParam, VideoModelKey, VideoScript } from '../../../shared/types';
import { TASK_LABEL, deriveTaskType, lintPrompt, renderPrompt, tokenizeMaterials } from '../../../shared/compiler';
import { MODEL_LIST, clampDuration, getModel, normalizeResolution } from '../../../shared/models';
import { resolveInputs } from '../../../shared/inputs';
import { api, runStream } from '../lib/api';
import { useMeta } from '../lib/meta';
import { STATUS_LABEL, isActive } from '../lib/segment';
import { MaterialsEditor } from '../components/MaterialsEditor';
import { STYLE_PRESETS } from '../components/ProjectPanels';
import { ScriptEditor } from '../components/ScriptEditor';
import { TakePlayer } from '../components/TakePlayer';
import { Badge, Button, Field, IconBtn, Input, Select, Textarea, Toggle, useToast } from '../components/ui';

interface Draft {
  text: string;
  visualStyle: string;
  characters: { name: string; features: string; voice: string }[];
  materials: Material[];
  model: VideoModelKey;
  duration: number;
  ratio: RatioParam;
  resolution: string;
  generateAudio: boolean;
  watermark: boolean;
  enhancePrompt: boolean;
  script: VideoScript | null;
}

const EXAMPLES = [
  '一个女孩在雨中奔跑，然后躲进咖啡店，最后对着镜头笑了，非常开心，画面很有电影感',
  '古风，红衣女侠在悬崖边喝酒，黑衣刺客从竹林中出现，两人拔剑对峙',
  '赛博朋克街头，男主骑摩托穿过霓虹，镜头推拉摇移各种运镜都要有，0-3s 特写，3-6s 全景',
  '宿舍里女孩推门进来，舍友问她考得怎么样，她先难过后大笑说骗你们的',
];

const KEY = 'studio-draft-v1';
const initial: Draft = {
  text: '',
  visualStyle: '电影写实风格，自然光影',
  characters: [],
  materials: [],
  model: 'seedance-2.0-fast',
  duration: 10,
  ratio: '16:9',
  resolution: '720p',
  generateAudio: true,
  watermark: false,
  enhancePrompt: false,
  script: null,
};

export default function Studio() {
  const { meta } = useMeta();
  const toast = useToast();
  const [d, setD] = useState<Draft>(() => {
    try {
      return { ...initial, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
    } catch {
      return initial;
    }
  });
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [gens, setGens] = useState<Generation[]>([]);
  const [submitting, setSubmitting] = useState(false);
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(d));
    } catch {
      /* ignore */
    }
  }, [d]);
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));

  const spec = getModel(d.model);
  const tokens = useMemo(() => tokenizeMaterials(d.materials), [d.materials]);
  const taskType = deriveTaskType(d.materials);
  const params = { model: d.model, duration: clampDuration(d.model, d.duration), ratio: d.ratio, resolution: normalizeResolution(d.model, d.resolution), generateAudio: d.generateAudio, watermark: spec.watermark && d.watermark, enhancePrompt: spec.enhancePrompt ? d.enhancePrompt : undefined };
  const prompt = d.script ? renderPrompt(d.script, { materials: tokens }) : '';
  const charCount = Math.max(d.characters.length, d.materials.filter((m) => ['face', 'full', 'character'].includes(m.purpose)).length);
  const lint = d.script ? lintPrompt(prompt, { model: d.model, materials: tokens, taskType, characterCount: charCount, visualStyle: d.visualStyle, durationSec: params.duration, resolution: params.resolution }) : [];

  const refresh = useCallback(() => api.generations({ studio: true }).then(setGens).catch(() => undefined), []);
  const anyActive = gens.some(isActive);
  useEffect(() => {
    void refresh();
    const t = setInterval(refresh, anyActive ? 2500 : 15000);
    return () => clearInterval(t);
  }, [refresh, anyActive]);

  const rewrite = async (opts: { instruction?: string; answers?: { question: string; answer: string }[] }) => {
    if (!d.text.trim() && !d.materials.length) {
      toast('请先输入朴素提示词或添加素材', 'error');
      return;
    }
    setBusy(true);
    setProgress('');
    try {
      const r = await runStream<{ script: VideoScript; llm: string }>(
        '/api/harness/studio',
        { text: d.text, materials: d.materials, model: d.model, durationSec: params.duration, visualStyle: d.visualStyle, characters: d.characters.filter((c) => c.name.trim()), previous: opts.instruction || opts.answers ? d.script : null, ...opts },
        (e) => {
          if (e.type === 'status') setProgress(e.message ?? '');
          if (e.type === 'progress') setProgress(e.phase === 'thinking' ? `思考中 ${e.chars} 字…` : e.phase === 'repairing' ? '结构校验未通过，自动修复中…' : `输出中 ${e.chars} 字…`);
        },
      );
      set({ script: r.script });
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
      setProgress('');
    }
  };

  const generate = async () => {
    const { inputs, missing } = resolveInputs(null, tokens, taskType, null);
    if (missing.length) return toast(`素材缺失：${missing.join('、')}`, 'error');
    const errs = lint.filter((l) => l.level === 'error');
    if (errs.length) return toast(errs[0].message, 'error');
    setSubmitting(true);
    try {
      const g = await api.createGeneration({ prompt, taskType, params, inputs });
      if (g.status === 'failed') toast(g.error ?? '提交失败', 'error');
      setGens((x) => [g, ...x]);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex h-full min-h-0">
      {/* 输入 */}
      <aside className="flex w-[400px] shrink-0 flex-col border-r border-ink-700 bg-ink-850/60">
        <div className="border-b border-ink-700 px-4 py-3">
          <div className="text-sm font-semibold">提示词工坊</div>
          <div className="mt-0.5 text-[11px] text-ink-400">把朴素的视频提示词改写为符合官方规范的标准化视频创作脚本（Seedance 2.0 规范为基础，MAGI-2 / 万相按各自参数与写法适配）</div>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          <Field label="朴素提示词" right={<button className="text-[11px] text-ink-400 hover:text-ink-200" onClick={() => set({ text: '', script: null })}>清空</button>}>
            <Textarea value={d.text} onChange={(e) => set({ text: e.target.value })} minRows={5} placeholder="随便写，比如：一个女孩在雨中奔跑，然后躲进咖啡店，最后对着镜头笑了，非常开心" />
            <div className="mt-1.5 space-y-1">
              {EXAMPLES.map((x) => (
                <button key={x} onClick={() => set({ text: x })} className="block w-full truncate rounded px-1.5 py-0.5 text-left text-[11px] text-ink-400 hover:bg-ink-750 hover:text-ink-200">
                  例：{x}
                </button>
              ))}
            </div>
          </Field>
          <Field label="视觉风格锚定">
            <Input value={d.visualStyle} onChange={(e) => set({ visualStyle: e.target.value })} />
            <div className="mt-1.5 flex flex-wrap gap-1">
              {STYLE_PRESETS.map((s) => (
                <button key={s} onClick={() => set({ visualStyle: s })} className="rounded border border-ink-700 px-1.5 py-0.5 text-[10px] text-ink-400 hover:text-ink-200">
                  {s}
                </button>
              ))}
            </div>
          </Field>
          <Field label="角色设定（可选，用于主体定义与音色）">
            <div className="space-y-1.5">
              {d.characters.map((c, i) => (
                <div key={i} className="grid grid-cols-[80px_1fr_24px] gap-1.5">
                  <Input value={c.name} onChange={(e) => set({ characters: d.characters.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} placeholder="名字" className="h-7 text-xs" />
                  <Input value={c.features} onChange={(e) => set({ characters: d.characters.map((x, j) => (j === i ? { ...x, features: e.target.value } : x)) })} placeholder="2–3 个稳定外观特征" className="h-7 text-xs" />
                  <IconBtn title="删除" onClick={() => set({ characters: d.characters.filter((_, j) => j !== i) })}>
                    <X className="size-3.5" />
                  </IconBtn>
                  <Input value={c.voice} onChange={(e) => set({ characters: d.characters.map((x, j) => (j === i ? { ...x, voice: e.target.value } : x)) })} placeholder="音色（可选）" className="col-span-2 col-start-2 h-7 text-xs" />
                </div>
              ))}
              <Button size="xs" variant="ghost" icon={<Plus className="size-3" />} onClick={() => set({ characters: [...d.characters, { name: '', features: '', voice: '' }] })}>
                角色
              </Button>
            </div>
          </Field>
          <Field label={`多模态素材 · ${TASK_LABEL[taskType]}`}>
            <MaterialsEditor materials={d.materials} onChange={(m) => set({ materials: m })} spec={spec} />
          </Field>
          <div className="grid grid-cols-2 gap-2 rounded-xl border border-ink-700 bg-ink-850 p-3">
            <Field label="视频模型" className="col-span-2">
              <Select value={d.model} onChange={(e) => set({ model: e.target.value as VideoModelKey })}>
                {MODEL_LIST.map((m) => (
                  <option key={m.key} value={m.key}>
                    {m.label} — {m.tagline}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={`时长 ${spec.durationRange.join('–')}s${spec.smartDuration ? '（-1 智能）' : ''}`}>
              <Input type="number" value={d.duration} onChange={(e) => set({ duration: Number(e.target.value) })} />
            </Field>
            <Field label="分辨率">
              <Select value={params.resolution} onChange={(e) => set({ resolution: e.target.value })}>
                {spec.resolutions.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </Select>
            </Field>
            <Field label="画幅">
              <Select value={d.ratio} onChange={(e) => set({ ratio: e.target.value as RatioParam })}>
                {spec.ratios.map((r) => (
                  <option key={r}>{r}</option>
                ))}
                {spec.adaptiveRatio && <option value="adaptive">自适应</option>}
              </Select>
            </Field>
            <div className="flex flex-col justify-end gap-1.5 pb-1">
              <Toggle checked={d.generateAudio} onChange={(v) => set({ generateAudio: v })} label="有声视频" />
              {spec.watermark && <Toggle checked={d.watermark} onChange={(v) => set({ watermark: v })} label="AI 水印" />}
              {spec.enhancePrompt && <Toggle checked={d.enhancePrompt} onChange={(v) => set({ enhancePrompt: v })} label="提示词增强" />}
            </div>
          </div>
        </div>
      </aside>

      {/* 脚本 */}
      <main className="min-w-0 flex-1 overflow-y-auto p-5">
        <div className="mx-auto max-w-3xl">
          <ScriptEditor
            script={d.script}
            onChange={(s) => set({ script: s })}
            prompt={prompt}
            lint={lint}
            onRewrite={rewrite}
            busy={busy}
            busyLabel={progress}
            llm={meta?.llm ?? { available: false, label: '' }}
            softLimit={spec.promptSoftLimit}
            materials={tokens}
            taskType={taskType}
            emptyHint="在左侧输入朴素提示词（可附带素材），点击「改写为标准化脚本」"
            model={d.model}
          />
        </div>
      </main>

      {/* 生成 */}
      <aside className="flex w-[360px] shrink-0 flex-col border-l border-ink-700 bg-ink-850/60">
        <div className="space-y-2 border-b border-ink-700 p-4">
          <Button variant="primary" className="w-full" icon={<Play className="size-4" />} disabled={!d.script} loading={submitting} onClick={generate}>
            生成视频 · {spec.label}
          </Button>
          <div className="text-center text-[11px] text-ink-400">
            {TASK_LABEL[taskType]} · {params.duration === -1 ? '智能时长' : `${params.duration}s`} · {params.resolution}
            {meta?.settings.mockVideo && <span className="text-amber-300"> · 模拟模式</span>}
          </div>
        </div>
        <div className="flex items-center justify-between px-4 pt-3 text-xs font-semibold">
          生成记录
          <IconBtn title="刷新" onClick={refresh}>
            <RefreshCw className="size-3.5" />
          </IconBtn>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 pt-2">
          {gens.map((g) => (
            <div key={g.id} className="rounded-lg border border-ink-700 bg-ink-800/60 p-2">
              <TakePlayer gen={g} ratio={g.params.ratio === 'adaptive' ? '16:9' : g.params.ratio} onRefresh={() => void api.refreshGeneration(g.id).then(refresh)} />
              <div className="mt-1.5 flex items-center gap-1.5">
                <Badge tone={g.status === 'succeeded' ? 'green' : g.status === 'failed' ? 'red' : 'accent'}>{STATUS_LABEL[g.status]}</Badge>
                <span className="truncate text-[10px] text-ink-400">
                  {g.model} · {g.params.duration}s{g.mock ? ' · 模拟' : ''}
                </span>
                <IconBtn title="载入此提示词" className="ml-auto" onClick={() => d.script && set({ script: { ...d.script, promptOverride: g.prompt } })}>
                  <Wand2 className="size-3.5" />
                </IconBtn>
                <IconBtn title="删除记录" onClick={() => void api.deleteGeneration(g.id).then(refresh)}>
                  <Trash2 className="size-3.5" />
                </IconBtn>
              </div>
              {g.error && g.status === 'failed' && <div className="mt-1 text-[10px] text-rose-300">{g.error}</div>}
            </div>
          ))}
          {!gens.length && <div className="pt-10 text-center text-xs text-ink-400">还没有生成记录</div>}
        </div>
      </aside>
    </div>
  );
}
