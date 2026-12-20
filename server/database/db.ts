import Database from 'better-sqlite3';
import crypto from 'crypto';
import {
  DATABASE_PATH,
  DEFAULT_RETENTION_DAYS,
  DEFAULT_RISK_THRESHOLDS,
  ensureRuntimeDirectories,
} from '../core/config.ts';

export type DbInstance = Database.Database;

let singletonDb: DbInstance | null = null;

export function initializeDatabase(dbPath: string = DATABASE_PATH): DbInstance {
  if (dbPath === ':memory:') {
    const memDb = new Database(':memory:');
    setupSchema(memDb);
    return memDb;
  }

  ensureRuntimeDirectories();
  const db = new Database(dbPath);
  setupSchema(db);
  return db;
}

export function getDb(): DbInstance {
  if (!singletonDb) {
    singletonDb = initializeDatabase(DATABASE_PATH);
  }
  return singletonDb;
}

function setupSchema(db: DbInstance): void {
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS Users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'operator', 'viewer')),
      passwordHash TEXT NOT NULL,
      createdAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS Sessions (
      tokenHash TEXT PRIMARY KEY,
      userId TEXT NOT NULL,
      expiresAt TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      FOREIGN KEY (userId) REFERENCES Users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS Cameras (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      location TEXT NOT NULL,
      sourceType TEXT NOT NULL CHECK (sourceType IN ('webcam', 'rtsp', 'upload', 'sample')),
      streamUrl TEXT,
      isActive INTEGER NOT NULL DEFAULT 1,
      isSchoolZone INTEGER NOT NULL DEFAULT 0,
      schoolZoneId TEXT,
      metersPerPixel REAL,
      crossingZoneJson TEXT,
      createdAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS SchoolZones (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      location TEXT NOT NULL,
      speedLimitKmh INTEGER NOT NULL DEFAULT 25,
      maxPedestriansThreshold INTEGER NOT NULL DEFAULT 8,
      maxVehiclesThreshold INTEGER NOT NULL DEFAULT 6,
      activeHours TEXT NOT NULL DEFAULT '07:00-09:30, 14:00-16:30',
      isActive INTEGER NOT NULL DEFAULT 1,
      createdAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS DetectionEvents (
      id TEXT PRIMARY KEY,
      cameraId TEXT NOT NULL,
      cameraName TEXT NOT NULL,
      location TEXT NOT NULL,
      frameIndex INTEGER NOT NULL DEFAULT 0,
      sourceLabel TEXT NOT NULL,
      objectClass TEXT NOT NULL,
      trackId TEXT,
      confidence REAL NOT NULL,
      bboxJson TEXT NOT NULL,
      inCrossingZone INTEGER NOT NULL DEFAULT 0,
      helmetStatus TEXT,
      wrongSide INTEGER NOT NULL DEFAULT 0,
      directionDeg REAL,
      speedKmh REAL,
      createdAt TEXT NOT NULL,
      FOREIGN KEY (cameraId) REFERENCES Cameras(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS PedestrianEvents (
      id TEXT PRIMARY KEY,
      detectionEventId TEXT NOT NULL,
      cameraId TEXT NOT NULL,
      trackId TEXT,
      inCrossingZone INTEGER NOT NULL DEFAULT 0,
      unsafeInteraction INTEGER NOT NULL DEFAULT 0,
      nearestVehicleTrackId TEXT,
      relativeDistanceNorm REAL,
      confidence REAL NOT NULL,
      createdAt TEXT NOT NULL,
      FOREIGN KEY (detectionEventId) REFERENCES DetectionEvents(id) ON DELETE CASCADE,
      FOREIGN KEY (cameraId) REFERENCES Cameras(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS VehicleEvents (
      id TEXT PRIMARY KEY,
      detectionEventId TEXT NOT NULL,
      cameraId TEXT NOT NULL,
      vehicleType TEXT NOT NULL,
      isTwoWheeler INTEGER NOT NULL DEFAULT 0,
      trackId TEXT,
      directionDeg REAL,
      speedKmh REAL,
      isCalibratedSpeed INTEGER NOT NULL DEFAULT 0,
      confidence REAL NOT NULL,
      createdAt TEXT NOT NULL,
      FOREIGN KEY (detectionEventId) REFERENCES DetectionEvents(id) ON DELETE CASCADE,
      FOREIGN KEY (cameraId) REFERENCES Cameras(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS CollisionRisks (
      id TEXT PRIMARY KEY,
      cameraId TEXT NOT NULL,
      cameraName TEXT NOT NULL,
      location TEXT NOT NULL,
      primaryTrackId TEXT NOT NULL,
      secondaryTrackId TEXT NOT NULL,
      primaryClass TEXT NOT NULL,
      secondaryClass TEXT NOT NULL,
      relativeDistanceNorm REAL NOT NULL,
      closingSpeedNorm REAL,
      estimatedTtcSeconds REAL,
      riskLevel TEXT NOT NULL CHECK (riskLevel IN ('LOW', 'MEDIUM', 'HIGH')),
      assessment TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewed', 'dismissed', 'resolved')),
      reviewedBy TEXT,
      reviewNotes TEXT,
      createdAt TEXT NOT NULL,
      FOREIGN KEY (cameraId) REFERENCES Cameras(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS TrafficViolations (
      id TEXT PRIMARY KEY,
      cameraId TEXT NOT NULL,
      cameraName TEXT NOT NULL,
      location TEXT NOT NULL,
      violationType TEXT NOT NULL CHECK (violationType IN ('helmet_non_compliance', 'wrong_side_driving')),
      trackId TEXT,
      vehicleType TEXT NOT NULL,
      confidence REAL NOT NULL,
      imageQualityNote TEXT,
      severity TEXT NOT NULL CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH')),
      reviewStatus TEXT NOT NULL DEFAULT 'pending_review' CHECK (reviewStatus IN ('pending_review', 'confirmed', 'rejected', 'resolved')),
      reviewedBy TEXT,
      reviewNotes TEXT,
      createdAt TEXT NOT NULL,
      FOREIGN KEY (cameraId) REFERENCES Cameras(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS RoadHazards (
      id TEXT PRIMARY KEY,
      cameraId TEXT NOT NULL,
      cameraName TEXT NOT NULL,
      location TEXT NOT NULL,
      hazardType TEXT NOT NULL CHECK (hazardType IN ('pothole', 'obstruction', 'waterlogging')),
      severity TEXT NOT NULL CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH')),
      confidence REAL NOT NULL,
      bboxJson TEXT NOT NULL,
      description TEXT,
      status TEXT NOT NULL DEFAULT 'reported' CHECK (status IN ('reported', 'verified', 'in_progress', 'resolved')),
      updatedBy TEXT,
      notes TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL,
      FOREIGN KEY (cameraId) REFERENCES Cameras(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS Alerts (
      id TEXT PRIMARY KEY,
      cameraId TEXT NOT NULL,
      cameraName TEXT NOT NULL,
      location TEXT NOT NULL,
      alertType TEXT NOT NULL,
      severity TEXT NOT NULL CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH')),
      dedupeKey TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      acknowledged INTEGER NOT NULL DEFAULT 0,
      acknowledgedBy TEXT,
      createdAt TEXT NOT NULL,
      FOREIGN KEY (cameraId) REFERENCES Cameras(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS SystemSettings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_detection_created ON DetectionEvents(createdAt);
    CREATE INDEX IF NOT EXISTS idx_detection_camera ON DetectionEvents(cameraId);
    CREATE INDEX IF NOT EXISTS idx_collision_created ON CollisionRisks(createdAt);
    CREATE INDEX IF NOT EXISTS idx_collision_risk ON CollisionRisks(riskLevel);
    CREATE INDEX IF NOT EXISTS idx_violation_created ON TrafficViolations(createdAt);
    CREATE INDEX IF NOT EXISTS idx_hazard_created ON RoadHazards(createdAt);
    CREATE INDEX IF NOT EXISTS idx_alert_dedupe ON Alerts(dedupeKey, createdAt);
    CREATE INDEX IF NOT EXISTS idx_alert_created ON Alerts(createdAt);
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON Sessions(userId);
  `);

  seedStructuralConfig(db);
}

function seedStructuralConfig(db: DbInstance): void {
  const now = new Date().toISOString();

  // Seed default school zone and camera configurations (structural setup only; zero fake detections/events)
  const schoolCount = (db.prepare('SELECT COUNT(*) as c FROM SchoolZones').get() as { c: number }).c;
  if (schoolCount === 0) {
    const insertZone = db.prepare(`
      INSERT INTO SchoolZones (id, name, location, speedLimitKmh, maxPedestriansThreshold, maxVehiclesThreshold, activeHours, isActive, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertZone.run(
      'sz-oak-elementary',
      'Oak Avenue Elementary Crossing',
      'Oak Ave & 4th St Crosswalk',
      20,
      8,
      5,
      '07:15-09:15, 14:15-16:30',
      1,
      now,
    );
  }

  const cameraCount = (db.prepare('SELECT COUNT(*) as c FROM Cameras').get() as { c: number }).c;
  if (cameraCount === 0) {
    const insertCamera = db.prepare(`
      INSERT INTO Cameras (id, name, location, sourceType, streamUrl, isActive, isSchoolZone, schoolZoneId, metersPerPixel, crossingZoneJson, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertCamera.run(
      'cam-school-01',
      'CAM-01 · Oak Elementary Crosswalk',
      'Oak Ave & 4th St',
      'sample',
      '/src/assets/images/sample_school_zone_1797762954833.jpg',
      1,
      1,
      'sz-oak-elementary',
      0.032,
      JSON.stringify({ ymin: 430, xmin: 170, ymax: 770, xmax: 820 }),
      now,
    );
    insertCamera.run(
      'cam-inter-02',
      'CAM-02 · Central Junction Riders',
      'Market Blvd & Main St',
      'sample',
      '/src/assets/images/sample_intersection_riders_1797762952618.jpg',
      1,
      0,
      null,
      null,
      null,
      now,
    );
    insertCamera.run(
      'cam-hazard-03',
      'CAM-03 · Station Road East',
      'Station Rd Sector 2',
      'sample',
      '/src/assets/images/sample_road_hazards_1797762954354.jpg',
      1,
      0,
      null,
      null,
      null,
      now,
    );
    insertCamera.run(
      'cam-arterial-04',
      'CAM-04 · North Arterial Corridor',
      'Ring Rd Express Overpass',
      'sample',
      '/src/assets/images/sample_highway_traffic_1797762954771.jpg',
      1,
      0,
      null,
      0.045,
      null,
      now,
    );
    insertCamera.run(
      'cam-webcam-00',
      'CAM-LIVE · Local Operator Webcam',
      'Browser Capture Feed',
      'webcam',
      null,
      1,
      0,
      null,
      null,
      null,
      now,
    );
  }

  const upsertSetting = db.prepare(`
    INSERT OR IGNORE INTO SystemSettings (key, value, updatedAt)
    VALUES (?, ?, ?)
  `);
  upsertSetting.run('retentionDays', String(DEFAULT_RETENTION_DAYS), now);
  upsertSetting.run('riskThresholds', JSON.stringify(DEFAULT_RISK_THRESHOLDS), now);
}

export function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
}
