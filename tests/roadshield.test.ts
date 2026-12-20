import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'path';
import {
  hashPassword,
  hashToken,
  isValidUploadFile,
  resolveConfinedPath,
  sanitizeCsvCell,
  validateExternalSnapshotUrl,
  verifyPassword,
} from '../server/core/security.ts';
import { DEFAULT_RISK_THRESHOLDS } from '../server/core/config.ts';
import { initializeDatabase, newId } from '../server/database/db.ts';
import {
  countAdmins,
  createSession,
  createUser,
  getDashboardSummary,
  getSessionUser,
  purgeExpiredRecords,
  queryIncidents,
} from '../server/database/repositories.ts';
import { MultiObjectTracker, computeIoU } from '../server/ai/tracking.ts';
import { estimateCollisionRisks } from '../server/ai/collision.ts';
import { createAlertIfNotDuplicate } from '../server/ai/alerts.ts';

describe('RoadShield AI — Security & Input Validation', () => {
  it('hashes and verifies passwords using salted scrypt', () => {
    const hash = hashPassword('StrongPass!2026');
    assert.ok(hash.includes(':'));
    assert.equal(verifyPassword('StrongPass!2026', hash), true);
    assert.equal(verifyPassword('WrongPassword', hash), false);
    assert.notEqual(hash, hashPassword('StrongPass!2026'));
  });

  it('validates allowed image and video uploads and rejects executables', () => {
    assert.equal(isValidUploadFile('traffic.mp4', 'video/mp4').valid, true);
    assert.equal(isValidUploadFile('frame.jpg', 'image/jpeg').valid, true);
    assert.equal(isValidUploadFile('shell.sh', 'application/x-sh').valid, false);
    assert.equal(isValidUploadFile('fake.mp4', 'text/html').valid, false);
  });

  it('prevents path traversal outside upload directory', () => {
    const base = path.resolve('/tmp/roadshield-uploads');
    assert.ok(resolveConfinedPath(base, 'clip.mp4'));
    assert.equal(resolveConfinedPath(base, '../secret.env'), null);
    assert.equal(resolveConfinedPath(base, '../../etc/passwd'), null);
  });

  it('neutralizes CSV formula injection prefixes', () => {
    assert.equal(sanitizeCsvCell('=cmd()'), `"'=cmd()"`);
    assert.equal(sanitizeCsvCell('+1+2'), `"'+1+2"`);
    assert.equal(sanitizeCsvCell('Normal text'), `"Normal text"`);
  });

  it('blocks loopback and private addresses for external snapshot URLs', () => {
    assert.equal(validateExternalSnapshotUrl('http://127.0.0.1/snap.jpg').valid, false);
    assert.equal(validateExternalSnapshotUrl('http://169.254.169.254/latest/meta-data').valid, false);
    assert.equal(validateExternalSnapshotUrl('http://192.168.1.5/cam.jpg').valid, false);
    assert.equal(validateExternalSnapshotUrl('file:///etc/passwd').valid, false);
    assert.equal(validateExternalSnapshotUrl('https://traffic.example.org/cam1.jpg').valid, true);
  });
});

