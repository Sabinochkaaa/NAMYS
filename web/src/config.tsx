import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, type PublicConfig } from './lib/api';

const Ctx = createContext<PublicConfig | null>(null);

export function ConfigProvider({ children }: { children: ReactNode }) {
  const [cfg, setCfg] = useState<PublicConfig | null>(null);
  useEffect(() => {
    api<PublicConfig>('/api/v1/config').then(setCfg).catch(() => {});
  }, []);
  return <Ctx.Provider value={cfg}>{children}</Ctx.Provider>;
}

export const useConfig = () => useContext(Ctx);

export async function freshConfig() {
  return api<PublicConfig>('/api/v1/config');
}
