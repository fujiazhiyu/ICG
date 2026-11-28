import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, type Meta } from './api';

interface MetaCtx {
  meta: Meta | null;
  refresh: () => Promise<void>;
}
const Ctx = createContext<MetaCtx>({ meta: null, refresh: async () => {} });

export function MetaProvider({ children }: { children: ReactNode }) {
  const [meta, setMeta] = useState<Meta | null>(null);
  const refresh = useCallback(async () => {
    try {
      setMeta(await api.meta());
    } catch {
      /* 服务端未启动时保持 null */
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  return <Ctx.Provider value={{ meta, refresh }}>{children}</Ctx.Provider>;
}

export const useMeta = () => useContext(Ctx);
