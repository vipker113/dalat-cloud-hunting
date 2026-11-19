import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { PermissionTier } from './schemas';

export const MAX_SNAPSHOT_PNG_BYTES = 8 * 1024 * 1024; // 8 MB max screenshot size
export const MIN_SNAPSHOT_PNG_BYTES = 64; // Minimum valid PNG size
export const MAX_SIDECAR_JSON_BYTES = 256 * 1024; // 256 KB max sidecar JSON size

const PNG_MAGIC_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const SAFE_LABEL_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const RESERVED_WINDOWS_NAMES = new Set([
  'con',
  'prn',
  'aux',
  'nul',
  'com1',
  'com2',
  'com3',
  'com4',
  'com5',
  'com6',
  'com7',
  'com8',
  'com9',
  'lpt1',
  'lpt2',
  'lpt3',
  'lpt4',
  'lpt5',
  'lpt6',
  'lpt7',
  'lpt8',
  'lpt9',
]);

export interface SnapshotStorageValidationResult {
  ok: boolean;
  error?: {
    code: 'INVALID_INPUT' | 'PERMISSION_DENIED';
    message: string;
  };
  resolvedDir?: string;
  finalLabel?: string;
  pngPath?: string;
  jsonPath?: string;
}

export function validateSafeSnapshotLabel(rawLabel: unknown): {
  ok: boolean;
  label?: string;
  reason?: string;
} {
  if (typeof rawLabel !== 'string') {
    return { ok: false, reason: 'Snapshot label must be a string.' };
  }
  if (rawLabel.includes('\0') || rawLabel.includes('/') || rawLabel.includes('\\') || rawLabel.includes('..')) {
    return {
      ok: false,
      reason: 'Path traversal or directory separator characters are prohibited in snapshot label.',
    };
  }
  if (!SAFE_LABEL_REGEX.test(rawLabel)) {
    return {
      ok: false,
      reason:
        'Snapshot label must be 1-64 characters, start with an alphanumeric character, and contain only [a-zA-Z0-9_-].',
    };
  }
  if (RESERVED_WINDOWS_NAMES.has(rawLabel.toLowerCase())) {
    return { ok: false, reason: `Snapshot label '${rawLabel}' is a reserved system device name.` };
  }
  return { ok: true, label: rawLabel };
}

/**
 * Resolves and validates the fixed snapshot artifact directory and target file paths.
 * Refuses symlinks, path traversal, and overwriting existing files unless collision-resolved.
 */
export function prepareSafeSnapshotPaths(
  configuredDir: string,
  rawLabel: unknown,
  options: { allowCollisionSuffix?: boolean } = { allowCollisionSuffix: true }
): SnapshotStorageValidationResult {
  const labelCheck = validateSafeSnapshotLabel(rawLabel);
  if (!labelCheck.ok || !labelCheck.label) {
    return {
      ok: false,
      error: {
        code: 'INVALID_INPUT',
        message: labelCheck.reason || 'Invalid snapshot label.',
      },
    };
  }

  const resolvedDir = path.resolve(configuredDir);
  if (
    resolvedDir === '/' ||
    resolvedDir.startsWith('/etc') ||
    resolvedDir.startsWith('/var') ||
    resolvedDir.startsWith('/usr') ||
    resolvedDir.startsWith('/bin') ||
    resolvedDir.startsWith('/sbin')
  ) {
    return {
      ok: false,
      error: {
        code: 'PERMISSION_DENIED',
        message: `Refusing to use protected system path '${resolvedDir}' as snapshot directory.`,
      },
    };
  }

  fs.mkdirSync(resolvedDir, { recursive: true });
  const dirStat = fs.lstatSync(resolvedDir);
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    return {
      ok: false,
      error: {
        code: 'PERMISSION_DENIED',
        message: `Configured snapshot directory '${resolvedDir}' must be a real directory, not a symlink.`,
      },
    };
  }

  const baseLabel = labelCheck.label;
  let finalLabel = baseLabel;
  let pngPath = path.resolve(resolvedDir, `${finalLabel}.png`);
  let jsonPath = path.resolve(resolvedDir, `${finalLabel}.json`);

  // Verify containment inside resolvedDir
  const relPng = path.relative(resolvedDir, pngPath);
  const relJson = path.relative(resolvedDir, jsonPath);
  if (
    relPng.startsWith('..') ||
    path.isAbsolute(relPng) ||
    relJson.startsWith('..') ||
    path.isAbsolute(relJson)
  ) {
    return {
      ok: false,
      error: {
        code: 'PERMISSION_DENIED',
        message: 'Path traversal detected when resolving snapshot output paths.',
      },
    };
  }

  // Check if target path is a symlink (including dangling symlinks!) or already exists
  let existingCollision = false;
  for (const candidate of [pngPath, jsonPath]) {
    const st = fs.lstatSync(candidate, { throwIfNoEntry: false });
    if (st) {
      if (st.isSymbolicLink()) {
        return {
          ok: false,
          error: {
            code: 'PERMISSION_DENIED',
            message: `Refusing to write snapshot to symbolic link '${path.basename(candidate)}'.`,
          },
        };
      }
      existingCollision = true;
    }
  }

  if (existingCollision) {
    if (!options.allowCollisionSuffix) {
      return {
        ok: false,
        error: {
          code: 'PERMISSION_DENIED',
          message: `Snapshot '${baseLabel}' already exists and overwrite is disabled.`,
        },
      };
    }
    const uniqueSuffix = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    finalLabel = `${baseLabel.slice(0, 44)}_${uniqueSuffix}`;
    pngPath = path.resolve(resolvedDir, `${finalLabel}.png`);
    jsonPath = path.resolve(resolvedDir, `${finalLabel}.json`);
  }

  return {
    ok: true,
    resolvedDir,
    finalLabel,
    pngPath,
    jsonPath,
  };
}

