import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { api } from '../lib/api.ts';
import type { HazardRow, UserRole, ViolationRow } from '../types.ts';

interface HazardsAndViolationsViewProps {
  userRole: UserRole;
  refreshSignal: number;
  onDataMutated: () => void;
}

export function HazardsAndViolationsView({
  userRole,
  refreshSignal,
  onDataMutated,
}: HazardsAndViolationsViewProps) {
  const canUpdate = userRole === 'admin' || userRole === 'operator';

  const [subTab, setSubTab] = useState<'hazards' | 'violations'>('hazards');
  const [hazards, setHazards] = useState<HazardRow[]>([]);
  const [violations, setViolations] = useState<ViolationRow[]>([]);
  const [violationFilter, setViolationFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [hRes, vRes] = await Promise.all([
        api.get<{ hazards: HazardRow[] }>('/api/hazards'),
        api.get<{ violations: ViolationRow[] }>(`/api/violations?type=${encodeURIComponent(violationFilter)}`),
      ]);
      setHazards(hRes.hazards);
      setViolations(vRes.violations);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load records.');
    } finally {
      setLoading(false);
    }
  }, [violationFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshSignal]);

  async function updateHazardStatus(id: string, status: HazardRow['status']) {
    if (!canUpdate) return;
    setError(null);
    try {
      await api.patch(`/api/hazards/${id}`, { status });
      await loadData();
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update hazard status.');
    }
  }

  async function updateViolationStatus(id: string, reviewStatus: ViolationRow['reviewStatus']) {
    if (!canUpdate) return;
    setError(null);
    try {
      await api.patch(`/api/violations/${id}`, { reviewStatus });
      await loadData();
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update violation review.');
    }
  }

  const helmetCount = violations.filter((v) => v.violationType === 'helmet_non_compliance').length;
  const wrongSideCount = violations.filter((v) => v.violationType === 'wrong_side_driving').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-white tracking-tight">Road hazards &amp; violations</h2>
          <p className="mt-1 text-sm text-slate-400">
            Track potholes, obstructions, and waterlogging, and review flagged helmet and wrong-side driving events before enforcement.
          </p>
        </div>

        <button
          type="button"
          onClick={loadData}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#0D1729] hover:bg-[#121F38] border border-[#1E2D4A] text-xs font-medium text-slate-200 whitespace-nowrap"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Sub-navigation segmented bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0D1729] border border-[#1E2D4A]">
          <button
            type="button"
            onClick={() => setSubTab('hazards')}
            className={`px-4 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
              subTab === 'hazards' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            Road hazards ({hazards.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('violations')}
            className={`px-4 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
              subTab === 'violations' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            Traffic violations ({violations.length})
          </button>
        </div>

        {subTab === 'violations' && (
          <div className="flex items-center gap-4 text-xs text-slate-400">
            <span>Helmet flags: <strong className="font-mono text-amber-400">{helmetCount}</strong></span>
            <span>Wrong-side flags: <strong className="font-mono text-red-400">{wrongSideCount}</strong></span>
            <select
              value={violationFilter}
              onChange={(e) => setViolationFilter(e.target.value)}
              className="h-9 px-3 rounded-lg bg-[#0D1729] border border-[#1E2D4A] text-xs text-slate-100"
            >
              <option value="all">All violation types</option>
              <option value="helmet_non_compliance">Helmet non-compliance</option>
              <option value="wrong_side_driving">Wrong-side driving</option>
            </select>
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-lg bg-red-950/50 border border-red-800/70 px-4 py-3 text-xs text-red-200">{error}</div>
      )}

      {subTab === 'hazards' ? (
        <div className="rounded-lg bg-[#0D1729] border border-[#1E2D4A] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1E2D4A] text-[11px] font-medium text-slate-400">
                  <th className="py-3 px-4">Hazard type</th>
                  <th className="py-3 px-4">Severity</th>
                  <th className="py-3 px-4">Confidence</th>
                  <th className="py-3 px-4">Location</th>
                  <th className="py-3 px-4">Description</th>
                  <th className="py-3 px-4">Workflow status</th>
                  <th className="py-3 px-4 text-right">Recorded</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2D4A]/70 text-xs">
                {hazards.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 px-4 text-center text-slate-500">
                      No road hazards detected yet. Try analyzing the Station Road East sample scene in Live Monitor.
                    </td>
                  </tr>
                ) : (
                  hazards.map((haz) => (
                    <tr key={haz.id} className="hover:bg-[#111D33]">
                      <td className="py-3 px-4 font-semibold text-white capitalize whitespace-nowrap">{haz.hazardType}</td>
                      <td className="py-3 px-4 font-mono font-semibold whitespace-nowrap">
                        <span className={haz.severity === 'HIGH' ? 'text-red-400' : haz.severity === 'MEDIUM' ? 'text-amber-400' : 'text-emerald-400'}>
                          {haz.severity}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-slate-300">{Math.round(haz.confidence * 100)}%</td>
                      <td className="py-3 px-4 whitespace-nowrap text-slate-200">{haz.location}</td>
                      <td className="py-3 px-4 max-w-xs truncate text-slate-300">{haz.description ?? '—'}</td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {canUpdate ? (
                          <select
                            value={haz.status}
                            onChange={(e) => updateHazardStatus(haz.id, e.target.value as HazardRow['status'])}
                            className="h-8 px-2.5 rounded bg-[#070E1A] border border-[#1E2D4A] text-[11px] font-mono text-slate-100"
                          >
                            <option value="reported">reported</option>
                            <option value="verified">verified</option>
                            <option value="in_progress">in_progress</option>
                            <option value="resolved">resolved</option>
                          </select>
                        ) : (
                          <span className="font-mono text-[11px] text-slate-300">{haz.status}</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-[11px] text-slate-400 whitespace-nowrap tabular-nums">
                        {new Date(haz.createdAt).toLocaleString()}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-lg bg-[#0D1729] border border-[#1E2D4A] px-4 py-3 text-xs text-slate-400">
            All flagged violations are retained and enter a mandatory human review queue (<span className="font-mono text-slate-200">pending_review</span>) prior to any enforcement action.
          </div>

          <div className="rounded-lg bg-[#0D1729] border border-[#1E2D4A] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#1E2D4A] text-[11px] font-medium text-slate-400">
                    <th className="py-3 px-4">Violation</th>
                    <th className="py-3 px-4">Vehicle &amp; track</th>
                    <th className="py-3 px-4">Confidence</th>
                    <th className="py-3 px-4">Location</th>
                    <th className="py-3 px-4">Quality note</th>
                    <th className="py-3 px-4">Human review</th>
                    <th className="py-3 px-4 text-right">Recorded</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E2D4A]/70 text-xs">
                  {violations.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 px-4 text-center text-slate-500">
                        No violations flagged yet. Analyze the Central Junction Riders or North Arterial Corridor sample scenes to detect real events.
                      </td>
                    </tr>
                  ) : (
                    violations.map((vio) => (
                      <tr key={vio.id} className="hover:bg-[#111D33]">
                        <td className="py-3 px-4 whitespace-nowrap font-semibold text-white">
                          {vio.violationType === 'helmet_non_compliance' ? 'Helmet non-compliance' : 'Wrong-side driving'}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap font-mono text-[11px] text-slate-300">
                          {vio.vehicleType} · {vio.trackId ?? 'N/A'}
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-slate-300">{Math.round(vio.confidence * 100)}%</td>
                        <td className="py-3 px-4 whitespace-nowrap text-slate-200">{vio.location}</td>
                        <td className="py-3 px-4 text-slate-400 text-[11px]">{vio.imageQualityNote ?? '—'}</td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          {canUpdate ? (
                            <select
                              value={vio.reviewStatus}
                              onChange={(e) => updateViolationStatus(vio.id, e.target.value as ViolationRow['reviewStatus'])}
                              className="h-8 px-2.5 rounded bg-[#070E1A] border border-[#1E2D4A] text-[11px] font-mono text-slate-100"
                            >
                              <option value="pending_review">pending_review</option>
                              <option value="confirmed">confirmed</option>
                              <option value="rejected">rejected</option>
                              <option value="resolved">resolved</option>
                            </select>
                          ) : (
                            <span className="font-mono text-[11px] text-slate-300">{vio.reviewStatus}</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-[11px] text-slate-400 whitespace-nowrap tabular-nums">
                          {new Date(vio.createdAt).toLocaleString()}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
