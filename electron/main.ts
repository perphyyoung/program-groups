import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  net,
  protocol,
  shell,
  type OpenDialogOptions,
  type SaveDialogOptions,
  type WebContents,
} from "electron";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { spawn } from "node:child_process";
import { join, extname, parse, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { iconMissFileForId } from "../src/lib/icon-files";
import { normalizeExePath } from "../src/lib/scan-rules";
import {
  addMembers,
  applyGroupingImport,
  backupStats,
  clearIconFiles,
  closeDatabase,
  collectGroupingData,
  countGreenAppsUnder,
  countIconStats,
  countMissing,
  createGroup,
  deleteGreenAppsUnder,
  deleteGroup,
  deleteMissingApps,
  getApp,
  getGreenDirs,
  getGroupSortDirection,
  getGroupSortMode,
  getRecentWindowDays,
  getIgnoreRestored,
  groupExists,
  listActiveApps,
  listGroups,
  listManualIgnoredIds,
  listMemberships,
  listMissingApps,
  listNotes,
  manualIgnoreApp,
  markAppMissing,
  openDatabase,
  previewGroupingImport,
  reconcile,
  removeMembers,
  renameGroup,
  reorderGroups,
  restoreManualApp,
  restoreIgnoredApp,
  serializeDatabase,
  restoreBackupData,
  setGroupSortDirection,
  setGroupSortMode,
  setGreenDirs,
  setIconFiles,
  setNote,
  setRecentWindowDays,
} from "./db";
import {
  buildBackupManifest,
  createTempDir,
  parseBackupManifest,
  readZipEntry,
  removeTempDir,
  writeZip,
} from "./backup";
import {
  GROUPING_MAX_BYTES,
  buildGroupingFile,
  groupingFileStats,
  parseGroupingFile,
} from "../src/lib/grouping-file";
import type { BackupStats, GroupingImportPreview, GroupingStats } from "../src/lib/types";
import { log, logPath } from "./logger";
import {
  extractIcons,
  resolveCachedIcons,
  scanStartMenu,
  startMenuRoots,
  type GreenIconCandidate,
  type IconCandidate,
  type StartMenuScanResult,
  type StoreIconCandidate,
} from "./scan";
import { scanStoreApps, type StoreScanResult } from "./store-scan";
import { scanGreenDirs } from "../src/lib/green-rules";
import { appIdForAumid } from "../src/lib/store-apps";
import { isGroupSortDirection, isGroupSortMode } from "../src/lib/group-order";
import { isRecentWindowDays } from "../src/lib/recent-changes";
import type {
  AppEntry,
  AppRecord,
  AppSource,
  GroupEntry,
  GreenDirEntry,
  GreenRemoveResult,
  GroupsData,
  IconSettings,
  IconUpdateOptions,
  IconUpdateProgress,
  IconUpdateResult,
  IgnoredRestoreItem,
  LibraryData,
  ScanProgress,
  ScanSummary,
  ScannedApp,
} from "../src/lib/types";

protocol.registerSchemesAsPrivileged([
  { scheme: "pg-icon", privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

const devUrl = process.env["ELECTRON_RENDERER_URL"];
/* 子进程不应继承 dev 注入变量：Electron 应用会据此误判为 dev 运行时（Mklink Manager 会因此把数据目录建到 app.asar 下报 ENOTDIR） */
delete process.env["ELECTRON_RENDERER_URL"];
const e2eDataDir = process.env["E2E"] === "1" ? process.env["PG_DATA_DIR"] : undefined;

if (e2eDataDir) {
  mkdirSync(e2eDataDir, { recursive: true });
  app.setPath("userData", e2eDataDir);
}

/** dev 用项目根 pg-data；release / e2e 用 userData */
function dataRoot(): string {
  return devUrl ? join(app.getAppPath(), "pg-data") : app.getPath("userData");
}

function databasePath(): string {
  return join(dataRoot(), "pg.db");
}

const MAX_GREEN_DIRS = 5;

/** e2e 用 PG_GREEN_DIRS 在启动时写入 meta，运行期统一读数据库 */
function seedGreenDirs(): void {
  const seed = process.env["PG_GREEN_DIRS"];
  if (seed === undefined) return;
  setGreenDirs(
    seed
      .split(";")
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, MAX_GREEN_DIRS),
  );
}

function greenRoots(): string[] {
  return getGreenDirs();
}

function greenDirEntries(): GreenDirEntry[] {
  return greenRoots().map((dir) => ({ dir, count: countGreenAppsUnder(dir) }));
}

/** 图标文件 mtime 缓存：避免每次 loadLibrary 对每个应用同步 statSync */
const iconVersionCache = new Map<string, number>();

function iconUrl(appId: string, iconFile: string | null): string | null {
  if (!iconFile) return null;
  const cached = iconVersionCache.get(iconFile);
  if (cached !== undefined) {
    return `pg-icon://icon/${encodeURIComponent(appId)}?v=${cached}`;
  }
  try {
    const version = Math.trunc(statSync(join(dataRoot(), iconFile)).mtimeMs);
    iconVersionCache.set(iconFile, version);
    return `pg-icon://icon/${encodeURIComponent(appId)}?v=${version}`;
  } catch {
    // 首次启动图标本就为空，缺文件是正常状态，不记日志
    return null;
  }
}

interface GroupData {
  groups: GroupEntry[];
  memberships: { appId: string; groupId: string }[];
  groupIdsByApp: Map<string, string[]>;
}

function loadGroupData(
  apps: AppRecord[],
  countIds: Set<string> = new Set(apps.map((item) => item.id)),
): GroupData {
  const activeIds = new Set(apps.map((item) => item.id));
  const memberships = listMemberships().filter((membership) => activeIds.has(membership.appId));
  const groupIdsByApp = new Map<string, string[]>();
  const countsByGroup = new Map<string, number>();

  for (const membership of memberships) {
    const ids = groupIdsByApp.get(membership.appId) ?? [];
    ids.push(membership.groupId);
    groupIdsByApp.set(membership.appId, ids);
    if (countIds.has(membership.appId)) {
      countsByGroup.set(membership.groupId, (countsByGroup.get(membership.groupId) ?? 0) + 1);
    }
  }

  const groups = listGroups().map((group) => ({
    id: group.id,
    name: group.name,
    sort: group.sort,
    count: countsByGroup.get(group.id) ?? 0,
    createdAt: group.createdAt,
  }));

  return { groups, memberships, groupIdsByApp };
}

function toEntry(item: AppRecord, groupIdsByApp: Map<string, string[]>): AppEntry {
  return {
    id: item.id,
    name: item.name,
    launchPath: item.launchPath,
    launchKind: item.launchKind,
    exePath: item.exePath,
    iconFile: item.iconFile,
    source: item.source,
    status: item.status,
    firstSeenAt: item.firstSeenAt,
    lastSeenAt: item.lastSeenAt,
    statusChangedAt: item.statusChangedAt,
    groupIds: groupIdsByApp.get(item.id) ?? [],
    iconUrl: iconUrl(item.id, item.iconFile),
  };
}

function loadLibrary(): LibraryData {
  const active = listActiveApps();
  const manualIds = listManualIgnoredIds();
  const visible = active.filter((item) => !manualIds.has(item.id));
  const hidden = active.filter((item) => manualIds.has(item.id));
  const { groups, groupIdsByApp } = loadGroupData(active, new Set(visible.map((item) => item.id)));
  const recentWindowDays = getRecentWindowDays();
  log.debug(
    `[library] apps=${visible.length} manualIgnored=${hidden.length} missing=${countMissing()} recentWindowDays=${recentWindowDays}`,
  );

  return {
    apps: visible.map((item) => toEntry(item, groupIdsByApp)),
    manualIgnored: hidden.map((item) => toEntry(item, groupIdsByApp)),
    missing: listMissingApps().map((item) => toEntry(item, new Map())),
    groups,
    notes: listNotes(),
    groupSortMode: getGroupSortMode(),
    groupSortDirection: getGroupSortDirection(),
    recentWindowDays,
  };
}

function loadGroups(): GroupsData {
  const active = listActiveApps();
  const manualIds = listManualIgnoredIds();
  const visibleIds = new Set(
    active.filter((item) => !manualIds.has(item.id)).map((item) => item.id),
  );
  const { groups, memberships } = loadGroupData(active, visibleIds);
  return { groups, memberships };
}

let scanning = false;

function launchAumid(aumid: string): Promise<void> {
  return new Promise((done, fail) => {
    const child = spawn("explorer.exe", [`shell:AppsFolder\\${aumid}`], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    child.once("error", fail);
    child.once("spawn", () => {
      child.unref();
      done();
    });
  });
}

let iconUpdating = false;

async function runScan(
  sender: WebContents,
  options: { sources?: AppSource[] } = {},
): Promise<ScanSummary> {
  if (scanning) throw new Error("扫描正在进行");
  if (iconUpdating) throw new Error("图标更新正在进行");
  const sources = options.sources ?? ["start", "store", "green"];
  scanning = true;
  try {
    const scanStartedAt = new Date().toISOString();
    const onProgress = (progress: ScanProgress): void => {
      sender.send("scan:progress", progress);
    };

    /* Store 扫描要起 PowerShell：先启动，与本地开始菜单 / 绿色扫描重叠执行 */
    const storePromise: Promise<StoreScanResult> = sources.includes("store")
      ? scanStoreApps(onProgress, { restoredIds: getIgnoreRestored() })
      : Promise.resolve({ ok: false, apps: [], ignored: [] });
    const startResult: StartMenuScanResult = sources.includes("start")
      ? scanStartMenu(onProgress, getIgnoreRestored())
      : {
          candidates: [],
          scanned: 0,
          ignored: 0,
          ignoredItems: [],
          duplicate: 0,
          duplicateItems: [],
        };
    const greenResult = sources.includes("green")
      ? scanGreenDirs(greenRoots(), onProgress)
      : { apps: [], scanned: 0, readable: 0, truncated: 0 };
    const storeResult: StoreScanResult = await storePromise;
    /* 同一 exe 已由开始菜单、Store 或数据库收录时跳过，保持原来源 */
    const knownIds = new Set([
      ...startResult.candidates.map((candidate) => candidate.id),
      ...storeResult.apps.map((item) => item.id),
      ...listActiveApps()
        .filter((item) => item.source !== "green")
        .map((item) => item.id),
    ]);
    const greenApps = greenResult.apps.filter((item) => !knownIds.has(item.id));
    const iconResult = resolveCachedIcons(
      [
        ...startResult.candidates.map((candidate) => ({
          id: candidate.id,
          source: "start" as const,
        })),
        ...storeResult.apps,
        ...greenApps,
      ],
      dataRoot(),
    );
    const discovered: ScannedApp[] = [
      ...startResult.candidates.map((candidate) => ({
        id: candidate.id,
        name: candidate.name,
        launchPath: candidate.launchPath,
        launchKind: candidate.launchKind,
        exePath: candidate.exePath,
        source: "start" as const,
        iconFile: iconResult.icons.get(candidate.id) ?? null,
      })),
      ...storeResult.apps.map((storeApp) => ({
        ...storeApp,
        iconFile: iconResult.icons.get(storeApp.id) ?? null,
      })),
      ...greenApps.map((greenApp) => ({
        ...greenApp,
        iconFile: iconResult.icons.get(greenApp.id) ?? null,
      })),
    ];
    const scannedSources = new Set<AppSource>();
    if (sources.includes("start")) scannedSources.add("start");
    if (storeResult.ok) scannedSources.add("store");
    if (greenResult.readable > 0) scannedSources.add("green");
    const reconciled = reconcile(discovered, scanStartedAt, scannedSources);
    const summary: ScanSummary = {
      scanned:
        startResult.scanned +
        storeResult.apps.length +
        storeResult.ignored.length +
        greenResult.scanned,
      kept: discovered.length,
      ignored: startResult.ignored + storeResult.ignored.length,
      ignoredItems: [...startResult.ignoredItems, ...storeResult.ignored],
      duplicate: startResult.duplicate,
      duplicateItems: startResult.duplicateItems,
      added: reconciled.added,
      updated: reconciled.updated,
      missing: reconciled.missing,
      changed: reconciled.changed,
    };
    sender.send("scan:progress", { phase: "done", done: 1, total: 1 });
    log.info(
      `[scan] scanned=${summary.scanned} kept=${summary.kept} store=${storeResult.apps.length} ` +
        `storeIgnored=${storeResult.ignored.length} storeOk=${storeResult.ok} ` +
        `green=${greenApps.length} greenOk=${greenResult.readable > 0} ` +
        `greenTruncated=${greenResult.truncated} ` +
        `ignored=${summary.ignored} duplicate=${summary.duplicate} ` +
        `added=${summary.added} missing=${summary.missing} restored=${reconciled.restored}`,
    );
    return summary;
  } finally {
    scanning = false;
  }
}

/** 图标提取独立于扫描，只在设置页手动触发 */
async function updateIcons(
  sender: WebContents,
  options: IconUpdateOptions,
): Promise<IconUpdateResult> {
  if (scanning) throw new Error("扫描正在进行");
  if (iconUpdating) throw new Error("图标更新正在进行");
  iconUpdating = true;
  try {
    const sendProgress = (progress: IconUpdateProgress): void => {
      sender.send("icons:progress", progress);
    };
    const startCandidates = scanStartMenu(undefined, getIgnoreRestored()).candidates;
    const storeTasks: StoreIconCandidate[] = [];
    {
      const storeResult = await scanStoreApps(
        (progress) => {
          sendProgress({
            done: 0,
            total: 0,
            detail: progress.detail ?? "读取 Store 应用",
            extracted: 0,
            cached: 0,
            failed: 0,
          });
        },
        { withIcons: true, restoredIds: getIgnoreRestored() },
      );
      if (!storeResult.ok) throw new Error("Store 扫描失败");
      /* stub 包的清单 Logo 不可读，但 AUMID 仍可走 shell:AppsFolder 取图，统一交给 Shell */
      for (const storeApp of storeResult.apps) {
        storeTasks.push({
          kind: "store",
          id: storeApp.id,
          name: storeApp.name,
          sourcePath: storeApp.iconSource ?? null,
          aumid: storeApp.launchPath,
        });
      }
    }
    const greenTasks: GreenIconCandidate[] = scanGreenDirs(greenRoots()).apps.map((greenApp) => ({
      kind: "green",
      id: greenApp.id,
      name: greenApp.name,
      exePath: greenApp.exePath,
    }));
    const candidates: IconCandidate[] = [...startCandidates, ...storeTasks, ...greenTasks];
    if (options.force) {
      sendProgress({ done: 0, total: 0, detail: "清理旧图标", extracted: 0, cached: 0, failed: 0 });
      const iconsDir = join(dataRoot(), "icons");
      // Windows 下目录删除是延迟的，立即重建同名目录会 EPERM：先把旧目录改名腾出名字
      const staleDir = `${iconsDir}.old-${Date.now()}`;
      let renamed = false;
      try {
        renameSync(iconsDir, staleDir);
        renamed = true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          throw new Error(
            `清理图标缓存失败：${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
          );
        }
      }
      try {
        mkdirSync(iconsDir, { recursive: true });
      } catch (error) {
        if (renamed) {
          try {
            renameSync(staleDir, iconsDir);
          } catch (restoreError) {
            log.warn(
              `[icons] 恢复旧图标目录失败 ${staleDir}: ${restoreError instanceof Error ? restoreError.message : String(restoreError)}`,
            );
          }
        }
        throw new Error(
          `重建图标目录失败：${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        );
      }
      if (renamed) {
        // 后台删除旧目录，不阻塞提取
        void rm(staleDir, { recursive: true, force: true }).catch((error: unknown) => {
          log.warn(
            `[icons] 删除旧图标目录失败 ${staleDir}: ${error instanceof Error ? error.message : String(error)}`,
          );
        });
      }
      clearIconFiles();
    }
    const iconResult = await extractIcons(
      candidates,
      dataRoot(),
      (progress) => {
        sendProgress({
          done: progress.done,
          total: progress.total,
          detail: "提取图标",
          extracted: progress.extracted ?? 0,
          cached: progress.cached ?? 0,
          failed: progress.failed ?? 0,
        });
      },
      { force: options.force },
    );
    const files = candidates.flatMap((candidate) => {
      const iconFile = iconResult.icons.get(candidate.id);
      return iconFile ? [{ id: candidate.id, iconFile }] : [];
    });
    const changed = setIconFiles(files);
    log.info(
      `[icons] force=${options.force} ` +
        `extracted=${iconResult.extracted} cached=${iconResult.cached} ` +
        `failed=${iconResult.failed} changed=${changed}`,
    );
    return {
      extracted: iconResult.extracted,
      cached: iconResult.cached,
      failed: iconResult.failed,
      force: options.force,
    };
  } finally {
    /* 图标文件可能新增或重建，清空 mtime 缓存，下次加载重新取版本 */
    iconVersionCache.clear();
    iconUpdating = false;
  }
}

const LOG_LEVELS = new Set(["error", "warn", "info", "debug"]);

function handleIpc<T>(channel: string, task: () => T): T {
  try {
    return task();
  } catch (error) {
    log.error(`[ipc ${channel}] ${error instanceof Error ? error.message : String(error)}`);
    throw error;
  }
}

async function handleIpcAsync<T>(channel: string, task: () => Promise<T>): Promise<T> {
  try {
    return await task();
  } catch (error) {
    log.error(`[ipc ${channel}] ${error instanceof Error ? error.message : String(error)}`);
    throw error;
  }
}

function assertName(value: unknown): string {
  if (typeof value !== "string") throw new Error("分组名无效");
  const name = value.trim();
  if (name.length < 1 || name.length > 30) throw new Error("分组名需为 1–30 个字符");
  return name;
}

function assertId(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) throw new Error("ID 无效");
  return value;
}

function assertAumid(value: unknown): string {
  if (typeof value !== "string" || !value.includes("!")) throw new Error("AUMID 无效");
  return value;
}

function assertIds(value: unknown): string[] {
  if (!Array.isArray(value)) throw new Error("应用 ID 无效");
  const ids = Array.from(
    new Set(value.filter((item): item is string => typeof item === "string" && item.length > 0)),
  );
  if (ids.length === 0) throw new Error("未选择应用");
  return ids;
}

function assertGroupIds(value: unknown): string[] {
  if (!Array.isArray(value)) throw new Error("分组顺序无效");
  const ids = value.filter((item): item is string => typeof item === "string" && item.length > 0);
  if (ids.length !== value.length) throw new Error("分组顺序无效");
  return ids;
}

function assertNoteKey(value: unknown): string {
  if (typeof value !== "string") throw new Error("备注键无效");
  if (!value.startsWith("app:") && !value.startsWith("shortcut:")) {
    throw new Error("备注键无效");
  }
  return value;
}

function assertNote(value: unknown): string {
  if (typeof value !== "string") throw new Error("备注无效");
  return value.trim();
}

function startMenuShortcutPath(value: unknown): { path: string } | { error: string } {
  if (typeof value !== "string" || value.length === 0) return { error: "路径无效" };
  const resolved = resolve(value);
  if (extname(resolved).toLowerCase() !== ".lnk") return { error: "只能打开快捷方式" };
  if (!existsSync(resolved)) return { error: "快捷方式不存在" };
  const inStartMenu = startMenuRoots().some((root) =>
    resolved.toLowerCase().startsWith(`${root.toLowerCase()}\\`),
  );
  if (!inStartMenu) return { error: "快捷方式不在开始菜单目录内" };
  return { path: resolved };
}

function assertIgnoredRestore(value: unknown): IgnoredRestoreItem {
  if (!value || typeof value !== "object") throw new Error("忽略项数据无效");
  const item = value as Record<string, unknown>;
  const id = assertId(item["id"]);
  const name = item["name"];
  const source = item["source"];
  const launchKind = item["launchKind"];
  const launchPath = item["launchPath"];
  const exePath = item["exePath"];
  if (typeof name !== "string" || !name.trim()) throw new Error("名称无效");
  if (source !== "start" && source !== "store" && source !== "green") throw new Error("来源无效");
  if (launchKind !== "lnk" && launchKind !== "aumid" && launchKind !== "exe") {
    throw new Error("启动方式无效");
  }
  if (typeof launchPath !== "string" || !launchPath.trim()) throw new Error("启动路径无效");
  if (typeof exePath !== "string") throw new Error("目标路径无效");
  const shortcutPath = item["shortcutPath"];
  return {
    id,
    name,
    source,
    launchKind,
    launchPath,
    exePath,
    ...(typeof shortcutPath === "string" && shortcutPath ? { shortcutPath } : {}),
  };
}

/** 把自动忽略项还原成应用记录：开始菜单取 .lnk，Store 取 AUMID */
function appForIgnoredRestore(item: IgnoredRestoreItem): ScannedApp {
  if (item.source === "store") {
    if (appIdForAumid(item.launchPath) !== item.id) throw new Error("Store 应用标识不匹配");
    return {
      id: item.id,
      name: item.name,
      launchPath: item.launchPath,
      launchKind: "aumid",
      exePath: "",
      source: "store",
      iconFile:
        resolveCachedIcons([{ id: item.id, source: "store" }], dataRoot()).icons.get(item.id) ??
        null,
    };
  }
  if (item.source === "start") {
    const shortcut = startMenuShortcutPath(item.shortcutPath);
    if ("error" in shortcut) throw new Error(shortcut.error);
    return {
      id: item.id,
      name: item.name,
      launchPath: shortcut.path,
      launchKind: "lnk",
      exePath: normalizeExePath(item.exePath),
      source: "start",
      iconFile:
        resolveCachedIcons([{ id: item.id, source: "start" }], dataRoot()).icons.get(item.id) ??
        null,
    };
  }
  throw new Error("该来源不支持恢复");
}

function pathExists(value: unknown): boolean {
  if (typeof value !== "string" || value.length === 0) return false;
  try {
    return existsSync(resolve(value));
  } catch {
    return false;
  }
}

function duplicateFriendly<T>(task: () => T): T {
  try {
    return task();
  } catch (error) {
    if (error instanceof Error && error.message.includes("UNIQUE")) {
      throw new Error("分组名已存在", { cause: error });
    }
    throw error;
  }
}

ipcMain.handle("library:load", () => handleIpc("library:load", loadLibrary));

ipcMain.handle("library:groups", () => handleIpc("library:groups", loadGroups));

ipcMain.handle("library:scan", (event) =>
  handleIpcAsync("library:scan", () => runScan(event.sender)),
);

ipcMain.handle("library:scanGreen", (event) =>
  handleIpcAsync("library:scanGreen", () => runScan(event.sender, { sources: ["green"] })),
);

ipcMain.handle("missing:delete", (_event, ids: unknown) =>
  handleIpc("missing:delete", () => {
    if (!Array.isArray(ids) || ids.length === 0) throw new Error("缺失应用 ID 无效");
    if (ids.some((id) => typeof id !== "string")) throw new Error("缺失应用 ID 无效");
    return deleteMissingApps(ids);
  }),
);

ipcMain.handle("recent:setWindowDays", (_event, days: unknown) =>
  handleIpc("recent:setWindowDays", () => {
    if (!isRecentWindowDays(days)) throw new Error("天数无效，需为 1–365 的整数");
    setRecentWindowDays(days);
    log.debug(`[recent] setWindowDays=${days}`);
  }),
);

ipcMain.handle("icons:settings", () =>
  handleIpc("icons:settings", (): IconSettings => {
    const base = countIconStats();
    let failed = 0;
    for (const item of listActiveApps()) {
      if (item.iconFile) continue;
      if (existsSync(join(dataRoot(), iconMissFileForId(item.id, item.source)))) failed += 1;
    }
    return { pending: Math.max(0, base.total - base.cached - failed) };
  }),
);

ipcMain.handle("icons:update", (event, options: unknown) =>
  handleIpcAsync("icons:update", () => {
    if (!options || typeof options !== "object") throw new Error("图标更新参数无效");
    const input = options as { force?: unknown };
    return updateIcons(event.sender, { force: input.force === true });
  }),
);

ipcMain.handle("green:list", () => handleIpc("green:list", () => greenDirEntries()));

/** e2e 直通：设了 PG_BACKUP_DIR 时不弹对话框，导出/导入固定落到该目录 */
function backupTargetDir(): string | null {
  return process.env["PG_BACKUP_DIR"] ?? null;
}

function assertBackupIdle(): void {
  if (scanning) throw new Error("扫描进行中，请稍后再试");
  if (iconUpdating) throw new Error("图标更新进行中，请稍后再试");
}

async function showSaveDialog(
  win: BrowserWindow | null,
  options: SaveDialogOptions,
): Promise<string | null> {
  const result = win
    ? await dialog.showSaveDialog(win, options)
    : await dialog.showSaveDialog(options);
  return result.canceled || !result.filePath ? null : result.filePath;
}

async function showOpenFileDialog(
  win: BrowserWindow | null,
  options: OpenDialogOptions,
): Promise<string | null> {
  const result = win
    ? await dialog.showOpenDialog(win, options)
    : await dialog.showOpenDialog(options);
  return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0]!;
}

ipcMain.handle("backup:export", (event) =>
  handleIpcAsync(
    "backup:export",
    async (): Promise<{ path: string | null; stats: BackupStats }> => {
      assertBackupIdle();
      const win = BrowserWindow.fromWebContents(event.sender);
      const stats = backupStats();
      const manifest = buildBackupManifest(stats);

      const dir = backupTargetDir();
      let zipPath: string | null = null;
      if (dir) {
        mkdirSync(dir, { recursive: true });
        zipPath = join(dir, "pg-backup-e2e.zip");
      } else {
        const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/gu, "");
        zipPath = await showSaveDialog(win, {
          title: "导出备份",
          defaultPath: `pg-backup-${stamp}.zip`,
          filters: [{ name: "pg 备份", extensions: ["zip"] }],
        });
        if (!zipPath) return { path: null, stats };
      }

      writeZip(zipPath, [
        { name: "manifest.json", data: Buffer.from(JSON.stringify(manifest, null, 2), "utf8") },
        { name: "pg.db", data: serializeDatabase() },
      ]);
      log.info(`[backup] export=${zipPath} apps=${stats.apps} groups=${stats.groups}`);
      return { path: zipPath, stats };
    },
  ),
);

ipcMain.handle("backup:pickImport", (event) =>
  handleIpcAsync(
    "backup:pickImport",
    async (): Promise<{ filePath: string; stats: BackupStats } | null> => {
      assertBackupIdle();
      log.debug("[backup] pick start");
      const win = BrowserWindow.fromWebContents(event.sender);
      const dir = backupTargetDir();
      let picked: string | null = null;
      if (dir) {
        picked = join(dir, "pg-backup-e2e.zip");
        if (!existsSync(picked)) throw new Error("备份文件不存在");
      } else {
        picked = await showOpenFileDialog(win, {
          title: "导入备份",
          filters: [{ name: "pg 备份", extensions: ["zip"] }],
          properties: ["openFile"],
        });
        if (!picked) return null;
      }

      /* Node 直读 manifest 条目校验，不解压整包；恢复时 applyImport 再读 pg.db */
      log.debug(`[backup] pick read=${resolve(picked)}`);
      const manifest = parseBackupManifest(
        readZipEntry(resolve(picked), "manifest.json").toString("utf8"),
      );
      log.debug("[backup] pick manifest ok");
      return { filePath: resolve(picked), stats: manifest.stats };
    },
  ),
);

ipcMain.handle("backup:applyImport", (_event, filePath: unknown) =>
  handleIpc("backup:applyImport", (): { apps: number; groups: number } => {
    assertBackupIdle();
    if (typeof filePath !== "string" || filePath.length === 0) {
      throw new Error("备份路径无效");
    }
    const tempDir = createTempDir("pg-import");
    try {
      const zipPath = resolve(filePath);
      const manifest = parseBackupManifest(readZipEntry(zipPath, "manifest.json").toString("utf8"));
      /* node:sqlite 只能按路径打开，pg.db 字节落临时文件 */
      const dbPath = join(tempDir, "pg.db");
      writeFileSync(dbPath, readZipEntry(zipPath, "pg.db"));
      const counts = restoreBackupData(dbPath);
      clearIconFiles();
      iconVersionCache.clear();
      log.info(
        `[backup] import=${filePath} apps=${counts.apps} groups=${counts.groups} schema=${manifest.schemaVersion}`,
      );
      return counts;
    } finally {
      removeTempDir(tempDir);
    }
  }),
);

ipcMain.handle("grouping:export", (event) =>
  handleIpcAsync(
    "grouping:export",
    async (): Promise<{ path: string | null; stats: GroupingStats }> => {
      assertBackupIdle();
      const win = BrowserWindow.fromWebContents(event.sender);
      const file = buildGroupingFile(collectGroupingData());
      const stats = groupingFileStats(file);
      const dir = backupTargetDir();
      let jsonPath: string | null = null;
      if (dir) {
        mkdirSync(dir, { recursive: true });
        jsonPath = join(dir, "pg-groups-e2e.json");
      } else {
        const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/gu, "");
        jsonPath = await showSaveDialog(win, {
          title: "导出分组信息",
          defaultPath: `pg-groups-${stamp}.json`,
          filters: [{ name: "分组信息", extensions: ["json"] }],
        });
        if (!jsonPath) return { path: null, stats };
      }
      writeFileSync(jsonPath, JSON.stringify(file, null, 2), "utf8");
      log.info(
        `[grouping] export=${jsonPath} groups=${stats.groups} ` +
          `members=${stats.members} manual=${stats.manualIgnored} notes=${stats.notes}`,
      );
      return { path: jsonPath, stats };
    },
  ),
);

ipcMain.handle("grouping:pickImport", (event) =>
  handleIpcAsync(
    "grouping:pickImport",
    async (): Promise<{ filePath: string; stats: GroupingImportPreview } | null> => {
      assertBackupIdle();
      const win = BrowserWindow.fromWebContents(event.sender);
      const dir = backupTargetDir();
      let picked: string | null = null;
      if (dir) {
        picked = join(dir, "pg-groups-e2e.json");
        if (!existsSync(picked)) throw new Error("分组信息文件不存在");
      } else {
        picked = await showOpenFileDialog(win, {
          title: "导入分组信息",
          filters: [{ name: "分组信息", extensions: ["json"] }],
          properties: ["openFile"],
        });
        if (!picked) return null;
      }
      const filePath = resolve(picked);
      if (statSync(filePath).size > GROUPING_MAX_BYTES) throw new Error("分组信息文件过大");
      const file = parseGroupingFile(readFileSync(filePath, "utf8"));
      const stats = previewGroupingImport(file);
      log.debug(
        `[grouping] pick=${filePath} groups=${stats.groups} members=${stats.members} ` +
          `manual=${stats.manualIgnored} missing=${stats.missingApps}`,
      );
      return { filePath, stats };
    },
  ),
);

ipcMain.handle("grouping:applyImport", (_event, filePath: unknown) =>
  handleIpc("grouping:applyImport", () => {
    assertBackupIdle();
    if (typeof filePath !== "string" || filePath.length === 0) {
      throw new Error("分组信息路径无效");
    }
    const jsonPath = resolve(filePath);
    if (statSync(jsonPath).size > GROUPING_MAX_BYTES) throw new Error("分组信息文件过大");
    const file = parseGroupingFile(readFileSync(jsonPath, "utf8"));
    const result = applyGroupingImport(file);
    log.info(
      `[grouping] import=${jsonPath} groups=${result.groups} members=${result.members} ` +
        `manual=${result.manualIgnored} missing=${result.missingCreated}`,
    );
    return result;
  }),
);

ipcMain.handle("green:pick", (event) =>
  handleIpcAsync("green:pick", async () => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options = {
      title: "选择绿色软件目录",
      properties: ["openDirectory" as const],
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) return greenDirEntries();
    const current = getGreenDirs();
    const picked = resolve(result.filePaths[0]!);
    const root = parse(picked).root;
    if (root && picked.replace(/[\\/]+$/u, "") === root.replace(/[\\/]+$/u, "")) {
      throw new Error("不能选择磁盘根目录");
    }
    if (current.some((dir) => dir.toLowerCase() === picked.toLowerCase())) {
      return greenDirEntries();
    }
    if (current.length >= MAX_GREEN_DIRS) {
      throw new Error(`最多添加 ${MAX_GREEN_DIRS} 个绿色软件目录`);
    }
    setGreenDirs([...current, picked]);
    return greenDirEntries();
  }),
);

