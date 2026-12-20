import express, { type Request, type Response, type NextFunction } from 'express';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import {
  MAX_IMAGE_SIZE_BYTES,
  MAX_VIDEO_SIZE_BYTES,
  PUBLIC_ASSETS_DIR,
  SESSION_TTL_HOURS,
  UPLOADS_DIR,
  ensureRuntimeDirectories,
} from '../core/config.ts';
import {
  buildSafeUploadFilename,
  extractBearerToken,
  generateSessionToken,
  hashPassword,
  hashToken,
  isValidUploadFile,
  requireRole,
  resolveConfinedPath,
  safeCompareStrings,
  sanitizeCsvCell,
  validateExternalSnapshotUrl,
  verifyPassword,
  type AuthenticatedRequest,
  type UserRole,
} from '../core/security.ts';
import { getDb, newId } from '../database/db.ts';
import {
  countAdmins,
  createSession,
  createUser,
  deleteSession,
  findUserByEmail,
  findUserById,
  getCameraById,
  getDashboardSummary,
  getRetentionDays,
  getRiskThresholds,
  getSessionUser,
  listCameras,
  listSchoolZones,
  listUsersPublic,
  purgeExpiredRecords,
  queryIncidents,
  setRetentionDays,
  setRiskThresholds,
  type NormalizedBox,
} from '../database/repositories.ts';
import { analyzeRoadFrame } from '../ai/detection.ts';
import { getCameraTracker, resetCameraTracker } from '../ai/tracking.ts';
import { estimateCollisionRisks, isTwoWheelerClass, isVehicleClass } from '../ai/collision.ts';
import { createAlertIfNotDuplicate, type CreatedAlert } from '../ai/alerts.ts';

ensureRuntimeDirectories();

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    ensureRuntimeDirectories();
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    try {
      const { filename } = buildSafeUploadFilename(file.originalname);
      cb(null, filename);
    } catch (err) {
      cb(err as Error, '');
    }
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: MAX_VIDEO_SIZE_BYTES,
  },
  fileFilter: (_req, file, cb) => {
    const check = isValidUploadFile(file.originalname, file.mimetype);
    if (!check.valid) {
      cb(new Error(check.reason ?? 'Invalid upload file.'));
      return;
    }
    cb(null, true);
  },
});

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const db = getDb();
  const tokenHash = hashToken(token);
  const user = getSessionUser(db, tokenHash);
  if (!user) {
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }
  req.user = user;
  req.tokenHash = tokenHash;
  next();
}

