import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { randomUUID } from "node:crypto";
import type {
  AppLaunchKind,
  AppRecord,
  AppSource,
  EntryType,
  GroupSortDirection,
  GroupSortMode,
  IconCacheStats,
  IconSource,
  ScanSummary,
  ScannedApp,
} from "../src/lib/types";
import { DEFAULT_RECENT_WINDOW_DAYS, isRecentWindowDays } from "../src/lib/recent-changes";
import type { BackupStats } from "../src/lib/types";

export type DiscoveredApp = ScannedApp;

export interface GroupRow {
  id: string;
  name: string;
  sort: number;
  createdAt: string;
}

export interface MembershipRow {
  appId: string;
  groupId: string;
}

interface AppDbRow {
  id: string;
  name: string;
  launch_path: string;
  launch_kind: AppLaunchKind;
  exe_path: string;
  icon_file: string | null;
  source: AppSource;
  status: "active" | "missing";
  entry_type: EntryType;
  first_seen_at: string;
  last_seen_at: string;
  status_changed_at: string | null;
}

interface GroupDbRow {
  id: string;
  name: string;
  sort: number;
  created_at: string;
}

interface MembershipDbRow {
  app_id: string;
  group_id: string;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS apps (
  id               TEXT PRIMARY KEY,
  name             TEXT NOT NULL,
  launch_path      TEXT NOT NULL,
  launch_kind      TEXT NOT NULL,
  exe_path         TEXT NOT NULL,
  icon_file        TEXT,
  source           TEXT NOT NULL DEFAULT 'start',
  status           TEXT NOT NULL DEFAULT 'active',
  entry_type       TEXT NOT NULL DEFAULT 'app',
  first_seen_at    TEXT NOT NULL,
  last_seen_at     TEXT NOT NULL,
  status_changed_at TEXT
);

CREATE TABLE IF NOT EXISTS groups (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  sort       INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_groups (
  app_id     TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  group_id   TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (app_id, group_id)
);

CREATE TABLE IF NOT EXISTS manual_ignores (
  app_id     TEXT PRIMARY KEY REFERENCES apps(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notes (
  key        TEXT PRIMARY KEY,
  note       TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_apps_status ON apps(status);
CREATE INDEX IF NOT EXISTS idx_apps_name ON apps(name);
CREATE INDEX IF NOT EXISTS idx_app_groups_group ON app_groups(group_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_groups_name ON groups(name COLLATE NOCASE);
`;

let db: DatabaseSync | null = null;

/** 当前库结构版本；导入备份时校验不能高于此值 */
export const SCHEMA_VERSION = 2;

function requireDb(): DatabaseSync {
  if (!db) throw new Error("数据库尚未初始化");
  return db;
}

export function openDatabase(dbPath: string): DatabaseSync {
  if (db) return db;
  mkdirSync(dirname(dbPath), { recursive: true });
  db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA synchronous = NORMAL");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(SCHEMA);
  const columns = db.prepare("PRAGMA table_info(apps)").all() as unknown as { name: string }[];
  if (!columns.some((column) => column.name === "entry_type")) {
    db.exec("ALTER TABLE apps ADD COLUMN entry_type TEXT NOT NULL DEFAULT 'app'");
  }
  if (!columns.some((column) => column.name === "source")) {
    db.exec("ALTER TABLE apps ADD COLUMN source TEXT NOT NULL DEFAULT 'start'");
  }
  if (!columns.some((column) => column.name === "status_changed_at")) {
    db.exec("ALTER TABLE apps ADD COLUMN status_changed_at TEXT");
  }
  db.prepare(
    `INSERT INTO meta (key, value) VALUES ('schema_version', '${SCHEMA_VERSION}') ON CONFLICT(key) DO NOTHING`,
  ).run();
  return db;
}

/** 整库序列化字节（SQLite 文件格式），供导出备份落盘 */
export function serializeDatabase(): Uint8Array {
  return requireDb().serialize();
}

/** 备份统计：manifest.json 与导入确认弹窗共用 */
export function backupStats(): BackupStats {
  const database = requireDb();
  const count = (sql: string): number => {
    const row = database.prepare(sql).get() as { count: number };
    return Number(row.count);
  };
  return {
    apps: count("SELECT COUNT(*) AS count FROM apps"),
    groups: count("SELECT COUNT(*) AS count FROM groups"),
    manualIgnored: count("SELECT COUNT(*) AS count FROM manual_ignores"),
    notes: count("SELECT COUNT(*) AS count FROM notes"),
  };
}
/** 各表恢复用的列清单（与 SCHEMA 一致）；备份缺列时补 NULL（v1 备份无 status_changed_at） */
const BACKUP_TABLE_COLUMNS = {
  apps: [
    "id",
    "name",
    "launch_path",
    "launch_kind",
    "exe_path",
    "icon_file",
    "source",
    "status",
    "entry_type",
    "first_seen_at",
    "last_seen_at",
    "status_changed_at",
  ],
  groups: ["id", "name", "sort", "created_at"],
  app_groups: ["app_id", "group_id", "created_at"],
  manual_ignores: ["app_id", "created_at"],
  notes: ["key", "note", "updated_at"],
  meta: ["key", "value"],
} as const;

/** 恢复顺序：先父表后子表，满足外键约束；清空顺序相反 */
const RESTORE_ORDER = ["apps", "groups", "app_groups", "manual_ignores", "notes", "meta"] as const;

/**
 * 从备份库快照恢复全部数据：现有连接上单事务清表重灌，不替换数据库文件，失败整事务回滚。
 * meta.schema_version 恢复后强制写回当前值，其余 meta 键保留备份值。
 */
export function restoreBackupData(backupDbPath: string): { apps: number; groups: number } {
  const database = requireDb();
  const backup = new DatabaseSync(backupDbPath, { readOnly: true });
  try {
    database.exec("BEGIN");
    try {
      for (const table of RESTORE_ORDER.toReversed()) {
        database.exec(`DELETE FROM ${table}`);
      }
      for (const table of RESTORE_ORDER) {
        const columns = BACKUP_TABLE_COLUMNS[table];
        const rows = backup.prepare(`SELECT * FROM ${table}`).all() as unknown as
          | Record<string, unknown>[]
          | undefined;
        const insert = database.prepare(
          `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
        );
        for (const row of rows ?? []) {
          insert.run(...columns.map((column) => (row[column] ?? null) as SQLInputValue));
        }
      }
      database
        .prepare(
          "INSERT INTO meta (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        )
        .run(String(SCHEMA_VERSION));
      const apps = database.prepare("SELECT COUNT(*) AS count FROM apps").get() as {
        count: number;
      };
      const groups = database.prepare("SELECT COUNT(*) AS count FROM groups").get() as {
        count: number;
      };
      database.exec("COMMIT");
      return { apps: Number(apps.count), groups: Number(groups.count) };
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
  } finally {
    backup.close();
  }
}

export function closeDatabase(): void {
  if (!db) return;
  db.close();
  db = null;
}

function toApp(row: AppDbRow): AppRecord {
  return {
    id: row.id,
    name: row.name,
    launchPath: row.launch_path,
    launchKind: row.launch_kind,
    exePath: row.exe_path,
    iconFile: row.icon_file,
    source: row.source,
    status: row.status,
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
    statusChangedAt: row.status_changed_at,
  };
}

function toGroup(row: GroupDbRow): GroupRow {
  return {
    id: row.id,
    name: row.name,
    sort: row.sort,
    createdAt: row.created_at,
  };
}

export function listActiveApps(): AppRecord[] {
  const rows = requireDb()
    .prepare(
      // rowid = 首次插入顺序，即收录顺序；列表「原序」以此为基础，列排序在渲染层叠加
      "SELECT * FROM apps WHERE status = 'active' AND entry_type = 'app' ORDER BY rowid",
    )
    .all() as unknown as AppDbRow[];
  return rows.map(toApp);
}

export function listMissingApps(): AppRecord[] {
  const rows = requireDb()
    .prepare(
      "SELECT * FROM apps WHERE status = 'missing' AND entry_type = 'app' ORDER BY name COLLATE NOCASE",
    )
    .all() as unknown as AppDbRow[];
  return rows.map(toApp);
}

/** 用户主动清理缺失记录；只删 missing，活动应用不会被误删 */
export function deleteMissingApps(ids: string[]): number {
  if (ids.length === 0) return 0;
  const database = requireDb();
  const find = database.prepare("SELECT id FROM apps WHERE id = ? AND status = 'missing'");
  const deleteNote = database.prepare("DELETE FROM notes WHERE key = ?");
  const deleteApp = database.prepare("DELETE FROM apps WHERE id = ?");
  let deleted = 0;
  database.exec("BEGIN");
  try {
    for (const id of ids) {
      if (!find.get(id)) continue;
      deleteNote.run(`app:${id}`);
      deleteApp.run(id);
      deleted += 1;
    }
    database.exec("COMMIT");
    return deleted;
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

export function listGroups(): GroupRow[] {
  const rows = requireDb()
    .prepare("SELECT * FROM groups ORDER BY sort, name COLLATE NOCASE")
    .all() as unknown as GroupDbRow[];
  return rows.map(toGroup);
}

const GROUP_SORT_KEY = "group_sort_mode";
const GROUP_SORT_DIRECTION_KEY = "group_sort_direction";

export function getGroupSortMode(): GroupSortMode {
  const row = requireDb().prepare("SELECT value FROM meta WHERE key = ?").get(GROUP_SORT_KEY) as
    | { value: string }
    | undefined;
  return row?.value === "name" || row?.value === "created" ? row.value : "manual";
}

export function setGroupSortMode(mode: GroupSortMode): void {
  requireDb()
    .prepare(
      "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    )
    .run(GROUP_SORT_KEY, mode);
}

export function getGroupSortDirection(): GroupSortDirection {
  const row = requireDb()
    .prepare("SELECT value FROM meta WHERE key = ?")
    .get(GROUP_SORT_DIRECTION_KEY) as { value: string } | undefined;
  return row?.value === "desc" ? "desc" : "asc";
}

export function setGroupSortDirection(direction: GroupSortDirection): void {
  requireDb()
    .prepare(
      "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    )
    .run(GROUP_SORT_DIRECTION_KEY, direction);
}

const RECENT_WINDOW_KEY = "recent_window_days";

export function getRecentWindowDays(): number {
  const row = requireDb().prepare("SELECT value FROM meta WHERE key = ?").get(RECENT_WINDOW_KEY) as
    | { value: string }
    | undefined;
  const parsed = Number(row?.value);
  return isRecentWindowDays(parsed) ? parsed : DEFAULT_RECENT_WINDOW_DAYS;
}

export function setRecentWindowDays(days: number): void {
  requireDb()
    .prepare(
      "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    )
    .run(RECENT_WINDOW_KEY, String(days));
}

/** 手动排序：ids 必须且只能覆盖当前全部分组，事务内按顺序重写 sort */
export function reorderGroups(ids: string[]): void {
  const database = requireDb();
  const rows = database.prepare("SELECT id FROM groups").all() as unknown as { id: string }[];
  const known = new Set(rows.map((row) => row.id));
  if (ids.length !== known.size || new Set(ids).size !== ids.length) {
    throw new Error("分组已变化，请刷新");
  }
  if (ids.some((id) => !known.has(id))) throw new Error("分组已变化，请刷新");

  const update = database.prepare("UPDATE groups SET sort = ? WHERE id = ?");
  database.exec("BEGIN");
  try {
    ids.forEach((id, index) => update.run(index + 1, id));
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

export function listMemberships(): MembershipRow[] {
  const rows = requireDb()
    .prepare("SELECT app_id, group_id FROM app_groups")
    .all() as unknown as MembershipDbRow[];
  return rows.map((row) => ({ appId: row.app_id, groupId: row.group_id }));
}

export function countMissing(): number {
  const row = requireDb()
    .prepare("SELECT COUNT(*) AS count FROM apps WHERE status = 'missing' AND entry_type = 'app'")
    .get() as unknown as { count: number };
  return row.count;
}

/** 写入扫描规则判定的入口类型；只更新已存在行，不新增应用 */
export function setEntryTypes(entries: { id: string; type: EntryType }[]): number {
  if (entries.length === 0) return 0;
  const database = requireDb();
  const update = database.prepare(
    "UPDATE apps SET entry_type = ? WHERE id = ? AND entry_type <> ?",
  );
  let changed = 0;
  database.exec("BEGIN");
  try {
    for (const entry of entries) {
      changed += Number(update.run(entry.type, entry.id, entry.type).changes);
    }
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
  return changed;
}

/** 只更新已存在应用的图标缓存路径，不新增行 */
export function setIconFiles(entries: { id: string; iconFile: string }[]): number {
  if (entries.length === 0) return 0;
  const database = requireDb();
  const update = database.prepare(
    "UPDATE apps SET icon_file = ? WHERE id = ? AND (icon_file IS NULL OR icon_file <> ?)",
  );
  let changed = 0;
  database.exec("BEGIN");
  try {
    for (const entry of entries) {
      changed += Number(update.run(entry.iconFile, entry.id, entry.iconFile).changes);
    }
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
  return changed;
}

/** 全量重建删除图标目录后调用，避免数据库继续指向已删除文件 */
export function clearIconFiles(): void {
  requireDb().prepare("UPDATE apps SET icon_file = NULL WHERE icon_file IS NOT NULL").run();
}

/** 可提取图标的活跃应用按来源统计 */
export function countIconStats(): IconCacheStats {
  const rows = requireDb()
    .prepare(
      "SELECT source, COUNT(*) AS total, COUNT(icon_file) AS cached FROM apps WHERE status = 'active' AND entry_type = 'app' GROUP BY source",
    )
    .all() as unknown as { source: string; total: number; cached: number }[];
  const stats: IconCacheStats = {
    start: { cached: 0, total: 0 },
    store: { cached: 0, total: 0 },
    green: { cached: 0, total: 0 },
  };
  for (const row of rows) {
    if (row.source === "start" || row.source === "store" || row.source === "green") {
      stats[row.source] = { cached: Number(row.cached), total: Number(row.total) };
    }
  }
  return stats;
}

const ICON_SOURCES_KEY = "icon_sources";

export function isIconSource(value: unknown): value is IconSource {
  return value === "start" || value === "store" || value === "green";
}

export function getIconSources(): IconSource[] {
  const row = requireDb().prepare("SELECT value FROM meta WHERE key = ?").get(ICON_SOURCES_KEY) as
    | { value: string }
    | undefined;
  if (!row) return ["start"];
  const selected = row.value
    .split(",")
    .map((item) => item.trim())
    .filter(isIconSource);
  return selected.length > 0 ? Array.from(new Set(selected)) : ["start"];
}

export function setIconSources(sources: IconSource[]): void {
  requireDb()
    .prepare(
      "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    )
    .run(ICON_SOURCES_KEY, sources.join(","));
}

const GREEN_DIRS_KEY = "green_dirs";
const MAX_GREEN_DIRS = 5;

/** 绿色软件目录，最多 5 个；存储为 JSON 以容忍路径里的分号 */
export function getGreenDirs(): string[] {
  const row = requireDb().prepare("SELECT value FROM meta WHERE key = ?").get(GREEN_DIRS_KEY) as
    | { value: string }
    | undefined;
  if (!row) return [];
  try {
    const parsed: unknown = JSON.parse(row.value);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      .slice(0, MAX_GREEN_DIRS);
  } catch {
    return [];
  }
}

export function setGreenDirs(dirs: string[]): void {
  requireDb()
    .prepare(
      "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    )
    .run(GREEN_DIRS_KEY, JSON.stringify(dirs.slice(0, MAX_GREEN_DIRS)));
}

function greenDirPrefix(dir: string): string {
  return `${resolve(dir)
    .replace(/[\\/]+$/u, "")
    .toLowerCase()}\\`;
}

function greenAppsUnder(dir: string): { id: string }[] {
  const prefix = greenDirPrefix(dir);
  const rows = requireDb()
    .prepare("SELECT id, exe_path, launch_path FROM apps WHERE source = 'green'")
    .all() as unknown as { id: string; exe_path: string; launch_path: string }[];
  return rows
    .filter(
      (row) =>
        row.exe_path.toLowerCase().startsWith(prefix) ||
        row.launch_path.toLowerCase().startsWith(prefix),
    )
    .map((row) => ({ id: row.id }));
}

export function countGreenAppsUnder(dir: string): number {
  return greenAppsUnder(dir).length;
}

/** 移除绿色目录时硬删其下应用；归属与手动忽略由外键级联，备注一并清理 */
export function deleteGreenAppsUnder(dir: string): number {
  const apps = greenAppsUnder(dir);
  if (apps.length === 0) return 0;
  const database = requireDb();
  database.exec("BEGIN");
  try {
    const deleteNote = database.prepare("DELETE FROM notes WHERE key = ?");
    const deleteApp = database.prepare("DELETE FROM apps WHERE id = ?");
    for (const app of apps) {
      deleteNote.run(`app:${app.id}`);
      deleteApp.run(app.id);
    }
    database.exec("COMMIT");
    return apps.length;
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

export function listManualIgnoredIds(): Set<string> {
  const rows = requireDb().prepare("SELECT app_id FROM manual_ignores").all() as unknown as {
    app_id: string;
  }[];
  return new Set(rows.map((row) => row.app_id));
}

export function manualIgnoreApp(appId: string): void {
  if (!getApp(appId)) throw new Error("应用不存在");
  requireDb()
    .prepare("INSERT OR IGNORE INTO manual_ignores (app_id, created_at) VALUES (?, ?)")
    .run(appId, new Date().toISOString());
}

export function restoreManualApp(appId: string): void {
  requireDb().prepare("DELETE FROM manual_ignores WHERE app_id = ?").run(appId);
}

export function listNotes(): Record<string, string> {
  const rows = requireDb().prepare("SELECT key, note FROM notes").all() as unknown as {
    key: string;
    note: string;
  }[];
  return Object.fromEntries(rows.map((row) => [row.key, row.note]));
}

export function setNote(key: string, note: string): void {
  if (!note) {
    requireDb().prepare("DELETE FROM notes WHERE key = ?").run(key);
    return;
  }
  requireDb()
    .prepare(
      "INSERT INTO notes (key, note, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET note = excluded.note, updated_at = excluded.updated_at",
    )
    .run(key, note, new Date().toISOString());
}

export function getApp(id: string): AppRecord | null {
  const row = requireDb().prepare("SELECT * FROM apps WHERE id = ?").get(id) as
    | AppDbRow
    | undefined;
  return row ? toApp(row) : null;
}

export function markAppMissing(id: string): void {
  requireDb()
    .prepare("UPDATE apps SET status = 'missing', status_changed_at = ? WHERE id = ?")
    .run(new Date().toISOString(), id);
}

function hasAppChanged(current: AppDbRow | undefined, app: DiscoveredApp): boolean {
  if (!current || current.status !== "active" || current.entry_type !== "app") return true;
  if (
    current.name !== app.name ||
    current.launch_path !== app.launchPath ||
    current.launch_kind !== app.launchKind ||
    current.exe_path !== app.exePath ||
    current.source !== app.source
  ) {
    return true;
  }
  return app.iconFile !== null && current.icon_file !== app.iconFile;
}

/** 扫描结果与库内状态对账：新增、更新、标记缺失；不删除任何应用与归属 */
export function reconcile(
  discovered: DiscoveredApp[],
  scanStartedAt: string,
  scannedSources: ReadonlySet<AppSource> = new Set<AppSource>(["start"]),
): Pick<ScanSummary, "added" | "updated" | "missing" | "changed"> & { restored: number } {
  const database = requireDb();
  const existing = new Map(
    (database.prepare("SELECT * FROM apps").all() as unknown as AppDbRow[]).map((row) => [
      row.id,
      row,
    ]),
  );

  const upsert = database.prepare(`
    INSERT INTO apps (
      id, name, launch_path, launch_kind, exe_path, icon_file, source,
      status, first_seen_at, last_seen_at, status_changed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      launch_path = excluded.launch_path,
      launch_kind = excluded.launch_kind,
      exe_path = excluded.exe_path,
      icon_file = COALESCE(excluded.icon_file, apps.icon_file),
      source = excluded.source,
      status = 'active',
      entry_type = 'app',
      last_seen_at = excluded.last_seen_at,
      /* SET 右侧引用旧行值：仅当应用此前缺失（本轮恢复）时更新变化时间 */
      status_changed_at = CASE WHEN apps.status = 'missing'
        THEN excluded.status_changed_at ELSE apps.status_changed_at END
  `);

  let added = 0;
  let restored = 0;
  let changed = false;
  database.exec("BEGIN");
  try {
    for (const app of discovered) {
      const current = existing.get(app.id);
      if (!current) {
        added += 1;
        changed = true;
      } else {
        if (current.status === "missing") restored += 1;
        if (hasAppChanged(current, app)) {
          changed = true;
        }
      }
      upsert.run(
        app.id,
        app.name,
        app.launchPath,
        app.launchKind,
        app.exePath,
        app.iconFile,
        app.source,
        scanStartedAt,
        scanStartedAt,
        scanStartedAt,
      );
    }
    let missing = 0;
    if (scannedSources.size > 0) {
      const sources = Array.from(scannedSources);
      const placeholders = sources.map(() => "?").join(", ");
      const missingResult = database
        .prepare(
          `UPDATE apps SET status = 'missing', status_changed_at = ? WHERE status = 'active' AND last_seen_at < ? AND source IN (${placeholders})`,
        )
        .run(scanStartedAt, scanStartedAt, ...sources);
      missing = Number(missingResult.changes);
      if (missing > 0) changed = true;
    }
    database.exec("COMMIT");
    return {
      added,
      updated: discovered.length - added,
      missing,
      restored,
      changed,
    };
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

export function createGroup(name: string): GroupRow {
  const database = requireDb();
  const id = randomUUID();
  const createdAt = new Date().toISOString();
  const row = database.prepare("SELECT COALESCE(MAX(sort), 0) AS maxSort FROM groups").get() as
    | { maxSort: number }
    | undefined;
  const sort = (row?.maxSort ?? 0) + 1;
  database
    .prepare("INSERT INTO groups (id, name, sort, created_at) VALUES (?, ?, ?, ?)")
    .run(id, name, sort, createdAt);
  return { id, name, sort, createdAt };
}

export function renameGroup(id: string, name: string): void {
  const result = requireDb().prepare("UPDATE groups SET name = ? WHERE id = ?").run(name, id);
  if (Number(result.changes) === 0) throw new Error("分组不存在");
}

export function deleteGroup(id: string): void {
  requireDb().prepare("DELETE FROM groups WHERE id = ?").run(id);
}

export function groupExists(id: string): boolean {
  return Boolean(requireDb().prepare("SELECT 1 FROM groups WHERE id = ?").get(id));
}

export function addMembers(appIds: string[], groupId: string): void {
  const database = requireDb();
  if (!groupExists(groupId)) throw new Error("分组不存在");
  const createdAt = new Date().toISOString();
  const insert = database.prepare(
    "INSERT OR IGNORE INTO app_groups (app_id, group_id, created_at) VALUES (?, ?, ?)",
  );
  const clearManual = database.prepare("DELETE FROM manual_ignores WHERE app_id = ?");
  database.exec("BEGIN");
  try {
    for (const appId of appIds) {
      insert.run(appId, groupId, createdAt);
      clearManual.run(appId);
    }
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

export function removeMembers(appIds: string[], groupId: string): void {
  const database = requireDb();
  const remove = database.prepare("DELETE FROM app_groups WHERE app_id = ? AND group_id = ?");
  database.exec("BEGIN");
  try {
    for (const appId of appIds) remove.run(appId, groupId);
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}
