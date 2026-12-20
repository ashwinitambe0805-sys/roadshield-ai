import { useCallback, useEffect, useState } from 'react';
import { Download, Search, RefreshCw, X } from 'lucide-react';
import { api } from '../lib/api.ts';
import type { UnifiedIncident, UserRole } from '../types.ts';

interface IncidentsViewProps {
  userRole: UserRole;
  refreshSignal: number;
  onDataMutated: () => void;
}

export function IncidentsView({ userRole, refreshSignal, onDataMutated }: IncidentsViewProps) {
  const canReview = userRole === 'admin' || userRole === 'operator';

  const [incidents, setIncidents] = useState<UnifiedIncident[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [eventType, setEventType] = useState('all');
  const [severity, setSeverity] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [selected, setSelected] = useState<UnifiedIncident | null>(null);
  const [nextStatus, setNextStatus] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const loadIncidents = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (eventType !== 'all') params.set('eventType', eventType);
      if (severity !== 'all') params.set('severity', severity);
      if (dateFrom) params.set('dateFrom', dateFrom);
      if (dateTo) params.set('dateTo', dateTo);
      const data = await api.get<{ incidents: UnifiedIncident[] }>(`/api/incidents?${params.toString()}`);
      setIncidents(data.incidents);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load incidents.');
    } finally {
      setLoading(false);
    }
  }, [search, eventType, severity, dateFrom, dateTo]);

  useEffect(() => {
    void loadIncidents();
  }, [loadIncidents, refreshSignal]);

  async function handleExportCsv() {
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (eventType !== 'all') params.set('eventType', eventType);
      if (severity !== 'all') params.set('severity', severity);
      if (dateFrom) params.set('dateFrom', dateFrom);
      if (dateTo) params.set('dateTo', dateTo);
      const blob = await api.downloadBlob(`/api/export/csv?${params.toString()}`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `roadshield-incidents-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'CSV export failed.');
    }
  }

  function openReview(item: UnifiedIncident) {
    setSelected(item);
    setNextStatus(item.status);
    setNotes(item.notes ?? '');
  }

  async function saveReview() {
    if (!selected || !canReview) return;
    setSaving(true);
    setError(null);
    try {
      if (selected.eventType === 'collision_risk') {
        await api.patch(`/api/incidents/collision/${selected.id}`, { status: nextStatus, notes });
      } else if (selected.eventType === 'traffic_violation') {
        await api.patch(`/api/violations/${selected.id}`, { reviewStatus: nextStatus, reviewNotes: notes });
      } else {
        await api.patch(`/api/hazards/${selected.id}`, { status: nextStatus, notes });
      }
      setSelected(null);
      await loadIncidents();
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update incident status.');
    } finally {
      setSaving(false);
    }
  }

  const statusOptionsFor = (item: UnifiedIncident): string[] => {
    if (item.eventType === 'collision_risk') return ['open', 'reviewed', 'dismissed', 'resolved'];
    if (item.eventType === 'traffic_violation') return ['pending_review', 'confirmed', 'rejected', 'resolved'];
    return ['reported', 'verified', 'in_progress', 'resolved'];
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-white tracking-tight">Incident management</h2>
          <p className="mt-1 text-sm text-slate-400">
            Search, filter, review, and export recorded collision risks, traffic violations, and road surface hazards.
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={loadIncidents}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#0D1729] hover:bg-[#121F38] border border-[#1E2D4A] text-xs font-medium text-slate-200 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="rounded-lg bg-[#0D1729] border border-[#1E2D4A] p-4 grid sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="relative sm:col-span-2 lg:col-span-1">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search ID, location, track..."
            className="w-full h-9 pl-9 pr-3 rounded-lg bg-[#070E1A] border border-[#1E2D4A] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
          />
        </div>
        <select
          value={eventType}
          onChange={(e) => setEventType(e.target.value)}
          className="h-9 px-3 rounded-lg bg-[#070E1A] border border-[#1E2D4A] text-xs text-slate-100"
        >
          <option value="all">All event types</option>
          <option value="collision_risk">Collision risks</option>
          <option value="traffic_violation">Traffic violations</option>
          <option value="road_hazard">Road hazards</option>
        </select>
        <select
          value={severity}
          onChange={(e) => setSeverity(e.target.value)}
          className="h-9 px-3 rounded-lg bg-[#070E1A] border border-[#1E2D4A] text-xs text-slate-100"
        >
          <option value="all">All severities</option>
          <option value="HIGH">High</option>
          <option value="MEDIUM">Medium</option>
          <option value="LOW">Low</option>
        </select>
        <input
          type="date"
          aria-label="Filter from date"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          className="h-9 px-3 rounded-lg bg-[#070E1A] border border-[#1E2D4A] text-xs text-slate-200 font-mono"
        />
        <input
          type="date"
          aria-label="Filter to date"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          className="h-9 px-3 rounded-lg bg-[#070E1A] border border-[#1E2D4A] text-xs text-slate-200 font-mono"
        />
      </div>

      {error && (
        <div className="rounded-lg bg-red-950/50 border border-red-800/70 px-4 py-3 text-xs text-red-200">
          {error}
        </div>
      )}

      {/* Incidents Table */}
      <div className="rounded-lg bg-[#0D1729] border border-[#1E2D4A] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1E2D4A] text-[11px] font-medium text-slate-400">
                <th className="py-3 px-4">ID</th>
                <th className="py-3 px-4">Event</th>
                <th className="py-3 px-4">Severity</th>
                <th className="py-3 px-4">Camera &amp; location</th>
                <th className="py-3 px-4">Summary</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Timestamp</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2D4A]/70 text-xs">
              {loading && incidents.length === 0 ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={8} className="py-4 px-4">
                      <div className="h-5 rounded bg-[#121F38] animate-pulse" />
                    </td>
                  </tr>
                ))
              ) : incidents.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 px-4 text-center text-slate-500">
                    No incidents match the current filters.
                  </td>
                </tr>
              ) : (
                incidents.map((inc) => (
                  <tr key={`${inc.eventType}-${inc.id}`} className="hover:bg-[#111D33] transition-colors">
                    <td className="py-3 px-4 font-mono text-[11px] text-slate-400 whitespace-nowrap">{inc.id}</td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span className="font-medium text-slate-100">
                        {inc.eventType === 'collision_risk'
                          ? 'Collision risk'
                          : inc.eventType === 'traffic_violation'
                            ? 'Violation'
                            : 'Hazard'}
                      </span>
                      <span className="mx-1.5 text-slate-500">·</span>
                      <span className="text-slate-400 text-[11px]">{inc.subType.replace(/_/g, ' ')}</span>
                    </td>
                    <td className="py-3 px-4 font-mono font-semibold whitespace-nowrap">
                      <span
                        className={
                          inc.severity === 'HIGH'
                            ? 'text-red-400'
                            : inc.severity === 'MEDIUM'
                              ? 'text-amber-400'
                              : 'text-emerald-400'
                        }
                      >
                        {inc.severity}
                      </span>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="text-slate-200">{inc.location}</div>
                      <div className="text-[11px] text-slate-500">{inc.cameraName}</div>
                    </td>
                    <td className="py-3 px-4 max-w-xs truncate text-slate-300">{inc.summary}</td>
                    <td className="py-3 px-4 font-mono text-[11px] text-slate-300 whitespace-nowrap">
                      {inc.status.replace(/_/g, ' ')}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-[11px] text-slate-400 whitespace-nowrap tabular-nums">
                      {new Date(inc.createdAt).toLocaleString()}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openReview(inc)}
                        className="text-xs font-medium text-blue-400 hover:text-blue-300"
                      >
                        {canReview ? 'Review' : 'Details'}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Review Drawer / Modal */}
      {selected && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-xl bg-[#0D1729] border border-[#1E2D4A] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#1E2D4A] flex items-center justify-between gap-4">
              <div>
                <h3 className="text-sm font-semibold text-white">Incident review · {selected.id}</h3>
                <p className="text-xs text-slate-400 mt-0.5">{selected.cameraName} · {selected.location}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#162440]"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div className="p-3.5 rounded-lg bg-[#070E1A] border border-[#1E2D4A] space-y-1.5">
                <div className="flex items-center justify-between font-mono text-[11px]">
                  <span className="text-slate-400">Type: {selected.subType.replace(/_/g, ' ')}</span>
                  <span className={selected.severity === 'HIGH' ? 'text-red-400' : selected.severity === 'MEDIUM' ? 'text-amber-400' : 'text-emerald-400'}>
                    {selected.severity}
                  </span>
                </div>
                <p className="text-slate-200 leading-relaxed">{selected.summary}</p>
                {selected.trackRef && <p className="font-mono text-[11px] text-slate-400">Track ref: {selected.trackRef}</p>}
                {selected.reviewedBy && <p className="text-[11px] text-slate-500">Last updated by: {selected.reviewedBy}</p>}
              </div>

              <div>
                <label htmlFor="review-status" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Status
                </label>
                <select
                  id="review-status"
                  value={nextStatus}
                  onChange={(e) => setNextStatus(e.target.value)}
                  disabled={!canReview}
                  className="w-full h-10 px-3 rounded-lg bg-[#070E1A] border border-[#1E2D4A] text-xs text-white"
                >
                  {statusOptionsFor(selected).map((opt) => (
                    <option key={opt} value={opt}>
                      {opt.replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="review-notes" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Review notes
                </label>
                <textarea
                  id="review-notes"
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  disabled={!canReview}
                  placeholder="Document visual verification notes before any enforcement or dispatch action..."
                  className="w-full p-3 rounded-lg bg-[#070E1A] border border-[#1E2D4A] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>
            <div className="px-5 py-3.5 border-t border-[#1E2D4A] flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="px-4 py-2 rounded-lg bg-[#162440] hover:bg-[#1E3156] text-xs font-medium text-slate-200"
              >
                Close
              </button>
              {canReview && (
                <button
                  type="button"
                  onClick={saveReview}
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:bg-blue-800 text-xs font-semibold text-white"
                >
                  {saving ? 'Saving...' : 'Save status'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
