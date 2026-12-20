import type { NormalizedBox } from '../database/repositories.ts';
import type { ObjectClass, RawObjectDetection } from './detection.ts';

export interface TrackState {
  trackId: string;
  objectClass: ObjectClass;
  bbox: NormalizedBox;
  centroidX: number;
  centroidY: number;
  vx: number; // normalized units (0..1000) per second
  vy: number;
  directionDeg: number | null;
  speedNormPerSec: number;
  speedKmh: number | null; // ONLY populated when metersPerPixel is calibrated & >= 2 observations
  observations: number;
  ageMissedFrames: number;
  lastTimestampMs: number;
  trail: Array<{ x: number; y: number }>;
}

export interface TrackedDetection extends RawObjectDetection {
  trackId: string;
  centroidX: number;
  centroidY: number;
  vx: number;
  vy: number;
  directionDeg: number | null;
  speedNormPerSec: number;
  speedKmh: number | null;
  observations: number;
  trail: Array<{ x: number; y: number }>;
}

export function computeIoU(a: NormalizedBox, b: NormalizedBox): number {
  const x1 = Math.max(a.xmin, b.xmin);
  const y1 = Math.max(a.ymin, b.ymin);
  const x2 = Math.min(a.xmax, b.xmax);
  const y2 = Math.min(a.ymax, b.ymax);
  if (x2 <= x1 || y2 <= y1) return 0;
  const inter = (x2 - x1) * (y2 - y1);
  const areaA = Math.max(1, (a.xmax - a.xmin) * (a.ymax - a.ymin));
  const areaB = Math.max(1, (b.xmax - b.xmin) * (b.ymax - b.ymin));
  return inter / (areaA + areaB - inter);
}

export function boxCentroid(box: NormalizedBox): { x: number; y: number } {
  return {
    x: (box.xmin + box.xmax) / 2,
    y: (box.ymin + box.ymax) / 2,
  };
}

function predictBox(track: TrackState, timestampMs: number): NormalizedBox {
  const dtSec = Math.max(0, Math.min(5, (timestampMs - track.lastTimestampMs) / 1000));
  const dx = track.vx * dtSec;
  const dy = track.vy * dtSec;
  return {
    ymin: track.bbox.ymin + dy,
    xmin: track.bbox.xmin + dx,
    ymax: track.bbox.ymax + dy,
    xmax: track.bbox.xmax + dx,
  };
}

function matchScore(predicted: NormalizedBox, det: NormalizedBox): number {
  const iou = computeIoU(predicted, det);
  if (iou >= 0.12) {
    return iou + 0.5;
  }
  const pc = boxCentroid(predicted);
  const dc = boxCentroid(det);
  const dist = Math.hypot(pc.x - dc.x, pc.y - dc.y);
  // Fallback centroid proximity for fast-moving / low-FPS snapshots
  if (dist < 160) {
    return (1 - dist / 160) * 0.55;
  }
  return 0;
}

/**
 * ByteTrack-inspired two-stage association tracker per camera.
 * - Stage 1 associates high-confidence detections (>= 0.50) with active tracks.
 * - Stage 2 recovers lower-confidence detections (0.20..0.49) to prevent ID switches during partial occlusion.
 */
export class MultiObjectTracker {
  private tracks: Map<string, TrackState> = new Map();
  private nextSeq = 1;
  private readonly maxMissedFrames: number;
  private readonly highThreshold: number;
  private readonly lowThreshold: number;

  constructor(options?: { maxMissedFrames?: number; highThreshold?: number; lowThreshold?: number }) {
    this.maxMissedFrames = options?.maxMissedFrames ?? 6;
    this.highThreshold = options?.highThreshold ?? 0.5;
    this.lowThreshold = options?.lowThreshold ?? 0.2;
  }

  public reset(): void {
    this.tracks.clear();
    this.nextSeq = 1;
  }

  public update(
    detections: RawObjectDetection[],
    timestampMs: number,
    calibrationMetersPerPixel?: number | null,
    referenceFrameWidthPx: number = 1280,
  ): TrackedDetection[] {
    const activeTrackIds = Array.from(this.tracks.keys());
    const matchedTrackIds = new Set<string>();
    const results: Array<TrackedDetection | null> = new Array(detections.length).fill(null);

    const highIndices: number[] = [];
    const lowIndices: number[] = [];

    detections.forEach((det, idx) => {
      if (det.confidence >= this.highThreshold) {
        highIndices.push(idx);
      } else if (det.confidence >= this.lowThreshold) {
        lowIndices.push(idx);
      }
    });

    const associateStage = (detIndices: number[], minScore: number) => {
      const candidates: Array<{ trackId: string; detIdx: number; score: number }> = [];
      for (const trackId of activeTrackIds) {
        if (matchedTrackIds.has(trackId)) continue;
        const track = this.tracks.get(trackId)!;
        const predicted = predictBox(track, timestampMs);
        for (const detIdx of detIndices) {
          if (results[detIdx] !== null) continue;
          const det = detections[detIdx];
          if (!areCompatibleClasses(track.objectClass, det.objectClass)) continue;
          const score = matchScore(predicted, det.bbox);
          if (score >= minScore) {
            candidates.push({ trackId, detIdx, score });
          }
        }
      }

      candidates.sort((a, b) => b.score - a.score);
      for (const pair of candidates) {
        if (matchedTrackIds.has(pair.trackId) || results[pair.detIdx] !== null) continue;
        const updated = this.updateExistingTrack(
          pair.trackId,
          detections[pair.detIdx],
          timestampMs,
          calibrationMetersPerPixel,
          referenceFrameWidthPx,
        );
        matchedTrackIds.add(pair.trackId);
        results[pair.detIdx] = updated;
      }
    };

    // Stage 1: High confidence detections
    associateStage(highIndices, 0.18);

    // Stage 2: Low confidence recovery (ByteTrack second pass)
    associateStage(lowIndices, 0.35);

    // Create new tracks for unmatched high-confidence detections
    for (const detIdx of highIndices) {
      if (results[detIdx] === null) {
        results[detIdx] = this.createNewTrack(detections[detIdx], timestampMs);
      }
    }

    // Age unmatched tracks and prune stale ones
    for (const trackId of activeTrackIds) {
      if (!matchedTrackIds.has(trackId)) {
        const track = this.tracks.get(trackId)!;
        track.ageMissedFrames += 1;
        if (track.ageMissedFrames > this.maxMissedFrames) {
          this.tracks.delete(trackId);
        }
      }
    }

    return results.filter((item): item is TrackedDetection => item !== null);
  }

