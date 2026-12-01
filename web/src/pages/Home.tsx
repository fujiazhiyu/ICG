import { ArrowRight, Bot, Clapperboard, FileUp, FolderOpen, GitBranch, Library, Play, Plus, Sparkles, Trash2, Video, Wand2, Image as ImageIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { ProjectSummary, Scale, VideoModelKey } from '../../../shared/types';
import { MODEL_LIST, normalizeResolution } from '../../../shared/models';
import { api } from '../lib/api';
import { useMeta } from '../lib/meta';
import { STYLE_PRESETS } from '../components/ProjectPanels';
import { Badge, Button, Empty, cx, useToast } from '../components/ui';

const SCALES: { value: Scale; label: string; desc: string }[] = [
  { value: 'mini', label: '精简', desc: '5–7 节点 · 2 结局' },
  { value: 'standard', label: '标准', desc: '9–13 节点 · 3 结局' },
  { value: 'epic', label: '史诗', desc: '15–20 节点 · 4–5 结局' },
];

const PIPELINE = [
  { icon: <Sparkles className="size-4" />, title: '策划', desc: '一句话 → 基调、风格、梗概' },
  { icon: <GitBranch className="size-4" />, title: '剧本 · 检查点 1', desc: '分支 · 条件 · 结局 · 剧情概览' },
  { icon: <Clapperboard className="size-4" />, title: '分镜', desc: '片段 = 一次生成 · 一镜一运镜' },
  { icon: <Library className="size-4" />, title: '元素素材', desc: '按剧本设计角色/场景/道具 · 参考图' },
  { icon: <ImageIcon className="size-4" />, title: '站位板 · 检查点 2', desc: '分层参考图 + 白模站位分镜板 · 抉择瞬间必出图' },
  { icon: <Video className="size-4" />, title: '脚本 → 视频', desc: '依赖排队 · 失败自动诊断修复' },
];

const IDEAS = ['暴雨夜的便利店来了一个浑身湿透的陌生人', '穿越回 1998 年的高考考场，我只有一次改写答案的机会', '仙门大比前夜，师姐把一枚碎掉的玉佩交到我手里', '赛博城市里，我的 AI 女友开始拒绝执行指令'];

export default function Home() {
  const nav = useNavigate();
  const toast = useToast();
  const { meta } = useMeta();
  const [idea, setIdea] = useState('');
  const [scale, setScale] = useState<Scale>('mini');
  const [autoApprove, setAutoApprove] = useState(false);
  const [style, setStyle] = useState(STYLE_PRESETS[0]);
  const [ratio, setRatio] = useState<'16:9' | '9:16'>('16:9');
  const [model, setModel] = useState<VideoModelKey>('seedance-2.0-fast');
  const [list, setList] = useState<ProjectSummary[] | null>(null);
  const [creating, setCreating] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = () => api.projects().then(setList).catch(() => setList([]));
  useEffect(() => {
    void load();
  }, []);

  const start = async (autorun: boolean) => {
    setCreating(true);
    try {
      const p = await api.createProject({
        title: idea.trim() ? idea.trim().slice(0, 14) : '未命名互动影游',
        plan: { idea: idea.trim(), logline: '', genre: '', theme: '', world: '', tone: '', visualStyle: style, scale },
        settings: { ratio, defaultModel: model, resolution: normalizeResolution(model, '720p'), defaultDuration: 10, generateAudio: true, watermark: false },
      });
      nav(`/project/${p.id}${autorun ? `?autorun=1${autoApprove ? '&auto=1' : ''}` : ''}`);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-6xl px-6 pt-12 pb-20">
        {/* Hero */}
        <div className="text-center">
          <Badge tone="accent" className="mb-4">
            <Bot className="size-3" /> 互动影游创作 Harness · Seedance 2.0 / MAGI-2 / 万相
          </Badge>
          <h1 className="bg-gradient-to-br from-white via-ink-100 to-accent-300 bg-clip-text text-4xl font-bold tracking-tight text-transparent">一句话，拍一部可以玩的电影</h1>
          <p className="mt-3 text-sm text-ink-300">创作 Agent 在后台完成 策划 → 剧本 → 分镜 → 元素素材 → 关键帧 → 视频脚本 → 视频，两个检查点由你把关，每一步都可以人工接管</p>
        </div>

        <div className="mx-auto mt-8 max-w-3xl rounded-2xl border border-ink-600 bg-ink-800/80 p-4 shadow-[0_30px_80px_-30px_rgba(124,92,255,0.45)]">
          <textarea
            value={idea}
            onChange={(e) => setIdea(e.target.value)}
            rows={3}
            placeholder="写下你的创意，例如：暴雨夜的便利店来了一个浑身湿透的陌生人，他留下一把铜钥匙……"
            className="w-full resize-none bg-transparent text-[15px] leading-relaxed outline-none placeholder:text-ink-400"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && idea.trim()) void start(true);
            }}
          />
          <div className="mt-1 flex flex-wrap gap-1.5">
            {IDEAS.map((x) => (
              <button key={x} onClick={() => setIdea(x)} className="rounded-full border border-ink-600 px-2.5 py-0.5 text-[11px] text-ink-300 hover:border-ink-400 hover:text-ink-100">
                {x}
              </button>
            ))}
          </div>
          <div className="mt-4 grid grid-cols-1 gap-3 border-t border-ink-700 pt-3 md:grid-cols-[auto_1fr]">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex rounded-lg bg-ink-850 p-0.5">
                {SCALES.map((s) => (
                  <button key={s.value} title={s.desc} onClick={() => setScale(s.value)} className={cx('rounded-md px-2.5 py-1 text-xs', scale === s.value ? 'bg-ink-700 text-ink-100' : 'text-ink-400')}>
                    {s.label}
                  </button>
                ))}
              </div>
              <div className="flex rounded-lg bg-ink-850 p-0.5">
                {(['16:9', '9:16'] as const).map((r) => (
                  <button key={r} onClick={() => setRatio(r)} className={cx('rounded-md px-2.5 py-1 text-xs', ratio === r ? 'bg-ink-700 text-ink-100' : 'text-ink-400')}>
                    {r === '16:9' ? '横屏 16:9' : '竖屏 9:16'}
                  </button>
                ))}
              </div>
              <select value={model} onChange={(e) => setModel(e.target.value as VideoModelKey)} className="h-7 rounded-lg border border-ink-700 bg-ink-850 px-2 text-xs">
                {MODEL_LIST.map((m) => (
                  <option key={m.key} value={m.key}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center justify-end gap-2">
              <label className="mr-auto flex cursor-pointer items-center gap-1.5 text-[11px] text-ink-400" title="关闭时：剧情概览与关键帧画册两个检查点会暂停等你确认；开启后全程自动，直到生成完所有视频">
                <input type="checkbox" checked={autoApprove} onChange={(e) => setAutoApprove(e.target.checked)} className="accent-accent-500" />
                检查点自动通过（全自动生成到视频）
              </label>
              <Button variant="ghost" onClick={() => void start(false)} loading={creating}>
                手动创作
              </Button>
              <Button variant="primary" size="lg" icon={<Sparkles className="size-4" />} disabled={!idea.trim()} loading={creating} onClick={() => void start(true)}>
                开始创作
              </Button>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-ink-400">视觉风格</span>
            {STYLE_PRESETS.map((s) => (
              <button key={s} onClick={() => setStyle(s)} className={cx('rounded-md border px-2 py-0.5 text-[11px]', style === s ? 'border-accent-400 bg-accent-500/10 text-accent-200' : 'border-ink-700 text-ink-400 hover:text-ink-200')}>
                {s}
              </button>
            ))}
          </div>
          {meta && !meta.llm.available && (
            <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-200">
              尚未配置 LLM：自动创作需要一个 LLM 渠道（火山方舟、DeepSeek、Kimi、Anthropic、Amazon Bedrock 或格子 API）。你仍然可以 <Link to="/settings" className="underline">去设置</Link>、体验示例项目，或在提示词工坊中使用规则引擎。
            </div>
          )}
        </div>

        {/* 管线 */}
        <div className="mt-10 grid grid-cols-2 gap-2 md:grid-cols-6">
          {PIPELINE.map((p, i) => (
            <div key={i} className="relative rounded-xl border border-ink-700 bg-ink-800/50 p-3">
              <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-ink-100">
                <span className="flex size-6 items-center justify-center rounded-md bg-accent-500/15 text-accent-300">{p.icon}</span>
                {p.title}
              </div>
              <div className="text-[11px] leading-snug text-ink-400">{p.desc}</div>
              {i < PIPELINE.length - 1 && <ArrowRight className="absolute top-1/2 -right-2.5 z-10 hidden size-4 -translate-y-1/2 text-ink-500 md:block" />}
            </div>
          ))}
        </div>

        {/* 项目 */}
        <div className="mt-12 flex items-center justify-between">
          <h2 className="text-lg font-semibold">我的作品</h2>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              icon={<Clapperboard className="size-3.5" />}
              onClick={async () => {
                const p = await api.demoProject();
                nav(`/project/${p.id}`);
              }}
            >
              载入示例《雨夜便利店》
            </Button>
            <Button size="sm" variant="outline" icon={<FileUp className="size-3.5" />} onClick={() => fileRef.current?.click()}>
              导入 JSON
            </Button>
            <Link to="/studio">
              <Button size="sm" variant="secondary" icon={<Wand2 className="size-3.5" />}>
                提示词工坊
              </Button>
            </Link>
            <input
              ref={fileRef}
              type="file"
              accept="application/json"
              hidden
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                try {
                  const p = await api.importProject(JSON.parse(await f.text()));
                  nav(`/project/${p.id}`);
                } catch (err) {
                  toast((err as Error).message, 'error');
                }
              }}
            />
          </div>
        </div>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {list?.map((p) => (
            <div key={p.id} className="group relative rounded-xl border border-ink-700 bg-ink-800/60 p-4 transition-colors hover:border-ink-500">
              <Link to={`/project/${p.id}`} className="absolute inset-0" aria-label={p.title} />
              <div className="flex items-start gap-3">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-accent-500/40 to-ink-700 text-accent-100">
                  <FolderOpen className="size-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{p.title}</div>
                  <div className="mt-0.5 line-clamp-2 text-xs text-ink-400">{p.logline || '（暂无梗概）'}</div>
                </div>
              </div>
              <div className="mt-3 flex items-center gap-2 text-[11px] text-ink-400">
                <span>{p.nodeCount} 个节点</span>
                <span>·</span>
                <span>{new Date(p.updatedAt).toLocaleString('zh-CN', { hour12: false })}</span>
                <div className="relative z-10 ml-auto flex opacity-0 transition-opacity group-hover:opacity-100">
                  <Link to={`/play/${p.id}`} className="rounded p-1 hover:bg-ink-700" title="试玩">
                    <Play className="size-3.5" />
                  </Link>
                  <button
                    className="rounded p-1 hover:bg-ink-700"
                    title="删除"
                    onClick={async () => {
                      if (!confirm(`删除「${p.title}」？`)) return;
                      await api.deleteProject(p.id);
                      void load();
                    }}
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
          <button onClick={() => void start(false)} className="flex min-h-[110px] flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-ink-600 text-xs text-ink-400 hover:border-ink-400 hover:text-ink-200">
            <Plus className="size-5" />
            新建空白项目
          </button>
        </div>
        {list && !list.length && <Empty title="还没有作品" desc="输入一句话创意开始，或载入示例项目体验完整流程" />}
      </div>
    </div>
  );
}
