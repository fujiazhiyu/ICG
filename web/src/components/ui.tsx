import clsx from 'clsx';
import { Loader2, X } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';

export const cx = clsx;

type BtnVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline';
export function Button({
  variant = 'secondary',
  size = 'md',
  loading,
  icon,
  className,
  children,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: 'xs' | 'sm' | 'md' | 'lg'; loading?: boolean; icon?: ReactNode }) {
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium whitespace-nowrap transition-colors select-none disabled:opacity-45 disabled:cursor-not-allowed',
        size === 'xs' && 'h-6 px-2 text-[11px]',
        size === 'sm' && 'h-7 px-2.5 text-xs',
        size === 'md' && 'h-8.5 px-3.5 text-[13px]',
        size === 'lg' && 'h-11 px-6 text-sm',
        variant === 'primary' && 'bg-accent-500 text-white hover:bg-accent-600 shadow-[0_0_0_1px_rgba(255,255,255,0.06)_inset,0_6px_20px_-8px_rgba(124,92,255,0.8)]',
        variant === 'secondary' && 'bg-ink-700 text-ink-100 hover:bg-ink-600',
        variant === 'outline' && 'border border-ink-600 text-ink-200 hover:border-ink-500 hover:bg-ink-750',
        variant === 'ghost' && 'text-ink-300 hover:text-ink-100 hover:bg-ink-750',
        variant === 'danger' && 'bg-rose-500/15 text-rose-300 hover:bg-rose-500/25',
        className,
      )}
    >
      {loading ? <Loader2 className="size-3.5 animate-spin" /> : icon}
      {children}
    </button>
  );
}

export function IconBtn({ className, title, children, active, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean }) {
  return (
    <button
      {...rest}
      title={title}
      aria-label={title}
      className={cx(
        'inline-flex size-7 items-center justify-center rounded-md text-ink-300 transition-colors hover:bg-ink-700 hover:text-ink-100 disabled:opacity-40',
        active && 'bg-ink-700 text-ink-100',
        className,
      )}
    >
      {children}
    </button>
  );
}

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...rest}
      className={cx(
        'h-8 w-full rounded-lg border border-ink-700 bg-ink-850 px-2.5 text-[13px] text-ink-100 outline-none placeholder:text-ink-400 focus:border-accent-500/70 focus:ring-2 focus:ring-accent-500/20',
        className,
      )}
    />
  );
}

