import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CheckCheck, Plus, Save, Trash2 } from 'lucide-react';
import { api } from '../lib/api.ts';
import type { AlertItem, AuthUser, Camera, RiskThresholds, UserRole } from '../types.ts';

interface AlertsAndCamerasViewProps {
  cameras: Camera[];
  user: AuthUser;
  refreshSignal: number;
  onCamerasChanged: () => void;
  onDataMutated: () => void;
}

export function AlertsAndCamerasView({
  cameras,
  user,
  refreshSignal,
  onCamerasChanged,
  onDataMutated,
}: AlertsAndCamerasViewProps) {
  const isAdmin = user.role === 'admin';
  const canOperate = user.role === 'admin' || user.role === 'operator';

  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [retentionDays, setRetentionDays] = useState(30);
  const [thresholds, setThresholds] = useState<RiskThresholds | null>(null);
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Add camera form
  const [camName, setCamName] = useState('');
  const [camLocation, setCamLocation] = useState('');
  const [camSource, setCamSource] = useState<'rtsp' | 'upload' | 'webcam'>('rtsp');
  const [camUrl, setCamUrl] = useState('');
  const [camScale, setCamScale] = useState('');
  const [camSchoolZone, setCamSchoolZone] = useState(false);

  // Add user form
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserRole, setNewUserRole] = useState<UserRole>('operator');

  const loadAll = useCallback(async () => {
    try {
      const [altRes, setRes] = await Promise.all([
        api.get<{ alerts: AlertItem[] }>('/api/alerts'),
        api.get<{ retentionDays: number; riskThresholds: RiskThresholds }>('/api/settings'),
      ]);
      setAlerts(altRes.alerts);
      setRetentionDays(setRes.retentionDays);
      setThresholds(setRes.riskThresholds);

      if (isAdmin) {
        const uRes = await api.get<{ users: AuthUser[] }>('/api/users');
        setUsers(uRes.users);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load settings and alerts.');
    }
  }, [isAdmin]);

  useEffect(() => {
    void loadAll();
  }, [loadAll, refreshSignal]);

  async function ackAlert(id: string) {
    if (!canOperate) return;
    await api.patch(`/api/alerts/${id}/ack`);
    await loadAll();
    onDataMutated();
  }

  async function ackAll() {
    if (!canOperate) return;
    await api.post('/api/alerts/ack-all');
    await loadAll();
    onDataMutated();
  }

  async function handleAddCamera(e: FormEvent) {
    e.preventDefault();
    if (!canOperate) return;
    setError(null);
    setStatusMsg(null);
    try {
      await api.post('/api/cameras', {
        name: camName,
        location: camLocation,
        sourceType: camSource,
        streamUrl: camUrl || null,
        metersPerPixel: camScale ? Number(camScale) : null,
        isSchoolZone: camSchoolZone,
      });
      setCamName('');
      setCamLocation('');
      setCamUrl('');
      setCamScale('');
      setCamSchoolZone(false);
      setStatusMsg('Camera added.');
      onCamerasChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add camera.');
    }
  }

  async function updateCameraCalibration(cam: Camera, value: string) {
    if (!canOperate) return;
    try {
      const mpp = value.trim() === '' ? null : Number(value);
      await api.patch(`/api/cameras/${cam.id}`, { metersPerPixel: mpp });
      setStatusMsg(`Updated calibration for ${cam.name}.`);
      onCamerasChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update camera.');
    }
  }

  async function saveSettings() {
    if (!isAdmin || !thresholds) return;
    setError(null);
    setStatusMsg(null);
    try {
      await api.patch('/api/settings', { retentionDays, riskThresholds: thresholds });
      setStatusMsg('Risk thresholds and data retention settings saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings.');
    }
  }

  async function runPurge() {
    if (!isAdmin) return;
    setError(null);
    setStatusMsg(null);
    try {
      const res = await api.post<{ deleted: Record<string, number>; retentionDays: number }>('/api/retention/purge', {
        days: retentionDays,
      });
      const total = Object.values(res.deleted).reduce((sum, v) => sum + v, 0);
      setStatusMsg(`Purged ${total} record(s) older than ${res.retentionDays} day(s).`);
      await loadAll();
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Purge failed.');
    }
  }

  async function handleAddUser(e: FormEvent) {
    e.preventDefault();
    if (!isAdmin) return;
    setError(null);
    setStatusMsg(null);
    try {
      await api.post('/api/users', {
        name: newUserName,
        email: newUserEmail,
        password: newUserPassword,
        role: newUserRole,
      });
      setNewUserName('');
      setNewUserEmail('');
      setNewUserPassword('');
      setStatusMsg('User account created.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create user.');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-white tracking-tight">Alerts, cameras &amp; settings</h2>
          <p className="mt-1 text-sm text-slate-400">
            Review deduplicated alert history, configure camera speed calibration, adjust risk thresholds, and manage retention and access.
          </p>
        </div>
        {canOperate && alerts.some((a) => a.acknowledged === 0) && (
          <button
            type="button"
            onClick={ackAll}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white whitespace-nowrap"
          >
            <CheckCheck className="w-3.5 h-3.5" />
            Acknowledge all
          </button>
        )}
      </div>

      {error && (
        <div className="rounded-lg bg-red-950/50 border border-red-800/70 px-4 py-3 text-xs text-red-200">{error}</div>
      )}
      {statusMsg && (
        <div className="rounded-lg bg-emerald-950/50 border border-emerald-800/70 px-4 py-3 text-xs text-emerald-200">{statusMsg}</div>
      )}

      {/* Alert History */}
      <div className="rounded-lg bg-[#0D1729] border border-[#1E2D4A] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#1E2D4A] flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-white">Alert history ({alerts.length})</h3>
            <p className="text-xs text-slate-400 mt-0.5">Repeated triggers for the same continuous track pair are suppressed during the cooldown window.</p>
          </div>
        </div>
        <div className="divide-y divide-[#1E2D4A]/70 max-h-80 overflow-y-auto text-xs">
          {alerts.length === 0 ? (
            <div className="p-10 text-center text-slate-500">No alerts generated yet.</div>
          ) : (
            alerts.map((alt) => (
              <div key={alt.id} className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#111D33]">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-100">{alt.title}</span>
                    <span className="text-slate-600">·</span>
                    <span
                      className={`font-mono text-[11px] font-semibold ${
                        alt.severity === 'HIGH' ? 'text-red-400' : alt.severity === 'MEDIUM' ? 'text-amber-400' : 'text-emerald-400'
                      }`}
                    >
                      {alt.severity}
                    </span>
                    <span className="text-slate-600">·</span>
                    <span className="font-mono text-[11px] text-slate-400">{alt.location}</span>
                  </div>
                  <p className="mt-1 text-slate-400">{alt.message}</p>
                  <p className="mt-1 text-[11px] font-mono text-slate-500 tabular-nums">
                    {new Date(alt.createdAt).toLocaleString()}
                    {alt.acknowledged ? ` · Acknowledged by ${alt.acknowledgedBy ?? 'operator'}` : ''}
                  </p>
                </div>
                {canOperate && !alt.acknowledged && (
                  <button
                    type="button"
                    onClick={() => ackAlert(alt.id)}
                    className="px-3 py-1.5 rounded-lg bg-[#162440] hover:bg-[#1E3156] text-xs font-medium text-white shrink-0 whitespace-nowrap"
                  >
                    Acknowledge
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {/* Cameras & Calibration */}
      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 rounded-lg bg-[#0D1729] border border-[#1E2D4A] overflow-hidden">
          <div className="px-5 py-4 border-b border-[#1E2D4A]">
            <h3 className="text-sm font-semibold text-white">Camera feeds &amp; speed calibration</h3>
            <p className="text-xs text-slate-400 mt-0.5">Vehicle speed (km/h) is only computed when meters-per-pixel calibration is provided.</p>
          </div>
          <div className="divide-y divide-[#1E2D4A]/70 text-xs">
            {cameras.map((cam) => (
              <div key={cam.id} className="px-5 py-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-medium text-slate-100">{cam.name}</div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    {cam.location} · {cam.sourceType}
                    {cam.isSchoolZone ? ' · School zone' : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-[11px] text-slate-400">m/px:</label>
                  <input
                    type="number"
                    step="0.001"
                    min="0"
                    disabled={!canOperate}
                    defaultValue={cam.metersPerPixel ?? ''}
                    placeholder="Uncal."
                    onBlur={(e) => {
                      const nextVal = e.target.value.trim();
                      const prevVal = cam.metersPerPixel !== null ? String(cam.metersPerPixel) : '';
                      if (nextVal !== prevVal) {
                        void updateCameraCalibration(cam, nextVal);
                      }
                    }}
                    className="w-24 h-8 px-2 rounded bg-[#070E1A] border border-[#1E2D4A] font-mono text-[11px] text-white"
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Add Camera */}
        <form onSubmit={handleAddCamera} className="lg:col-span-5 rounded-lg bg-[#0D1729] border border-[#1E2D4A] p-5 space-y-3 text-xs">
          <h3 className="text-sm font-semibold text-white">Add camera profile</h3>
          <input
            type="text"
            required
            disabled={!canOperate}
            value={camName}
            onChange={(e) => setCamName(e.target.value)}
            placeholder="Camera name (e.g. CAM-05 · Bridge North)"
            className="w-full h-9 px-3 rounded-lg bg-[#070E1A] border border-[#1E2D4A] text-white"
          />
          <input
            type="text"
            required
            disabled={!canOperate}
            value={camLocation}
            onChange={(e) => setCamLocation(e.target.value)}
            placeholder="Location / intersection"
            className="w-full h-9 px-3 rounded-lg bg-[#070E1A] border border-[#1E2D4A] text-white"
          />
          <div className="grid grid-cols-2 gap-3">
            <select
              disabled={!canOperate}
              value={camSource}
              onChange={(e) => setCamSource(e.target.value as 'rtsp' | 'upload' | 'webcam')}
              className="h-9 px-3 rounded-lg bg-[#070E1A] border border-[#1E2D4A] text-white"
            >
              <option value="rtsp">CCTV / Snapshot</option>
              <option value="upload">Uploaded Video</option>
              <option value="webcam">Webcam</option>
            </select>
            <input
              type="number"
              step="0.001"
              min="0"
              disabled={!canOperate}
              value={camScale}
              onChange={(e) => setCamScale(e.target.value)}
              placeholder="m/px (optional)"
              className="h-9 px-3 rounded-lg bg-[#070E1A] border border-[#1E2D4A] text-white font-mono"
            />
          </div>
          <input
            type="text"
            disabled={!canOperate}
            value={camUrl}
            onChange={(e) => setCamUrl(e.target.value)}
            placeholder="Optional snapshot URL (https://...)"
            className="w-full h-9 px-3 rounded-lg bg-[#070E1A] border border-[#1E2D4A] text-white"
          />
          <label className="flex items-center gap-2 text-slate-300">
            <input
              type="checkbox"
              disabled={!canOperate}
              checked={camSchoolZone}
              onChange={(e) => setCamSchoolZone(e.target.checked)}
              className="rounded border-slate-600"
            />
            Designate as school-zone camera
          </label>
          {canOperate && (
            <button
              type="submit"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white"
            >
              <Plus className="w-3.5 h-3.5" />
              Add camera
            </button>
          )}
        </form>
      </div>

      {/* Admin Controls: Risk Thresholds, Data Retention & Users */}
      {isAdmin && thresholds && (
        <div className="grid lg:grid-cols-12 gap-6">
          <div className="lg:col-span-6 rounded-lg bg-[#0D1729] border border-[#1E2D4A] p-5 space-y-4 text-xs">
            <h3 className="text-sm font-semibold text-white">Risk thresholds &amp; data retention</h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-400 mb-1">High-risk TTC (sec)</label>
                <input
                  type="number"
                  step="0.1"
                  min="0.5"
                  value={thresholds.highRiskTtcSeconds}
                  onChange={(e) => setThresholds({ ...thresholds, highRiskTtcSeconds: Number(e.target.value) })}
                  className="w-full h-9 px-3 rounded-lg bg-[#070E1A] border border-[#1E2D4A] font-mono text-white"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Medium-risk TTC (sec)</label>
                <input
                  type="number"
                  step="0.1"
                  min="1"
                  value={thresholds.mediumRiskTtcSeconds}
                  onChange={(e) => setThresholds({ ...thresholds, mediumRiskTtcSeconds: Number(e.target.value) })}
                  className="w-full h-9 px-3 rounded-lg bg-[#070E1A] border border-[#1E2D4A] font-mono text-white"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Alert cooldown (sec)</label>
                <input
                  type="number"
                  min="5"
                  value={thresholds.alertCooldownSeconds}
                  onChange={(e) => setThresholds({ ...thresholds, alertCooldownSeconds: Number(e.target.value) })}
                  className="w-full h-9 px-3 rounded-lg bg-[#070E1A] border border-[#1E2D4A] font-mono text-white"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Retention window (days)</label>
                <input
                  type="number"
                  min="1"
                  max="3650"
                  value={retentionDays}
                  onChange={(e) => setRetentionDays(Number(e.target.value))}
                  className="w-full h-9 px-3 rounded-lg bg-[#070E1A] border border-[#1E2D4A] font-mono text-white"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={saveSettings}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white"
              >
                <Save className="w-3.5 h-3.5" />
                Save settings
              </button>
              <button
                type="button"
                onClick={runPurge}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#162440] hover:bg-red-950/60 border border-[#1E2D4A] hover:border-red-800/60 text-xs font-medium text-slate-200 hover:text-red-200"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Purge expired records
              </button>
            </div>
          </div>

          <div className="lg:col-span-6 rounded-lg bg-[#0D1729] border border-[#1E2D4A] p-5 space-y-4 text-xs">
            <h3 className="text-sm font-semibold text-white">User access control ({users.length})</h3>
            <div className="divide-y divide-[#1E2D4A]/70 max-h-40 overflow-y-auto">
              {users.map((u) => (
                <div key={u.id} className="py-2 flex items-center justify-between gap-2">
                  <div>
                    <span className="font-medium text-slate-100">{u.name}</span>
                    <span className="text-slate-500 ml-2">{u.email}</span>
                  </div>
                  <span className="font-mono text-[11px] text-blue-400">{u.role}</span>
                </div>
              ))}
            </div>
            <form onSubmit={handleAddUser} className="pt-3 border-t border-[#1E2D4A] grid sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                required
                value={newUserName}
                onChange={(e) => setNewUserName(e.target.value)}
                placeholder="Full name"
                className="h-9 px-3 rounded-lg bg-[#070E1A] border border-[#1E2D4A] text-white"
              />
              <input
                type="email"
                required
                value={newUserEmail}
                onChange={(e) => setNewUserEmail(e.target.value)}
                placeholder="Email address"
                className="h-9 px-3 rounded-lg bg-[#070E1A] border border-[#1E2D4A] text-white"
              />
              <input
                type="password"
                required
                minLength={8}
                value={newUserPassword}
                onChange={(e) => setNewUserPassword(e.target.value)}
                placeholder="Password (8+ chars)"
                className="h-9 px-3 rounded-lg bg-[#070E1A] border border-[#1E2D4A] text-white"
              />
              <select
                value={newUserRole}
                onChange={(e) => setNewUserRole(e.target.value as UserRole)}
                className="h-9 px-3 rounded-lg bg-[#070E1A] border border-[#1E2D4A] text-white"
              >
                <option value="operator">operator</option>
                <option value="viewer">viewer</option>
                <option value="admin">admin</option>
              </select>
              <button
                type="submit"
                className="sm:col-span-2 h-9 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white"
              >
                Add user
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