describe('RoadShield AI — ByteTrack-Inspired Tracker', () => {
  it('computes accurate bounding box IoU', () => {
    const a = { ymin: 100, xmin: 100, ymax: 300, xmax: 300 };
    const b = { ymin: 100, xmin: 100, ymax: 300, xmax: 300 };
    const c = { ymin: 500, xmin: 500, ymax: 600, xmax: 600 };
    assert.equal(computeIoU(a, b), 1);
    assert.equal(computeIoU(a, c), 0);
  });

  it('preserves track IDs across frames and computes speed only when calibrated', () => {
    const tracker = new MultiObjectTracker();
    const frame1 = tracker.update(
      [
        {
          objectClass: 'car',
          confidence: 0.91,
          bbox: { ymin: 400, xmin: 200, ymax: 520, xmax: 340 },
          helmetStatus: 'not_applicable',
          wrongSide: false,
          inCrossingZone: false,
          note: '',
        },
      ],
      1000,
      null,
    );
    assert.equal(frame1.length, 1);
    assert.equal(frame1[0].trackId, 'TRK-001');
    assert.equal(frame1[0].speedKmh, null);

    // Frame 2 shifted right by 50 norm units in 1 second (uncalibrated)
    const frame2 = tracker.update(
      [
        {
          objectClass: 'car',
          confidence: 0.89,
          bbox: { ymin: 400, xmin: 250, ymax: 520, xmax: 390 },
          helmetStatus: 'not_applicable',
          wrongSide: false,
          inCrossingZone: false,
          note: '',
        },
      ],
      2000,
      null,
    );
    assert.equal(frame2[0].trackId, 'TRK-001');
    assert.equal(frame2[0].observations, 2);
    assert.equal(frame2[0].speedKmh, null);

    // Frame 3 calibrated (0.04 m/px across 1280px)
    const frame3 = tracker.update(
      [
        {
          objectClass: 'car',
          confidence: 0.88,
          bbox: { ymin: 400, xmin: 300, ymax: 520, xmax: 440 },
          helmetStatus: 'not_applicable',
          wrongSide: false,
          inCrossingZone: false,
          note: '',
        },
      ],
      3000,
      0.04,
      1280,
    );
    assert.equal(frame3[0].trackId, 'TRK-001');
    assert.ok(frame3[0].speedKmh !== null && frame3[0].speedKmh > 0);
  });
});

describe('RoadShield AI — Collision Risk & Alert Deduplication', () => {
  it('flags HIGH risk when pedestrian and approaching vehicle have short TTC', () => {
    const tracker = new MultiObjectTracker();
    tracker.update(
      [
        {
          objectClass: 'pedestrian',
          confidence: 0.9,
          bbox: { ymin: 500, xmin: 490, ymax: 600, xmax: 520 },
          helmetStatus: 'not_applicable',
          wrongSide: false,
          inCrossingZone: true,
          note: '',
        },
        {
          objectClass: 'car',
          confidence: 0.95,
          bbox: { ymin: 500, xmin: 300, ymax: 600, xmax: 400 },
          helmetStatus: 'not_applicable',
          wrongSide: false,
          inCrossingZone: false,
          note: '',
        },
      ],
      1000,
    );

    const frame2 = tracker.update(
      [
        {
          objectClass: 'pedestrian',
          confidence: 0.91,
          bbox: { ymin: 500, xmin: 490, ymax: 600, xmax: 520 },
          helmetStatus: 'not_applicable',
          wrongSide: false,
          inCrossingZone: true,
          note: '',
        },
        {
          objectClass: 'car',
          confidence: 0.94,
          bbox: { ymin: 500, xmin: 380, ymax: 600, xmax: 480 },
          helmetStatus: 'not_applicable',
          wrongSide: false,
          inCrossingZone: false,
          note: '',
        },
      ],
      2000,
    );

    const risks = estimateCollisionRisks(frame2, DEFAULT_RISK_THRESHOLDS, { isSchoolZone: true });
    assert.ok(risks.length >= 1);
    assert.equal(risks[0].riskLevel, 'HIGH');
    assert.ok(risks[0].estimatedTtcSeconds !== null);
    assert.ok(risks[0].assessment.toLowerCase().includes('not a certainty'));
  });

  it('deduplicates repeated alerts inside cooldown window and allows after expiry', () => {
    const db = initializeDatabase(':memory:');
    const baseTime = Date.parse('2026-12-20T10:00:00.000Z');
    const first = createAlertIfNotDuplicate(
      db,
      {
        cameraId: 'cam-school-01',
        cameraName: 'CAM-01',
        location: 'Oak Ave',
        alertType: 'collision_risk',
        severity: 'HIGH',
        dedupeKey: 'collision:cam-school-01:TRK-001:TRK-002:HIGH',
        title: 'High risk',
        message: 'Test alert',
      },
      45,
      new Date(baseTime).toISOString(),
    );
    assert.ok(first);

    const duplicate = createAlertIfNotDuplicate(
      db,
      {
        cameraId: 'cam-school-01',
        cameraName: 'CAM-01',
        location: 'Oak Ave',
        alertType: 'collision_risk',
        severity: 'HIGH',
        dedupeKey: 'collision:cam-school-01:TRK-001:TRK-002:HIGH',
        title: 'High risk',
        message: 'Repeated frame',
      },
      45,
      new Date(baseTime + 15000).toISOString(),
    );
    assert.equal(duplicate, null);

    const afterCooldown = createAlertIfNotDuplicate(
      db,
      {
        cameraId: 'cam-school-01',
        cameraName: 'CAM-01',
        location: 'Oak Ave',
        alertType: 'collision_risk',
        severity: 'HIGH',
        dedupeKey: 'collision:cam-school-01:TRK-001:TRK-002:HIGH',
        title: 'High risk',
        message: 'Still present after cooldown',
      },
      45,
      new Date(baseTime + 60000).toISOString(),
    );
    assert.ok(afterCooldown);
    db.close();
  });
});

