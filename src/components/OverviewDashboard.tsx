import { useEffect } from 'react';
import {
  Chart as ChartJS,
  ArcElement,
  BarElement,
  CategoryScale,
  Filler,
  Legend,
  LineElement,
  LinearScale,
  PointElement,
  Tooltip,
  type ChartOptions,
} from 'chart.js';
import { Bar, Doughnut, Line } from 'react-chartjs-2';
import { ArrowRight, RefreshCw, Video } from 'lucide-react';
import type { ActiveTab, DashboardData } from '../types.ts';

ChartJS.register(
  ArcElement,
  BarElement,
  CategoryScale,
  Filler,
  Legend,
  LineElement,
  LinearScale,
  PointElement,
  Tooltip,
);

interface OverviewDashboardProps {
  data: DashboardData | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onNavigate: (tab: ActiveTab) => void;
}

const CHART_GRID_COLOR = 'rgba(148, 163, 184, 0.08)';
const CHART_TICK_COLOR = '#94A3B8';

export function OverviewDashboard({
  data,
  loading,
  error,
  onRefresh,
  onNavigate,
}: OverviewDashboardProps) {
  useEffect(() => {
    ChartJS.defaults.color = '#CBD5E1';
    ChartJS.defaults.font.family = '"IBM Plex Mono", ui-monospace, monospace';
  }, []);

  if (loading && !data) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div key={idx} className="h-24 rounded-lg bg-[#0D1729] border border-[#1E2D4A]" />
          ))}
        </div>
        <div className="grid lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 h-80 rounded-lg bg-[#0D1729] border border-[#1E2D4A]" />
          <div className="lg:col-span-4 h-80 rounded-lg bg-[#0D1729] border border-[#1E2D4A]" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-lg bg-[#0D1729] border border-red-900/60 p-6 flex items-center justify-between gap-4">
        <div>
          <h3 className="text-sm font-semibold text-red-300">Unable to load dashboard analytics</h3>
          <p className="mt-1 text-xs text-slate-400">{error}</p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="px-4 py-2 rounded-lg bg-[#162440] hover:bg-[#1E3156] text-xs font-medium text-white whitespace-nowrap shrink-0"
        >
          Retry
        </button>
      </div>
    );
  }

  const m = data?.metrics ?? {
    pedestrians: 0,
    twoWheelers: 0,
    vehicles: 0,
    highRiskEvents: 0,
    collisionWarnings: 0,
    helmetViolations: 0,
    wrongSideViolations: 0,
    roadHazards: 0,
    openHazards: 0,
    activeCameras: 0,
    totalAlerts: 0,
    unacknowledgedAlerts: 0,
    totalDetections: 0,
  };

  const hasAnyData = m.totalDetections > 0 || m.roadHazards > 0 || m.collisionWarnings > 0;

  const kpiItems = [
    { label: 'Detected pedestrians', value: m.pedestrians, detail: 'Cumulative logged detections', accent: 'text-slate-100' },
    { label: 'Detected two-wheelers', value: m.twoWheelers, detail: 'Motorcycles & scooters', accent: 'text-slate-100' },
    { label: 'Total vehicles', value: m.vehicles, detail: 'Includes 2W, cars, buses, trucks', accent: 'text-slate-100' },
    { label: 'High-risk events', value: m.highRiskEvents, detail: 'Probabilistic proximity/TTC flags', accent: m.highRiskEvents > 0 ? 'text-red-400' : 'text-slate-100' },
    { label: 'Collision warnings', value: m.collisionWarnings, detail: 'Medium & high risk interactions', accent: m.collisionWarnings > 0 ? 'text-amber-400' : 'text-slate-100' },
    { label: 'Helmet violations', value: m.helmetViolations, detail: 'Pending/reviewed non-compliance', accent: m.helmetViolations > 0 ? 'text-amber-400' : 'text-slate-100' },
    { label: 'Road hazards', value: m.roadHazards, detail: `${m.openHazards} open requiring action`, accent: m.openHazards > 0 ? 'text-blue-400' : 'text-slate-100' },
    { label: 'Active cameras', value: m.activeCameras, detail: `${m.unacknowledgedAlerts} unacknowledged alerts`, accent: 'text-emerald-400' },
  ];

  const dailyData = {
    labels: (data?.dailyTrends ?? []).map((d) => d.date.slice(5)),
    datasets: [
      {
        label: 'Collision risks',
        data: (data?.dailyTrends ?? []).map((d) => d.collisions),
        borderColor: '#EF4444',
        backgroundColor: 'rgba(239, 68, 68, 0.14)',
        tension: 0.35,
        fill: true,
        borderWidth: 2,
        pointRadius: 3,
      },
      {
        label: 'Violations',
        data: (data?.dailyTrends ?? []).map((d) => d.violations),
        borderColor: '#F59E0B',
        backgroundColor: 'rgba(245, 158, 11, 0.1)',
        tension: 0.35,
        fill: true,
        borderWidth: 2,
        pointRadius: 3,
      },
      {
        label: 'Road hazards',
        data: (data?.dailyTrends ?? []).map((d) => d.hazards),
        borderColor: '#3B82F6',
        backgroundColor: 'rgba(59, 130, 246, 0.12)',
        tension: 0.35,
        fill: true,
        borderWidth: 2,
        pointRadius: 3,
      },
    ],
  };

  const dailyOptions: ChartOptions<'line'> = {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: {
        position: 'top',
        align: 'end',
        labels: { boxWidth: 10, boxHeight: 10, color: '#94A3B8', font: { size: 11 } },
      },
    },
    scales: {
      x: { grid: { color: CHART_GRID_COLOR }, ticks: { color: CHART_TICK_COLOR, font: { size: 11 } } },
      y: {
        beginAtZero: true,
        grid: { color: CHART_GRID_COLOR },
        ticks: { color: CHART_TICK_COLOR, precision: 0, font: { size: 11 } },
      },
    },
  };

  const riskCounts = data?.riskDistribution ?? { LOW: 0, MEDIUM: 0, HIGH: 0 };
  const totalRisk = riskCounts.LOW + riskCounts.MEDIUM + riskCounts.HIGH;
  const riskDoughnutData = {
    labels: ['Low risk', 'Medium risk', 'High risk'],
    datasets: [
      {
        data: totalRisk > 0 ? [riskCounts.LOW, riskCounts.MEDIUM, riskCounts.HIGH] : [1, 0, 0],
        backgroundColor: totalRisk > 0 ? ['#10B981', '#F59E0B', '#EF4444'] : ['#1E2D4A', '#1E2D4A', '#1E2D4A'],
        borderColor: '#0D1729',
        borderWidth: 2,
      },
    ],
  };

  const riskOptions: ChartOptions<'doughnut'> = {
    responsive: true,
    maintainAspectRatio: false,
    cutout: '68%',
    plugins: {
      legend: {
        position: 'bottom',
        labels: { boxWidth: 10, boxHeight: 10, color: '#94A3B8', font: { size: 11 }, padding: 14 },
      },
      tooltip: {
        enabled: totalRisk > 0,
      },
    },
  };

  const weeklyData = {
    labels: (data?.weeklyTrends ?? []).map((w) => w.label),
    datasets: [
      {
        label: 'Total incidents',
        data: (data?.weeklyTrends ?? []).map((w) => w.incidents),
        backgroundColor: '#2563EB',
        borderRadius: 4,
        maxBarThickness: 42,
      },
    ],
  };

  const barOptions: ChartOptions<'bar'> = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: { legend: { display: false } },
    scales: {
      x: { grid: { display: false }, ticks: { color: CHART_TICK_COLOR, font: { size: 11 } } },
      y: { beginAtZero: true, grid: { color: CHART_GRID_COLOR }, ticks: { color: CHART_TICK_COLOR, precision: 0, font: { size: 11 } } },
    },
  };

  const classLabels = (data?.classBreakdown ?? []).map((c) => c.vehicleType);
  const classValues = (data?.classBreakdown ?? []).map((c) => c.count);
  const classData = {
    labels: classLabels.length > 0 ? classLabels : ['No detections yet'],
    datasets: [
      {
        label: 'Detected vehicles',
        data: classValues.length > 0 ? classValues : [0],
        backgroundColor: '#3B82F6',
        borderRadius: 4,
        maxBarThickness: 22,
      },
    ],
  };

  const horizontalBarOptions: ChartOptions<'bar'> = {
    indexAxis: 'y',
    responsive: true,
    maintainAspectRatio: false,
    plugins: { legend: { display: false } },
    scales: {
      x: { beginAtZero: true, grid: { color: CHART_GRID_COLOR }, ticks: { color: CHART_TICK_COLOR, precision: 0, font: { size: 11 } } },
      y: { grid: { display: false }, ticks: { color: '#CBD5E1', font: { size: 11 } } },
    },
  };

  return (
    <div className="space-y-6">
      {/* Header action strip */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-white tracking-tight">Safety operations overview</h2>
          <p className="mt-1 text-sm text-slate-400">
            Live aggregates computed directly from SQLite detection, violation, collision-risk, and road-hazard tables.
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#0D1729] hover:bg-[#121F38] border border-[#1E2D4A] text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh data
          </button>
          <button
            type="button"
            onClick={() => onNavigate('monitor')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white transition-colors whitespace-nowrap"
          >
            <Video className="w-3.5 h-3.5" />
            Open live monitor
          </button>
        </div>
      </div>

      {/* Empty-state guidance banner (only when DB has zero detections) */}
      {!hasAnyData && (
        <div className="rounded-lg bg-[#0D1729] border border-blue-500/30 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-white">Database ready — no detections logged yet</h3>
            <p className="mt-1 text-xs text-slate-400 leading-relaxed max-w-2xl">
              RoadShield AI starts with zero hardcoded stats. Open the Live Monitor to analyze your webcam, upload a traffic video or image, or run real AI vision detection on the included sample CCTV scenes.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('monitor')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white whitespace-nowrap shrink-0"
          >
            Run first analysis
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 8-KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {kpiItems.map((item) => (
          <div
            key={item.label}
            className="rounded-lg bg-[#0D1729] border border-[#1E2D4A] p-4 flex flex-col justify-between"
          >
            <span className="text-xs text-slate-400 font-medium">{item.label}</span>
            <span className={`mt-2.5 font-mono text-2xl font-semibold tabular-nums tracking-tight ${item.accent}`}>
              {item.value.toLocaleString()}
            </span>
            <span className="mt-1.5 text-[11px] text-slate-500 truncate">{item.detail}</span>
          </div>
        ))}
      </div>

      {/* Primary Charts Row */}
      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 rounded-lg bg-[#0D1729] border border-[#1E2D4A] p-5">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-white">Daily incident trends (last 7 days)</h3>
            <p className="text-xs text-slate-400 mt-0.5">Collision risks, flagged violations, and road hazards recorded per day</p>
          </div>
          <div className="h-64">
            <Line data={dailyData} options={dailyOptions} />
          </div>
        </div>

        <div className="lg:col-span-4 rounded-lg bg-[#0D1729] border border-[#1E2D4A] p-5 flex flex-col">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-white">Collision risk distribution</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              {totalRisk > 0 ? `${totalRisk} evaluated pair interaction(s)` : 'No risk interactions evaluated yet'}
            </p>
          </div>
          <div className="h-64 flex-1">
            <Doughnut data={riskDoughnutData} options={riskOptions} />
          </div>
        </div>
      </div>

      {/* Secondary Charts Row */}
      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 rounded-lg bg-[#0D1729] border border-[#1E2D4A] p-5">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-white">Weekly incident trends (4 weeks)</h3>
            <p className="text-xs text-slate-400 mt-0.5">Combined risks, traffic violations, and surface hazards</p>
          </div>
          <div className="h-52">
            <Bar data={weeklyData} options={barOptions} />
          </div>
        </div>

        <div className="lg:col-span-6 rounded-lg bg-[#0D1729] border border-[#1E2D4A] p-5">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-white">Detected vehicle classes</h3>
            <p className="text-xs text-slate-400 mt-0.5">Distribution of tracked motorcycles, scooters, cars, buses, and trucks</p>
          </div>
          <div className="h-52">
            <Bar data={classData} options={horizontalBarOptions} />
          </div>
        </div>
      </div>

      {/* Recent Incidents Table */}
      <div className="rounded-lg bg-[#0D1729] border border-[#1E2D4A] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#1E2D4A] flex items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-white">Recent incidents</h3>
            <p className="text-xs text-slate-400 mt-0.5">Latest recorded collision risks, violations, and road hazards</p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('incidents')}
            className="text-xs font-medium text-blue-400 hover:text-blue-300 whitespace-nowrap"
          >
            View all incidents
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1E2D4A] text-[11px] font-medium text-slate-400">
                <th className="py-3 px-5">Type</th>
                <th className="py-3 px-4">Severity</th>
                <th className="py-3 px-4">Camera &amp; location</th>
                <th className="py-3 px-4">Summary</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-5 text-right">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2D4A]/70 text-xs">
              {(data?.recentIncidents ?? []).length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 px-5 text-center text-slate-500">
                    No incidents recorded yet. Run frame analysis in Live Monitor to populate real records.
                  </td>
                </tr>
              ) : (
                (data?.recentIncidents ?? []).map((inc) => (
                  <tr key={inc.id} className="hover:bg-[#111D33] transition-colors">
                    <td className="py-3 px-5 whitespace-nowrap">
                      <span className="font-medium text-slate-100">
                        {inc.eventType === 'collision_risk'
                          ? 'Collision risk'
                          : inc.eventType === 'traffic_violation'
                            ? 'Violation'
                            : 'Road hazard'}
                      </span>
                      <span className="text-slate-500 mx-1.5" aria-hidden="true">·</span>
                      <span className="text-slate-400 font-mono text-[11px]">{inc.subType.replace(/_/g, ' ')}</span>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap font-mono font-medium">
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
                      <span className="text-slate-200">{inc.location}</span>
                    </td>
                    <td className="py-3 px-4 max-w-xs truncate text-slate-300">{inc.summary}</td>
                    <td className="py-3 px-4 whitespace-nowrap font-mono text-[11px] text-slate-300">
                      {inc.status.replace(/_/g, ' ')}
                    </td>
                    <td className="py-3 px-5 text-right whitespace-nowrap font-mono text-[11px] text-slate-400 tabular-nums">
                      {new Date(inc.createdAt).toLocaleString()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
