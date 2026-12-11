export type AppStatus = "active" | "missing";
export type EntryType = "app" | "uninstaller" | "installer" | "system";
export type AppSource = "start" | "store" | "green";
export type AppLaunchKind = "lnk" | "exe" | "aumid";

export interface ScannedApp {
  id: string;
  name: string;
  launchPath: string;
  launchKind: AppLaunchKind;
  exePath: string;
  source: AppSource;
  iconFile: string | null;
  /** Store 应用清单里的图标资源绝对路径，仅用于图标缓存 */
  iconSource?: string | null;
}

export interface AppRecord {
  id: string;
  name: string;
  launchPath: string;
  launchKind: AppLaunchKind;
  exePath: string;
  iconFile: string | null;
  source: AppSource;
  status: AppStatus;
  firstSeenAt: string;
  lastSeenAt: string;
  /** 最近一次 active↔missing 状态变化时间；NULL 为从未变化或迁移前未知 */
  statusChangedAt: string | null;
}

export interface AppEntry extends AppRecord {
  groupIds: string[];
  iconUrl: string | null;
}

export type GroupSortMode = "manual" | "name" | "created";
export type GroupSortDirection = "asc" | "desc";

export interface GroupEntry {
  id: string;
  name: string;
  sort: number;
  count: number;
  createdAt: string;
}

export interface LibraryData {
  apps: AppEntry[];
  manualIgnored: AppEntry[];
  missing: AppEntry[];
  groups: GroupEntry[];
  notes: Record<string, string>;
  groupSortMode: GroupSortMode;
  groupSortDirection: GroupSortDirection;
  /** 近期变化窗口天数，1–365 */
  recentWindowDays: number;
}

export interface MembershipEntry {
  appId: string;
  groupId: string;
}

export interface GroupsData {
  groups: GroupEntry[];
  memberships: MembershipEntry[];
}

export type IgnoreReason =
  | "start-auto-ignore"
  | "uninstall"
  | "help"
  | "website"
  | "system"
  | "installer"
  | "store-auto-ignore"
  | "unreadable"
  | "invalid-target"
  | "missing-target"
  | "invalid-name"
  | "duplicate";

export interface IgnoredItem {
  /** 自动忽略项的稳定 id（exe 路径哈希 / AUMID 哈希），用于取消忽略 */
  id?: string;
  name: string;
  target: string;
  reason: IgnoreReason;
  source: AppSource;
  launchKind: AppLaunchKind;
  /** .lnk 绝对路径或 Store AUMID */
  launchPath: string;
  /** 快捷方式 .lnk 的绝对路径；Store 项没有 */
  shortcutPath?: string;
  /** 仅重复项：与该快捷方式指向同一应用、且已被收录的名称 */
  keptAs?: string;
}

/** 取消忽略 / 拖拽归组时渲染进程传给主进程的最小应用信息 */
export interface IgnoredRestoreItem {
  id: string;
  name: string;
  source: AppSource;
  launchKind: AppLaunchKind;
  launchPath: string;
  exePath: string;
  /** 开始菜单忽略项的 .lnk 绝对路径 */
  shortcutPath?: string;
}

export interface ScanSummary {
  scanned: number;
  kept: number;
  ignored: number;
  ignoredItems: IgnoredItem[];
  duplicate: number;
  duplicateItems: IgnoredItem[];
  added: number;
  updated: number;
  missing: number;
  changed: boolean;
}

export interface IconSettings {
  /** 尚未提取图标的活跃应用数，不含无图标资源的 Store 应用 */
  pending: number;
}

export interface IconUpdateOptions {
  force: boolean;
}

export interface IconUpdateResult {
  extracted: number;
  cached: number;
  failed: number;
  force: boolean;
}

export interface IconUpdateProgress {
  done: number;
  total: number;
  detail?: string;
  extracted: number;
  cached: number;
  failed: number;
}

export interface GreenDirEntry {
  dir: string;
  /** 该目录下的绿色应用数，含 missing */
  count: number;
}

export interface GreenRemoveResult {
  dirs: GreenDirEntry[];
  /** 已从数据库删除的应用数 */
  deleted: number;
}

/** 全量备份的统计（manifest.json 与导入确认弹窗共用） */
export interface BackupStats {
  apps: number;
  groups: number;
  manualIgnored: number;
  notes: number;
}

/** 分组信息文件的统计：分组、组内应用、手动忽略与备注 */
export interface GroupingStats {
  groups: number;
  members: number;
  manualIgnored: number;
  notes: number;
}

export interface GroupingImportPreview extends GroupingStats {
  /** 当前库中匹配不到、导入后会记为缺失的应用数（去重） */
  missingApps: number;
  /** 文件是否包含 notes 字段；缺失时导入不动现有备注 */
  notesIncluded: boolean;
}

export interface GroupingImportResult extends GroupingStats {
  /** 本次导入实际新建的缺失应用记录数 */
  missingCreated: number;
  /** 文件是否包含 notes 字段；缺失时导入不动现有备注 */
  notesIncluded: boolean;
}

export interface ScanProgress {
  phase: "start-menu" | "store" | "green" | "icons" | "done";
  done: number;
  total: number;
  detail?: string;
  cached?: number;
  extracted?: number;
  failed?: number;
}

export type AppScope =
  | { kind: "recent" }
  | { kind: "all" }
  | { kind: "ungrouped" }
  | { kind: "ignored" }
  | { kind: "missing" }
  | { kind: "settings" }
  | { kind: "group"; groupId: string };