  private createNewTrack(det: RawObjectDetection, timestampMs: number): TrackedDetection {
    const id = `TRK-${String(this.nextSeq++).padStart(3, '0')}`;
    const c = boxCentroid(det.bbox);
    const state: TrackState = {
      trackId: id,
      objectClass: det.objectClass,
      bbox: det.bbox,
      centroidX: c.x,
      centroidY: c.y,
      vx: 0,
      vy: 0,
      directionDeg: null,
      speedNormPerSec: 0,
      speedKmh: null,
      observations: 1,
      ageMissedFrames: 0,
      lastTimestampMs: timestampMs,
      trail: [{ x: c.x, y: c.y }],
    };
    this.tracks.set(id, state);
    return {
      ...det,
      trackId: id,
      centroidX: c.x,
      centroidY: c.y,
      vx: 0,
      vy: 0,
      directionDeg: null,
      speedNormPerSec: 0,
      speedKmh: null,
      observations: 1,
      trail: state.trail,
    };
  }

  private updateExistingTrack(
    trackId: string,
    det: RawObjectDetection,
    timestampMs: number,
    calibrationMetersPerPixel?: number | null,
    referenceFrameWidthPx: number = 1280,
  ): TrackedDetection {
    const track = this.tracks.get(trackId)!;
    const c = boxCentroid(det.bbox);
    const dtSec = Math.max(0.05, (timestampMs - track.lastTimestampMs) / 1000);
    const rawVx = (c.x - track.centroidX) / dtSec;
    const rawVy = (c.y - track.centroidY) / dtSec;

    // Exponential smoothing for velocity stability
    const alpha = track.observations === 1 ? 1 : 0.65;
    track.vx = alpha * rawVx + (1 - alpha) * track.vx;
    track.vy = alpha * rawVy + (1 - alpha) * track.vy;

    const speedNorm = Math.hypot(track.vx, track.vy);
    track.speedNormPerSec = speedNorm;
    track.directionDeg = speedNorm > 3 ? Math.round(((Math.atan2(track.vy, track.vx) * 180) / Math.PI + 360) % 360) : null;

    // Speed estimation ONLY when explicit camera calibration is configured
    if (calibrationMetersPerPixel && calibrationMetersPerPixel > 0 && dtSec <= 15) {
      const metersPerNormUnit = (calibrationMetersPerPixel * referenceFrameWidthPx) / 1000;
      const metersPerSec = speedNorm * metersPerNormUnit;
      track.speedKmh = Math.round(Math.min(180, metersPerSec * 3.6) * 10) / 10;
    } else {
      track.speedKmh = null;
    }

    track.objectClass = det.objectClass;
    track.bbox = det.bbox;
    track.centroidX = c.x;
    track.centroidY = c.y;
    track.observations += 1;
    track.ageMissedFrames = 0;
    track.lastTimestampMs = timestampMs;
    track.trail = [...track.trail.slice(-11), { x: c.x, y: c.y }];

    return {
      ...det,
      trackId: track.trackId,
      centroidX: c.x,
      centroidY: c.y,
      vx: Math.round(track.vx * 10) / 10,
      vy: Math.round(track.vy * 10) / 10,
      directionDeg: track.directionDeg,
      speedNormPerSec: Math.round(speedNorm * 10) / 10,
      speedKmh: track.speedKmh,
      observations: track.observations,
      trail: track.trail,
    };
  }
}

function areCompatibleClasses(a: ObjectClass, b: ObjectClass): boolean {
  if (a === b) return true;
  const twoWheelers = new Set<ObjectClass>(['motorcycle', 'scooter']);
  if (twoWheelers.has(a) && twoWheelers.has(b)) return true;
  const fourWheelers = new Set<ObjectClass>(['car', 'bus', 'truck']);
  if (fourWheelers.has(a) && fourWheelers.has(b)) return true;
  return false;
}

const cameraTrackers = new Map<string, MultiObjectTracker>();

export function getCameraTracker(cameraId: string): MultiObjectTracker {
  let tracker = cameraTrackers.get(cameraId);
  if (!tracker) {
    tracker = new MultiObjectTracker();
    cameraTrackers.set(cameraId, tracker);
  }
  return tracker;
}

export function resetCameraTracker(cameraId: string): void {
  const tracker = cameraTrackers.get(cameraId);
  if (tracker) {
    tracker.reset();
  }
}
