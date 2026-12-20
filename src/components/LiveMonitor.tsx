import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  Camera as CameraIcon,
  Globe,
  Play,
  RotateCcw,
  Square,
  Upload,
  Volume2,
  VolumeX,
  AlertTriangle,
  Scan,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { SAMPLE_SCENES } from '../lib/samples.ts';
import type { AlertItem, AnalysisResponse, Camera, TrackedDetection, UserRole } from '../types.ts';

interface LiveMonitorProps {
  cameras: Camera[];
  userRole: UserRole;
  audioEnabled: boolean;
  onToggleAudio: () => void;
  onNewAlerts: (alerts: AlertItem[]) => void;
  onDataMutated: () => void;
}

type SourceMode = 'sample' | 'webcam' | 'upload' | 'url';

const CLASS_COLORS: Record<string, string> = {
  pedestrian: '#38BDF8',
  motorcycle: '#F59E0B',
  scooter: '#FBBF24',
  car: '#3B82F6',
  bus: '#818CF8',
  truck: '#A78BFA',
};

const HAZARD_COLORS: Record<string, string> = {
  pothole: '#EF4444',
  obstruction: '#F97316',
  waterlogging: '#06B6D4',
};

export function LiveMonitor({
  cameras,
  userRole,
  audioEnabled,
  onToggleAudio,
  onNewAlerts,
  onDataMutated,
}: LiveMonitorProps) {
  const canOperate = userRole === 'admin' || userRole === 'operator';

  const [sourceMode, setSourceMode] = useState<SourceMode>('sample');
  const [selectedSampleId, setSelectedSampleId] = useState(SAMPLE_SCENES[0].id);
  const [selectedCameraId, setSelectedCameraId] = useState<string>(
    cameras.find((c) => c.id === SAMPLE_SCENES[0].cameraId)?.id ?? cameras[0]?.id ?? 'cam-school-01',
  );
  const [snapshotUrl, setSnapshotUrl] = useState('');
  const [intervalSec, setIntervalSec] = useState(4);

  const [uploadedKind, setUploadedKind] = useState<'image' | 'video' | null>(null);
  const [uploadedObjectUrl, setUploadedObjectUrl] = useState<string | null>(null);
  const [uploadedName, setUploadedName] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const [webcamActive, setWebcamActive] = useState(false);
  const [monitoring, setMonitoring] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [frameIndex, setFrameIndex] = useState(0);
  const [result, setResult] = useState<AnalysisResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const analyzingRef = useRef(false);
  const frameIndexRef = useRef(0);

  const selectedSample = SAMPLE_SCENES.find((s) => s.id === selectedSampleId) ?? SAMPLE_SCENES[0];
  const activeCamera = cameras.find((c) => c.id === selectedCameraId) ?? cameras[0];

  const stopWebcam = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current && sourceMode === 'webcam') {
      videoRef.current.srcObject = null;
    }
    setWebcamActive(false);
  }, [sourceMode]);

  const stopMonitoring = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setMonitoring(false);
  }, []);

  useEffect(() => {
    return () => {
      stopMonitoring();
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (uploadedObjectUrl) {
        URL.revokeObjectURL(uploadedObjectUrl);
      }
    };
  }, [stopMonitoring, uploadedObjectUrl]);

  // Draw bounding boxes, track trails, crossing zones, hazards, and collision risk links onto overlay canvas
  const drawOverlay = useCallback((analysis: AnalysisResponse | null) => {
    const canvas = overlayCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = canvas.width;
    const height = canvas.height;
    ctx.clearRect(0, 0, width, height);

    if (!analysis) return;

    const sx = (xNorm: number) => (xNorm / 1000) * width;
    const sy = (yNorm: number) => (yNorm / 1000) * height;

    // 1. Designated crossing zone
    if (analysis.crossingZone) {
      const z = analysis.crossingZone;
      ctx.save();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
      ctx.fillStyle = 'rgba(56, 189, 248, 0.08)';
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 6]);
      ctx.fillRect(sx(z.xmin), sy(z.ymin), sx(z.xmax - z.xmin), sy(z.ymax - z.ymin));
      ctx.strokeRect(sx(z.xmin), sy(z.ymin), sx(z.xmax - z.xmin), sy(z.ymax - z.ymin));
      ctx.setLineDash([]);
      ctx.font = '600 11px "IBM Plex Mono", monospace';
      ctx.fillStyle = '#38BDF8';
      ctx.fillText('Crossing zone', sx(z.xmin) + 6, Math.max(14, sy(z.ymin) + 14));
      ctx.restore();
    }

    // 2. Collision risk connector lines
    const byTrack = new Map<string, TrackedDetection>(analysis.detections.map((d) => [d.trackId, d]));
    for (const risk of analysis.collisionRisks) {
      if (risk.riskLevel === 'LOW') continue;
      const a = byTrack.get(risk.primaryTrackId);
      const b = byTrack.get(risk.secondaryTrackId);
      if (!a || !b) continue;
      ctx.save();
      ctx.strokeStyle = risk.riskLevel === 'HIGH' ? '#EF4444' : '#F59E0B';
      ctx.lineWidth = risk.riskLevel === 'HIGH' ? 3 : 2;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(sx(a.centroidX), sy(a.bbox.ymax));
      ctx.lineTo(sx(b.centroidX), sy(b.bbox.ymax));
      ctx.stroke();
      ctx.setLineDash([]);
      const midX = (sx(a.centroidX) + sx(b.centroidX)) / 2;
      const midY = (sy(a.bbox.ymax) + sy(b.bbox.ymax)) / 2;
      const tag = risk.estimatedTtcSeconds !== null ? `${risk.riskLevel} · TTC ${risk.estimatedTtcSeconds}s` : `${risk.riskLevel} RISK`;
      ctx.font = '600 11px "IBM Plex Mono", monospace';
      const tw = ctx.measureText(tag).width + 10;
      ctx.fillStyle = risk.riskLevel === 'HIGH' ? 'rgba(185, 28, 28, 0.92)' : 'rgba(180, 83, 9, 0.92)';
      ctx.fillRect(midX - tw / 2, midY - 11, tw, 20);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(tag, midX - tw / 2 + 5, midY + 3);
      ctx.restore();
    }

    // 3. Road hazard boxes
    for (const haz of analysis.hazards) {
      const color = HAZARD_COLORS[haz.hazardType] ?? '#EF4444';
      const x = sx(haz.bbox.xmin);
      const y = sy(haz.bbox.ymin);
      const w = sx(haz.bbox.xmax - haz.bbox.xmin);
      const h = sy(haz.bbox.ymax - haz.bbox.ymin);

      ctx.save();
      ctx.strokeStyle = color;
      ctx.fillStyle = `${color}22`;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([5, 3]);
      ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x, y, w, h);
      ctx.setLineDash([]);

      const label = `HAZARD: ${haz.hazardType} (${Math.round(haz.confidence * 100)}%)`;
      ctx.font = '600 11px "IBM Plex Mono", monospace';
      const tw = ctx.measureText(label).width + 10;
      const ly = Math.max(0, y - 20);
      ctx.fillStyle = color;
      ctx.fillRect(x, ly, tw, 20);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(label, x + 5, ly + 14);
      ctx.restore();
    }

    // 4. Tracked pedestrian & vehicle boxes + motion trails
    for (const det of analysis.detections) {
      const isViolation = det.helmetStatus === 'no_helmet' || det.wrongSide;
      const color = isViolation ? '#EF4444' : (CLASS_COLORS[det.objectClass] ?? '#3B82F6');
      const x = sx(det.bbox.xmin);
      const y = sy(det.bbox.ymin);
      const w = sx(det.bbox.xmax - det.bbox.xmin);
      const h = sy(det.bbox.ymax - det.bbox.ymin);

      // Trail polyline
      if (det.trail && det.trail.length >= 2) {
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.globalAlpha = 0.7;
        ctx.beginPath();
        det.trail.forEach((pt, idx) => {
          if (idx === 0) ctx.moveTo(sx(pt.x), sy(pt.y));
          else ctx.lineTo(sx(pt.x), sy(pt.y));
        });
        ctx.stroke();
        ctx.restore();
      }

      // Bounding box
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.strokeRect(x, y, w, h);

      // Label tag
      const parts = [det.trackId, det.objectClass, `${Math.round(det.confidence * 100)}%`];
      if (det.helmetStatus === 'no_helmet') parts.push('NO HELMET');
      if (det.wrongSide) parts.push('WRONG SIDE');
      if (det.speedKmh !== null) parts.push(`${det.speedKmh} km/h`);

      const label = parts.join(' ');
      ctx.font = '600 11px "IBM Plex Mono", monospace';
      const tw = ctx.measureText(label).width + 10;
      const ly = y > 20 ? y - 20 : y + h;
      ctx.fillStyle = color;
      ctx.fillRect(x, Math.min(height - 20, Math.max(0, ly)), Math.min(tw, width - x), 19);
      ctx.fillStyle = '#070E1A';
      ctx.fillText(label, x + 5, Math.min(height - 6, Math.max(14, ly + 13)));
      ctx.restore();
    }
  }, []);

  useEffect(() => {
    drawOverlay(result);
  }, [result, drawOverlay]);

  async function startWebcam() {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Camera access is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'environment' },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setWebcamActive(true);
      const webcamCam = cameras.find((c) => c.sourceType === 'webcam');
      if (webcamCam) setSelectedCameraId(webcamCam.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start webcam. Check camera permission.');
    }
  }

  async function handleFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    stopMonitoring();
    stopWebcam();

    const localUrl = URL.createObjectURL(file);
    if (uploadedObjectUrl) {
      URL.revokeObjectURL(uploadedObjectUrl);
    }

    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('media', file);
      const res = await api.post<{ kind: 'image' | 'video'; originalName: string }>('/api/upload', formData);
      setUploadedKind(res.kind);
      setUploadedObjectUrl(localUrl);
      setUploadedName(res.originalName);
      setResult(null);
      await api.post('/api/tracker/reset', { cameraId: selectedCameraId });
    } catch (err) {
      URL.revokeObjectURL(localUrl);
      setError(err instanceof Error ? err.message : 'File upload failed.');
    } finally {
      setUploading(false);
    }
  }

  const captureElementBase64 = useCallback((): { base64: string; width: number } | null => {
    const cap = captureCanvasRef.current;
    if (!cap) return null;
    const ctx = cap.getContext('2d');
    if (!ctx) return null;

    let el: HTMLVideoElement | HTMLImageElement | null = null;
    let w = 0;
    let h = 0;

    if ((sourceMode === 'webcam' || (sourceMode === 'upload' && uploadedKind === 'video')) && videoRef.current) {
      el = videoRef.current;
      w = el.videoWidth;
      h = el.videoHeight;
    } else if (sourceMode === 'upload' && uploadedKind === 'image' && imageRef.current) {
      el = imageRef.current;
      w = el.naturalWidth;
      h = el.naturalHeight;
    }

    if (!el || w === 0 || h === 0) return null;

    // Resize large frames to <= 1280px wide for crisp detection & fast API transfer
    const scale = Math.min(1, 1280 / w);
    cap.width = Math.round(w * scale);
    cap.height = Math.round(h * scale);
    ctx.drawImage(el, 0, 0, cap.width, cap.height);
    return { base64: cap.toDataURL('image/jpeg', 0.86), width: cap.width };
  }, [sourceMode, uploadedKind]);

  const runAnalysis = useCallback(async () => {
    if (!canOperate || analyzingRef.current) return;
    analyzingRef.current = true;
    setAnalyzing(true);
    setError(null);

    try {
      const nextFrame = frameIndexRef.current + 1;
      frameIndexRef.current = nextFrame;
      setFrameIndex(nextFrame);

      let payload: Record<string, unknown> = {
        cameraId: selectedCameraId,
        frameIndex: nextFrame,
        sourceLabel: sourceMode,
        timestampMs: Date.now(),
      };

      if (sourceMode === 'sample') {
        payload.sampleFilename = selectedSample.filename;
        payload.frameWidthPx = 1280;
      } else if (sourceMode === 'url') {
        if (!snapshotUrl.trim()) {
          throw new Error('Enter a valid http(s) CCTV snapshot image URL.');
        }
        payload.snapshotUrl = snapshotUrl.trim();
        payload.frameWidthPx = 1280;
      } else {
        const cap = captureElementBase64();
        if (!cap) {
          throw new Error(
            sourceMode === 'webcam'
              ? 'Start the webcam feed before running frame analysis.'
              : 'Upload a traffic image or video before running analysis.',
          );
        }
        payload.imageBase64 = cap.base64;
        payload.frameWidthPx = cap.width;
      }

      const data = await api.post<AnalysisResponse>('/api/analyze', payload);
      setResult(data);
      if (data.alertsEmitted.length > 0) {
        onNewAlerts(data.alertsEmitted);
      }
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Frame analysis failed.');
      stopMonitoring();
    } finally {
      analyzingRef.current = false;
      setAnalyzing(false);
    }
  }, [
    canOperate,
    selectedCameraId,
    sourceMode,
    selectedSample.filename,
    snapshotUrl,
    captureElementBase64,
    onNewAlerts,
    onDataMutated,
    stopMonitoring,
  ]);

  function startMonitoring() {
    if (!canOperate) return;
    if (sourceMode === 'webcam' && !webcamActive) {
      setError('Click "Enable webcam" first.');
      return;
    }
    if (sourceMode === 'upload' && !uploadedObjectUrl) {
      setError('Upload a video or image file first.');
      return;
    }
    setMonitoring(true);
    void runAnalysis();
    if (sourceMode === 'webcam' || (sourceMode === 'upload' && uploadedKind === 'video')) {
      timerRef.current = window.setInterval(() => {
        void runAnalysis();
      }, intervalSec * 1000);
    } else {
      // Static images/snapshots only need a single pass unless user clicks again
      setMonitoring(false);
    }
  }

  async function handleResetTracker() {
    setResult(null);
    frameIndexRef.current = 0;
    setFrameIndex(0);
    if (canOperate) {
      await api.post('/api/tracker/reset', { cameraId: selectedCameraId });
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-white tracking-tight">Live video monitoring</h2>
          <p className="mt-1 text-sm text-slate-400">
            Analyze webcam streams, uploaded traffic videos/images, CCTV snapshots, or sample scenes with persistent object tracking and risk estimation.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onToggleAudio}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-[#0D1729] hover:bg-[#121F38] border border-[#1E2D4A] text-xs font-medium text-slate-200 whitespace-nowrap"
          >
            {audioEnabled ? <Volume2 className="w-3.5 h-3.5 text-blue-400" /> : <VolumeX className="w-3.5 h-3.5 text-slate-500" />}
            {audioEnabled ? 'Audio alerts on' : 'Audio muted'}
          </button>
          <button
            type="button"
            onClick={handleResetTracker}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-[#0D1729] hover:bg-[#121F38] border border-[#1E2D4A] text-xs font-medium text-slate-200 whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset tracks
          </button>
        </div>
      </div>

      {/* Source mode toolbar */}
      <div className="rounded-lg bg-[#0D1729] border border-[#1E2D4A] p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#070E1A] border border-[#1E2D4A]">
          {[
            { id: 'sample' as const, label: 'Sample CCTV', icon: Scan },
            { id: 'webcam' as const, label: 'Webcam', icon: CameraIcon },
            { id: 'upload' as const, label: 'Upload video/image', icon: Upload },
            { id: 'url' as const, label: 'Snapshot URL', icon: Globe },
          ].map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  stopMonitoring();
                  if (tab.id !== 'webcam') stopWebcam();
                  setSourceMode(tab.id);
                  setError(null);
                  setResult(null);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  sourceMode === tab.id ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <label htmlFor="monitor-camera" className="text-xs text-slate-400 whitespace-nowrap">
              Camera profile
            </label>
            <select
              id="monitor-camera"
              value={selectedCameraId}
              onChange={(e) => setSelectedCameraId(e.target.value)}
              className="h-9 px-3 rounded-lg bg-[#070E1A] border border-[#1E2D4A] text-xs text-slate-100 focus:outline-none focus:border-blue-500"
            >
              {cameras.map((cam) => (
                <option key={cam.id} value={cam.id}>
                  {cam.name}
                </option>
              ))}
            </select>
          </div>

          {(sourceMode === 'webcam' || (sourceMode === 'upload' && uploadedKind === 'video')) && (
            <div className="flex items-center gap-2">
              <label htmlFor="monitor-interval" className="text-xs text-slate-400 whitespace-nowrap">
                Cadence
              </label>
              <select
                id="monitor-interval"
                value={intervalSec}
                onChange={(e) => setIntervalSec(Number(e.target.value))}
                disabled={monitoring}
                className="h-9 px-2.5 rounded-lg bg-[#070E1A] border border-[#1E2D4A] text-xs text-slate-100 font-mono"
              >
                <option value={3}>Every 3s</option>
                <option value={4}>Every 4s</option>
                <option value={6}>Every 6s</option>
                <option value={10}>Every 10s</option>
              </select>
            </div>
          )}

          {!canOperate ? (
            <span className="text-xs text-amber-400">Read-only viewer role</span>
          ) : monitoring ? (
            <button
              type="button"
              onClick={stopMonitoring}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white whitespace-nowrap"
            >
              <Square className="w-3.5 h-3.5" />
              Stop monitoring
            </button>
          ) : (
            <button
              type="button"
              onClick={startMonitoring}
              disabled={analyzing || uploading}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:bg-blue-800 text-xs font-semibold text-white whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              {analyzing
                ? 'Analyzing frame...'
                : sourceMode === 'webcam' || (sourceMode === 'upload' && uploadedKind === 'video')
                  ? 'Start monitoring'
                  : 'Analyze frame'}
            </button>
          )}
        </div>
      </div>

      {/* Main Split: Video Canvas + Analysis Inspector */}
      <div className="grid xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-8 space-y-4">
          {/* Source-specific sub-controls */}
          {sourceMode === 'sample' && (
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {SAMPLE_SCENES.map((scene) => {
                const active = scene.id === selectedSampleId;
                return (
                  <button
                    key={scene.id}
                    type="button"
                    onClick={() => {
                      setSelectedSampleId(scene.id);
                      setSelectedCameraId(scene.cameraId);
                      setResult(null);
                      setError(null);
                    }}
                    className={`text-left rounded-lg border overflow-hidden transition-colors ${
                      active
                        ? 'border-blue-500 bg-[#121F38]'
                        : 'border-[#1E2D4A] bg-[#0D1729] hover:border-slate-600'
                    }`}
                  >
                    <img
                      src={scene.url}
                      alt={scene.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-20 object-cover"
                    />
                    <div className="p-2.5">
                      <div className="text-xs font-semibold text-white truncate">{scene.title}</div>
                      <div className="text-[11px] text-slate-400 truncate mt-0.5">{scene.location}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {sourceMode === 'webcam' && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#0D1729] border border-[#1E2D4A] px-4 py-3">
              <span className="text-xs text-slate-300">
                {webcamActive
                  ? 'Webcam stream active. Click "Start monitoring" to run periodic frame detection.'
                  : 'Enable your local camera to test real-time pedestrian, object, and hazard detection.'}
              </span>
              {webcamActive ? (
                <button
                  type="button"
                  onClick={() => {
                    stopMonitoring();
                    stopWebcam();
                  }}
                  className="px-3.5 py-1.5 rounded-lg bg-[#162440] hover:bg-[#1E3156] text-xs font-medium text-white whitespace-nowrap"
                >
                  Disable webcam
                </button>
              ) : (
                <button
                  type="button"
                  onClick={startWebcam}
                  className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white whitespace-nowrap"
                >
                  Enable webcam
                </button>
              )}
            </div>
          )}

          {sourceMode === 'upload' && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#0D1729] border border-[#1E2D4A] px-4 py-3">
              <div className="text-xs text-slate-300">
                {uploadedName
                  ? `Loaded: ${uploadedName} (${uploadedKind})`
                  : 'Accepted formats: MP4, WebM, MOV, AVI (up to 100 MB) or JPG, PNG, WebP (up to 12 MB).'}
              </div>
              <label className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white cursor-pointer whitespace-nowrap">
                <Upload className="w-3.5 h-3.5" />
                {uploading ? 'Validating & uploading...' : 'Choose file'}
                <input
                  type="file"
                  accept="video/mp4,video/webm,video/quicktime,video/x-msvideo,image/jpeg,image/png,image/webp"
                  className="sr-only"
                  disabled={!canOperate || uploading}
                  onChange={handleFileUpload}
                />
              </label>
            </div>
          )}

          {sourceMode === 'url' && (
            <div className="flex flex-col sm:flex-row gap-3 rounded-lg bg-[#0D1729] border border-[#1E2D4A] p-4">
              <input
                type="url"
                value={snapshotUrl}
                onChange={(e) => setSnapshotUrl(e.target.value)}
                placeholder="https://camera.example.org/snapshot.jpg"
                className="flex-1 h-9 px-3 rounded-lg bg-[#070E1A] border border-[#1E2D4A] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
              />
              <button
                type="button"
                onClick={runAnalysis}
                disabled={!canOperate || analyzing}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:bg-blue-800 text-xs font-semibold text-white whitespace-nowrap"
              >
                Fetch &amp; analyze
              </button>
            </div>
          )}

          {error && (
            <div className="rounded-lg bg-red-950/50 border border-red-800/70 px-4 py-3 flex items-start gap-2.5 text-xs text-red-200">
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Processed Video / Canvas Stage */}
          <div className="relative rounded-lg bg-[#050A14] border border-[#1E2D4A] overflow-hidden aspect-video">
            {sourceMode === 'sample' && (
              <img
                ref={imageRef}
                src={selectedSample.url}
                alt={selectedSample.title}
                referrerPolicy="no-referrer"
                className="w-full h-full object-contain"
              />
            )}

            {sourceMode === 'webcam' && (
              <video
                ref={videoRef}
                muted
                playsInline
                autoPlay
                className="w-full h-full object-contain"
              />
            )}

            {sourceMode === 'upload' && uploadedObjectUrl && uploadedKind === 'video' && (
              <video
                ref={videoRef}
                src={uploadedObjectUrl}
                controls
                muted
                playsInline
                className="w-full h-full object-contain"
              />
            )}

            {sourceMode === 'upload' && uploadedObjectUrl && uploadedKind === 'image' && (
              <img
                ref={imageRef}
                src={uploadedObjectUrl}
                alt={uploadedName ?? 'Uploaded road frame'}
                className="w-full h-full object-contain"
              />
            )}

            {(sourceMode === 'url' || (sourceMode === 'upload' && !uploadedObjectUrl) || (sourceMode === 'webcam' && !webcamActive)) && (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-[#070E1A]/90">
                <CameraIcon className="w-8 h-8 text-slate-600 mb-3" />
                <p className="text-sm font-medium text-slate-300">
                  {sourceMode === 'webcam'
                    ? 'Webcam feed is currently off'
                    : sourceMode === 'upload'
                      ? 'Upload a traffic video or road image to begin'
                      : 'Enter a public CCTV JPEG/PNG/WebP snapshot URL above'}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Bounding boxes, persistent track IDs, crossing zones, and hazards render over the active frame.
                </p>
              </div>
            )}

            {/* Overlay Canvas */}
            <canvas
              ref={overlayCanvasRef}
              width={1280}
              height={720}
              className="absolute inset-0 w-full h-full pointer-events-none"
            />

            {/* Hidden frame capture canvas */}
            <canvas ref={captureCanvasRef} className="hidden" />

            {/* Subtle analyzing banner */}
            {analyzing && (
              <div className="absolute top-3 left-3 px-3 py-1.5 rounded-md bg-[#070E1A]/90 border border-blue-500/50 text-[11px] font-mono text-blue-300">
                Analyzing frame #{frameIndex}...
              </div>
            )}
          </div>

          {/* Caption bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 font-mono">
            <span>
              {activeCamera?.name ?? 'Camera'}
              <span className="mx-2 text-slate-600">·</span>
              {activeCamera?.metersPerPixel
                ? `Speed calibrated (${activeCamera.metersPerPixel} m/px)`
                : 'Speed uncalibrated (distance in normalized units)'}
            </span>
            {result && (
              <span className="tabular-nums">
                Frame #{result.frameIndex} · {result.processingMs} ms · Quality: {result.imageQuality}
              </span>
            )}
          </div>
        </div>

        {/* Right Side Telemetry Inspector */}
        <div className="xl:col-span-4 space-y-4">
          {/* Scene counts */}
          <div className="rounded-lg bg-[#0D1729] border border-[#1E2D4A] p-4">
            <h3 className="text-sm font-semibold text-white mb-3">Current frame summary</h3>
            {result ? (
              <>
                <p className="text-xs text-slate-300 leading-relaxed mb-4">{result.sceneSummary}</p>
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="p-2.5 rounded bg-[#070E1A] border border-[#1E2D4A]">
                    <div className="text-slate-400">Pedestrians</div>
                    <div className="font-mono text-lg font-semibold text-white tabular-nums">
                      {result.counts.pedestrians}
                      <span className="text-[11px] font-normal text-sky-400 ml-1.5">
                        ({result.counts.pedestriansInCrossing} crossing)
                      </span>
                    </div>
                  </div>
                  <div className="p-2.5 rounded bg-[#070E1A] border border-[#1E2D4A]">
                    <div className="text-slate-400">Two-wheelers</div>
                    <div className="font-mono text-lg font-semibold text-white tabular-nums">{result.counts.twoWheelers}</div>
                  </div>
                  <div className="p-2.5 rounded bg-[#070E1A] border border-[#1E2D4A]">
                    <div className="text-slate-400">Total vehicles</div>
                    <div className="font-mono text-lg font-semibold text-white tabular-nums">{result.counts.vehicles}</div>
                  </div>
                  <div className="p-2.5 rounded bg-[#070E1A] border border-[#1E2D4A]">
                    <div className="text-slate-400">Road hazards</div>
                    <div className="font-mono text-lg font-semibold text-amber-400 tabular-nums">{result.counts.hazards}</div>
                  </div>
                </div>
                {(result.counts.helmetViolations > 0 || result.counts.wrongSideEvents > 0 || result.counts.highRiskInteractions > 0) && (
                  <div className="mt-3 pt-3 border-t border-[#1E2D4A] flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono">
                    {result.counts.highRiskInteractions > 0 && (
                      <span className="text-red-400">High-risk pairs: {result.counts.highRiskInteractions}</span>
                    )}
                    {result.counts.helmetViolations > 0 && (
                      <span className="text-amber-400">No-helmet flags: {result.counts.helmetViolations}</span>
                    )}
                    {result.counts.wrongSideEvents > 0 && (
                      <span className="text-red-400">Wrong-side flags: {result.counts.wrongSideEvents}</span>
                    )}
                  </div>
                )}
              </>
            ) : (
              <p className="text-xs text-slate-500 leading-relaxed">
                Click "Analyze frame" or "Start monitoring" to run real AI detection, track association, helmet verification, road hazard spotting, and collision-risk estimation.
              </p>
            )}
          </div>

          {/* Collision Risks */}
          <div className="rounded-lg bg-[#0D1729] border border-[#1E2D4A] p-4">
            <h3 className="text-sm font-semibold text-white mb-2">Collision risk estimates</h3>
            <p className="text-[11px] text-slate-500 mb-3">Probabilistic indicators only; never a certainty of impact.</p>
            {result && result.collisionRisks.length > 0 ? (
              <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                {result.collisionRisks.map((risk, idx) => (
                  <div
                    key={`${risk.primaryTrackId}-${risk.secondaryTrackId}-${idx}`}
                    className="p-2.5 rounded bg-[#070E1A] border border-[#1E2D4A] text-xs"
                  >
                    <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                      <span className="text-slate-200">{risk.primaryTrackId} ↔ {risk.secondaryTrackId}</span>
                      <span
                        className={
                          risk.riskLevel === 'HIGH'
                            ? 'text-red-400 font-semibold'
                            : risk.riskLevel === 'MEDIUM'
                              ? 'text-amber-400 font-semibold'
                              : 'text-emerald-400'
                        }
                      >
                        {risk.riskLevel}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-400 leading-snug">{risk.assessment}</p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500">No elevated pedestrian–vehicle proximity interactions in the current frame.</p>
            )}
          </div>

          {/* Tracked Objects List */}
          <div className="rounded-lg bg-[#0D1729] border border-[#1E2D4A] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#1E2D4A]">
              <h3 className="text-sm font-semibold text-white">Tracked objects ({result?.detections.length ?? 0})</h3>
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-[#1E2D4A]/70 text-xs">
              {result && result.detections.length > 0 ? (
                result.detections.map((det) => (
                  <div key={det.trackId} className="px-4 py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 font-mono text-[11px]">
                        <span className="text-blue-400 font-semibold">{det.trackId}</span>
                        <span className="text-slate-100">{det.objectClass}</span>
                        <span className="text-slate-500">{Math.round(det.confidence * 100)}%</span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-400 truncate">
                        {det.helmetStatus === 'no_helmet' && <span className="text-amber-400 mr-2">No helmet</span>}
                        {det.helmetStatus === 'helmet' && <span className="text-emerald-400 mr-2">Helmet</span>}
                        {det.helmetStatus === 'unclear' && <span className="text-slate-500 mr-2">Helmet unclear</span>}
                        {det.wrongSide && <span className="text-red-400 mr-2">Wrong side</span>}
                        {det.inCrossingZone && <span className="text-sky-400 mr-2">In crossing</span>}
                        {det.note && <span>{det.note}</span>}
                      </div>
                    </div>
                    <div className="text-right font-mono text-[11px] text-slate-400 shrink-0 tabular-nums">
                      {det.speedKmh !== null ? `${det.speedKmh} km/h` : det.directionDeg !== null ? `${det.directionDeg}°` : 'Frame 1'}
                    </div>
                  </div>
                ))
              ) : (
                <div className="px-4 py-6 text-center text-slate-500 text-xs">
                  No active tracks yet.
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
