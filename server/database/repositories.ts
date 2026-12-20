import type { DbInstance } from './db.ts';
import { newId } from './db.ts';
import { DEFAULT_RETENTION_DAYS, DEFAULT_RISK_THRESHOLDS, type RiskThresholds } from '../core/config.ts';
import type { UserRole } from '../core/security.ts';

export interface UserRow {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  passwordHash: string;
  createdAt: string;
}

export interface CameraRow {
  id: string;
  name: string;
  location: string;
  sourceType: 'webcam' | 'rtsp' | 'upload' | 'sample';
  streamUrl: string | null;
  isActive: number;
  isSchoolZone: number;
  schoolZoneId: string | null;
  metersPerPixel: number | null;
  crossingZoneJson: string | null;
  createdAt: string;
}

export interface SchoolZoneRow {
  id: string;
  name: string;
  location: string;
  speedLimitKmh: number;
  maxPedestriansThreshold: number;
  maxVehiclesThreshold: number;
  activeHours: string;
  isActive: number;
  createdAt: string;
}

export interface NormalizedBox {
  ymin: number;
  xmin: number;
  ymax: number;
  xmax: number;
}

export function getRiskThresholds(db: DbInstance): RiskThresholds {
  const row = db.prepare('SELECT value FROM SystemSettings WHERE key = ?').get('riskThresholds') as { value: string } | undefined;
  if (!row) return { ...DEFAULT_RISK_THRESHOLDS };
  try {
    return { ...DEFAULT_RISK_THRESHOLDS, ...JSON.parse(row.value) };
  } catch {
    return { ...DEFAULT_RISK_THRESHOLDS };
  }
}

export function setRiskThresholds(db: DbInstance, updates: Partial<RiskThresholds>): RiskThresholds {
  const merged = { ...getRiskThresholds(db), ...updates };
  db.prepare(`
    INSERT INTO SystemSettings (key, value, updatedAt)
    VALUES ('riskThresholds', ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt
  `).run(JSON.stringify(merged), new Date().toISOString());
  return merged;
}

export function getRetentionDays(db: DbInstance): number {
  const row = db.prepare('SELECT value FROM SystemSettings WHERE key = ?').get('retentionDays') as { value: string } | undefined;
  const parsed = row ? Number.parseInt(row.value, 10) : DEFAULT_RETENTION_DAYS;
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : DEFAULT_RETENTION_DAYS;
}

export function setRetentionDays(db: DbInstance, days: number): number {
  const clamped = Math.max(1, Math.min(3650, Math.floor(days)));
  db.prepare(`
    INSERT INTO SystemSettings (key, value, updatedAt)
    VALUES ('retentionDays', ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt
  `).run(String(clamped), new Date().toISOString());
  return clamped;
}

export function purgeExpiredRecords(db: DbInstance, retentionDays: number): Record<string, number> {
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
  const tx = db.transaction(() => {
    const alerts = db.prepare('DELETE FROM Alerts WHERE createdAt < ?').run(cutoff).changes;
    const hazards = db.prepare('DELETE FROM RoadHazards WHERE createdAt < ?').run(cutoff).changes;
    const violations = db.prepare('DELETE FROM TrafficViolations WHERE createdAt < ?').run(cutoff).changes;
    const collisions = db.prepare('DELETE FROM CollisionRisks WHERE createdAt < ?').run(cutoff).changes;
    const detections = db.prepare('DELETE FROM DetectionEvents WHERE createdAt < ?').run(cutoff).changes;
    return { alerts, hazards, violations, collisions, detections };
  });
  return tx();
}

export function countAdmins(db: DbInstance): number {
  const row = db.prepare("SELECT COUNT(*) as c FROM Users WHERE role = 'admin'").get() as { c: number };
  return row.c;
}

export function findUserByEmail(db: DbInstance, email: string): UserRow | undefined {
  return db.prepare('SELECT * FROM Users WHERE lower(email) = lower(?)').get(email) as UserRow | undefined;
}

export function findUserById(db: DbInstance, id: string): UserRow | undefined {
  return db.prepare('SELECT * FROM Users WHERE id = ?').get(id) as UserRow | undefined;
}

