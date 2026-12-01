import { AlertTriangle, Clapperboard, Clock, Film, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Generation } from '../../../shared/types';
import { classifyFailure } from '../../../shared/errors';
import { STATUS_LABEL, isActive } from '../lib/segment';
import { cx } from './ui';

/** 播放一个生成结果：真实视频 / 模拟视频（无 Key 时） / 状态占位 */
export function TakePlayer({
  gen,
  className,
  autoPlay,
  onEnded,
  fallbackText,
  ratio = '16:9',
  controls = true,
  onRefresh,
}: {
  gen?: Generation | null;
  className?: string;
  autoPlay?: boolean;
  onEnded?: () => void;
  fallbackText?: string;
  ratio?: string;
  controls?: boolean;
  onRefresh?: () => void;
}) {
  const [w, h] = ratio.split(':').map(Number);
  const aspect = w && h ? `${w} / ${h}` : '16 / 9';
  return (
    <div className={cx('relative overflow-hidden rounded-lg bg-black', className)} style={{ aspectRatio: aspect }}>
      {gen?.status === 'succeeded' && gen.videoUrl ? (
        <video
          key={gen.id}
          src={gen.videoUrl}
          poster={gen.lastFrameUrl ?? undefined}
          controls={controls}
          autoPlay={autoPlay}
          playsInline
          onEnded={onEnded}
          className="size-full object-contain"
        />
      ) : gen?.status === 'succeeded' && gen.mock ? (
        <MockVideo text={gen.prompt || fallbackText || ''} duration={gen.durationSec ?? gen.params.duration} autoPlay={autoPlay} onEnded={onEnded} />
      ) : gen?.status === 'succeeded' ? (
        <Placeholder icon={<RefreshCw className="size-5" />} title="视频转存中" desc={gen.error ?? '正在下载到本地'} action={onRefresh} />
      ) : isActive(gen) ? (
        <div className="flex size-full flex-col items-center justify-center gap-2 text-ink-300">
          <div className="shimmer absolute inset-0" />
          <Clock className="size-5 animate-pulse text-accent-400" />
          <div className="text-xs">{STATUS_LABEL[gen!.status]}…</div>
          <div className="text-[10px] text-ink-400">{gen!.model} · {gen!.params.duration}s</div>
        </div>
      ) : gen && (gen.status === 'failed' || gen.status === 'expired' || gen.status === 'cancelled') ? (
        <Placeholder icon={<AlertTriangle className="size-5 text-rose-400" />} title={gen.error ? `${STATUS_LABEL[gen.status]}：${classifyFailure(gen.error).title}` : STATUS_LABEL[gen.status]} desc={gen.error ?? ''} />
      ) : (
        <Placeholder icon={<Film className="size-5" />} title="尚未生成" desc={fallbackText} />
      )}
    </div>
  );
}

function Placeholder({ icon, title, desc, action }: { icon: React.ReactNode; title: string; desc?: string; action?: () => void }) {
  return (
    <div className="flex size-full flex-col items-center justify-center gap-1.5 bg-gradient-to-br from-ink-800 to-ink-900 p-4 text-center text-ink-300">
      {icon}
      <div className="text-xs font-medium">{title}</div>
      {desc && <div className="line-clamp-3 max-w-[90%] text-[10px] leading-snug text-ink-400">{desc}</div>}
      {action && (
        <button onClick={action} className="mt-1 text-[11px] text-accent-300 hover:underline">
          重试
        </button>
      )}
    </div>
  );
}

/** 模拟视频：按镜头逐段展示提示词，用于无 API Key 时走通全流程与试玩 */
export function MockVideo({ text, duration, autoPlay, onEnded }: { text: string; duration: number; autoPlay?: boolean; onEnded?: () => void }) {
  const shots = text.split(/\n+/).filter((l) => /^镜头\s*\d+/.test(l.trim()));
  const lines = shots.length ? shots : [text.split(/\n\n/)[0] || text];
  const total = Math.max(2, duration || 6) * 1000;
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(!!autoPlay);
  const ended = useRef(false);
  useEffect(() => {
    setT(0);
    ended.current = false;
    setPlaying(!!autoPlay);
  }, [text, autoPlay]);
  useEffect(() => {
    if (!playing) return;
    const start = Date.now() - t;
    const id = setInterval(() => {
      const nt = Date.now() - start;
      if (nt >= total) {
        setT(total);
        setPlaying(false);
        clearInterval(id);
        if (!ended.current) {
          ended.current = true;
          onEnded?.();
        }
      } else setT(nt);
    }, 100);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, total]);
  const idx = Math.min(lines.length - 1, Math.floor((t / total) * lines.length));
  const hue = (text.length * 37) % 360;
  return (
    <button
      type="button"
      onClick={() => {
        if (t >= total) {
          setT(0);
          ended.current = false;
        }
        setPlaying((p) => !p);
      }}
      className="group relative flex size-full flex-col justify-end overflow-hidden text-left"
      style={{ background: `radial-gradient(120% 90% at 20% 10%, hsl(${hue} 45% 22%), hsl(${(hue + 60) % 360} 35% 8%) 70%)` }}
    >
      <div className="kenburns absolute inset-0 opacity-40" style={{ background: `radial-gradient(60% 50% at 70% 60%, hsl(${(hue + 180) % 360} 60% 40% / .5), transparent)` }} />
      <div className="absolute top-2 left-2 flex items-center gap-1 rounded bg-black/50 px-1.5 py-0.5 text-[10px] text-amber-200">
        <Clapperboard className="size-3" /> 模拟视频
      </div>
      {!playing && t === 0 && (
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="rounded-full bg-black/50 px-3 py-1.5 text-xs text-white/90 group-hover:bg-black/70">▶ 播放分镜预演</div>
        </div>
      )}
      <div key={idx} className="fadein relative z-10 m-3 line-clamp-4 rounded-md bg-black/55 p-2.5 text-[11px] leading-relaxed text-white/90">
        {lines[idx]}
      </div>
      <div className="relative z-10 h-1 w-full bg-white/10">
        <div className="h-full bg-accent-400 transition-[width] duration-100" style={{ width: `${(t / total) * 100}%` }} />
      </div>
    </button>
  );
}
