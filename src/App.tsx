import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  LayoutDashboard,
  LogOut,
  Menu,
  School,
  Settings,
  Shield,
  Video,
  X,
  FileText,
} from 'lucide-react';
import { api, setAuthToken, setOnUnauthorized } from './lib/api.ts';
import { playAlertChime } from './lib/audio.ts';
import { OPERATOR_AVATAR_URL } from './lib/samples.ts';
import { AuthScreen } from './components/AuthScreen.tsx';
import { OverviewDashboard } from './components/OverviewDashboard.tsx';
import { LiveMonitor } from './components/LiveMonitor.tsx';
import { IncidentsView } from './components/IncidentsView.tsx';
import { SchoolZoneView } from './components/SchoolZoneView.tsx';
import { HazardsAndViolationsView } from './components/HazardsAndViolationsView.tsx';
import { AlertsAndCamerasView } from './components/AlertsAndCamerasView.tsx';
import type { ActiveTab, AlertItem, AuthUser, Camera, DashboardData } from './types.ts';

const NAV_ITEMS: Array<{ id: ActiveTab; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'overview', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'monitor', label: 'Live monitor', icon: Video },
  { id: 'incidents', label: 'Incidents', icon: FileText },
  { id: 'school-zone', label: 'School zones', icon: School },
  { id: 'hazards-violations', label: 'Hazards & violations', icon: AlertTriangle },
  { id: 'alerts-admin', label: 'Alerts & settings', icon: Settings },
];