export function createUser(
  db: DbInstance,
  input: { email: string; name: string; role: UserRole; passwordHash: string },
): UserRow {
  const user: UserRow = {
    id: newId('usr'),
    email: input.email.trim().toLowerCase(),
    name: input.name.trim(),
    role: input.role,
    passwordHash: input.passwordHash,
    createdAt: new Date().toISOString(),
  };
  db.prepare(`
    INSERT INTO Users (id, email, name, role, passwordHash, createdAt)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(user.id, user.email, user.name, user.role, user.passwordHash, user.createdAt);
  return user;
}

export function listUsersPublic(db: DbInstance): Array<Omit<UserRow, 'passwordHash'>> {
  return db.prepare('SELECT id, email, name, role, createdAt FROM Users ORDER BY createdAt DESC').all() as Array<Omit<UserRow, 'passwordHash'>>;
}

export function createSession(db: DbInstance, tokenHash: string, userId: string, ttlHours: number): void {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlHours * 60 * 60 * 1000).toISOString();
  db.prepare('DELETE FROM Sessions WHERE expiresAt < ?').run(now.toISOString());
  db.prepare('INSERT INTO Sessions (tokenHash, userId, expiresAt, createdAt) VALUES (?, ?, ?, ?)').run(
    tokenHash,
    userId,
    expiresAt,
    now.toISOString(),
  );
}

export function getSessionUser(db: DbInstance, tokenHash: string): Omit<UserRow, 'passwordHash'> | null {
  const now = new Date().toISOString();
  const row = db.prepare(`
    SELECT u.id, u.email, u.name, u.role, u.createdAt, s.expiresAt
    FROM Sessions s
    JOIN Users u ON u.id = s.userId
    WHERE s.tokenHash = ?
  `).get(tokenHash) as (Omit<UserRow, 'passwordHash'> & { expiresAt: string }) | undefined;

  if (!row) return null;
  if (row.expiresAt < now) {
    db.prepare('DELETE FROM Sessions WHERE tokenHash = ?').run(tokenHash);
    return null;
  }
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    createdAt: row.createdAt,
  };
}

export function deleteSession(db: DbInstance, tokenHash: string): void {
  db.prepare('DELETE FROM Sessions WHERE tokenHash = ?').run(tokenHash);
}

export function listCameras(db: DbInstance): CameraRow[] {
  return db.prepare('SELECT * FROM Cameras ORDER BY createdAt ASC').all() as CameraRow[];
}

export function getCameraById(db: DbInstance, id: string): CameraRow | undefined {
  return db.prepare('SELECT * FROM Cameras WHERE id = ?').get(id) as CameraRow | undefined;
}

export function listSchoolZones(db: DbInstance): SchoolZoneRow[] {
  return db.prepare('SELECT * FROM SchoolZones ORDER BY createdAt ASC').all() as SchoolZoneRow[];
}

export function getDashboardSummary(db: DbInstance) {
  const pedestrians = (db.prepare('SELECT COUNT(*) as c FROM PedestrianEvents').get() as { c: number }).c;
  const twoWheelers = (db.prepare('SELECT COUNT(*) as c FROM VehicleEvents WHERE isTwoWheeler = 1').get() as { c: number }).c;
  const vehicles = (db.prepare('SELECT COUNT(*) as c FROM VehicleEvents').get() as { c: number }).c;
  const highRiskEvents = (db.prepare("SELECT COUNT(*) as c FROM CollisionRisks WHERE riskLevel = 'HIGH'").get() as { c: number }).c;
  const collisionWarnings = (db.prepare("SELECT COUNT(*) as c FROM CollisionRisks WHERE riskLevel IN ('MEDIUM', 'HIGH')").get() as { c: number }).c;
  const helmetViolations = (db.prepare("SELECT COUNT(*) as c FROM TrafficViolations WHERE violationType = 'helmet_non_compliance'").get() as { c: number }).c;
  const wrongSideViolations = (db.prepare("SELECT COUNT(*) as c FROM TrafficViolations WHERE violationType = 'wrong_side_driving'").get() as { c: number }).c;
  const roadHazards = (db.prepare('SELECT COUNT(*) as c FROM RoadHazards').get() as { c: number }).c;
  const openHazards = (db.prepare("SELECT COUNT(*) as c FROM RoadHazards WHERE status != 'resolved'").get() as { c: number }).c;
  const activeCameras = (db.prepare('SELECT COUNT(*) as c FROM Cameras WHERE isActive = 1').get() as { c: number }).c;
  const totalAlerts = (db.prepare('SELECT COUNT(*) as c FROM Alerts').get() as { c: number }).c;
  const unacknowledgedAlerts = (db.prepare('SELECT COUNT(*) as c FROM Alerts WHERE acknowledged = 0').get() as { c: number }).c;
  const totalDetections = (db.prepare('SELECT COUNT(*) as c FROM DetectionEvents').get() as { c: number }).c;

  // Risk distribution
  const riskLow = (db.prepare("SELECT COUNT(*) as c FROM CollisionRisks WHERE riskLevel = 'LOW'").get() as { c: number }).c;
  const riskMedium = (db.prepare("SELECT COUNT(*) as c FROM CollisionRisks WHERE riskLevel = 'MEDIUM'").get() as { c: number }).c;
  const riskHigh = highRiskEvents;

  // Daily incident trends (last 7 days)
  const dayBuckets: Array<{ date: string; collisions: number; violations: number; hazards: number; detections: number }> = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * 24 * 60 * 60 * 1000);
    const key = d.toISOString().slice(0, 10);
    dayBuckets.push({ date: key, collisions: 0, violations: 0, hazards: 0, detections: 0 });
  }
  const bucketMap = new Map(dayBuckets.map((b) => [b.date, b]));

  const colRows = db.prepare("SELECT substr(createdAt, 1, 10) as d, COUNT(*) as c FROM CollisionRisks GROUP BY d").all() as Array<{ d: string; c: number }>;
  for (const r of colRows) {
    const b = bucketMap.get(r.d);
    if (b) b.collisions = r.c;
  }
  const vioRows = db.prepare("SELECT substr(createdAt, 1, 10) as d, COUNT(*) as c FROM TrafficViolations GROUP BY d").all() as Array<{ d: string; c: number }>;
  for (const r of vioRows) {
    const b = bucketMap.get(r.d);
    if (b) b.violations = r.c;
  }
  const hazRows = db.prepare("SELECT substr(createdAt, 1, 10) as d, COUNT(*) as c FROM RoadHazards GROUP BY d").all() as Array<{ d: string; c: number }>;
  for (const r of hazRows) {
    const b = bucketMap.get(r.d);
    if (b) b.hazards = r.c;
  }
  const detRows = db.prepare("SELECT substr(createdAt, 1, 10) as d, COUNT(*) as c FROM DetectionEvents GROUP BY d").all() as Array<{ d: string; c: number }>;
  for (const r of detRows) {
    const b = bucketMap.get(r.d);
    if (b) b.detections = r.c;
  }

  // Weekly trends (last 4 weeks)
  const weeklyBuckets: Array<{ label: string; incidents: number }> = [];
  for (let w = 3; w >= 0; w--) {
    const start = new Date(Date.now() - (w + 1) * 7 * 24 * 60 * 60 * 1000).toISOString();
    const end = new Date(Date.now() - w * 7 * 24 * 60 * 60 * 1000).toISOString();
    const c1 = (db.prepare('SELECT COUNT(*) as c FROM CollisionRisks WHERE createdAt >= ? AND createdAt < ?').get(start, end) as { c: number }).c;
    const c2 = (db.prepare('SELECT COUNT(*) as c FROM TrafficViolations WHERE createdAt >= ? AND createdAt < ?').get(start, end) as { c: number }).c;
    const c3 = (db.prepare('SELECT COUNT(*) as c FROM RoadHazards WHERE createdAt >= ? AND createdAt < ?').get(start, end) as { c: number }).c;
    weeklyBuckets.push({ label: w === 0 ? 'This week' : `${w}w ago`, incidents: c1 + c2 + c3 });
  }

  // Vehicle class breakdown
  const classBreakdown = db.prepare(`
    SELECT vehicleType, COUNT(*) as count
    FROM VehicleEvents
    GROUP BY vehicleType
    ORDER BY count DESC
  `).all() as Array<{ vehicleType: string; count: number }>;

  // Hazard breakdown
  const hazardBreakdown = db.prepare(`
    SELECT hazardType, COUNT(*) as count
    FROM RoadHazards
    GROUP BY hazardType
    ORDER BY count DESC
  `).all() as Array<{ hazardType: string; count: number }>;

  // Recent unified incidents
  const recentIncidents = queryIncidents(db, { limit: 12 });

  return {
    metrics: {
      pedestrians,
      twoWheelers,
      vehicles,
      highRiskEvents,
      collisionWarnings,
      helmetViolations,
      wrongSideViolations,
      roadHazards,
      openHazards,
      activeCameras,
      totalAlerts,
      unacknowledgedAlerts,
      totalDetections,
    },
    riskDistribution: {
      LOW: riskLow,
      MEDIUM: riskMedium,
      HIGH: riskHigh,
    },
    dailyTrends: dayBuckets,
    weeklyTrends: weeklyBuckets,
    classBreakdown,
    hazardBreakdown,
    recentIncidents,
  };
}

export interface UnifiedIncident {
  id: string;
  eventType: 'collision_risk' | 'traffic_violation' | 'road_hazard';
  subType: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH';
  status: string;
  cameraId: string;
  cameraName: string;
  location: string;
  summary: string;
  confidence: number | null;
  trackRef: string | null;
  reviewedBy: string | null;
  notes: string | null;
  createdAt: string;
}

export function queryIncidents(
  db: DbInstance,
  filters: {
    search?: string;
    eventType?: string;
    severity?: string;
    dateFrom?: string;
    dateTo?: string;
    limit?: number;
  } = {},
): UnifiedIncident[] {
  const collisions = db.prepare(`
    SELECT id, cameraId, cameraName, location, primaryClass, secondaryClass, primaryTrackId, secondaryTrackId,
           estimatedTtcSeconds, riskLevel, assessment, status, reviewedBy, reviewNotes, createdAt
    FROM CollisionRisks
    ORDER BY createdAt DESC
    LIMIT 250
  `).all() as Array<Record<string, unknown>>;

  const violations = db.prepare(`
    SELECT id, cameraId, cameraName, location, violationType, trackId, vehicleType, confidence,
           severity, reviewStatus, reviewedBy, reviewNotes, createdAt
    FROM TrafficViolations
    ORDER BY createdAt DESC
    LIMIT 250
  `).all() as Array<Record<string, unknown>>;

  const hazards = db.prepare(`
    SELECT id, cameraId, cameraName, location, hazardType, severity, confidence,
           description, status, updatedBy, notes, createdAt
    FROM RoadHazards
    ORDER BY createdAt DESC
    LIMIT 250
  `).all() as Array<Record<string, unknown>>;

  const items: UnifiedIncident[] = [];

  for (const r of collisions) {
    items.push({
      id: String(r.id),
      eventType: 'collision_risk',
      subType: `${r.primaryClass} / ${r.secondaryClass}`,
      severity: r.riskLevel as 'LOW' | 'MEDIUM' | 'HIGH',
      status: String(r.status),
      cameraId: String(r.cameraId),
      cameraName: String(r.cameraName),
      location: String(r.location),
      summary: String(r.assessment),
      confidence: null,
      trackRef: `${r.primaryTrackId} ↔ ${r.secondaryTrackId}`,
      reviewedBy: r.reviewedBy ? String(r.reviewedBy) : null,
      notes: r.reviewNotes ? String(r.reviewNotes) : null,
      createdAt: String(r.createdAt),
    });
  }

  for (const r of violations) {
    const label = r.violationType === 'helmet_non_compliance' ? 'Helmet non-compliance' : 'Wrong-side driving';
    items.push({
      id: String(r.id),
      eventType: 'traffic_violation',
      subType: String(r.violationType),
      severity: r.severity as 'LOW' | 'MEDIUM' | 'HIGH',
      status: String(r.reviewStatus),
      cameraId: String(r.cameraId),
      cameraName: String(r.cameraName),
      location: String(r.location),
      summary: `${label} flagged for ${r.vehicleType} (requires human review before enforcement)`,
      confidence: Number(r.confidence),
      trackRef: r.trackId ? String(r.trackId) : null,
      reviewedBy: r.reviewedBy ? String(r.reviewedBy) : null,
      notes: r.reviewNotes ? String(r.reviewNotes) : null,
      createdAt: String(r.createdAt),
    });
  }

  for (const r of hazards) {
    const desc = r.description ? String(r.description) : `${r.hazardType} detected on roadway`;
    items.push({
      id: String(r.id),
      eventType: 'road_hazard',
      subType: String(r.hazardType),
      severity: r.severity as 'LOW' | 'MEDIUM' | 'HIGH',
      status: String(r.status),
      cameraId: String(r.cameraId),
      cameraName: String(r.cameraName),
      location: String(r.location),
      summary: desc,
      confidence: Number(r.confidence),
      trackRef: null,
      reviewedBy: r.updatedBy ? String(r.updatedBy) : null,
      notes: r.notes ? String(r.notes) : null,
      createdAt: String(r.createdAt),
    });
  }

  items.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));

  const searchLower = filters.search?.trim().toLowerCase() ?? '';
  const filtered = items.filter((item) => {
    if (filters.eventType && filters.eventType !== 'all' && item.eventType !== filters.eventType) return false;
    if (filters.severity && filters.severity !== 'all' && item.severity !== filters.severity) return false;
    if (filters.dateFrom && item.createdAt.slice(0, 10) < filters.dateFrom) return false;
    if (filters.dateTo && item.createdAt.slice(0, 10) > filters.dateTo) return false;
    if (searchLower) {
      const hay = `${item.id} ${item.subType} ${item.cameraName} ${item.location} ${item.summary} ${item.trackRef ?? ''} ${item.status}`.toLowerCase();
      if (!hay.includes(searchLower)) return false;
    }
    return true;
  });

  return typeof filters.limit === 'number' ? filtered.slice(0, filters.limit) : filtered;
}
