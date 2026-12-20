import type { RiskThresholds } from '../core/config.ts';
import type { TrackedDetection } from './tracking.ts';

export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH';

export interface CollisionRiskEstimate {
  primaryTrackId: string;
  secondaryTrackId: string;
  primaryClass: string;
  secondaryClass: string;
  relativeDistanceNorm: number;
  closingSpeedNorm: number | null;
  estimatedTtcSeconds: number | null;
  riskLevel: RiskLevel;
  assessment: string;
}

export function isTwoWheelerClass(cls: string): boolean {
  return cls === 'motorcycle' || cls === 'scooter';
}

export function isVehicleClass(cls: string): boolean {
  return cls !== 'pedestrian';
}

/**
 * Estimates potential collision risk between pairs of tracked road users.
 * Always expresses findings probabilistically ("potential risk", never claims certainty).
 */
export function estimateCollisionRisks(
  tracks: TrackedDetection[],
  thresholds: RiskThresholds,
  options?: { isSchoolZone?: boolean },
): CollisionRiskEstimate[] {
  const risks: CollisionRiskEstimate[] = [];
  const schoolZoneFactor = options?.isSchoolZone ? 1.2 : 1.0;

  for (let i = 0; i < tracks.length; i++) {
    for (let j = i + 1; j < tracks.length; j++) {
      const a = tracks[i];
      const b = tracks[j];

      const pedVehiclePair =
        (a.objectClass === 'pedestrian' && isVehicleClass(b.objectClass)) ||
        (b.objectClass === 'pedestrian' && isVehicleClass(a.objectClass));

      // Focus on pedestrian-vehicle interactions and close wrong-side / two-wheeler encounters
      const highPriorityVehiclePair =
        isVehicleClass(a.objectClass) &&
        isVehicleClass(b.objectClass) &&
        (a.wrongSide || b.wrongSide || isTwoWheelerClass(a.objectClass) || isTwoWheelerClass(b.objectClass));

      if (!pedVehiclePair && !highPriorityVehiclePair) {
        continue;
      }

      // Measure bottom-center (ground contact approximation) distance in 0..1000 normalized space
      const ax = (a.bbox.xmin + a.bbox.xmax) / 2;
      const ay = a.bbox.ymax;
      const bx = (b.bbox.xmin + b.bbox.xmax) / 2;
      const by = b.bbox.ymax;

      const dx = bx - ax;
      const dy = by - ay;
      const distance = Math.hypot(dx, dy);

      const maxInterestingDist = (pedVehiclePair ? thresholds.mediumRiskDistanceNorm * 1.4 : thresholds.mediumRiskDistanceNorm) * schoolZoneFactor;
      if (distance > maxInterestingDist) {
        continue;
      }

      // Compute closing speed only when both tracks have multi-frame velocity observations
      let closingSpeedNorm: number | null = null;
      let estimatedTtcSeconds: number | null = null;

      if (a.observations >= 2 && b.observations >= 2 && distance > 1) {
        const ux = dx / distance;
        const uy = dy / distance;
        const relVx = a.vx - b.vx;
        const relVy = a.vy - b.vy;
        const closing = relVx * ux + relVy * uy;
        closingSpeedNorm = Math.round(closing * 10) / 10;
        if (closing > 2.0) {
          estimatedTtcSeconds = Math.round(Math.min(60, distance / closing) * 10) / 10;
        }
      }

      let riskLevel: RiskLevel = 'LOW';
      const reasons: string[] = [];

      const highDist = thresholds.highRiskDistanceNorm * schoolZoneFactor;
      const medDist = thresholds.mediumRiskDistanceNorm * schoolZoneFactor;

      if (estimatedTtcSeconds !== null && estimatedTtcSeconds <= thresholds.highRiskTtcSeconds) {
        riskLevel = 'HIGH';
        reasons.push(`estimated TTC ${estimatedTtcSeconds}s`);
      } else if (distance <= highDist && (pedVehiclePair || a.wrongSide || b.wrongSide)) {
        riskLevel = pedVehiclePair && (a.inCrossingZone || b.inCrossingZone) ? 'HIGH' : 'MEDIUM';
        reasons.push(`close proximity (${Math.round(distance)} norm units)`);
      } else if (estimatedTtcSeconds !== null && estimatedTtcSeconds <= thresholds.mediumRiskTtcSeconds) {
        riskLevel = 'MEDIUM';
        reasons.push(`estimated TTC ${estimatedTtcSeconds}s`);
      } else if (distance <= medDist) {
        riskLevel = pedVehiclePair && options?.isSchoolZone ? 'MEDIUM' : 'LOW';
        reasons.push(`monitored separation (${Math.round(distance)} norm units)`);
      }

      if (a.inCrossingZone || b.inCrossingZone) {
        reasons.push('near crossing zone');
      }
      if (a.wrongSide || b.wrongSide) {
        if (riskLevel === 'LOW') riskLevel = 'MEDIUM';
        reasons.push('wrong-side movement observed');
      }

      const assessment = `Potential ${riskLevel.toLowerCase()}-risk ${a.objectClass}–${b.objectClass} interaction (${reasons.join(', ') || 'proximity check'}). Indicative estimate only; not a certainty.`;

      risks.push({
        primaryTrackId: a.trackId,
        secondaryTrackId: b.trackId,
        primaryClass: a.objectClass,
        secondaryClass: b.objectClass,
        relativeDistanceNorm: Math.round(distance * 10) / 10,
        closingSpeedNorm,
        estimatedTtcSeconds,
        riskLevel,
        assessment,
      });
    }
  }

  // Sort highest risk and closest pairs first
  const order: Record<RiskLevel, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };
  risks.sort((a, b) => {
    if (order[a.riskLevel] !== order[b.riskLevel]) {
      return order[a.riskLevel] - order[b.riskLevel];
    }
    return a.relativeDistanceNorm - b.relativeDistanceNorm;
  });

  return risks.slice(0, 12);
}