ipcMain.handle("green:remove", (_event, dir: unknown) =>
  handleIpc("green:remove", (): GreenRemoveResult => {
    if (typeof dir !== "string") throw new Error("绿色软件目录无效");
    const lower = dir.toLowerCase();
    const dirs = getGreenDirs();
    if (!dirs.some((item) => item.toLowerCase() === lower)) {
      return { dirs: greenDirEntries(), deleted: 0 };
    }
    const deleted = deleteGreenAppsUnder(dir);
    setGreenDirs(dirs.filter((item) => item.toLowerCase() !== lower));
    return { dirs: greenDirEntries(), deleted };
  }),
);

ipcMain.handle("groups:create", (_event, name: unknown) =>
  handleIpc("groups:create", () => {
    const group = duplicateFriendly(() => createGroup(assertName(name)));
    return { id: group.id, name: group.name, sort: group.sort };
  }),
);

ipcMain.handle("groups:rename", (_event, id: unknown, name: unknown) =>
  handleIpc("groups:rename", () => {
    duplicateFriendly(() => renameGroup(assertId(id), assertName(name)));
  }),
);

ipcMain.handle("groups:delete", (_event, id: unknown) =>
  handleIpc("groups:delete", () => {
    deleteGroup(assertId(id));
  }),
);

