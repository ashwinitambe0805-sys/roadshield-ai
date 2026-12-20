import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Save, Video } from 'lucide-react';
import { api } from '../lib/api.ts';
import type { ActiveTab, SchoolZoneDetail, UserRole } from '../types.ts';

interface SchoolZoneViewProps {
  userRole: UserRole;
  refreshSignal: number;
  onNavigate: (tab: ActiveTab) => void;
}

export function SchoolZoneView({ userRole, refreshSignal, onNavigate }: SchoolZoneViewProps) {
  const canEdit = userRole === 'admin' || userRole === 'operator';
  const [zones, setZones] = useState<SchoolZoneDetail[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const [drafts, setDrafts] = useState<
    Record<string, { speedLimitKmh: number; maxPedestriansThreshold: number; maxVehiclesThreshold: number; activeHours: string }>
  >({});

  const loadZones = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.get<{ schoolZones: SchoolZoneDetail[] }>('/api/school-zones');
      setZones(data.schoolZones);
      const nextDrafts: typeof drafts = {};
      for (const z of data.schoolZones) {
        nextDrafts[z.id] = {
          speedLimitKmh: z.speedLimitKmh,
          maxPedestriansThreshold: z.maxPedestriansThreshold,
          maxVehiclesThreshold: z.maxVehiclesThreshold,
          activeHours: z.activeHours,
        };
      }
      setDrafts(nextDrafts);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load school zone data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadZones();
  }, [loadZones, refreshSignal]);

  async function saveZone(zoneId: string) {
    const draft = drafts[zoneId];
    if (!draft || !canEdit) return;
    setSavedMsg(null);
    setError(null);
    try {
      await api.patch(`/api/school-zones/${zoneId}`, draft);
      setSavedMsg('School zone thresholds updated.');
      await loadZones();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save thresholds.');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-white tracking-tight">School zone monitoring</h2>
          <p className="mt-1 text-sm text-slate-400">
            Track crosswalk pedestrian volume, vehicle density, unsafe interactions, and configurable school-zone safety thresholds.
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={loadZones}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#0D1729] hover:bg-[#121F38] border border-[#1E2D4A] text-xs font-medium text-slate-200 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => onNavigate('monitor')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white whitespace-nowrap"
          >
            <Video className="w-3.5 h-3.5" />
            Monitor crosswalk
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg bg-red-950/50 border border-red-800/70 px-4 py-3 text-xs text-red-200">{error}</div>
      )}
      {savedMsg && (
        <div className="rounded-lg bg-emerald-950/50 border border-emerald-800/70 px-4 py-3 text-xs text-emerald-200">{savedMsg}</div>
      )}

      {zones.map((zone) => {
        const draft = drafts[zone.id];
        return (
          <div key={zone.id} className="space-y-6">
            <div className="rounded-lg bg-[#0D1729] border border-[#1E2D4A] p-5">
              <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#1E2D4A]">
                <div>
                  <h3 className="font-display text-lg font-bold text-white">{zone.name}</h3>
                  <p className="text-xs text-slate-400 mt-1">
                    {zone.location}
                    <span className="mx-2 text-slate-600">·</span>
                    Active hours: {zone.activeHours}
                    <span className="mx-2 text-slate-600">·</span>
                    Speed limit: {zone.speedLimitKmh} km/h
                  </p>
                </div>
                <span className="font-mono text-xs text-emerald-400">
                  {zone.cameras.length} linked camera(s)
                </span>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-6 gap-4 mt-5">
                {[
                  { label: 'Pedestrians logged', val: zone.stats.pedestrians, accent: 'text-white' },
                  { label: 'Inside crosswalk', val: zone.stats.pedestriansInCrossing, accent: 'text-sky-400' },
                  { label: 'Unsafe interactions', val: zone.stats.unsafeInteractions, accent: zone.stats.unsafeInteractions > 0 ? 'text-red-400' : 'text-white' },
                  { label: 'Vehicles logged', val: zone.stats.vehicles, accent: 'text-white' },
                  { label: 'High-risk events', val: zone.stats.highRiskEvents, accent: zone.stats.highRiskEvents > 0 ? 'text-red-400' : 'text-white' },
                  { label: 'Zone advisories', val: zone.stats.alerts, accent: zone.stats.alerts > 0 ? 'text-amber-400' : 'text-white' },
                ].map((stat) => (
                  <div key={stat.label} className="p-3.5 rounded-lg bg-[#070E1A] border border-[#1E2D4A]">
                    <div className="text-[11px] text-slate-400">{stat.label}</div>
                    <div className={`mt-1.5 font-mono text-2xl font-semibold tabular-nums ${stat.accent}`}>{stat.val}</div>
                  </div>
                ))}
              </div>
            </div>

            <div className="grid lg:grid-cols-12 gap-6">
              {/* Threshold Config */}
              <div className="lg:col-span-5 rounded-lg bg-[#0D1729] border border-[#1E2D4A] p-5 space-y-4">
                <div>
                  <h4 className="text-sm font-semibold text-white">Safety warning thresholds</h4>
                  <p className="text-xs text-slate-400 mt-0.5">Configure when concurrent pedestrian and vehicle counts trigger advisories.</p>
                </div>

                {draft && (
                  <div className="space-y-3 text-xs">
                    <div>
                      <label className="block text-slate-300 mb-1">Posted speed limit (km/h)</label>
                      <input
                        type="number"
                        min={10}
                        max={60}
                        disabled={!canEdit}
                        value={draft.speedLimitKmh}
                        onChange={(e) =>
                          setDrafts((prev) => ({
                            ...prev,
                            [zone.id]: { ...prev[zone.id], speedLimitKmh: Number(e.target.value) },
                          }))
                        }
                        className="w-full h-9 px-3 rounded-lg bg-[#070E1A] border border-[#1E2D4A] text-white font-mono"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-slate-300 mb-1">Pedestrian threshold</label>
                        <input
                          type="number"
                          min={1}
                          max={100}
                          disabled={!canEdit}
                          value={draft.maxPedestriansThreshold}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [zone.id]: { ...prev[zone.id], maxPedestriansThreshold: Number(e.target.value) },
                            }))
                          }
                          className="w-full h-9 px-3 rounded-lg bg-[#070E1A] border border-[#1E2D4A] text-white font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-slate-300 mb-1">Vehicle threshold</label>
                        <input
                          type="number"
                          min={1}
                          max={100}
                          disabled={!canEdit}
                          value={draft.maxVehiclesThreshold}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [zone.id]: { ...prev[zone.id], maxVehiclesThreshold: Number(e.target.value) },
                            }))
                          }
                          className="w-full h-9 px-3 rounded-lg bg-[#070E1A] border border-[#1E2D4A] text-white font-mono"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-slate-300 mb-1">Active monitoring schedule</label>
                      <input
                        type="text"
                        disabled={!canEdit}
                        value={draft.activeHours}
                        onChange={(e) =>
                          setDrafts((prev) => ({
                            ...prev,
                            [zone.id]: { ...prev[zone.id], activeHours: e.target.value },
                          }))
                        }
                        className="w-full h-9 px-3 rounded-lg bg-[#070E1A] border border-[#1E2D4A] text-white font-mono"
                      />
                    </div>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => saveZone(zone.id)}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white"
                      >
                        <Save className="w-3.5 h-3.5" />
                        Save thresholds
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Zone Alerts Log */}
              <div className="lg:col-span-7 rounded-lg bg-[#0D1729] border border-[#1E2D4A] overflow-hidden">
                <div className="px-5 py-4 border-b border-[#1E2D4A]">
                  <h4 className="text-sm font-semibold text-white">Recent school-zone advisories</h4>
                </div>
                <div className="divide-y divide-[#1E2D4A]/70 max-h-72 overflow-y-auto text-xs">
                  {zone.recentAlerts.length === 0 ? (
                    <div className="p-8 text-center text-slate-500">
                      No advisories emitted for this school zone yet. Run analysis on CAM-01 in Live Monitor to evaluate crosswalk activity.
                    </div>
                  ) : (
                    zone.recentAlerts.map((alt) => (
                      <div key={alt.id} className="px-5 py-3.5">
                        <div className="flex items-center justify-between gap-3">
                          <span className="font-semibold text-slate-100">{alt.title}</span>
                          <span
                            className={`font-mono text-[11px] font-semibold ${
                              alt.severity === 'HIGH' ? 'text-red-400' : alt.severity === 'MEDIUM' ? 'text-amber-400' : 'text-emerald-400'
                            }`}
                          >
                            {alt.severity}
                          </span>
                        </div>
                        <p className="text-slate-400 mt-1">{alt.message}</p>
                        <p className="text-[11px] text-slate-500 font-mono mt-1 tabular-nums">
                          {new Date(alt.createdAt).toLocaleString()}
                        </p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