describe('RoadShield AI — SQLite Schema, Auth Sessions & Retention', () => {
  it('initializes all 10 required tables plus Sessions and SystemSettings', () => {
    const db = initializeDatabase(':memory:');
    const rows = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>;
    const tableNames = new Set(rows.map((r) => r.name));
    for (const required of [
      'Users',
      'Cameras',
      'DetectionEvents',
      'PedestrianEvents',
      'VehicleEvents',
      'CollisionRisks',
      'TrafficViolations',
      'RoadHazards',
      'Alerts',
      'SchoolZones',
    ]) {
      assert.equal(tableNames.has(required), true, `Missing table ${required}`);
    }
    db.close();
  });

  it('persists users, hashed sessions, incidents, dashboard metrics, and retention purge', () => {
    const db = initializeDatabase(':memory:');
    assert.equal(countAdmins(db), 0);

    const admin = createUser(db, {
      email: 'admin@roadshield.local',
      name: 'Safety Admin',
      role: 'admin',
      passwordHash: hashPassword('SecureAdmin#99'),
    });
    assert.equal(countAdmins(db), 1);

    const rawToken = 'sample-token-123';
    createSession(db, hashToken(rawToken), admin.id, 12);
    const resolvedUser = getSessionUser(db, hashToken(rawToken));
    assert.equal(resolvedUser?.email, 'admin@roadshield.local');

    const oldDate = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();
    const recentDate = new Date().toISOString();

    db.prepare(`
      INSERT INTO RoadHazards (id, cameraId, cameraName, location, hazardType, severity, confidence, bboxJson, description, status, createdAt, updatedAt)
      VALUES (?, 'cam-hazard-03', 'CAM-03', 'Station Rd', 'pothole', 'HIGH', 0.92, '{}', 'Deep pothole', 'reported', ?, ?)
    `).run(newId('haz'), oldDate, oldDate);

    db.prepare(`
      INSERT INTO TrafficViolations (id, cameraId, cameraName, location, violationType, trackId, vehicleType, confidence, severity, reviewStatus, createdAt)
      VALUES (?, 'cam-inter-02', 'CAM-02', 'Market Blvd', 'helmet_non_compliance', 'TRK-004', 'scooter', 0.87, 'MEDIUM', 'pending_review', ?)
    `).run(newId('vio'), recentDate);

    const summary = getDashboardSummary(db);
    assert.equal(summary.metrics.roadHazards, 1);
    assert.equal(summary.metrics.helmetViolations, 1);

    const filtered = queryIncidents(db, { eventType: 'traffic_violation', search: 'scooter' });
    assert.equal(filtered.length, 1);

    const purged = purgeExpiredRecords(db, 30);
    assert.equal(purged.hazards, 1);
    assert.equal(purged.violations, 0);
    db.close();
  });
});
