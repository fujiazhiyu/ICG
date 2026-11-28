import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DATA_DIR } from './config';
import type { Generation, Project, ProjectSummary } from '../../shared/types';

const db = new DatabaseSync(path.join(DATA_DIR, 'studio.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    data TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS generations (
    id TEXT PRIMARY KEY,
    project_id TEXT,
    segment_id TEXT,
    status TEXT NOT NULL,
    data TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_gen_project ON generations(project_id);
  CREATE INDEX IF NOT EXISTS idx_gen_status ON generations(status);
  CREATE TABLE IF NOT EXISTS uploads (
    id TEXT PRIMARY KEY,
    sha256 TEXT NOT NULL,
    name TEXT NOT NULL,
    mime TEXT NOT NULL,
    size INTEGER NOT NULL,
    rel_path TEXT NOT NULL,
    kind TEXT NOT NULL,
    duration REAL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sand_assets (
    sha256 TEXT PRIMARY KEY,
    asset_id TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
`);

// ---------- projects ----------
export function listProjects(): ProjectSummary[] {
  const rows = db.prepare('SELECT data FROM projects ORDER BY updated_at DESC').all() as { data: string }[];
  return rows.map((r) => {
    const p = JSON.parse(r.data) as Project;
    return { id: p.id, title: p.title, logline: p.plan?.logline ?? '', updatedAt: p.updatedAt, nodeCount: p.nodes.length, cover: p.cover ?? null };
  });
}

export function getProject(id: string): Project | null {
  const row = db.prepare('SELECT data FROM projects WHERE id = ?').get(id) as { data: string } | undefined;
  return row ? (JSON.parse(row.data) as Project) : null;
}

export function saveProject(p: Project): Project {
  db.prepare(
    'INSERT INTO projects (id, title, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET title = excluded.title, data = excluded.data, updated_at = excluded.updated_at',
  ).run(p.id, p.title, JSON.stringify(p), p.updatedAt);
  return p;
}

export function deleteProject(id: string) {
  db.prepare('DELETE FROM projects WHERE id = ?').run(id);
}

// ---------- generations ----------
export function saveGeneration(g: Generation): Generation {
  db.prepare(
    'INSERT INTO generations (id, project_id, segment_id, status, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET status = excluded.status, data = excluded.data, updated_at = excluded.updated_at',
  ).run(g.id, g.projectId, g.segmentId, g.status, JSON.stringify(g), g.createdAt, g.updatedAt);
  return g;
}

export function getGeneration(id: string): Generation | null {
  const row = db.prepare('SELECT data FROM generations WHERE id = ?').get(id) as { data: string } | undefined;
  return row ? (JSON.parse(row.data) as Generation) : null;
}

export function listGenerations(filter: { projectId?: string; studio?: boolean; limit?: number }): Generation[] {
  const limit = filter.limit ?? 500;
  let rows: { data: string }[];
  if (filter.projectId) rows = db.prepare('SELECT data FROM generations WHERE project_id = ? ORDER BY created_at DESC LIMIT ?').all(filter.projectId, limit) as { data: string }[];
  else if (filter.studio) rows = db.prepare('SELECT data FROM generations WHERE project_id IS NULL ORDER BY created_at DESC LIMIT ?').all(limit) as { data: string }[];
  else rows = db.prepare('SELECT data FROM generations ORDER BY created_at DESC LIMIT ?').all(limit) as { data: string }[];
  return rows.map((r) => JSON.parse(r.data));
}

export function activeGenerations(): Generation[] {
  const rows = db.prepare("SELECT data FROM generations WHERE status IN ('queued','running')").all() as { data: string }[];
  return rows.map((r) => JSON.parse(r.data));
}

export function deleteGeneration(id: string) {
  db.prepare('DELETE FROM generations WHERE id = ?').run(id);
}

// ---------- uploads ----------
export interface UploadRow {
  id: string;
  sha256: string;
  name: string;
  mime: string;
  size: number;
  rel_path: string;
  kind: string;
  duration: number | null;
  created_at: number;
}

export function insertUpload(u: UploadRow) {
  db.prepare('INSERT INTO uploads (id, sha256, name, mime, size, rel_path, kind, duration, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    u.id, u.sha256, u.name, u.mime, u.size, u.rel_path, u.kind, u.duration, u.created_at,
  );
}

export function findUploadBySha(sha: string): UploadRow | null {
  return (db.prepare('SELECT * FROM uploads WHERE sha256 = ? LIMIT 1').get(sha) as UploadRow | undefined) ?? null;
}

// ---------- Sand AI 资产缓存 ----------
export function getSandAsset(sha: string): string | null {
  const row = db.prepare('SELECT asset_id FROM sand_assets WHERE sha256 = ?').get(sha) as { asset_id: string } | undefined;
  return row?.asset_id ?? null;
}
export function putSandAsset(sha: string, assetId: string) {
  db.prepare('INSERT OR REPLACE INTO sand_assets (sha256, asset_id, created_at) VALUES (?, ?, ?)').run(sha, assetId, Date.now());
}