export function Textarea({ className, autoGrow = true, minRows = 2, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & { autoGrow?: boolean; minRows?: number }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    if (!autoGrow || !ref.current) return;
    const el = ref.current;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight + 2, 520)}px`;
  }, [rest.value, autoGrow]);
  return (
    <textarea
      ref={ref}
      rows={minRows}
      {...rest}
      className={cx(
        'w-full resize-y rounded-lg border border-ink-700 bg-ink-850 px-2.5 py-2 text-[13px] leading-relaxed text-ink-100 outline-none placeholder:text-ink-400 focus:border-accent-500/70 focus:ring-2 focus:ring-accent-500/20',
        className,
      )}
    />
  );
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...rest}
      className={cx(
        'h-8 w-full rounded-lg border border-ink-700 bg-ink-850 px-2 text-[13px] text-ink-100 outline-none focus:border-accent-500/70',
        className,
      )}
    >
      {children}
    </select>
  );
}

export function Field({ label, hint, children, className, right }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string; right?: ReactNode }) {
  return (
    <label className={cx('block', className)}>
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium tracking-wide text-ink-300">{label}</span>
        {right}
      </div>
      {children}
      {hint && <div className="mt-1 text-[11px] leading-snug text-ink-400">{hint}</div>}
    </label>
  );
}

type Tone = 'neutral' | 'accent' | 'green' | 'amber' | 'red' | 'blue' | 'pink';
export function Badge({ tone = 'neutral', children, className, title }: { tone?: Tone; children: ReactNode; className?: string; title?: string }) {
  return (
    <span
      title={title}
      className={cx(
        'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] leading-none font-medium whitespace-nowrap',
        tone === 'neutral' && 'bg-ink-700 text-ink-200',
        tone === 'accent' && 'bg-accent-500/18 text-accent-300',
        tone === 'green' && 'bg-emerald-500/15 text-emerald-300',
        tone === 'amber' && 'bg-amber-500/15 text-amber-300',
        tone === 'red' && 'bg-rose-500/15 text-rose-300',
        tone === 'blue' && 'bg-sky-500/15 text-sky-300',
        tone === 'pink' && 'bg-pink-500/15 text-pink-300',
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Tabs<T extends string>({ value, onChange, items, className, size = 'md' }: { value: T; onChange: (v: T) => void; items: { value: T; label: ReactNode; badge?: ReactNode }[]; className?: string; size?: 'sm' | 'md' }) {
  return (
    <div className={cx('flex items-center gap-0.5 rounded-lg bg-ink-850 p-0.5', className)}>
      {items.map((it) => (
        <button
          key={it.value}
          onClick={() => onChange(it.value)}
          className={cx(
            'flex flex-1 items-center justify-center gap-1.5 rounded-md font-medium transition-colors',
            size === 'sm' ? 'h-6 px-2 text-[11px]' : 'h-7 px-3 text-xs',
            value === it.value ? 'bg-ink-700 text-ink-100 shadow-sm' : 'text-ink-300 hover:text-ink-100',
          )}
        >
          {it.label}
          {it.badge}
        </button>
      ))}
    </div>
  );
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; disabled?: boolean }) {
  return (
    <label className={cx('inline-flex cursor-pointer items-center gap-2 text-xs text-ink-200 select-none', disabled && 'opacity-50 cursor-not-allowed')}>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cx('relative h-4.5 w-8 shrink-0 rounded-full transition-colors', checked ? 'bg-accent-500' : 'bg-ink-600')}
      >
        <span className={cx('absolute top-0.5 size-3.5 rounded-full bg-white transition-all', checked ? 'left-4' : 'left-0.5')} />
      </button>
      {label}
    </label>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cx('size-4 animate-spin text-accent-400', className)} />;
}

export function Empty({ icon, title, desc, action }: { icon?: ReactNode; title: ReactNode; desc?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-10 text-center">
      {icon && <div className="mb-3 text-ink-400">{icon}</div>}
      <div className="text-sm font-medium text-ink-200">{title}</div>
      {desc && <div className="mt-1.5 max-w-sm text-xs leading-relaxed text-ink-400">{desc}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Section({ title, right, children, className }: { title: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('rounded-xl border border-ink-700/70 bg-ink-800/60', className)}>
      <header className="flex items-center justify-between gap-2 border-b border-ink-700/60 px-3 py-2">
        <h3 className="text-xs font-semibold tracking-wide text-ink-200">{title}</h3>
        {right}
      </header>
      <div className="p-3">{children}</div>
    </section>
  );
}

export function Modal({ open, onClose, title, children, width = 640, footer }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; width?: number; footer?: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" onMouseDown={onClose}>
      <div
        className="fadein flex max-h-[90vh] w-full flex-col overflow-hidden rounded-2xl border border-ink-600 bg-ink-800 shadow-2xl"
        style={{ maxWidth: width }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-ink-700 px-4 py-3">
          <div className="text-sm font-semibold">{title}</div>
          <IconBtn title="关闭" onClick={onClose}>
            <X className="size-4" />
          </IconBtn>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-ink-700 px-4 py-3">{footer}</div>}
      </div>
    </div>
  );
}

// ---------------- Toast ----------------
interface ToastItem {
  id: number;
  tone: 'info' | 'success' | 'error';
  text: string;
}
const ToastCtx = createContext<(text: string, tone?: ToastItem['tone']) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const push = useCallback((text: string, tone: ToastItem['tone'] = 'info') => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, tone, text }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), tone === 'error' ? 7000 : 3500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-5 left-1/2 z-[60] flex -translate-x-1/2 flex-col items-center gap-2">
        {items.map((t) => (
          <div
            key={t.id}
            className={cx(
              'fadein pointer-events-auto max-w-xl rounded-xl border px-4 py-2.5 text-[13px] shadow-xl backdrop-blur',
              t.tone === 'error' && 'border-rose-500/40 bg-rose-950/90 text-rose-100',
              t.tone === 'success' && 'border-emerald-500/40 bg-emerald-950/90 text-emerald-100',
              t.tone === 'info' && 'border-ink-600 bg-ink-800/95 text-ink-100',
            )}
          >
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/** 列表编辑器：字符串数组 */
export function StringList({ value, onChange, placeholder, addLabel = '添加' }: { value: string[]; onChange: (v: string[]) => void; placeholder?: string; addLabel?: string }) {
  return (
    <div className="space-y-1.5">
      {value.map((s, i) => (
        <div key={i} className="flex items-start gap-1.5">
          <Textarea value={s} minRows={1} placeholder={placeholder} onChange={(e) => onChange(value.map((x, j) => (j === i ? e.target.value : x)))} />
          <IconBtn title="删除" onClick={() => onChange(value.filter((_, j) => j !== i))} className="mt-0.5 shrink-0">
            <X className="size-3.5" />
          </IconBtn>
        </div>
      ))}
      <Button size="xs" variant="ghost" onClick={() => onChange([...value, ''])}>
        + {addLabel}
      </Button>
    </div>
  );
}
