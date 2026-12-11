import { basename } from "node:path";
import { appIdForAumid } from "./store-apps";
import { appIdForExe, normalizeExePath } from "./scan-rules";
import type { AppRecord, AppSource, GroupingStats } from "./types";

export const GROUPING_APP = "program-groups";
export const GROUPING_KIND = "grouping";
export const GROUPING_VERSION = 1;
export const GROUPING_MAX_BYTES = 2 * 1024 * 1024;
export const GROUPING_MAX_GROUPS = 500;
export const GROUPING_MAX_ENTRIES = 5000;
export const GROUPING_MAX_NOTE_LENGTH = 10;

/** 文件里的应用引用：source + key 是匹配身份，name 只用于展示与缺失记录 */
export interface GroupingAppRef {
  source: AppSource;
  key: string;
  name: string;
}

export interface GroupingGroup {
  name: string;
  apps: GroupingAppRef[];
}

/** 应用备注：沿用分组的 source + key 身份 */
export interface GroupingAppNote {
  kind: "app";
  source: AppSource;
  key: string;
  note: string;
}

/** 已忽略快捷方式备注：键仍是快捷方式绝对路径 */
export interface GroupingShortcutNote {
  kind: "shortcut";
  path: string;
  note: string;
}

export type GroupingNote = GroupingAppNote | GroupingShortcutNote;

export interface GroupingFile {
  app: typeof GROUPING_APP;
  kind: typeof GROUPING_KIND;
  version: number;
  exportedAt: string;
  groups: GroupingGroup[];
  manualIgnored: GroupingAppRef[];
  /** 缺失表示旧文件不包含备注，导入时保持现有备注不变 */
  notes?: GroupingNote[];
  /** 已取消自动忽略的应用；缺失表示旧文件不管理该名单 */
  restoredAutoIgnored?: GroupingAppRef[];
}

export interface GroupingExportSource {
  groups: { name: string; apps: AppRecord[] }[];
  manualIgnored: AppRecord[];
  notes: GroupingNote[];
  restoredAutoIgnored: GroupingAppRef[];
}

function sourceClass(source: AppSource): "aumid" | "exe" {
  return source === "store" ? "aumid" : "exe";
}

/** 数据库记录的应用键：start / green 用 exe 路径，store 用 AUMID */
export function groupingKeyForApp(source: AppSource, exePath: string, launchPath: string): string {
  return source === "store" ? launchPath.trim() : normalizeExePath(exePath || launchPath);
}

/** 匹配键抹平 start / green 的来源差异；store 走独立命名空间 */
export function groupingMatchKey(source: AppSource, key: string): string {
  const normalized = source === "store" ? key.trim() : normalizeExePath(key);
  return `${sourceClass(source)}:${normalized}`;
}

export function groupingAppId(ref: Pick<GroupingAppRef, "source" | "key">): string {
  return ref.source === "store" ? appIdForAumid(ref.key) : appIdForExe(ref.key);
}

function groupingNameFromKey(source: AppSource, rawKey: string): string {
  if (source === "store") return rawKey;
  const base = basename(rawKey).replace(/\.exe$/iu, "");
  return base || rawKey;
}

function normalizeRef(raw: unknown, label: string): GroupingAppRef {
  if (!raw || typeof raw !== "object") throw new Error(`${label} 不是有效的应用条目`);
  const record = raw as { source?: unknown; key?: unknown; name?: unknown };
  const source = record.source;
  if (source !== "start" && source !== "store" && source !== "green") {
    throw new Error(`${label} 的来源无效`);
  }
  if (typeof record.key !== "string" || !record.key.trim()) {
    throw new Error(`${label} 缺少应用路径`);
  }
  const rawKey = record.key.trim();
  const key = source === "store" ? rawKey : normalizeExePath(rawKey);
  if (source !== "store" && !key.endsWith(".exe")) {
    throw new Error(`${label} 不是 exe 应用`);
  }
  const name = typeof record.name === "string" && record.name.trim() ? record.name.trim() : "";
  return {
    source,
    key,
    name: name || groupingNameFromKey(source, rawKey),
  };
}

