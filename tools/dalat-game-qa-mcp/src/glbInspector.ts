import fs from 'node:fs';
import path from 'node:path';

export interface GlbBinaryMetadata {
  relativePath: string;
  sizeBytes: number;
  sizeKB: number;
  meshCount: number;
  vertexCount: number;
  triangleCount: number;
  textureCount: number;
  meshoptCompressed: boolean;
  dracoCompressed: boolean;
  budgetStatus: 'ok' | 'warning' | 'over_budget';
}

const GLB_MAGIC = 0x46546c67; // "glTF"
const GLB_JSON_CHUNK_TYPE = 0x4e4f534a; // "JSON"

// Budget thresholds: Hero landmark scenes <= 1.6 MB, Character rigs & props <= 700 KB
const HERO_LANDMARK_MAX_BYTES = 1600 * 1024;
const STANDARD_ASSET_MAX_BYTES = 700 * 1024;

function listGlbFilesRecursive(dir: string, rootDir = dir): string[] {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const results: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listGlbFilesRecursive(full, rootDir));
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.glb')) {
      results.push(full);
    }
  }
  return results.sort();
}

export function inspectSingleGlbFile(fullPath: string, rootDir: string): GlbBinaryMetadata {
  const stat = fs.statSync(fullPath);
  const sizeBytes = stat.size;
  const sizeKB = Math.round((sizeBytes / 1024) * 100) / 100;
  const relativePath = path.relative(rootDir, fullPath).replace(/\\/g, '/');

  const buf = fs.readFileSync(fullPath);
  if (buf.byteLength < 20) {
    throw new Error(`Invalid .glb file '${relativePath}': smaller than 20-byte header.`);
  }

  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const magic = view.getUint32(0, true);
  if (magic !== GLB_MAGIC) {
    throw new Error(`Invalid .glb magic header in '${relativePath}'.`);
  }

  const chunkLength = view.getUint32(12, true);
  const chunkType = view.getUint32(16, true);
  if (chunkType !== GLB_JSON_CHUNK_TYPE || 20 + chunkLength > buf.byteLength) {
    throw new Error(`Missing or truncated JSON chunk in '${relativePath}'.`);
  }

  const jsonBytes = buf.subarray(20, 20 + chunkLength);
  const jsonText = new TextDecoder('utf-8').decode(jsonBytes);
  const gltf = JSON.parse(jsonText) as {
    meshes?: Array<{
      primitives?: Array<{
        attributes?: Record<string, number>;
        indices?: number;
        mode?: number;
      }>;
    }>;
    accessors?: Array<{ count?: number }>;
    textures?: unknown[];
    extensionsUsed?: string[];
  };

  const accessors = Array.isArray(gltf.accessors) ? gltf.accessors : [];
  const meshes = Array.isArray(gltf.meshes) ? gltf.meshes : [];
  const textures = Array.isArray(gltf.textures) ? gltf.textures : [];
  const extensionsUsed = Array.isArray(gltf.extensionsUsed) ? gltf.extensionsUsed : [];

  let vertexCount = 0;
  let triangleCount = 0;

  for (const mesh of meshes) {
    const prims = Array.isArray(mesh.primitives) ? mesh.primitives : [];
    for (const prim of prims) {
      const mode = prim.mode ?? 4; // 4 = TRIANGLES
      const posAccessorIdx = prim.attributes?.POSITION;
      const primVerts =
        typeof posAccessorIdx === 'number' && accessors[posAccessorIdx]?.count
          ? Number(accessors[posAccessorIdx].count)
          : 0;
      vertexCount += primVerts;

      if (mode === 4) {
        if (typeof prim.indices === 'number' && accessors[prim.indices]?.count) {
          triangleCount += Math.floor(Number(accessors[prim.indices].count) / 3);
        } else {
          triangleCount += Math.floor(primVerts / 3);
        }
      }
    }
  }

  const meshoptCompressed = extensionsUsed.includes('EXT_meshopt_compression');
  const dracoCompressed = extensionsUsed.includes('KHR_draco_mesh_compression');

  const isHeroLandmark = /cafe_mo_suong|cau_go_bridge|ph_botanicals/i.test(relativePath);
  const limitBytes = isHeroLandmark ? HERO_LANDMARK_MAX_BYTES : STANDARD_ASSET_MAX_BYTES;
  let budgetStatus: 'ok' | 'warning' | 'over_budget' = 'ok';
  if (sizeBytes > limitBytes) {
    budgetStatus = 'over_budget';
  } else if (sizeBytes > limitBytes * 0.85) {
    budgetStatus = 'warning';
  }

  return {
    relativePath,
    sizeBytes,
    sizeKB,
    meshCount: meshes.length,
    vertexCount,
    triangleCount,
    textureCount: textures.length,
    meshoptCompressed,
    dracoCompressed,
    budgetStatus,
  };
}

export function scanModelsDirectory(modelsDir: string): GlbBinaryMetadata[] {
  const files = listGlbFilesRecursive(modelsDir);
  return files.map((f) => inspectSingleGlbFile(f, modelsDir));
}