export function validateAndWriteSnapshotFiles(params: {
  pngBuffer: Uint8Array;
  sidecarObject: Record<string, unknown>;
  pngPath: string;
  jsonPath: string;
  environment: 'local' | 'staging' | 'production';
  permissionTier: PermissionTier;
  targetWebUrl: string;
  maxPngBytes?: number;
  maxJsonBytes?: number;
}): {
  ok: boolean;
  error?: { code: 'INVALID_INPUT' | 'PERMISSION_DENIED'; message: string };
  metadata?: {
    environment: 'local' | 'staging' | 'production';
    capturedAtIso: string;
    permissionTier: PermissionTier;
    targetWebUrl: string;
    imageSizeBytes: number;
    sha256: string;
  };
} {
  const maxPng = params.maxPngBytes ?? MAX_SNAPSHOT_PNG_BYTES;
  const maxJson = params.maxJsonBytes ?? MAX_SIDECAR_JSON_BYTES;
  const buf = params.pngBuffer;

  if (!buf || buf.byteLength < MIN_SNAPSHOT_PNG_BYTES) {
    return {
      ok: false,
      error: {
        code: 'INVALID_INPUT',
        message: `Invalid screenshot buffer: size (${buf?.byteLength ?? 0} bytes) is below minimum valid PNG size.`,
      },
    };
  }

  if (buf.byteLength > maxPng) {
    return {
      ok: false,
      error: {
        code: 'PERMISSION_DENIED',
        message: `Screenshot buffer size (${buf.byteLength} bytes) exceeds maximum allowed limit (${maxPng} bytes).`,
      },
    };
  }

  for (let i = 0; i < PNG_MAGIC_BYTES.length; i++) {
    if (buf[i] !== PNG_MAGIC_BYTES[i]) {
      return {
        ok: false,
        error: {
          code: 'INVALID_INPUT',
          message: 'Invalid screenshot buffer: missing PNG magic header.',
        },
      };
    }
  }

  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  const capturedAtIso = new Date().toISOString();
  const metadata = {
    environment: params.environment,
    capturedAtIso,
    permissionTier: params.permissionTier,
    targetWebUrl: params.targetWebUrl,
    imageSizeBytes: buf.byteLength,
    sha256,
  };

  const fullSidecar = {
    metadata,
    ...params.sidecarObject,
  };
  const jsonText = JSON.stringify(fullSidecar, null, 2);
  const jsonByteLen = Buffer.byteLength(jsonText, 'utf8');

  if (jsonByteLen > maxJson) {
    return {
      ok: false,
      error: {
        code: 'PERMISSION_DENIED',
        message: `Snapshot sidecar JSON (${jsonByteLen} bytes) exceeds maximum allowed limit (${maxJson} bytes).`,
      },
    };
  }

  // Write with exclusive creation flag 'wx' so existing files or race-condition symlinks can never be overwritten
  fs.writeFileSync(params.pngPath, buf, { flag: 'wx', mode: 0o600 });
  fs.writeFileSync(params.jsonPath, jsonText, { encoding: 'utf8', flag: 'wx', mode: 0o600 });

  return {
    ok: true,
    metadata,
  };
}