function refKey(ref: GroupingAppRef): string {
  return groupingMatchKey(ref.source, ref.key);
}

/** 解析并规范化分组信息：组名 / 成员去重，key 统一成可匹配形式 */
export function parseGroupingFile(raw: string): GroupingFile {
  if (Buffer.byteLength(raw, "utf8") > GROUPING_MAX_BYTES) {
    throw new Error("分组信息文件过大");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("分组信息文件不是有效 JSON");
  }
  if (!parsed || typeof parsed !== "object") throw new Error("分组信息文件格式无效");
  const record = parsed as {
    app?: unknown;
    kind?: unknown;
    version?: unknown;
    exportedAt?: unknown;
    groups?: unknown;
    manualIgnored?: unknown;
    notes?: unknown;
    restoredAutoIgnored?: unknown;
  };
  if (record.app !== GROUPING_APP || record.kind !== GROUPING_KIND) {
    throw new Error("所选文件不是 pg 的分组信息");
  }
  if (typeof record.version !== "number" || !Number.isInteger(record.version)) {
    throw new Error("分组信息版本无效");
  }
  if (record.version > GROUPING_VERSION) {
    throw new Error("分组信息版本较新，请升级应用后再导入");
  }
  if (record.version !== GROUPING_VERSION) {
    throw new Error("分组信息版本不受支持");
  }
  if (!Array.isArray(record.groups)) throw new Error("分组信息缺少分组列表");
  if (record.groups.length > GROUPING_MAX_GROUPS) throw new Error("分组数量超出上限");

  const groups: GroupingGroup[] = [];
  const groupIndex = new Map<string, GroupingGroup>();
  let entryCount = 0;

  record.groups.forEach((rawGroup, groupIndexValue) => {
    if (!rawGroup || typeof rawGroup !== "object") {
      throw new Error(`第 ${groupIndexValue + 1} 个分组无效`);
    }
    const groupRecord = rawGroup as { name?: unknown; apps?: unknown };
    const name = typeof groupRecord.name === "string" ? groupRecord.name.trim() : "";
    if (!name) throw new Error(`第 ${groupIndexValue + 1} 个分组缺少名称`);
    if (groupRecord.apps !== undefined && !Array.isArray(groupRecord.apps)) {
      throw new Error(`分组「${name}」的应用列表无效`);
    }
    const nameKey = name.toLowerCase();
    let group = groupIndex.get(nameKey);
    if (!group) {
      group = { name, apps: [] };
      groupIndex.set(nameKey, group);
      groups.push(group);
    }
    const seen = new Set(group.apps.map(refKey));
    const rawApps = groupRecord.apps ?? [];
    rawApps.forEach((rawApp, appIndex) => {
      const ref = normalizeRef(rawApp, `分组「${name}」第 ${appIndex + 1} 个应用`);
      const key = refKey(ref);
      if (seen.has(key)) return;
      seen.add(key);
      entryCount += 1;
      if (entryCount > GROUPING_MAX_ENTRIES) throw new Error("应用条目数量超出上限");
      group!.apps.push(ref);
    });
  });

  if (record.manualIgnored !== undefined && !Array.isArray(record.manualIgnored)) {
    throw new Error("手动忽略列表无效");
  }
  const manualIgnored: GroupingAppRef[] = [];
  const manualKeys = new Set<string>();
  for (const [index, rawRef] of (record.manualIgnored ?? []).entries()) {
    const ref = normalizeRef(rawRef, `手动忽略第 ${index + 1} 项`);
    const key = refKey(ref);
    if (manualKeys.has(key)) continue;
    manualKeys.add(key);
    entryCount += 1;
    if (entryCount > GROUPING_MAX_ENTRIES) throw new Error("应用条目数量超出上限");
    manualIgnored.push(ref);
  }

  /* notes 缺失表示旧文件不管理备注，导入时保持现状；存在则按 kind 解析 */
  let notes: GroupingNote[] | undefined;
  if (record.notes !== undefined) {
    if (!Array.isArray(record.notes)) throw new Error("备注列表无效");
    const appNotes = new Map<string, GroupingAppNote>();
    const shortcutNotes = new Map<string, GroupingShortcutNote>();
    for (const [index, rawNote] of record.notes.entries()) {
      if (!rawNote || typeof rawNote !== "object") {
        throw new Error(`第 ${index + 1} 条备注无效`);
      }
      const noteRecord = rawNote as {
        kind?: unknown;
        source?: unknown;
        key?: unknown;
        path?: unknown;
        note?: unknown;
      };
      const note = typeof noteRecord.note === "string" ? noteRecord.note.trim() : "";
      if (!note) continue;
      if (note.length > GROUPING_MAX_NOTE_LENGTH) {
        throw new Error(`第 ${index + 1} 条备注超过 ${GROUPING_MAX_NOTE_LENGTH} 个字`);
      }
      if (noteRecord.kind === "app") {
        const ref = normalizeRef(
          { source: noteRecord.source, key: noteRecord.key },
          `第 ${index + 1} 条备注`,
        );
        appNotes.set(refKey(ref), { kind: "app", source: ref.source, key: ref.key, note });
      } else if (noteRecord.kind === "shortcut") {
        if (typeof noteRecord.path !== "string" || !noteRecord.path.trim()) {
          throw new Error(`第 ${index + 1} 条备注缺少快捷方式路径`);
        }
        const path = noteRecord.path.trim();
        /* Windows 路径大小写不敏感，去重用小写键，值以后出现的为准 */
        shortcutNotes.set(path.toLowerCase(), { kind: "shortcut", path, note });
      } else {
        throw new Error(`第 ${index + 1} 条备注类型无效`);
      }
      if (appNotes.size + shortcutNotes.size > GROUPING_MAX_ENTRIES) {
        throw new Error("备注数量超出上限");
      }
    }
    notes = [...appNotes.values(), ...shortcutNotes.values()];
  }

  /* restoredAutoIgnored 缺失表示旧文件不管理取消忽略名单 */
  let restoredAutoIgnored: GroupingAppRef[] | undefined;
  if (record.restoredAutoIgnored !== undefined) {
    if (!Array.isArray(record.restoredAutoIgnored)) throw new Error("取消忽略名单无效");
    restoredAutoIgnored = [];
    const seen = new Set<string>();
    for (const [index, rawRef] of record.restoredAutoIgnored.entries()) {
      const ref = normalizeRef(rawRef, `取消忽略第 ${index + 1} 项`);
      const key = refKey(ref);
      if (seen.has(key)) continue;
      seen.add(key);
      entryCount += 1;
      if (entryCount > GROUPING_MAX_ENTRIES) throw new Error("应用条目数量超出上限");
      restoredAutoIgnored.push(ref);
    }
  }

  return {
    app: GROUPING_APP,
    kind: GROUPING_KIND,
    version: GROUPING_VERSION,
    exportedAt: typeof record.exportedAt === "string" ? record.exportedAt : "",
    groups,
    manualIgnored,
    ...(notes === undefined ? {} : { notes }),
    ...(restoredAutoIgnored === undefined ? {} : { restoredAutoIgnored }),
  };
}

function toRef(app: AppRecord): GroupingAppRef {
  const key = groupingKeyForApp(app.source, app.exePath, app.launchPath);
  return { source: app.source, key, name: app.name };
}

/** 从数据库快照构建导出文件；分组顺序即手动排序，空分组保留 */
export function buildGroupingFile(source: GroupingExportSource): GroupingFile {
  return {
    app: GROUPING_APP,
    kind: GROUPING_KIND,
    version: GROUPING_VERSION,
    exportedAt: new Date().toISOString(),
    groups: source.groups.map((group) => ({
      name: group.name,
      apps: group.apps.map(toRef),
    })),
    manualIgnored: source.manualIgnored.map(toRef),
    notes: source.notes,
    restoredAutoIgnored: source.restoredAutoIgnored,
  };
}

export function groupingFileStats(file: GroupingFile): GroupingStats {
  return {
    groups: file.groups.length,
    members: file.groups.reduce((sum, group) => sum + group.apps.length, 0),
    manualIgnored: file.manualIgnored.length,
    notes: file.notes?.length ?? 0,
  };
}
