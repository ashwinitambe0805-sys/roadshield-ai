import crypto from 'crypto';
import path from 'path';
import type { Request, Response, NextFunction } from 'express';
import {
  ALLOWED_IMAGE_MIME_TYPES,
  ALLOWED_UPLOAD_EXTENSIONS,
  ALLOWED_VIDEO_MIME_TYPES,
  UPLOADS_DIR,
} from './config.ts';

export type UserRole = 'admin' | 'operator' | 'viewer';

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  createdAt: string;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
  tokenHash?: string;
}

const SCRYPT_KEY_LENGTH = 64;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEY_LENGTH).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash || !storedHash.includes(':')) {
    return false;
  }
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) {
    return false;
  }
  const expected = Buffer.from(keyHex, 'hex');
  const actual = crypto.scryptSync(password, salt, expected.length);
  if (expected.length !== actual.length) {
    return false;
  }
  return crypto.timingSafeEqual(expected, actual);
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function safeCompareStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function resolveConfinedPath(baseDir: string, unsafeRelativePath: string): string | null {
  const normalizedBase = path.resolve(baseDir);
  const resolved = path.resolve(normalizedBase, unsafeRelativePath);
  if (resolved === normalizedBase || resolved.startsWith(normalizedBase + path.sep)) {
    return resolved;
  }
  return null;
}

export function isValidUploadFile(originalName: string, mimeType: string): { valid: boolean; kind: 'image' | 'video' | null; reason?: string } {
  const ext = path.extname(originalName).toLowerCase();
  if (!ALLOWED_UPLOAD_EXTENSIONS.has(ext)) {
    return { valid: false, kind: null, reason: `Unsupported file extension "${ext || 'none'}". Allowed: JPG, PNG, WebP, MP4, WebM, MOV, AVI.` };
  }
  if (ALLOWED_IMAGE_MIME_TYPES.has(mimeType)) {
    return { valid: true, kind: 'image' };
  }
  if (ALLOWED_VIDEO_MIME_TYPES.has(mimeType)) {
    return { valid: true, kind: 'video' };
  }
  return { valid: false, kind: null, reason: `Unsupported MIME type "${mimeType}".` };
}

export function buildSafeUploadFilename(originalName: string): { filename: string; fullPath: string } {
  const rawExt = path.extname(originalName).toLowerCase();
  const ext = ALLOWED_UPLOAD_EXTENSIONS.has(rawExt) ? rawExt : '.bin';
  const filename = `${crypto.randomUUID()}${ext}`;
  const fullPath = resolveConfinedPath(UPLOADS_DIR, filename);
  if (!fullPath) {
    throw new Error('Failed to confine upload path.');
  }
  return { filename, fullPath };
}

export function sanitizeCsvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  const escaped = text.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function validateExternalSnapshotUrl(rawUrl: string): { valid: boolean; reason?: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { valid: false, reason: 'Invalid URL format.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { valid: false, reason: 'Only http and https URLs are permitted.' };
  }
  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '::1' ||
    hostname === '0.0.0.0' ||
    hostname.startsWith('10.') ||
    hostname.startsWith('192.168.') ||
    hostname.startsWith('169.254.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(hostname) ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    return { valid: false, reason: 'Private, loopback, and link-local addresses are blocked.' };
  }
  return { valid: true };
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') {
    return null;
  }
  const parts = header.split(' ');
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer' || !parts[1]) {
    return null;
  }
  return parts[1].trim();
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({ error: 'You do not have permission to perform this action.' });
      return;
    }
    next();
  };
}