ipcMain.handle("groups:reorder", (_event, ids: unknown) =>
  handleIpc("groups:reorder", () => {
    reorderGroups(assertGroupIds(ids));
  }),
);

ipcMain.handle("groups:setSortMode", (_event, mode: unknown) =>
  handleIpc("groups:setSortMode", () => {
    if (!isGroupSortMode(mode)) throw new Error("排序方式无效");
    setGroupSortMode(mode);
  }),
);

ipcMain.handle("groups:setSortDirection", (_event, direction: unknown) =>
  handleIpc("groups:setSortDirection", () => {
    if (!isGroupSortDirection(direction)) throw new Error("排序方向无效");
    setGroupSortDirection(direction);
  }),
);

ipcMain.handle("memberships:add", (_event, appIds: unknown, groupId: unknown) =>
  handleIpc("memberships:add", () => {
    const id = assertId(groupId);
    if (!groupExists(id)) throw new Error("分组不存在");
    addMembers(assertIds(appIds), id);
  }),
);

ipcMain.handle("memberships:remove", (_event, appIds: unknown, groupId: unknown) =>
  handleIpc("memberships:remove", () => {
    removeMembers(assertIds(appIds), assertId(groupId));
  }),
);

ipcMain.handle("apps:launch", (_event, appId: unknown) =>
  handleIpcAsync("apps:launch", async () => {
    const appRecord = getApp(assertId(appId));
    if (!appRecord) return { ok: false, error: "应用不存在" };
    if (appRecord.launchKind === "aumid") {
      try {
        await launchAumid(appRecord.launchPath);
        return { ok: true };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    }
    if (!existsSync(appRecord.launchPath)) {
      markAppMissing(appRecord.id);
      return { ok: false, error: "文件不存在" };
    }
    const error = await shell.openPath(appRecord.launchPath);
    if (error) return { ok: false, error };
    return { ok: true };
  }),
);

ipcMain.handle("store:launch", (_event, aumid: unknown) =>
  handleIpcAsync("store:launch", async () => {
    try {
      await launchAumid(assertAumid(aumid));
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }),
);

ipcMain.handle("apps:manualIgnore", (_event, appId: unknown) =>
  handleIpc("apps:manualIgnore", () => {
    manualIgnoreApp(assertId(appId));
  }),
);

ipcMain.handle("apps:manualRestore", (_event, appId: unknown) =>
  handleIpc("apps:manualRestore", () => {
    restoreManualApp(assertId(appId));
  }),
);

ipcMain.handle("ignored:restore", (_event, raw: unknown, groupId: unknown) =>
  handleIpc("ignored:restore", () => {
    const item = assertIgnoredRestore(raw);
    const group = groupId === undefined || groupId === null ? null : assertId(groupId);
    if (listManualIgnoredIds().has(item.id)) {
      restoreManualApp(item.id);
    } else {
      restoreIgnoredApp(item.id);
      /* 同一 exe 已有可见入口时不覆盖它的名称与启动路径 */
      if (getApp(item.id)?.status !== "active") {
        reconcile([appForIgnoredRestore(item)], new Date().toISOString(), new Set<AppSource>());
      }
    }
    if (group) addMembers([item.id], group);
    log.info(`[ignored] restore=${item.id} group=${group ?? "-"}`);
  }),
);

ipcMain.handle("notes:set", (_event, key: unknown, note: unknown) =>
  handleIpc("notes:set", () => {
    setNote(assertNoteKey(key), assertNote(note));
  }),
);

ipcMain.handle("apps:revealShortcut", (_event, shortcutPath: unknown) =>
  handleIpcAsync("apps:revealShortcut", async () => {
    const target = startMenuShortcutPath(shortcutPath);
    if ("error" in target) return { ok: false, error: target.error };
    shell.showItemInFolder(target.path);
    return { ok: true };
  }),
);

ipcMain.handle("shortcuts:launch", (_event, shortcutPath: unknown) =>
  handleIpcAsync("shortcuts:launch", async () => {
    const target = startMenuShortcutPath(shortcutPath);
    if ("error" in target) return { ok: false, error: target.error };
    const error = await shell.openPath(target.path);
    if (error) return { ok: false, error };
    return { ok: true };
  }),
);

ipcMain.handle("paths:reveal", (_event, path: unknown) =>
  handleIpcAsync("paths:reveal", async () => {
    if (typeof path !== "string" || path.length === 0) return { ok: false, error: "路径无效" };
    const resolved = resolve(path);
    if (!existsSync(resolved)) return { ok: false, error: "文件不存在" };
    shell.showItemInFolder(resolved);
    return { ok: true };
  }),
);

ipcMain.handle("paths:check", (_event, paths: unknown) =>
  handleIpc("paths:check", () => {
    const input =
      paths !== null && typeof paths === "object" ? (paths as Record<string, unknown>) : {};
    return {
      run: pathExists(input["run"]),
      target: pathExists(input["target"]),
      link: pathExists(input["link"]),
    };
  }),
);

ipcMain.handle("log:renderer", (_event, level: unknown, message: unknown) => {
  if (typeof level !== "string" || !LOG_LEVELS.has(level)) throw new Error("无效日志级别");
  if (typeof message !== "string") throw new Error("无效日志内容");
  log[level as "error" | "warn" | "info" | "debug"](`[renderer] ${message}`);
});

function createWindow(): void {
  const iconPath = devUrl
    ? join(app.getAppPath(), "resources/icon.png")
    : join(process.resourcesPath, "icon.png");

  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    title: "Program Groups",
    icon: iconPath,
    autoHideMenuBar: true,
    backgroundColor: "#0b0d12",
    webPreferences: {
      preload: join(app.getAppPath(), "out/preload/preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  Menu.setApplicationMenu(null);

  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(join(app.getAppPath(), "out/renderer/index.html"));
  }

  win.webContents.on("preload-error", (_event, preloadPath, error) => {
    log.error(`[preload] ${preloadPath} ${error.message}`);
  });
  win.webContents.on("render-process-gone", (_event, details) => {
    log.error(`[renderer gone] reason=${details.reason} exitCode=${details.exitCode}`);
  });
  win.on("closed", () => log.debug(`[window] closed id=${win.id}`));
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: "deny" };
  });
}