function parseCrossingZone(json: string | null): NormalizedBox | null {
  if (!json) return null;
  try {
    const parsed = JSON.parse(json) as Partial<NormalizedBox>;
    if (
      typeof parsed.ymin === 'number' &&
      typeof parsed.xmin === 'number' &&
      typeof parsed.ymax === 'number' &&
      typeof parsed.xmax === 'number'
    ) {
      return {
        ymin: parsed.ymin,
        xmin: parsed.xmin,
        ymax: parsed.ymax,
        xmax: parsed.xmax,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function createApiRouter(): express.Router {
  const router = express.Router();

  // ---- Health & Auth ----

  router.get('/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  router.get('/auth/status', (_req: Request, res: Response) => {
    const db = getDb();
    const envPasscodeSet = Boolean(process.env.ADMIN_PASSCODE?.trim());
    const adminCount = countAdmins(db);
    res.json({
      needsBootstrap: !envPasscodeSet && adminCount === 0,
      envAdminConfigured: envPasscodeSet,
    });
  });

  router.post('/auth/bootstrap', (req: Request, res: Response) => {
    const db = getDb();
    const envPasscodeSet = Boolean(process.env.ADMIN_PASSCODE?.trim());
    if (envPasscodeSet) {
      res.status(403).json({ error: 'Admin account is configured via environment secret. Please sign in.' });
      return;
    }

    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'Enter a valid administrator email address.' });
      return;
    }
    if (name.length < 2) {
      res.status(400).json({ error: 'Enter your full name (at least 2 characters).' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters long.' });
      return;
    }

    // Atomic bootstrap claim inside a transaction
    const tx = db.transaction(() => {
      if (countAdmins(db) > 0) {
        return null;
      }
      const user = createUser(db, {
        email,
        name,
        role: 'admin',
        passwordHash: hashPassword(password),
      });
      const token = generateSessionToken();
      createSession(db, hashToken(token), user.id, SESSION_TTL_HOURS);
      return { user, token };
    });

    const result = tx();
    if (!result) {
      res.status(409).json({ error: 'Administrator setup has already been completed. Please sign in.' });
      return;
    }

    res.status(201).json({
      token: result.token,
      user: {
        id: result.user.id,
        email: result.user.email,
        name: result.user.name,
        role: result.user.role,
        createdAt: result.user.createdAt,
      },
    });
  });

  router.post('/auth/login', (req: Request, res: Response) => {
    const db = getDb();
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    // Optional env-configured admin override
    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    const envEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase() || '';
    if (envPasscode && (!envEmail || envEmail === email) && safeCompareStrings(password, envPasscode)) {
      let adminUser = findUserByEmail(db, email);
      if (!adminUser) {
        adminUser = createUser(db, {
          email,
          name: 'System Administrator',
          role: 'admin',
          passwordHash: hashPassword(password),
        });
      }
      const token = generateSessionToken();
      createSession(db, hashToken(token), adminUser.id, SESSION_TTL_HOURS);
      res.json({
        token,
        user: {
          id: adminUser.id,
          email: adminUser.email,
          name: adminUser.name,
          role: adminUser.role,
          createdAt: adminUser.createdAt,
        },
      });
      return;
    }

    const user = findUserByEmail(db, email);
    if (!user || !verifyPassword(password, user.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const token = generateSessionToken();
    createSession(db, hashToken(token), user.id, SESSION_TTL_HOURS);

    res.json({
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        createdAt: user.createdAt,
      },
    });
  });

  router.post('/auth/register', (req: Request, res: Response) => {
    const db = getDb();
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (countAdmins(db) === 0 && !process.env.ADMIN_PASSCODE?.trim()) {
      res.status(400).json({ error: 'Complete initial administrator setup first.' });
      return;
    }
    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    if (name.length < 2) {
      res.status(400).json({ error: 'Enter your name (at least 2 characters).' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters long.' });
      return;
    }
    if (findUserByEmail(db, email)) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const user = createUser(db, {
      email,
      name,
      role: 'viewer',
      passwordHash: hashPassword(password),
    });
    const token = generateSessionToken();
    createSession(db, hashToken(token), user.id, SESSION_TTL_HOURS);

    res.status(201).json({
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        createdAt: user.createdAt,
      },
    });
  });

  router.get('/auth/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json({ user: req.user });
  });

  router.post('/auth/logout', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (req.tokenHash) {
      deleteSession(getDb(), req.tokenHash);
    }
    res.json({ ok: true });
  });

  // ---- Dashboard ----

  router.get('/dashboard', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    res.json(getDashboardSummary(db));
  });

  // ---- Media Upload & Protected Serving ----

  router.post(
    '/upload',
    requireAuth,
    requireRole('admin', 'operator'),
    (req: AuthenticatedRequest, res: Response) => {
      upload.single('media')(req, res, (err: unknown) => {
        if (err) {
          const message = err instanceof Error ? err.message : 'File upload failed.';
          res.status(400).json({ error: message });
          return;
        }
        const file = req.file;
        if (!file) {
          res.status(400).json({ error: 'No file provided.' });
          return;
        }
        const check = isValidUploadFile(file.originalname, file.mimetype);
        if (!check.valid) {
          fs.rmSync(file.path, { force: true });
          res.status(400).json({ error: check.reason ?? 'Invalid file type.' });
          return;
        }
        if (check.kind === 'image' && file.size > MAX_IMAGE_SIZE_BYTES) {
          fs.rmSync(file.path, { force: true });
          res.status(400).json({ error: 'Image files must be 12 MB or smaller.' });
          return;
        }
        res.status(201).json({
          filename: file.filename,
          originalName: path.basename(file.originalname),
          mimeType: file.mimetype,
          kind: check.kind,
          sizeBytes: file.size,
          url: `/api/uploads/${encodeURIComponent(file.filename)}`,
        });
      });
    },
  );

  router.get('/uploads/:filename', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const filename = path.basename(String(req.params.filename ?? ''));
    const fullPath = resolveConfinedPath(UPLOADS_DIR, filename);
    if (!fullPath || !fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'Uploaded file not found.' });
      return;
    }
    res.sendFile(fullPath);
  });

  // ---- Real AI Detection, Tracking, Risk & Persistence Pipeline ----

  router.post('/tracker/reset', requireAuth, requireRole('admin', 'operator'), (req: AuthenticatedRequest, res: Response) => {
    const cameraId = typeof req.body?.cameraId === 'string' ? req.body.cameraId : 'cam-webcam-00';
    resetCameraTracker(cameraId);
    res.json({ ok: true, cameraId });
  });

  router.post('/analyze', requireAuth, requireRole('admin', 'operator'), async (req: AuthenticatedRequest, res: Response) => {
    const startedAt = Date.now();
    const db = getDb();

    try {
      const cameraId = typeof req.body?.cameraId === 'string' && req.body.cameraId.trim()
        ? req.body.cameraId.trim()
        : 'cam-webcam-00';
      const camera = getCameraById(db, cameraId);
      if (!camera) {
        res.status(404).json({ error: 'Selected camera does not exist.' });
        return;
      }

      const frameIndex = Number.isFinite(Number(req.body?.frameIndex)) ? Math.max(0, Math.floor(Number(req.body.frameIndex))) : 0;
      const sourceLabel = typeof req.body?.sourceLabel === 'string' ? req.body.sourceLabel.slice(0, 80) : camera.sourceType;
      const frameWidthPx = Number.isFinite(Number(req.body?.frameWidthPx)) ? Math.max(160, Math.min(4096, Number(req.body.frameWidthPx))) : 1280;
      const timestampMs = Number.isFinite(Number(req.body?.timestampMs)) ? Number(req.body.timestampMs) : Date.now();

      let base64Image = '';
      let mimeType = 'image/jpeg';

      if (typeof req.body?.imageBase64 === 'string' && req.body.imageBase64.length > 0) {
        const raw = req.body.imageBase64.trim();
        const dataUrlMatch = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/i.exec(raw);
        if (dataUrlMatch) {
          mimeType = dataUrlMatch[1].toLowerCase();
          base64Image = dataUrlMatch[2];
        } else {
          base64Image = raw;
          if (typeof req.body?.mimeType === 'string' && ['image/jpeg', 'image/png', 'image/webp'].includes(req.body.mimeType.toLowerCase())) {
            mimeType = req.body.mimeType.toLowerCase();
          }
        }
        const approxBytes = (base64Image.length * 3) / 4;
        if (approxBytes > MAX_IMAGE_SIZE_BYTES) {
          res.status(400).json({ error: 'Frame exceeds maximum image size (12 MB).' });
          return;
        }
      } else if (typeof req.body?.sampleFilename === 'string' && req.body.sampleFilename.trim()) {
        const safeName = path.basename(req.body.sampleFilename.trim());
        const resolved = resolveConfinedPath(PUBLIC_ASSETS_DIR, safeName);
        if (!resolved || !fs.existsSync(resolved)) {
          res.status(404).json({ error: 'Sample scene image not found.' });
          return;
        }
        const ext = path.extname(resolved).toLowerCase();
        mimeType = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
        base64Image = fs.readFileSync(resolved).toString('base64');
      } else if (typeof req.body?.snapshotUrl === 'string' && req.body.snapshotUrl.trim()) {
        const urlCheck = validateExternalSnapshotUrl(req.body.snapshotUrl.trim());
        if (!urlCheck.valid) {
          res.status(400).json({ error: urlCheck.reason ?? 'Snapshot URL blocked.' });
          return;
        }
        const response = await fetch(req.body.snapshotUrl.trim(), {
          signal: AbortSignal.timeout(8000),
          headers: { Accept: 'image/*' },
        });
        if (!response.ok) {
          res.status(400).json({ error: `Unable to fetch snapshot URL (HTTP ${response.status}).` });
          return;
        }
        const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(contentType)) {
          res.status(400).json({ error: `Snapshot URL must return a JPEG, PNG, or WebP image (received "${contentType || 'unknown'}").` });
          return;
        }
        const arr = await response.arrayBuffer();
        if (arr.byteLength > MAX_IMAGE_SIZE_BYTES) {
          res.status(400).json({ error: 'Snapshot image exceeds 12 MB limit.' });
          return;
        }
        mimeType = contentType;
        base64Image = Buffer.from(arr).toString('base64');
      } else {
        res.status(400).json({ error: 'Provide an image frame, sample scene filename, or snapshot URL.' });
        return;
      }

      const crossingZone = parseCrossingZone(camera.crossingZoneJson);
      const detectionResult = await analyzeRoadFrame({
        base64Image,
        mimeType,
        cameraCrossingZone: crossingZone,
        isSchoolZone: Boolean(camera.isSchoolZone),
      });

      const tracker = getCameraTracker(camera.id);
      const trackedObjects = tracker.update(
        detectionResult.objects,
        timestampMs,
        camera.metersPerPixel,
        frameWidthPx,
      );

      const thresholds = getRiskThresholds(db);
      const collisionRisks = estimateCollisionRisks(trackedObjects, thresholds, {
        isSchoolZone: Boolean(camera.isSchoolZone),
      });

      const nowIso = new Date().toISOString();
      const emittedAlerts: CreatedAlert[] = [];

      const pedestrianTracks = trackedObjects.filter((t) => t.objectClass === 'pedestrian');
      const vehicleTracks = trackedObjects.filter((t) => isVehicleClass(t.objectClass));
      const twoWheelerTracks = trackedObjects.filter((t) => isTwoWheelerClass(t.objectClass));
      const unsafePedTrackIds = new Set<string>();
      for (const cr of collisionRisks) {
        if (cr.riskLevel === 'MEDIUM' || cr.riskLevel === 'HIGH') {
          if (cr.primaryClass === 'pedestrian') unsafePedTrackIds.add(cr.primaryTrackId);
          if (cr.secondaryClass === 'pedestrian') unsafePedTrackIds.add(cr.secondaryTrackId);
        }
      }

      const tx = db.transaction(() => {
        const insertDet = db.prepare(`
          INSERT INTO DetectionEvents (
            id, cameraId, cameraName, location, frameIndex, sourceLabel, objectClass,
            trackId, confidence, bboxJson, inCrossingZone, helmetStatus, wrongSide,
            directionDeg, speedKmh, createdAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        const insertPed = db.prepare(`
          INSERT INTO PedestrianEvents (
            id, detectionEventId, cameraId, trackId, inCrossingZone, unsafeInteraction,
            nearestVehicleTrackId, relativeDistanceNorm, confidence, createdAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        const insertVeh = db.prepare(`
          INSERT INTO VehicleEvents (
            id, detectionEventId, cameraId, vehicleType, isTwoWheeler, trackId,
            directionDeg, speedKmh, isCalibratedSpeed, confidence, createdAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        const insertVio = db.prepare(`
          INSERT INTO TrafficViolations (
            id, cameraId, cameraName, location, violationType, trackId, vehicleType,
            confidence, imageQualityNote, severity, reviewStatus, createdAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_review', ?)
        `);

        for (const obj of trackedObjects) {
          const detId = newId('det');
          insertDet.run(
            detId,
            camera.id,
            camera.name,
            camera.location,
            frameIndex,
            sourceLabel,
            obj.objectClass,
            obj.trackId,
            obj.confidence,
            JSON.stringify(obj.bbox),
            obj.inCrossingZone ? 1 : 0,
            obj.helmetStatus,
            obj.wrongSide ? 1 : 0,
            obj.directionDeg,
            obj.speedKmh,
            nowIso,
          );

          if (obj.objectClass === 'pedestrian') {
            const relatedRisk = collisionRisks.find(
              (r) => r.primaryTrackId === obj.trackId || r.secondaryTrackId === obj.trackId,
            );
            const nearestVeh = relatedRisk
              ? relatedRisk.primaryTrackId === obj.trackId
                ? relatedRisk.secondaryTrackId
                : relatedRisk.primaryTrackId
              : null;

            insertPed.run(
              newId('ped'),
              detId,
              camera.id,
              obj.trackId,
              obj.inCrossingZone ? 1 : 0,
              unsafePedTrackIds.has(obj.trackId) ? 1 : 0,
              nearestVeh,
              relatedRisk ? relatedRisk.relativeDistanceNorm : null,
              obj.confidence,
              nowIso,
            );
          } else {
            const twoWheeler = isTwoWheelerClass(obj.objectClass);
            insertVeh.run(
              newId('veh'),
              detId,
              camera.id,
              obj.objectClass,
              twoWheeler ? 1 : 0,
              obj.trackId,
              obj.directionDeg,
              obj.speedKmh,
              obj.speedKmh !== null ? 1 : 0,
              obj.confidence,
              nowIso,
            );

            // Never silently discard non-compliant helmet events
            if (twoWheeler && obj.helmetStatus === 'no_helmet') {
              const vioId = newId('vio');
              insertVio.run(
                vioId,
                camera.id,
                camera.name,
                camera.location,
                'helmet_non_compliance',
                obj.trackId,
                obj.objectClass,
                obj.confidence,
                `Image quality: ${detectionResult.imageQuality}`,
                'MEDIUM',
                nowIso,
              );

              const alert = createAlertIfNotDuplicate(
                db,
                {
                  cameraId: camera.id,
                  cameraName: camera.name,
                  location: camera.location,
                  alertType: 'helmet_violation',
                  severity: 'MEDIUM',
                  dedupeKey: `helmet:${camera.id}:${obj.trackId}`,
                  title: 'Possible helmet non-compliance',
                  message: `${obj.objectClass} rider (${obj.trackId}) flagged without visible helmet at ${camera.location}. Pending human review.`,
                },
                thresholds.alertCooldownSeconds,
                nowIso,
              );
              if (alert) emittedAlerts.push(alert);
            }

            if (obj.wrongSide) {
              const vioId = newId('vio');
              insertVio.run(
                vioId,
                camera.id,
                camera.name,
                camera.location,
                'wrong_side_driving',
                obj.trackId,
                obj.objectClass,
                obj.confidence,
                `Image quality: ${detectionResult.imageQuality}`,
                'HIGH',
                nowIso,
              );

              const alert = createAlertIfNotDuplicate(
                db,
                {
                  cameraId: camera.id,
                  cameraName: camera.name,
                  location: camera.location,
                  alertType: 'wrong_side_driving',
                  severity: 'HIGH',
                  dedupeKey: `wrongside:${camera.id}:${obj.trackId}`,
                  title: 'Possible wrong-side driving',
                  message: `${obj.objectClass} (${obj.trackId}) appears to travel against lane direction at ${camera.location}. Pending review.`,
                },
                thresholds.alertCooldownSeconds,
                nowIso,
              );
              if (alert) emittedAlerts.push(alert);
            }
          }
        }

        const insertRisk = db.prepare(`
          INSERT INTO CollisionRisks (
            id, cameraId, cameraName, location, primaryTrackId, secondaryTrackId,
            primaryClass, secondaryClass, relativeDistanceNorm, closingSpeedNorm,
            estimatedTtcSeconds, riskLevel, assessment, status, createdAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)
        `);

        for (const risk of collisionRisks) {
          insertRisk.run(
            newId('col'),
            camera.id,
            camera.name,
            camera.location,
            risk.primaryTrackId,
            risk.secondaryTrackId,
            risk.primaryClass,
            risk.secondaryClass,
            risk.relativeDistanceNorm,
            risk.closingSpeedNorm,
            risk.estimatedTtcSeconds,
            risk.riskLevel,
            risk.assessment,
            nowIso,
          );

          if (risk.riskLevel === 'HIGH' || risk.riskLevel === 'MEDIUM') {
            const pairKey = [risk.primaryTrackId, risk.secondaryTrackId].sort().join(':');
            const alert = createAlertIfNotDuplicate(
              db,
              {
                cameraId: camera.id,
                cameraName: camera.name,
                location: camera.location,
                alertType: 'collision_risk',
                severity: risk.riskLevel,
                dedupeKey: `collision:${camera.id}:${pairKey}:${risk.riskLevel}`,
                title: `${risk.riskLevel === 'HIGH' ? 'High' : 'Elevated'} potential collision risk`,
                message: risk.assessment,
              },
              thresholds.alertCooldownSeconds,
              nowIso,
            );
            if (alert) emittedAlerts.push(alert);
          }
        }

        const insertHazard = db.prepare(`
          INSERT INTO RoadHazards (
            id, cameraId, cameraName, location, hazardType, severity, confidence,
            bboxJson, description, status, createdAt, updatedAt
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'reported', ?, ?)
        `);

        for (const hazard of detectionResult.hazards) {
          insertHazard.run(
            newId('haz'),
            camera.id,
            camera.name,
            camera.location,
            hazard.hazardType,
            hazard.severity,
            hazard.confidence,
            JSON.stringify(hazard.bbox),
            hazard.description,
            nowIso,
            nowIso,
          );

          const alert = createAlertIfNotDuplicate(
            db,
            {
              cameraId: camera.id,
              cameraName: camera.name,
              location: camera.location,
              alertType: 'road_hazard',
              severity: hazard.severity,
              dedupeKey: `hazard:${camera.id}:${hazard.hazardType}:${Math.round(hazard.bbox.xmin / 150)}:${Math.round(hazard.bbox.ymin / 150)}`,
              title: `Road hazard detected: ${hazard.hazardType}`,
              message: `${hazard.description} at ${camera.location} (severity: ${hazard.severity}).`,
            },
            thresholds.alertCooldownSeconds,
            nowIso,
          );
          if (alert) emittedAlerts.push(alert);
        }

        // School zone safety density warning
        if (camera.isSchoolZone) {
          let pedThresh = thresholds.schoolZoneMaxPedestriansAlert;
          let vehThresh = thresholds.schoolZoneMaxVehiclesAlert;
          if (camera.schoolZoneId) {
            const zone = db.prepare('SELECT maxPedestriansThreshold, maxVehiclesThreshold FROM SchoolZones WHERE id = ?').get(camera.schoolZoneId) as
              | { maxPedestriansThreshold: number; maxVehiclesThreshold: number }
              | undefined;
            if (zone) {
              pedThresh = zone.maxPedestriansThreshold;
              vehThresh = zone.maxVehiclesThreshold;
            }
          }
          if (pedestrianTracks.length >= pedThresh && vehicleTracks.length >= 1) {
            const alert = createAlertIfNotDuplicate(
              db,
              {
                cameraId: camera.id,
                cameraName: camera.name,
                location: camera.location,
                alertType: 'school_zone_density',
                severity: vehicleTracks.length >= vehThresh ? 'HIGH' : 'MEDIUM',
                dedupeKey: `schoolzone:${camera.id}:density`,
                title: 'School zone congestion advisory',
                message: `${pedestrianTracks.length} pedestrians and ${vehicleTracks.length} vehicles observed concurrently near ${camera.location}.`,
              },
              thresholds.alertCooldownSeconds,
              nowIso,
            );
            if (alert) emittedAlerts.push(alert);
          }
        }
      });

      tx();

      res.json({
        cameraId: camera.id,
        cameraName: camera.name,
        location: camera.location,
        frameIndex,
        analyzedAt: nowIso,
        processingMs: Date.now() - startedAt,
        modelUsed: detectionResult.modelUsed,
        imageQuality: detectionResult.imageQuality,
        sceneSummary: detectionResult.sceneSummary,
        crossingZone,
        speedCalibrated: Boolean(camera.metersPerPixel && camera.metersPerPixel > 0),
        counts: {
          pedestrians: pedestrianTracks.length,
          pedestriansInCrossing: pedestrianTracks.filter((p) => p.inCrossingZone).length,
          twoWheelers: twoWheelerTracks.length,
          vehicles: vehicleTracks.length,
          hazards: detectionResult.hazards.length,
          highRiskInteractions: collisionRisks.filter((r) => r.riskLevel === 'HIGH').length,
          helmetViolations: twoWheelerTracks.filter((t) => t.helmetStatus === 'no_helmet').length,
          wrongSideEvents: vehicleTracks.filter((t) => t.wrongSide).length,
        },
        detections: trackedObjects,
        hazards: detectionResult.hazards,
        collisionRisks,
        alertsEmitted: emittedAlerts,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Vision analysis failed.';
      const statusCode = message.includes('GEMINI_API_KEY') ? 503 : 500;
      res.status(statusCode).json({ error: message });
    }
  });

  // ---- Incidents, Violations & Hazards ----

  router.get('/incidents', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const incidents = queryIncidents(db, {
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      eventType: typeof req.query.eventType === 'string' ? req.query.eventType : undefined,
      severity: typeof req.query.severity === 'string' ? req.query.severity : undefined,
      dateFrom: typeof req.query.dateFrom === 'string' ? req.query.dateFrom : undefined,
      dateTo: typeof req.query.dateTo === 'string' ? req.query.dateTo : undefined,
    });
    res.json({ incidents });
  });

  router.patch(
    '/incidents/collision/:id',
    requireAuth,
    requireRole('admin', 'operator'),
    (req: AuthenticatedRequest, res: Response) => {
      const db = getDb();
      const id = String(req.params.id);
      const status = typeof req.body?.status === 'string' ? req.body.status : '';
      const notes = typeof req.body?.notes === 'string' ? req.body.notes.slice(0, 500) : null;
      if (!['open', 'reviewed', 'dismissed', 'resolved'].includes(status)) {
        res.status(400).json({ error: 'Invalid status value.' });
        return;
      }
      const result = db
        .prepare('UPDATE CollisionRisks SET status = ?, reviewedBy = ?, reviewNotes = ? WHERE id = ?')
        .run(status, req.user?.email ?? 'operator', notes, id);
      if (result.changes === 0) {
        res.status(404).json({ error: 'Collision risk record not found.' });
        return;
      }
      res.json({ ok: true, id, status });
    },
  );

  router.get('/violations', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const type = typeof req.query.type === 'string' ? req.query.type : 'all';
    const rows =
      type !== 'all'
        ? db.prepare('SELECT * FROM TrafficViolations WHERE violationType = ? ORDER BY createdAt DESC LIMIT 200').all(type)
        : db.prepare('SELECT * FROM TrafficViolations ORDER BY createdAt DESC LIMIT 200').all();
    res.json({ violations: rows });
  });

  router.patch(
    '/violations/:id',
    requireAuth,
    requireRole('admin', 'operator'),
    (req: AuthenticatedRequest, res: Response) => {
      const db = getDb();
      const id = String(req.params.id);
      const reviewStatus = typeof req.body?.reviewStatus === 'string' ? req.body.reviewStatus : '';
      const reviewNotes = typeof req.body?.reviewNotes === 'string' ? req.body.reviewNotes.slice(0, 500) : null;
      if (!['pending_review', 'confirmed', 'rejected', 'resolved'].includes(reviewStatus)) {
        res.status(400).json({ error: 'Invalid review status.' });
        return;
      }
      const result = db
        .prepare('UPDATE TrafficViolations SET reviewStatus = ?, reviewedBy = ?, reviewNotes = ? WHERE id = ?')
        .run(reviewStatus, req.user?.email ?? 'operator', reviewNotes, id);
      if (result.changes === 0) {
        res.status(404).json({ error: 'Violation record not found.' });
        return;
      }
      res.json({ ok: true, id, reviewStatus });
    },
  );

  router.get('/hazards', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const rows = db.prepare('SELECT * FROM RoadHazards ORDER BY createdAt DESC LIMIT 200').all();
    res.json({ hazards: rows });
  });

  router.patch(
    '/hazards/:id',
    requireAuth,
    requireRole('admin', 'operator'),
    (req: AuthenticatedRequest, res: Response) => {
      const db = getDb();
      const id = String(req.params.id);
      const status = typeof req.body?.status === 'string' ? req.body.status : '';
      const notes = typeof req.body?.notes === 'string' ? req.body.notes.slice(0, 500) : null;
      if (!['reported', 'verified', 'in_progress', 'resolved'].includes(status)) {
        res.status(400).json({ error: 'Invalid hazard status.' });
        return;
      }
      const result = db
        .prepare('UPDATE RoadHazards SET status = ?, updatedBy = ?, notes = ?, updatedAt = ? WHERE id = ?')
        .run(status, req.user?.email ?? 'operator', notes, new Date().toISOString(), id);
      if (result.changes === 0) {
        res.status(404).json({ error: 'Road hazard record not found.' });
        return;
      }
      res.json({ ok: true, id, status });
    },
  );

  router.get('/export/csv', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const incidents = queryIncidents(db, {
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      eventType: typeof req.query.eventType === 'string' ? req.query.eventType : undefined,
      severity: typeof req.query.severity === 'string' ? req.query.severity : undefined,
      dateFrom: typeof req.query.dateFrom === 'string' ? req.query.dateFrom : undefined,
      dateTo: typeof req.query.dateTo === 'string' ? req.query.dateTo : undefined,
    });

    const header = [
      'ID',
      'Event Type',
      'Sub-Type',
      'Severity',
      'Status',
      'Camera',
      'Location',
      'Track Ref',
      'Confidence',
      'Summary',
      'Reviewed By',
      'Notes',
      'Timestamp',
    ]
      .map(sanitizeCsvCell)
      .join(',');

    const lines = incidents.map((inc) =>
      [
        inc.id,
        inc.eventType,
        inc.subType,
        inc.severity,
        inc.status,
        inc.cameraName,
        inc.location,
        inc.trackRef ?? '',
        inc.confidence !== null ? `${Math.round(inc.confidence * 100)}%` : '',
        inc.summary,
        inc.reviewedBy ?? '',
        inc.notes ?? '',
        inc.createdAt,
      ]
        .map(sanitizeCsvCell)
        .join(','),
    );

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="roadshield-incidents-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send([header, ...lines].join('\r\n'));
  });

  // ---- Alerts ----

  router.get('/alerts', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const alerts = db.prepare('SELECT * FROM Alerts ORDER BY createdAt DESC LIMIT 150').all();
    res.json({ alerts });
  });

  router.patch('/alerts/:id/ack', requireAuth, requireRole('admin', 'operator'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const result = db
      .prepare('UPDATE Alerts SET acknowledged = 1, acknowledgedBy = ? WHERE id = ?')
      .run(req.user?.email ?? 'operator', String(req.params.id));
    if (result.changes === 0) {
      res.status(404).json({ error: 'Alert not found.' });
      return;
    }
    res.json({ ok: true });
  });

  router.post('/alerts/ack-all', requireAuth, requireRole('admin', 'operator'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const result = db
      .prepare('UPDATE Alerts SET acknowledged = 1, acknowledgedBy = ? WHERE acknowledged = 0')
      .run(req.user?.email ?? 'operator');
    res.json({ ok: true, updated: result.changes });
  });

  // ---- Cameras ----

  router.get('/cameras', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    res.json({ cameras: listCameras(db) });
  });

  router.post('/cameras', requireAuth, requireRole('admin', 'operator'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 100) : '';
    const location = typeof req.body?.location === 'string' ? req.body.location.trim().slice(0, 140) : '';
    const sourceType = typeof req.body?.sourceType === 'string' ? req.body.sourceType : 'upload';
    const streamUrl = typeof req.body?.streamUrl === 'string' && req.body.streamUrl.trim() ? req.body.streamUrl.trim() : null;
    const isSchoolZone = req.body?.isSchoolZone ? 1 : 0;
    const metersPerPixel =
      req.body?.metersPerPixel !== null && req.body?.metersPerPixel !== '' && Number.isFinite(Number(req.body?.metersPerPixel)) && Number(req.body.metersPerPixel) > 0
        ? Number(req.body.metersPerPixel)
        : null;

    if (!name || !location) {
      res.status(400).json({ error: 'Camera name and location are required.' });
      return;
    }
    if (!['webcam', 'rtsp', 'upload', 'sample'].includes(sourceType)) {
      res.status(400).json({ error: 'Invalid source type.' });
      return;
    }
    if (streamUrl && (sourceType === 'rtsp' || streamUrl.startsWith('http'))) {
      if (streamUrl.startsWith('http')) {
        const check = validateExternalSnapshotUrl(streamUrl);
        if (!check.valid) {
          res.status(400).json({ error: check.reason ?? 'Invalid stream URL.' });
          return;
        }
      }
    }

    const id = newId('cam');
    const createdAt = new Date().toISOString();
    db.prepare(`
      INSERT INTO Cameras (id, name, location, sourceType, streamUrl, isActive, isSchoolZone, metersPerPixel, createdAt)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
    `).run(id, name, location, sourceType, streamUrl, isSchoolZone, metersPerPixel, createdAt);

    res.status(201).json({ camera: getCameraById(db, id) });
  });

  router.patch('/cameras/:id', requireAuth, requireRole('admin', 'operator'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    const existing = getCameraById(db, id);
    if (!existing) {
      res.status(404).json({ error: 'Camera not found.' });
      return;
    }

    const isActive = typeof req.body?.isActive === 'boolean' ? (req.body.isActive ? 1 : 0) : existing.isActive;
    const isSchoolZone = typeof req.body?.isSchoolZone === 'boolean' ? (req.body.isSchoolZone ? 1 : 0) : existing.isSchoolZone;
    const metersPerPixel =
      req.body?.metersPerPixel === null || req.body?.metersPerPixel === ''
        ? null
        : Number.isFinite(Number(req.body?.metersPerPixel)) && Number(req.body.metersPerPixel) > 0
          ? Number(req.body.metersPerPixel)
          : existing.metersPerPixel;
    const crossingZoneJson =
      req.body?.crossingZone === null
        ? null
        : req.body?.crossingZone && typeof req.body.crossingZone === 'object'
          ? JSON.stringify(req.body.crossingZone)
          : existing.crossingZoneJson;

    db.prepare(`
      UPDATE Cameras SET isActive = ?, isSchoolZone = ?, metersPerPixel = ?, crossingZoneJson = ?
      WHERE id = ?
    `).run(isActive, isSchoolZone, metersPerPixel, crossingZoneJson, id);

    res.json({ camera: getCameraById(db, id) });
  });

  // ---- School Zones ----

  router.get('/school-zones', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const zones = listSchoolZones(db);
    const enriched = zones.map((zone) => {
      const cameras = db.prepare('SELECT id, name, location, isActive FROM Cameras WHERE schoolZoneId = ? OR (isSchoolZone = 1 AND ? = 1)').all(zone.id, zones.length === 1 ? 1 : 0) as Array<{ id: string }>;
      const camIds = cameras.map((c) => c.id);
      if (camIds.length === 0) {
        return {
          ...zone,
          cameras: [],
          stats: {
            pedestrians: 0,
            pedestriansInCrossing: 0,
            unsafeInteractions: 0,
            vehicles: 0,
            highRiskEvents: 0,
            alerts: 0,
          },
          recentAlerts: [],
        };
      }
      const placeholders = camIds.map(() => '?').join(',');
      const pedestrians = (db.prepare(`SELECT COUNT(*) as c FROM PedestrianEvents WHERE cameraId IN (${placeholders})`).get(...camIds) as { c: number }).c;
      const pedestriansInCrossing = (db.prepare(`SELECT COUNT(*) as c FROM PedestrianEvents WHERE cameraId IN (${placeholders}) AND inCrossingZone = 1`).get(...camIds) as { c: number }).c;
      const unsafeInteractions = (db.prepare(`SELECT COUNT(*) as c FROM PedestrianEvents WHERE cameraId IN (${placeholders}) AND unsafeInteraction = 1`).get(...camIds) as { c: number }).c;
      const vehicles = (db.prepare(`SELECT COUNT(*) as c FROM VehicleEvents WHERE cameraId IN (${placeholders})`).get(...camIds) as { c: number }).c;
      const highRiskEvents = (db.prepare(`SELECT COUNT(*) as c FROM CollisionRisks WHERE cameraId IN (${placeholders}) AND riskLevel = 'HIGH'`).get(...camIds) as { c: number }).c;
      const alerts = (db.prepare(`SELECT COUNT(*) as c FROM Alerts WHERE cameraId IN (${placeholders})`).get(...camIds) as { c: number }).c;
      const recentAlerts = db.prepare(`SELECT * FROM Alerts WHERE cameraId IN (${placeholders}) ORDER BY createdAt DESC LIMIT 12`).all(...camIds);

      return {
        ...zone,
        cameras,
        stats: {
          pedestrians,
          pedestriansInCrossing,
          unsafeInteractions,
          vehicles,
          highRiskEvents,
          alerts,
        },
        recentAlerts,
      };
    });

    res.json({ schoolZones: enriched });
  });

  router.patch('/school-zones/:id', requireAuth, requireRole('admin', 'operator'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const id = String(req.params.id);
    const speedLimitKmh = Math.max(10, Math.min(60, Math.floor(Number(req.body?.speedLimitKmh ?? 20))));
    const maxPedestriansThreshold = Math.max(1, Math.min(100, Math.floor(Number(req.body?.maxPedestriansThreshold ?? 8))));
    const maxVehiclesThreshold = Math.max(1, Math.min(100, Math.floor(Number(req.body?.maxVehiclesThreshold ?? 5))));
    const activeHours = typeof req.body?.activeHours === 'string' ? req.body.activeHours.slice(0, 80) : '07:15-09:15, 14:15-16:30';

    const result = db
      .prepare(`
        UPDATE SchoolZones
        SET speedLimitKmh = ?, maxPedestriansThreshold = ?, maxVehiclesThreshold = ?, activeHours = ?
        WHERE id = ?
      `)
      .run(speedLimitKmh, maxPedestriansThreshold, maxVehiclesThreshold, activeHours, id);
    if (result.changes === 0) {
      res.status(404).json({ error: 'School zone not found.' });
      return;
    }
    res.json({ ok: true });
  });

  // ---- Settings, Data Retention & Users ----

  router.get('/settings', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    res.json({
      retentionDays: getRetentionDays(db),
      riskThresholds: getRiskThresholds(db),
    });
  });

  router.patch('/settings', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    let retentionDays = getRetentionDays(db);
    if (req.body?.retentionDays !== undefined) {
      retentionDays = setRetentionDays(db, Number(req.body.retentionDays));
    }
    let riskThresholds = getRiskThresholds(db);
    if (req.body?.riskThresholds && typeof req.body.riskThresholds === 'object') {
      const incoming = req.body.riskThresholds as Record<string, unknown>;
      const safeUpdates: Record<string, number> = {};
      for (const key of [
        'highRiskTtcSeconds',
        'mediumRiskTtcSeconds',
        'highRiskDistanceNorm',
        'mediumRiskDistanceNorm',
        'alertCooldownSeconds',
        'schoolZoneMaxPedestriansAlert',
        'schoolZoneMaxVehiclesAlert',
      ]) {
        const val = Number(incoming[key]);
        if (Number.isFinite(val) && val > 0) {
          safeUpdates[key] = val;
        }
      }
      riskThresholds = setRiskThresholds(db, safeUpdates);
    }
    res.json({ retentionDays, riskThresholds });
  });

  router.post('/retention/purge', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const overrideDays = req.body?.days !== undefined ? Number(req.body.days) : getRetentionDays(db);
    const days = Number.isFinite(overrideDays) && overrideDays >= 1 ? Math.floor(overrideDays) : getRetentionDays(db);
    const deleted = purgeExpiredRecords(db, days);
    res.json({ ok: true, retentionDays: days, deleted });
  });

  router.get('/users', requireAuth, requireRole('admin'), (_req: AuthenticatedRequest, res: Response) => {
    res.json({ users: listUsersPublic(getDb()) });
  });

  router.post('/users', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const role: UserRole =
      req.body?.role === 'admin' || req.body?.role === 'operator' || req.body?.role === 'viewer'
        ? req.body.role
        : 'viewer';

    if (!email || !email.includes('@') || name.length < 2 || password.length < 8) {
      res.status(400).json({ error: 'Valid email, name, and 8+ character password are required.' });
      return;
    }
    if (findUserByEmail(db, email)) {
      res.status(409).json({ error: 'A user with this email already exists.' });
      return;
    }

    const user = createUser(db, {
      email,
      name,
      role,
      passwordHash: hashPassword(password),
    });

    res.status(201).json({
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        createdAt: user.createdAt,
      },
    });
  });

  router.patch('/users/:id/role', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const targetId = String(req.params.id);
    const role: UserRole = req.body?.role;
    if (!['admin', 'operator', 'viewer'].includes(role)) {
      res.status(400).json({ error: 'Invalid role.' });
      return;
    }
    const target = findUserById(db, targetId);
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    if (target.role === 'admin' && role !== 'admin' && countAdmins(db) <= 1) {
      res.status(400).json({ error: 'Cannot demote the last administrator.' });
      return;
    }
    db.prepare('UPDATE Users SET role = ? WHERE id = ?').run(role, targetId);
    res.json({ ok: true, id: targetId, role });
  });

  return router;
}
