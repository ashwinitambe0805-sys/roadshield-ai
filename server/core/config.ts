import path from 'path';
import fs from 'fs';

export const APP_ROOT = process.cwd();
export const DATA_DIR = path.resolve(APP_ROOT, 'data');
export const UPLOADS_DIR = path.resolve(APP_ROOT, 'uploads');
export const PUBLIC_ASSETS_DIR = path.resolve(APP_ROOT, 'src', 'assets', 'images');

export const DATABASE_PATH = process.env.DATABASE_PATH
  ? path.resolve(APP_ROOT, process.env.DATABASE_PATH)
  : path.resolve(DATA_DIR, 'roadshield.db');

export const DEFAULT_RETENTION_DAYS = (() => {
  const parsed = Number.parseInt(process.env.DEFAULT_RETENTION_DAYS ?? '30', 10);
  return Number.isFinite(parsed) && parsed >= 1 && parsed <= 3650 ? parsed : 30;
})();

export const SESSION_TTL_HOURS = 12;

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

export const ALLOWED_VIDEO_MIME_TYPES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-msvideo',
]);

export const ALLOWED_UPLOAD_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.mp4',
  '.webm',
  '.mov',
  '.avi',
]);

export const MAX_IMAGE_SIZE_BYTES = 12 * 1024 * 1024;
export const MAX_VIDEO_SIZE_BYTES = 100 * 1024 * 1024;

export interface RiskThresholds {
  highRiskTtcSeconds: number;
  mediumRiskTtcSeconds: number;
  highRiskDistanceNorm: number;
  mediumRiskDistanceNorm: number;
  alertCooldownSeconds: number;
  schoolZoneMaxPedestriansAlert: number;
  schoolZoneMaxVehiclesAlert: number;
}

export const DEFAULT_RISK_THRESHOLDS: RiskThresholds = {
  highRiskTtcSeconds: 2.5,
  mediumRiskTtcSeconds: 5.0,
  highRiskDistanceNorm: 140,
  mediumRiskDistanceNorm: 260,
  alertCooldownSeconds: 45,
  schoolZoneMaxPedestriansAlert: 8,
  schoolZoneMaxVehiclesAlert: 6,
};

export function ensureRuntimeDirectories(): void {
  fs.mkdirSync(path.dirname(DATABASE_PATH), { recursive: true });
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}