app.whenReady().then(() => {
  log.info(
    `[start] electron=${process.versions.electron} node=${process.versions.node} ` +
      `data=${dataRoot()} db=${databasePath()} log=${logPath}`,
  );
  protocol.handle("pg-icon", async (request) => {
    const id = decodeURIComponent(new URL(request.url).pathname.replace(/^\//u, ""));
    if (!id || id.includes("/")) return new Response("Not found", { status: 404 });
    const record = getApp(id);
    if (!record?.iconFile) return new Response("Not found", { status: 404 });
    const filePath = join(dataRoot(), record.iconFile);
    if (!existsSync(filePath)) return new Response("Not found", { status: 404 });
    try {
      const response = await net.fetch(pathToFileURL(filePath).toString());
      return new Response(response.body, {
        headers: {
          "Content-Type": "image/png",
          "Cache-Control": "public, max-age=31536000, immutable",
        },
      });
    } catch (error) {
      log.warn(
        `[icon] 协议读取失败 ${id}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return new Response("Not found", { status: 404 });
    }
  });
  openDatabase(databasePath());
  log.debug("[start] database opened");
  seedGreenDirs();
  createWindow();
  log.debug(`[start] window created count=${BrowserWindow.getAllWindows().length}`);
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("will-quit", () => {
  log.debug("[quit] 关闭数据库");
  closeDatabase();
});

app.on("window-all-closed", () => {
  log.debug(`[quit] window-all-closed platform=${process.platform}`);
  if (process.platform !== "darwin") app.quit();
});

process.on("uncaughtException", (error) => {
  log.error(`[crash] uncaughtException ${error.stack ?? error.message}`);
});
process.on("unhandledRejection", (reason) => {
  log.error(
    `[crash] unhandledRejection ${reason instanceof Error ? reason.stack : String(reason)}`,
  );
});
