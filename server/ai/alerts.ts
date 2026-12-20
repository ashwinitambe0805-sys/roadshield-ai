import type { DbInstance } from '../database/db.ts';
import { newId } from '../database/db.ts';

export interface AlertCandidate {
  cameraId: string;
  cameraName: string;
  location: string;
  alertType: 'collision_risk' | 'helmet_violation' | 'wrong_side_driving' | 'road_hazard' | 'school_zone_density';
  severity: 'LOW' | 'MEDIUM' | 'HIGH';
  dedupeKey: string;
  title: string;
  message: string;
}

export interface CreatedAlert extends AlertCandidate {
  id: string;
  acknowledged: number;
  createdAt: string;
}

/**
 * Generates an alert only if no alert with the same dedupeKey was emitted
 * within the configured cooldown window, avoiding repeated noise for the same continuous event.
 */
export function createAlertIfNotDuplicate(
  db: DbInstance,
  candidate: AlertCandidate,
  cooldownSeconds: number,
  nowIso: string = new Date().toISOString(),
): CreatedAlert | null {
  const cutoffIso = new Date(Date.parse(nowIso) - cooldownSeconds * 1000).toISOString();

  const existing = db
    .prepare('SELECT id FROM Alerts WHERE dedupeKey = ? AND createdAt >= ? LIMIT 1')
    .get(candidate.dedupeKey, cutoffIso) as { id: string } | undefined;

  if (existing) {
    return null;
  }

  const alert: CreatedAlert = {
    id: newId('alt'),
    ...candidate,
    acknowledged: 0,
    createdAt: nowIso,
  };

  db.prepare(`
    INSERT INTO Alerts (id, cameraId, cameraName, location, alertType, severity, dedupeKey, title, message, acknowledged, createdAt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    alert.id,
    alert.cameraId,
    alert.cameraName,
    alert.location,
    alert.alertType,
    alert.severity,
    alert.dedupeKey,
    alert.title,
    alert.message,
    0,
    alert.createdAt,
  );

  return alert;
}