export default function App() {
  const [authStatusLoading, setAuthStatusLoading] = useState(true);
  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [envAdminConfigured, setEnvAdminConfigured] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [audioEnabled, setAudioEnabled] = useState(true);

  const [dashboardData, setDashboardData] = useState<DashboardData | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [toasts, setToasts] = useState<AlertItem[]>([]);

  useEffect(() => {
    setOnUnauthorized(() => {
      setAuthToken(null);
      setUser(null);
    });
    return () => setOnUnauthorized(null);
  }, []);

  useEffect(() => {
    let active = true;
    fetch('/api/auth/status')
      .then((res) => res.json())
      .then((data: { needsBootstrap: boolean; envAdminConfigured: boolean }) => {
        if (!active) return;
        setNeedsBootstrap(Boolean(data.needsBootstrap));
        setEnvAdminConfigured(Boolean(data.envAdminConfigured));
      })
      .catch(() => {
        if (!active) return;
      })
      .finally(() => {
        if (active) setAuthStatusLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const loadDashboard = useCallback(async () => {
    if (!user) return;
    setDashboardLoading(true);
    setDashboardError(null);
    try {
      const data = await api.get<DashboardData>('/api/dashboard');
      setDashboardData(data);
    } catch (err) {
      setDashboardError(err instanceof Error ? err.message : 'Unable to fetch dashboard data.');
    } finally {
      setDashboardLoading(false);
    }
  }, [user]);

  const loadCameras = useCallback(async () => {
    if (!user) return;
    try {
      const data = await api.get<{ cameras: Camera[] }>('/api/cameras');
      setCameras(data.cameras);
    } catch {
      // Handled gracefully
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      void loadDashboard();
      void loadCameras();
    }
  }, [user, loadDashboard, loadCameras]);

  const handleDataMutated = useCallback(() => {
    setRefreshSignal((n) => n + 1);
    void loadDashboard();
  }, [loadDashboard]);

  const handleNewAlerts = useCallback(
    (incoming: AlertItem[]) => {
      if (incoming.length === 0) return;
      setToasts((prev) => [...incoming, ...prev].slice(0, 4));
      if (audioEnabled) {
        const hasHigh = incoming.some((a) => a.severity === 'HIGH');
        const hasMed = incoming.some((a) => a.severity === 'MEDIUM');
        playAlertChime(hasHigh ? 'HIGH' : hasMed ? 'MEDIUM' : 'LOW');
      }
      window.setTimeout(() => {
        const ids = new Set(incoming.map((a) => a.id));
        setToasts((prev) => prev.filter((t) => !ids.has(t.id)));
      }, 9000);
    },
    [audioEnabled],
  );

  async function handleLogout() {
    try {
      await api.post('/api/auth/logout');
    } catch {
      // Clear local session regardless
    }
    setAuthToken(null);
    setUser(null);
    setDashboardData(null);
    setCameras([]);
    setToasts([]);
    setNeedsBootstrap(false);
  }

  if (authStatusLoading) {
    return (
      <div className="min-h-screen bg-[#070E1A] flex items-center justify-center">
        <div className="flex items-center gap-3 text-slate-400 text-sm">
          <Shield className="w-5 h-5 text-blue-500 animate-pulse" />
          <span>Loading RoadShield AI...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        needsBootstrap={needsBootstrap}
        envAdminConfigured={envAdminConfigured}
        onAuthenticated={(authUser) => {
          setUser(authUser);
          setNeedsBootstrap(false);
        }}
      />
    );
  }

  const unackCount = dashboardData?.metrics.unacknowledgedAlerts ?? 0;

  return (
    <div className="min-h-screen bg-[#070E1A] text-slate-100 flex">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Left Sidebar Navigation */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 bg-[#0B1424] border-r border-[#1E2D4A] flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 px-5 border-b border-[#1E2D4A] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-600/20 border border-blue-500/40 flex items-center justify-center shrink-0">
              <Shield className="w-4 h-4 text-blue-400" />
            </div>
            <span className="font-display text-base font-bold tracking-tight text-white whitespace-nowrap">
              RoadShield AI
            </span>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1.5 text-slate-400 hover:text-white"
            aria-label="Close navigation"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-[#111D33]'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.id === 'alerts-admin' && unackCount > 0 && (
                  <span className={`font-mono text-[11px] tabular-nums ${active ? 'text-blue-100' : 'text-amber-400'}`}>
                    {unackCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-[#1E2D4A]">
          <div className="flex items-center gap-3 mb-3">
            <img
              src={OPERATOR_AVATAR_URL}
              alt={user.name}
              referrerPolicy="no-referrer"
              className="w-9 h-9 rounded-full object-cover border border-[#1E2D4A] shrink-0"
            />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white truncate">{user.name}</div>
              <div className="text-[11px] text-slate-400 truncate font-mono">{user.role}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-[#111D33] hover:bg-[#162440] border border-[#1E2D4A] text-xs font-medium text-slate-300 hover:text-white transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign out
          </button>
        </div>
      </aside>

      {/* Main Content Workspace */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar (Clean 3-zone contract) */}
        <header className="h-16 px-4 sm:px-6 border-b border-[#1E2D4A] bg-[#0B1424]/90 backdrop-blur flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 rounded-lg text-slate-300 hover:bg-[#111D33]"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="text-sm font-medium text-slate-300 truncate">
              {NAV_ITEMS.find((i) => i.id === activeTab)?.label ?? 'Dashboard'}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setActiveTab('alerts-admin')}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#111D33] hover:bg-[#162440] border border-[#1E2D4A] text-xs font-medium text-slate-200 whitespace-nowrap shrink-0"
          >
            <Bell className="w-3.5 h-3.5 text-blue-400" />
            <span>Alerts</span>
            {unackCount > 0 && (
              <span className="font-mono text-amber-400 tabular-nums">({unackCount})</span>
            )}
          </button>
        </header>

        {/* Scrollable Body */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1480px] w-full mx-auto">
          {activeTab === 'overview' && (
            <OverviewDashboard
              data={dashboardData}
              loading={dashboardLoading}
              error={dashboardError}
              onRefresh={loadDashboard}
              onNavigate={setActiveTab}
            />
          )}

          {activeTab === 'monitor' && (
            <LiveMonitor
              cameras={cameras}
              userRole={user.role}
              audioEnabled={audioEnabled}
              onToggleAudio={() => setAudioEnabled((prev) => !prev)}
              onNewAlerts={handleNewAlerts}
              onDataMutated={handleDataMutated}
            />
          )}

          {activeTab === 'incidents' && (
            <IncidentsView
              userRole={user.role}
              refreshSignal={refreshSignal}
              onDataMutated={handleDataMutated}
            />
          )}

          {activeTab === 'school-zone' && (
            <SchoolZoneView
              userRole={user.role}
              refreshSignal={refreshSignal}
              onNavigate={setActiveTab}
            />
          )}

          {activeTab === 'hazards-violations' && (
            <HazardsAndViolationsView
              userRole={user.role}
              refreshSignal={refreshSignal}
              onDataMutated={handleDataMutated}
            />
          )}

          {activeTab === 'alerts-admin' && (
            <AlertsAndCamerasView
              cameras={cameras}
              user={user}
              refreshSignal={refreshSignal}
              onCamerasChanged={loadCameras}
              onDataMutated={handleDataMutated}
            />
          )}
        </main>
      </div>

      {/* Live Visual Alert Toast Stack */}
      {toasts.length > 0 && (
        <div className="fixed bottom-5 right-5 z-50 w-full max-w-sm space-y-2.5 px-4 sm:px-0">
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className="rounded-lg bg-[#0D1729] border border-amber-500/50 shadow-2xl p-4 flex items-start justify-between gap-3"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <span>{toast.title}</span>
                  <span className={toast.severity === 'HIGH' ? 'font-mono text-[10px] text-red-400' : 'font-mono text-[10px] text-amber-400'}>
                    {toast.severity}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-300 leading-snug">{toast.message}</p>
              </div>
              <button
                type="button"
                onClick={() => setToasts((prev) => prev.filter((t) => t.id !== toast.id))}
                className="p-1 text-slate-500 hover:text-white shrink-0"
                aria-label="Dismiss alert"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
