import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Bell } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/contexts/AuthContext';
import { operationsEnabled } from './api';
import { useWorkData } from './hooks';
import { areaIncludes } from './model';
import { confirmChatNavigation } from './unsent-chat';

type Area = 'TIAL' | 'LOGIC';
const waiting = createContext({
  count: 0,
  area: null as Area | null,
  refresh: async () => {},
  reportModule: (_module: string) => {}
});

export function WaitingOrders({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const { user } = useAuth();
  const [detail, setDetail] = useState<{path: string; area: Area | null}>();
  const area = /^\/work\/B2C\/(TIAL|REQ)$/.test(pathname) ? 'TIAL'
    : pathname === '/work/B2C/LOGIC' ? 'LOGIC'
      : pathname.startsWith('/orders/') && detail?.path === pathname ? detail.area : null;
  const enabled = operationsEnabled && area !== null && areaIncludes(area, user?.modules ?? []);
  const summary = useWorkData<{ data: { waiting: number } }>('/recap?area=' + area, { area: area ?? 'B2C', enabled });
  const reportModule = useCallback((module: string) => {
    const area = areaIncludes('TIAL', [module]) ? 'TIAL' : areaIncludes('LOGIC', [module]) ? 'LOGIC' : null;
    setDetail(current => current?.path === pathname && current.area === area ? current : { path: pathname, area });
  }, [pathname]);
  return <waiting.Provider value={{ count: Number(summary.data?.data.waiting) || 0, area, refresh: summary.refresh, reportModule }}>
    {children}
  </waiting.Provider>;
}

export const useWaitingOrders = () => useContext(waiting);

export function ReportOrderModule({ module }: { module: string }) {
  const { reportModule } = useWaitingOrders();
  useEffect(() => { reportModule(module); }, [module, reportModule]);
  return null;
}

export function WaitingOrderIndicator() {
  const { count, area } = useWaitingOrders();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  if (!count || !area) return null;
  return <Button className="op-waiting-indicator shrink-0 gap-1 px-1.5" size="sm" variant="ghost"
    aria-label={`Order Masuk, ${count} menunggu PICK`}
    onClick={() => {
      if (confirmChatNavigation()) navigate(pathname.startsWith('/work/B2C/') ? pathname : '/work/B2C/' + area, { state: { showIncoming: true } });
    }}>
    <Bell aria-hidden="true" className="size-4" />
    <span className="hidden min-[560px]:inline">Order Masuk</span>
    <span className="op-alert-count" aria-hidden="true">{count}</span>
  </Button>;
}
