/**
 * Server-side helpers for reading client memory files.
 *
 * Memory files live at: <WORKSPACE>/memory/clients/<client_id>/<file>.md
 *
 * These are server-only (use Node.js fs/promises). They must only be
 * imported from server components or route handlers.
 *
 * "use server" hint at the top ensures this file is never bundled into
 * client components.
 */

import "server-only";
import { readFile, readdir, stat } from "fs/promises";
import path from "path";

const DEFAULT_WORKSPACE = "/root/.openclaw/workspace";

function workspaceRoot(): string {
  return process.env.WORKSPACE || DEFAULT_WORKSPACE;
}

function clientDir(clientId: string): string {
  return path.join(workspaceRoot(), "memory", "clients", clientId);
}

export interface MemoryFileMeta {
  filename: string;
  size: number;
  updated_at: string;
}

/**
 * Read a single memory file for a client.
 * Returns null if the file does not exist or is unreadable.
 */
export async function readClientMemory(
  clientId: string,
  filename: string,
): Promise<string | null> {
  try {
    const filepath = path.join(clientDir(clientId), filename);
    return await readFile(filepath, "utf-8");
  } catch {
    return null;
  }
}

/**
 * List filenames in the client's memory directory.
 */
export async function listClientMemoryFiles(
  clientId: string,
): Promise<string[]> {
  try {
    const dir = clientDir(clientId);
    return await readdir(dir);
  } catch {
    return [];
  }
}

/**
 * List memory files with size + mtime metadata.
 */
export async function listClientMemoryFilesWithMeta(
  clientId: string,
): Promise<MemoryFileMeta[]> {
  try {
    const dir = clientDir(clientId);
    const entries = await readdir(dir, { withFileTypes: true });
    const files = entries.filter((e) => e.isFile());
    const meta: MemoryFileMeta[] = [];
    for (const f of files) {
      const filepath = path.join(dir, f.name);
      try {
        const s = await stat(filepath);
        meta.push({
          filename: f.name,
          size: s.size,
          updated_at: s.mtime.toISOString(),
        });
      } catch {
        meta.push({ filename: f.name, size: 0, updated_at: "" });
      }
    }
    meta.sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));
    return meta;
  } catch {
    return [];
  }
}

// Re-export pure extractors and types so callers can import everything from
// "@/lib/api/memory" without mixing server-only code into client bundles.
export {
  extractBusinessType,
  extractCompetitors,
  extractGoalsKPIs,
  extractPrimaryKeywords,
  formatBytes,
  type GoalsKPIs,
} from "./memory-extractors";
export type { MemoryFileMeta as MemoryFileMetaServer };