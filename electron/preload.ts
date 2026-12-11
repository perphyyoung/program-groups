import { contextBridge, ipcRenderer } from "electron";
import type {
  BackupStats,
  GreenDirEntry,
  GreenRemoveResult,
  GroupingImportPreview,
  GroupingImportResult,
  GroupingStats,
  GroupsData,
  GroupSortDirection,
  GroupSortMode,
  IconSettings,
  IconUpdateOptions,
  IconUpdateProgress,
  IconUpdateResult,
  LibraryData,
  ScanProgress,
  ScanSummary,
} from "../src/lib/types";

contextBridge.exposeInMainWorld("api", {
  loadLibrary: (): Promise<LibraryData> => ipcRenderer.invoke("library:load"),
  loadGroups: (): Promise<GroupsData> => ipcRenderer.invoke("library:groups"),
  scanLibrary: (): Promise<ScanSummary> => ipcRenderer.invoke("library:scan"),
  scanGreen: (): Promise<ScanSummary> => ipcRenderer.invoke("library:scanGreen"),
  deleteMissingApps: (ids: string[]): Promise<number> => ipcRenderer.invoke("missing:delete", ids),
  setRecentWindowDays: (days: number): Promise<void> =>
    ipcRenderer.invoke("recent:setWindowDays", days),
  backupExport: (): Promise<{ path: string | null; stats: BackupStats }> =>
    ipcRenderer.invoke("backup:export"),
  backupPickImport: (): Promise<{ filePath: string; stats: BackupStats } | null> =>
    ipcRenderer.invoke("backup:pickImport"),
  backupApplyImport: (filePath: string): Promise<{ apps: number; groups: number }> =>
    ipcRenderer.invoke("backup:applyImport", filePath),
  groupingExport: (): Promise<{ path: string | null; stats: GroupingStats }> =>
    ipcRenderer.invoke("grouping:export"),
  groupingPickImport: (): Promise<{ filePath: string; stats: GroupingImportPreview } | null> =>
    ipcRenderer.invoke("grouping:pickImport"),
  groupingApplyImport: (filePath: string): Promise<GroupingImportResult> =>
    ipcRenderer.invoke("grouping:applyImport", filePath),
  iconSettings: (): Promise<IconSettings> => ipcRenderer.invoke("icons:settings"),
  updateIcons: (options: IconUpdateOptions): Promise<IconUpdateResult> =>
    ipcRenderer.invoke("icons:update", options),
  listGreenDirs: (): Promise<GreenDirEntry[]> => ipcRenderer.invoke("green:list"),
  pickGreenDir: (): Promise<GreenDirEntry[]> => ipcRenderer.invoke("green:pick"),
  removeGreenDir: (dir: string): Promise<GreenRemoveResult> =>
    ipcRenderer.invoke("green:remove", dir),
  createGroup: (name: string) => ipcRenderer.invoke("groups:create", name),
  renameGroup: (id: string, name: string): Promise<void> =>
    ipcRenderer.invoke("groups:rename", id, name),
  deleteGroup: (id: string): Promise<void> => ipcRenderer.invoke("groups:delete", id),
  reorderGroups: (ids: string[]): Promise<void> => ipcRenderer.invoke("groups:reorder", ids),
  setGroupSortMode: (mode: GroupSortMode): Promise<void> =>
    ipcRenderer.invoke("groups:setSortMode", mode),
  setGroupSortDirection: (direction: GroupSortDirection): Promise<void> =>
    ipcRenderer.invoke("groups:setSortDirection", direction),
  addMembers: (appIds: string[], groupId: string): Promise<void> =>
    ipcRenderer.invoke("memberships:add", appIds, groupId),
  removeMembers: (appIds: string[], groupId: string): Promise<void> =>
    ipcRenderer.invoke("memberships:remove", appIds, groupId),
  launchApp: (appId: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke("apps:launch", appId),
  manualIgnore: (appId: string): Promise<void> => ipcRenderer.invoke("apps:manualIgnore", appId),
  manualRestore: (appId: string): Promise<void> => ipcRenderer.invoke("apps:manualRestore", appId),
  restoreStartIgnored: (
    appId: string,
    name: string,
    target: string,
    shortcutPath: string,
  ): Promise<void> => ipcRenderer.invoke("startIgnore:restore", appId, name, target, shortcutPath),
  setNote: (key: string, note: string): Promise<void> => ipcRenderer.invoke("notes:set", key, note),
  revealShortcut: (path: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke("apps:revealShortcut", path),
  launchShortcut: (path: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke("shortcuts:launch", path),
  launchStore: (aumid: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke("store:launch", aumid),
  revealPath: (path: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke("paths:reveal", path),
  checkPaths: (paths: {
    run: string | null;
    target: string | null;
    link: string | null;
  }): Promise<{ run: boolean; target: boolean; link: boolean }> =>
    ipcRenderer.invoke("paths:check", paths),
  onScanProgress: (callback: (progress: ScanProgress) => void): (() => void) => {
    const listener = (_event: unknown, progress: ScanProgress): void => callback(progress);
    ipcRenderer.on("scan:progress", listener);
    return () => ipcRenderer.removeListener("scan:progress", listener);
  },
  onIconProgress: (callback: (progress: IconUpdateProgress) => void): (() => void) => {
    const listener = (_event: unknown, progress: IconUpdateProgress): void => callback(progress);
    ipcRenderer.on("icons:progress", listener);
    return () => ipcRenderer.removeListener("icons:progress", listener);
  },
  log: (level: string, message: string): Promise<void> =>
    ipcRenderer.invoke("log:renderer", level, message),
});
