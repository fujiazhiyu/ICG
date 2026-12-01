import { Clapperboard, Settings as SettingsIcon, Wand2 } from 'lucide-react';
import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, NavLink, Route, Routes } from 'react-router-dom';
import './index.css';
import { MetaProvider, useMeta } from './lib/meta';
import { ToastProvider, cx } from './components/ui';
import Home from './pages/Home';
import Studio from './pages/Studio';
import Settings from './pages/Settings';
import WorkspacePage from './pages/Workspace';
import Player from './pages/Player';

function TopNav() {
  const { meta } = useMeta();
  const link = ({ isActive }: { isActive: boolean }) => cx('flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs', isActive ? 'bg-ink-750 text-ink-100' : 'text-ink-300 hover:text-ink-100');
  return (
    <header className="flex h-12 shrink-0 items-center gap-4 border-b border-ink-700 bg-ink-850 px-4">
      <NavLink to="/" className="flex items-center gap-2">
        <div className="flex size-7 items-center justify-center rounded-lg bg-accent-500 text-white">
          <Clapperboard className="size-4" />
        </div>
        <span className="text-sm font-semibold tracking-wide">影游工坊</span>
      </NavLink>
      <nav className="flex items-center gap-1">
        <NavLink to="/" end className={link}>
          作品
        </NavLink>
        <NavLink to="/studio" className={link}>
          <Wand2 className="size-3.5" /> 提示词工坊
        </NavLink>
        <NavLink to="/settings" className={link}>
          <SettingsIcon className="size-3.5" /> 设置
        </NavLink>
      </nav>
      <div className="ml-auto flex items-center gap-3 text-[11px] text-ink-400">
        {meta ? (
          <>
            <span className="flex items-center gap-1.5">
              <span className={cx('size-1.5 rounded-full', meta.llm.available ? 'bg-emerald-400' : 'bg-amber-400')} />
              LLM：{meta.llm.available ? meta.llm.label : '未配置'}
            </span>
            <span className="flex items-center gap-1.5">
              <span className={cx('size-1.5 rounded-full', meta.settings.mockVideo ? 'bg-amber-400' : 'bg-emerald-400')} />
              视频：{meta.settings.mockVideo ? '模拟模式' : [meta.settings.hasArkKey && 'Seedance', meta.settings.hasSandKey && 'MAGI-2', meta.settings.hasDashscopeKey && '万相'].filter(Boolean).join(' + ')}
            </span>
          </>
        ) : (
          <span className="text-rose-300">无法连接服务端</span>
        )}
      </div>
    </header>
  );
}

function WithNav({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full flex-col">
      <TopNav />
      <div className="min-h-0 flex-1">{children}</div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MetaProvider>
      <ToastProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<WithNav><Home /></WithNav>} />
            <Route path="/studio" element={<WithNav><Studio /></WithNav>} />
            <Route path="/settings" element={<WithNav><Settings /></WithNav>} />
            <Route path="/project/:id" element={<WorkspacePage />} />
            <Route path="/play/:id" element={<Player />} />
          </Routes>
        </BrowserRouter>
      </ToastProvider>
    </MetaProvider>
  </StrictMode>,
);
