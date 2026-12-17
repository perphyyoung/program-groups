<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from "vue";
import { version } from "../package.json";
import AccordionSection from "./components/AccordionSection.vue";
import AppRow from "./components/AppRow.vue";
import ConfirmDialog from "./components/ConfirmDialog.vue";
import FilterChip from "./components/FilterChip.vue";
import GroupDialog from "./components/GroupDialog.vue";
import IgnoredRow from "./components/IgnoredRow.vue";
import MissingAppRow from "./components/MissingAppRow.vue";
import RowHeader from "./components/RowHeader.vue";
import AppSidebar from "./components/AppSidebar.vue";
import AppToast from "./components/AppToast.vue";
import RowContextMenu from "./components/RowContextMenu.vue";
import ProgressBar from "./components/ProgressBar.vue";
import SettingsPage from "./components/SettingsPage.vue";
import { filterApps, matchesSearch, type SourceFilter } from "./lib/app-filter";
import {
  APP_SORT_LABELS,
  cycleAppSort,
  sortAppEntries,
  type AppSortKey,
  type AppSortState,
} from "./lib/app-sort";
import { sortGroups } from "./lib/group-order";
import { filterIgnoredItems, groupIgnoredItems, IGNORE_REASON_LABELS } from "./lib/ignored-groups";
import { appNoteKey, shortcutNoteKey } from "./lib/note-keys";
import { iconProgressState, scanProgressState, type ProgressState } from "./lib/progress";
import type { ChangeKind } from "./lib/recent-changes";
import { parseRecentWindowDays, recentChanges } from "./lib/recent-changes";
import {
  buildRowMenu,
  type RowContextRequest,
  type RowMenuItem,
  type RowMenuSpec,
} from "./lib/row-menu";
import type {
  AppEntry,
  AppScope,
  AppSource,
  BackupStats,
  GroupEntry,
  GreenDirEntry,
  GroupingImportPreview,
  GroupSortDirection,
  GroupSortMode,
  IconSettings,
  IconUpdateProgress,
  IgnoredItem,
  IgnoredRestoreItem,
  IgnoreReason,
  ScanProgress,
  ScanSummary,
} from "./lib/types";

type DialogState = { kind: "create" } | { kind: "rename"; group: GroupEntry };

type ConfirmState =
  | { kind: "green"; entry: GreenDirEntry }
  | { kind: "group"; group: GroupEntry }
  | { kind: "missing"; ids: string[]; name?: string }
  | { kind: "backup-import"; filePath: string; stats: BackupStats }
  | { kind: "grouping-import"; filePath: string; stats: GroupingImportPreview };

const apps = ref<AppEntry[]>([]);
const groups = ref<GroupEntry[]>([]);
const missingApps = ref<AppEntry[]>([]);
const missingSelected = ref<Set<string>>(new Set());
const missingCount = computed(() => missingApps.value.length);
const ignoredItems = ref<IgnoredItem[]>([]);
const duplicateItems = ref<IgnoredItem[]>([]);
const openReasons = ref<Set<IgnoreReason>>(new Set());
const manualIgnored = ref<AppEntry[]>([]);
const manualOpen = ref(false);
/** 启动默认停在近期变化：最新鲜的入口；未分组等栏由侧栏切换 */
const scope = ref<AppScope>({ kind: "recent" });
const sourceFilter = ref<SourceFilter>("all");
/** 列排序：null 即原序（收录顺序）；切栏重置，不持久化 */
const appSort = ref<AppSortState | null>(null);
/** 排序变更的单次播报；初始为空，避免加载即播报 */
const sortAnnouncement = ref("");
const missingSourceFilter = ref<SourceFilter>("all");
const includeIgnored = ref(false);
const search = ref("");
const selected = ref<Set<string>>(new Set());
const lastSelectedIndex = ref<number | null>(null);
const dragIds = ref<string[]>([]);
const notes = ref<Record<string, string>>({});
const scanning = ref(false);
const scanProgress = ref<ScanProgress | null>(null);
const showScanProgress = ref(false);
const scanError = ref<string | null>(null);
const iconSettings = ref<IconSettings | null>(null);
const iconUpdating = ref(false);
const iconForce = ref(false);
const iconProgress = ref<IconUpdateProgress | null>(null);
const showIconProgress = ref(false);
const greenDirs = ref<GreenDirEntry[]>([]);
const confirmState = ref<ConfirmState | null>(null);
const confirmBusy = ref(false);
const confirmError = ref<string | null>(null);
const confirmTitle = computed(() => {
  const state = confirmState.value;
  if (!state) return "";
  if (state.kind === "green") return "移除绿色软件目录？";
  if (state.kind === "missing") {
    if (state.ids.length === 1 && state.name) return `删除缺失应用「${state.name}」？`;
    return `删除 ${state.ids.length} 个缺失应用？`;
  }
  if (state.kind === "backup-import") return "导入备份？";
  if (state.kind === "grouping-import") return "导入分组信息？";
  return `删除分组「${state.group.name}」？`;
});
const confirmDescription = computed(() => {
  const state = confirmState.value;
  if (!state) return "";
  if (state.kind === "green") {
    return `移除「${state.entry.dir}」？该目录下 ${state.entry.count} 个应用将被删除，分组归属与备注一并清除。`;
  }
  if (state.kind === "missing") {
    return `将从数据库删除 ${state.ids.length} 个缺失记录，分组归属与备注一并清除；不会删除磁盘文件。`;
  }
  if (state.kind === "backup-import") {
    const stats = state.stats;
    return (
      `备份包含应用 ${stats.apps} 个、分组 ${stats.groups} 个、手动忽略 ${stats.manualIgnored} 个、备注 ${stats.notes} 条。` +
      `导入将覆盖当前全部应用、分组、备注与设置；图标缓存不受影响，可在设置页重建。`
    );
  }
  if (state.kind === "grouping-import") {
    const stats = state.stats;
    const summary = stats.notesIncluded
      ? `文件包含 ${stats.groups} 个分组、${stats.members} 个组内应用、${stats.manualIgnored} 个手动忽略应用、${stats.notes} 条备注。`
      : `文件包含 ${stats.groups} 个分组、${stats.members} 个组内应用、${stats.manualIgnored} 个手动忽略应用。文件不包含备注，当前备注保持不变。`;
    const missing =
      stats.missingApps > 0
        ? `其中 ${stats.missingApps} 个应用当前未安装，导入后会进入「缺失应用」栏，装好后自动回到原分组。`
        : "全部应用当前均可匹配。";
    const overwrite = stats.notesIncluded
      ? "导入会覆盖当前的分组、手动忽略和备注；完整应用列表与图标不受影响。"
      : "导入会覆盖当前的分组和手动忽略；备注、完整应用列表与图标不受影响。";
    return `${summary}${missing}${overwrite}`;
  }
  const count = state.group.count;
  if (count > 0) {
    return `组内 ${count} 个应用会失去这个分组；只属于它的应用会回到未分组。应用不会被卸载，其他分组不受影响。`;
  }
  return "这个分组还没有应用，删除后不可恢复。";
});
const confirmLabel = computed(() => {
  const kind = confirmState.value?.kind;
  if (kind === "backup-import") return "导入备份";
  if (kind === "grouping-import") return "导入分组信息";
  if (kind === "group") return "删除分组";
  if (kind === "missing") return "删除";
  return "移除目录";
});
const confirmBusyLabel = computed(() => {
  const kind = confirmState.value?.kind;
  return kind === "backup-import" || kind === "grouping-import" ? "导入中…" : "删除中…";
});
const targetGroupId = ref("");
const toast = ref<{ message: string; kind: "info" | "error" } | null>(null);
const dialog = ref<DialogState | null>(null);
const dialogError = ref<string | null>(null);
const dialogBusy = ref(false);
const groupMenuId = ref<string | null>(null);
const groupSortMode = ref<GroupSortMode>("manual");
const groupSortDirection = ref<GroupSortDirection>("asc");
const recentWindowDays = ref(7);
const recentWindowDraft = ref("7");
const recentWindowError = ref(false);
/** 变化类型筛选：全部 / 新增 / 恢复 / 缺失；切栏重置，选中类清零自动回全部 */
const recentKindFilter = ref<"all" | ChangeKind>("all");
const sidebar = useTemplateRef<{ focusUngrouped: () => void }>("sidebar");
const menuItems = ref<RowMenuItem[]>([]);
const contextMenu = useTemplateRef<{
  openAt: (x: number, y: number, anchor: HTMLElement | null) => void;
  close: (restoreFocus?: boolean) => void;
}>("contextMenu");
let menuSeq = 0;
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let progressTimer: ReturnType<typeof setTimeout> | null = null;
let iconProgressTimer: ReturnType<typeof setTimeout> | null = null;
let unsubscribeScan: (() => void) | null = null;
let unsubscribeIcons: (() => void) | null = null;

const ungroupedCount = computed(
  () => apps.value.filter((item) => item.groupIds.length === 0).length,
);
const sourceCounts = computed(() => {
  const counts: Record<AppSource, number> = { start: 0, store: 0, green: 0 };
  for (const app of apps.value) {
    if (app.groupIds.length === 0) counts[app.source] += 1;
  }
  return counts;
});
const visibleSources = computed(() =>
  (["start", "store", "green"] as AppSource[]).filter((source) => sourceCounts.value[source] > 0),
);
const missingSourceCounts = computed(() => {
  const counts: Record<AppSource, number> = { start: 0, store: 0, green: 0 };
  for (const app of missingApps.value) counts[app.source] += 1;
  return counts;
});
const visibleMissingSources = computed(() =>
  (["start", "store", "green"] as AppSource[]).filter(
    (source) => missingSourceCounts.value[source] > 0,
  ),
);
const showSourceFilter = computed(
  () =>
    (scope.value.kind === "ungrouped" && visibleSources.value.length >= 2) ||
    (scope.value.kind === "missing" && visibleMissingSources.value.length >= 2),
);
watch(sourceCounts, (counts) => {
  if (sourceFilter.value !== "all" && counts[sourceFilter.value] === 0) {
    sourceFilter.value = "all";
  }
});
watch(missingSourceCounts, (counts) => {
  if (missingSourceFilter.value !== "all" && counts[missingSourceFilter.value] === 0) {
    missingSourceFilter.value = "all";
  }
});
const sourceOptions = computed(() => {
  if (scope.value.kind === "missing") {
    return [
      { value: "all" as const, label: "全部", count: missingApps.value.length },
      ...visibleMissingSources.value.map((source) => ({
        value: source,
        label: source,
        count: missingSourceCounts.value[source],
      })),
    ];
  }
  return [
    { value: "all" as const, label: "全部", count: ungroupedCount.value },
    ...visibleSources.value.map((source) => ({
      value: source,
      label: source,
      count: sourceCounts.value[source],
    })),
  ];
});
const activeSourceFilter = computed<SourceFilter>({
  get: () => (scope.value.kind === "missing" ? missingSourceFilter.value : sourceFilter.value),
  set: (value) => {
    if (scope.value.kind === "missing") missingSourceFilter.value = value;
    else sourceFilter.value = value;
  },
});
const selectedCount = computed(() => selected.value.size);
/** 扫描与图标更新共用同一进度条；两者互斥，不会同时出现 */
const activeProgress = computed<ProgressState | null>(() => {
  if (scanning.value && showScanProgress.value) return scanProgressState(scanProgress.value);
  if (iconUpdating.value && showIconProgress.value) {
    return iconProgressState(iconProgress.value, iconForce.value);
  }
  return null;
});
const ignoredCount = computed(() => ignoredItems.value.length + manualIgnored.value.length);
const manualIgnoredIds = computed(() => new Set(manualIgnored.value.map((app) => app.id)));
const menuLabel = computed(() => (groupMenuId.value ? "分组操作" : "行操作"));
const sortedGroups = computed(() =>
  sortGroups(groups.value, groupSortMode.value, groupSortDirection.value),
);

/** 近期变化全量三类，供侧栏计数与列表共用；不受搜索影响 */
const recentGroups = computed(() => {
  const changes = recentChanges(apps.value, missingApps.value, recentWindowDays.value);
  void window.api.log(
    "debug",
    `[recent] added=${changes.added.length} restored=${changes.restored.length} ` +
      `missing=${changes.missing.length} days=${recentWindowDays.value}`,
  );
  return changes;
});
const recentTotal = computed(
  () =>
    recentGroups.value.added.length +
    recentGroups.value.restored.length +
    recentGroups.value.missing.length,
);
/** 近期变化列表：类型筛选与搜索词同时生效 */
const recentFiltered = computed(() => {
  const keyword = search.value;
  const kind = recentKindFilter.value;
  const matches = (app: AppEntry) => matchesSearch(app, keyword, (item) => appNote(item.id));
  const pick = (list: AppEntry[], kindOf: ChangeKind) =>
    kind === "all" || kind === kindOf ? list.filter(matches) : [];
  return {
    added: pick(recentGroups.value.added, "added"),
    restored: pick(recentGroups.value.restored, "restored"),
    missing: pick(recentGroups.value.missing, "missing"),
  };
});
const recentVisibleTotal = computed(
  () =>
    recentFiltered.value.added.length +
    recentFiltered.value.restored.length +
    recentFiltered.value.missing.length,
);

/** 类型筛选 chips：全部 + 计数非空的类；计数不随搜索变化（对齐来源筛选） */
const recentKindOptions = computed(() => {
  const counts: Record<ChangeKind, number> = {
    added: recentGroups.value.added.length,
    restored: recentGroups.value.restored.length,
    missing: recentGroups.value.missing.length,
  };
  const kinds = (["added", "restored", "missing"] as ChangeKind[]).filter(
    (kind) => counts[kind] > 0,
  );
  return [
    { kind: "all" as const, label: "全部", count: recentTotal.value },
    ...kinds.map((kind) => ({
      kind,
      label: kind === "added" ? "新增" : kind === "restored" ? "恢复" : "缺失",
      count: counts[kind],
    })),
  ];
});
const recentKindVisible = computed(() => recentKindOptions.value.length >= 3);
watch(
  () => recentKindOptions.value,
  (options) => {
    if (
      recentKindFilter.value !== "all" &&
      !options.some((o) => o.kind === recentKindFilter.value)
    ) {
      recentKindFilter.value = "all";
    }
  },
);

/** 渲染管线：过滤 → 列排序（稳定）；原序 = 收录顺序（db rowid） */
const filteredApps = computed(() =>
  sortAppEntries(
    filterApps(
      apps.value,
      scope.value,
      search.value,
      (app) => appNote(app.id),
      scope.value.kind === "ungrouped" ? sourceFilter.value : "all",
    ),
    appSort.value,
    (app) => appNote(app.id),
  ),
);

const filteredMissing = computed(() =>
  missingApps.value
    .filter(
      (app) =>
        (missingSourceFilter.value === "all" || app.source === missingSourceFilter.value) &&
        matchesSearch(app, search.value, (item) => appNote(item.id)),
    )
    .toSorted((a, b) => a.name.localeCompare(b.name, "zh-CN")),
);
const missingAllSelected = computed(
  () =>
    filteredMissing.value.length > 0 &&
    filteredMissing.value.every((app) => missingSelected.value.has(app.id)),
);
const missingSomeSelected = computed(
  () =>
    !missingAllSelected.value &&
    filteredMissing.value.some((app) => missingSelected.value.has(app.id)),
);

const ignoredGroups = computed(() =>
  groupIgnoredItems([...ignoredItems.value, ...duplicateItems.value], search.value, (item) =>
    shortcutNote(item.launchPath),
  ),
);

const manualIgnoredMatches = computed(() => {
  const keyword = search.value.trim().toLowerCase();
  return manualIgnored.value
    .filter(
      (app) =>
        !keyword ||
        app.name.toLowerCase().includes(keyword) ||
        app.exePath.toLowerCase().includes(keyword) ||
        appNote(app.id).toLowerCase().includes(keyword),
    )
    .toSorted((a, b) => a.name.localeCompare(b.name, "zh-CN"));
});

/** 全部应用栏的已忽略项：只在勾选后参与展示与搜索，重复项不列入 */
const ignoredMatches = computed(() =>
  includeIgnored.value && scope.value.kind === "all"
    ? filterIgnoredItems(ignoredItems.value, search.value, (item) => shortcutNote(item.launchPath))
    : [],
);

/** 全部应用栏勾选后展示的已忽略项总数：规则过滤项 + 手动忽略应用 */
const allIgnoredTotal = computed(() =>
  includeIgnored.value && scope.value.kind === "all"
    ? ignoredMatches.value.length + manualIgnoredMatches.value.length
    : 0,
);

const currentTitle = computed(() => {
  const current = scope.value;
  if (current.kind === "recent") return "近期变化";
  if (current.kind === "all") return "全部应用";
  if (current.kind === "ungrouped") return "未分组";
  if (current.kind === "ignored") return "已忽略";
  if (current.kind === "missing") return "缺失应用";
  if (current.kind === "settings") return "设置";
  return groups.value.find((group) => group.id === current.groupId)?.name ?? "分组";
});

const emptyText = computed(() => {
  if (search.value.trim()) {
    return includeIgnored.value && scope.value.kind === "all"
      ? "没有匹配的应用或已忽略项"
      : "没有匹配的应用";
  }
  if (scope.value.kind === "ungrouped") return "所有应用都已归类";
  if (scope.value.kind === "ignored") return "没有被忽略的应用";
  if (scope.value.kind === "missing") {
    return missingApps.value.length > 0 ? "没有匹配的应用" : "没有缺失应用";
  }
  if (scope.value.kind === "group") return "这个分组还没有应用，把应用拖进来";
  return "没有找到可启动的应用，点击刷新重试";
});

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  /* Electron IPC 会把主进程错误包成 "Error invoking remote method 'x': Error: ..." */
  return message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/u, "");
}

function showToast(message: string, kind: "info" | "error"): void {
  /* 界面提示统一进日志：排查界面问题按 [toast] 检索，错误提示记 warn */
  void window.api.log(kind === "error" ? "warn" : "debug", `[toast] ${message}`);
  toast.value = { message, kind };
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.value = null;
  }, 3600);
}

function groupName(groupId: string): string {
  return groups.value.find((group) => group.id === groupId)?.name ?? "分组";
}

function groupNamesOf(app: AppEntry): string[] {
  return app.groupIds
    .map((groupId) => groups.value.find((group) => group.id === groupId)?.name)
    .filter((name): name is string => Boolean(name));
}

/** 搜索时强制展开命中组，清空搜索后恢复手动状态 */
function isGroupOpen(reason: IgnoreReason): boolean {
  return search.value.trim() !== "" || openReasons.value.has(reason);
}

function toggleGroup(reason: IgnoreReason): void {
  const next = new Set(openReasons.value);
  if (next.has(reason)) next.delete(reason);
  else next.add(reason);
  openReasons.value = next;
}

async function revealShortcutPath(path: string): Promise<void> {
  try {
    const result = await window.api.revealShortcut(path);
    if (!result.ok) showToast(`打开失败：${result.error ?? "未知错误"}`, "error");
  } catch (error) {
    showToast(errorMessage(error), "error");
  }
}

async function revealShortcut(item: IgnoredItem): Promise<void> {
  if (!item.shortcutPath) return;
  await revealShortcutPath(item.shortcutPath);
}

async function revealPath(path: string): Promise<void> {
  try {
    const result = await window.api.revealPath(path);
    if (!result.ok) showToast(`打开失败：${result.error ?? "未知错误"}`, "error");
  } catch (error) {
    showToast(errorMessage(error), "error");
  }
}

async function runShortcut(item: IgnoredItem): Promise<void> {
  try {
    const result =
      item.launchKind === "aumid"
        ? await window.api.launchStore(item.launchPath)
        : await window.api.launchShortcut(item.launchPath);
    if (!result.ok) showToast(`启动失败：${result.error ?? "未知错误"}`, "error");
  } catch (error) {
    showToast(errorMessage(error), "error");
  }
}

function appMenuSpec(app: AppEntry): RowMenuSpec {
  return {
    paths: {
      run: app.launchPath,
      target: app.exePath,
      link: app.launchKind === "lnk" ? app.launchPath : null,
    },
    canRun: app.launchKind === "aumid",
    actions: {
      run: () => void launch(app),
      revealTarget: () => void revealPath(app.exePath),
      revealLink: () => {
        if (app.launchKind === "lnk") void revealShortcutPath(app.launchPath);
      },
    },
  };
}

function shortcutMenuSpec(item: IgnoredItem): RowMenuSpec {
  return {
    paths: {
      run: item.launchPath,
      target: item.target || null,
      link: item.shortcutPath ?? null,
    },
    canRun: item.launchKind === "aumid",
    actions: {
      run: () => void runShortcut(item),
      revealTarget: () => {
        if (item.target) void revealPath(item.target);
      },
      revealLink: () => void revealShortcut(item),
    },
  };
}

async function openRowMenu(request: RowContextRequest, spec: RowMenuSpec): Promise<void> {
  const seq = ++menuSeq;
  groupMenuId.value = null;
  contextMenu.value?.close(false);
  let exists = {
    run: spec.paths.run !== null,
    target: spec.paths.target !== null,
    link: spec.paths.link !== null,
  };
  try {
    exists = await window.api.checkPaths(spec.paths);
  } catch {
    /* 路径检查失败时按路径存在处理，点击后再给出失败提示 */
  }
  if (spec.canRun) exists.run = true;
  if (seq !== menuSeq) return;
  menuItems.value = buildRowMenu(spec.paths, exists, spec.actions);
  await nextTick();
  if (seq !== menuSeq) return;
  contextMenu.value?.openAt(request.x, request.y, request.anchor);
}

async function manualIgnore(app: AppEntry): Promise<void> {
  try {
    await window.api.manualIgnore(app.id);
    clearSelection();
    await load();
    showToast(`已手动忽略「${app.name}」`, "info");
  } catch (error) {
    showToast(errorMessage(error), "error");
  }
}

function ignoredPayloadForApp(app: AppEntry): IgnoredRestoreItem {
  return {
    id: app.id,
    name: app.name,
    source: app.source,
    launchKind: app.launchKind,
    launchPath: app.launchPath,
    exePath: app.exePath,
  };
}

function ignoredPayloadForItem(item: IgnoredItem): IgnoredRestoreItem {
  return {
    id: item.id ?? "",
    name: item.name,
    source: item.source,
    launchKind: item.launchKind,
    launchPath: item.launchPath,
    /* Store 忽略项的 target 是 AUMID，不能当 exe 路径 */
    exePath: item.source === "store" ? "" : item.target,
    ...(item.shortcutPath ? { shortcutPath: item.shortcutPath } : {}),
  };
}

async function restoreIgnored(payload: IgnoredRestoreItem, groupId?: string): Promise<void> {
  try {
    await window.api.restoreIgnored(payload, groupId);
    ignoredItems.value = ignoredItems.value.filter((row) => row.id !== payload.id);
    await load();
    showToast(
      groupId
        ? `已恢复「${payload.name}」并加入「${groupName(groupId)}」`
        : `已恢复「${payload.name}」`,
      "info",
    );
  } catch (error) {
    showToast(errorMessage(error), "error");
  }
}

async function onDropIgnored(groupId: string, raw: string): Promise<void> {
  let payload: IgnoredRestoreItem;
  try {
    payload = JSON.parse(raw) as IgnoredRestoreItem;
  } catch {
    showToast("拖拽数据解析失败", "error");
    return;
  }
  await restoreIgnored(payload, groupId);
}

function onDragEnd(): void {
  dragIds.value = [];
}

function appNote(appId: string): string {
  return notes.value[appNoteKey(appId)] ?? "";
}

function shortcutNote(shortcutPath: string): string {
  return notes.value[shortcutNoteKey(shortcutPath)] ?? "";
}

async function saveNote(key: string, note: string): Promise<void> {
  try {
    await window.api.setNote(key, note);
    const next = { ...notes.value };
    if (note) next[key] = note;
    else delete next[key];
    notes.value = next;
  } catch (error) {
    showToast(errorMessage(error), "error");
  }
}

function saveAppNote(appId: string, note: string): Promise<void> {
  return saveNote(appNoteKey(appId), note);
}

function saveShortcutNote(shortcutPath: string, note: string): Promise<void> {
  return saveNote(shortcutNoteKey(shortcutPath), note);
}

function reasonLabel(reason: IgnoreReason): string {
  return IGNORE_REASON_LABELS[reason];
}

function selectScope(next: AppScope): void {
  scope.value = next;
  sourceFilter.value = "all";
  missingSourceFilter.value = "all";
  recentKindFilter.value = "all";
  appSort.value = null;
  sortAnnouncement.value = "";
  clearSelection();
  clearMissingSelection();
  if (next.kind === "settings") void loadIconSettings();
}

/** 表头三态循环 + 一次性播报；焦点留在被点击的表头按钮 */
function onSortChange(key: AppSortKey): void {
  appSort.value = cycleAppSort(appSort.value, key);
  sortAnnouncement.value = appSort.value
    ? `已按${APP_SORT_LABELS[key]}${appSort.value.dir === "asc" ? "升序" : "降序"}排序`
    : "已恢复原序";
}

/** invoker commands 接线（sortable-table 指南）；兜底 click 监听在 RowHeader 内注册 */
function onSortCommand(event: CommandEvent): void {
  if (event.command !== "--sort") return;
  onSortChange((event.source as HTMLElement).dataset.sort as AppSortKey);
}

const appListCaption = computed(() => {
  if (scope.value.kind === "group") {
    return `分组「${groupName(scope.value.groupId)}」的列表`;
  }
  return scope.value.kind === "all" ? "全部应用列表" : "未分组列表";
});

function ensureTargetGroup(): void {
  if (!targetGroupId.value || !groups.value.some((group) => group.id === targetGroupId.value)) {
    targetGroupId.value = sortedGroups.value[0]?.id ?? "";
  }
}

async function load(): Promise<void> {
  const data = await window.api.loadLibrary();
  apps.value = data.apps;
  manualIgnored.value = data.manualIgnored;
  notes.value = data.notes;
  groupSortMode.value = data.groupSortMode;
  groupSortDirection.value = data.groupSortDirection;
  recentWindowDays.value = data.recentWindowDays;
  recentWindowDraft.value = String(data.recentWindowDays);
  groups.value = data.groups;
  missingApps.value = data.missing;
  const missingIds = new Set(data.missing.map((item) => item.id));
  missingSelected.value = new Set(
    Array.from(missingSelected.value).filter((id) => missingIds.has(id)),
  );
  ensureTargetGroup();
}

async function loadGroups(): Promise<void> {
  const data = await window.api.loadGroups();
  groups.value = data.groups;
  ensureTargetGroup();
  const groupIdsByApp = new Map<string, string[]>();
  for (const membership of data.memberships) {
    const ids = groupIdsByApp.get(membership.appId) ?? [];
    ids.push(membership.groupId);
    groupIdsByApp.set(membership.appId, ids);
  }
  apps.value = apps.value.map((app) => {
    app.groupIds = groupIdsByApp.get(app.id) ?? [];
    return app;
  });
}

async function setGroupSortMode(mode: GroupSortMode): Promise<void> {
  if (mode === groupSortMode.value) return;
  const previous = groupSortMode.value;
  groupSortMode.value = mode;
  ensureTargetGroup();
  try {
    await window.api.setGroupSortMode(mode);
  } catch (error) {
    groupSortMode.value = previous;
    ensureTargetGroup();
    showToast(`保存排序方式失败：${errorMessage(error)}`, "error");
  }
}

async function setGroupSortDirection(direction: GroupSortDirection): Promise<void> {
  if (direction === groupSortDirection.value) return;
  const previous = groupSortDirection.value;
  groupSortDirection.value = direction;
  try {
    await window.api.setGroupSortDirection(direction);
  } catch (error) {
    groupSortDirection.value = previous;
    showToast(`保存排序方向失败：${errorMessage(error)}`, "error");
  }
}

/** 近期变化天数：blur / Enter 提交；非法值行内报错，Esc 恢复当前值 */
function onWindowInput(event: Event): void {
  const input = event.target;
  if (!(input instanceof HTMLInputElement)) return;
  recentWindowDraft.value = input.value;
  recentWindowError.value = false;
}

function resetWindowDraft(): void {
  recentWindowDraft.value = String(recentWindowDays.value);
  recentWindowError.value = false;
}

async function commitWindowDays(): Promise<void> {
  const parsed = parseRecentWindowDays(recentWindowDraft.value);
  if (parsed === null) {
    recentWindowError.value = true;
    return;
  }
  recentWindowError.value = false;
  if (parsed === recentWindowDays.value) return;
  const previous = recentWindowDays.value;
  recentWindowDays.value = parsed;
  try {
    await window.api.setRecentWindowDays(parsed);
  } catch (error) {
    recentWindowDays.value = previous;
    recentWindowDraft.value = String(previous);
    showToast(`保存天数失败：${errorMessage(error)}`, "error");
  }
}

async function reorderGroups(ids: string[]): Promise<void> {
  if (groupSortMode.value !== "manual") return;
  const previous = groups.value;
  const byId = new Map(groups.value.map((group) => [group.id, group]));
  const next = ids
    .map((id, index) => {
      const group = byId.get(id);
      return group ? { ...group, sort: index + 1 } : null;
    })
    .filter((group): group is GroupEntry => group !== null);
  if (next.length !== groups.value.length) return;

  groups.value = next;
  try {
    await window.api.reorderGroups(ids);
  } catch (error) {
    groups.value = previous;
    showToast(`排序失败：${errorMessage(error)}`, "error");
  }
}

async function runScanAction(
  phase: ScanProgress["phase"],
  task: () => Promise<ScanSummary>,
  onDone: (summary: ScanSummary) => Promise<void> | void,
): Promise<void> {
  if (scanning.value) return;
  scanning.value = true;
  scanError.value = null;
  scanProgress.value = { phase, done: 0, total: 0 };
  if (progressTimer) clearTimeout(progressTimer);
  progressTimer = setTimeout(() => {
    if (scanning.value) showScanProgress.value = true;
  }, 150);
  try {
    const summary = await task();
    await onDone(summary);
  } catch (error) {
    scanError.value = errorMessage(error);
  } finally {
    scanning.value = false;
    scanProgress.value = null;
    showScanProgress.value = false;
    if (progressTimer) clearTimeout(progressTimer);
    progressTimer = null;
  }
}

async function scan(): Promise<void> {
  await runScanAction(
    "start-menu",
    () => window.api.scanLibrary(),
    async (summary) => {
      ignoredItems.value = summary.ignoredItems;
      duplicateItems.value = summary.duplicateItems;
      if (summary.changed) await load();
      await loadGreenDirs();
      showToast(
        `扫描完成：新增 ${summary.added}，缺失 ${summary.missing}，忽略 ${summary.ignored}，重复 ${summary.duplicate}`,
        "info",
      );
    },
  );
}

/** 选择或移除绿色目录后只重扫 green，不重复扫开始菜单与 Store */
async function scanGreen(): Promise<void> {
  await runScanAction(
    "green",
    () => window.api.scanGreen(),
    async (summary) => {
      if (summary.changed) await load();
      await loadGreenDirs();
      showToast(`绿色软件扫描完成：新增 ${summary.added}，缺失 ${summary.missing}`, "info");
    },
  );
}

function onScanProgress(progress: ScanProgress): void {
  scanProgress.value = progress;
}

async function loadIconSettings(): Promise<void> {
  try {
    iconSettings.value = await window.api.iconSettings();
  } catch (error) {
    showToast(`读取图标缓存状态失败：${errorMessage(error)}`, "error");
  }
}

async function loadGreenDirs(): Promise<void> {
  try {
    greenDirs.value = await window.api.listGreenDirs();
  } catch (error) {
    showToast(`读取绿色软件目录失败：${errorMessage(error)}`, "error");
  }
}

async function pickGreenDir(): Promise<void> {
  try {
    greenDirs.value = await window.api.pickGreenDir();
    await scanGreen();
  } catch (error) {
    showToast(`选择绿色软件目录失败：${errorMessage(error)}`, "error");
  }
}

function requestRemoveGreen(entry: GreenDirEntry): void {
  confirmError.value = null;
  confirmState.value = { kind: "green", entry };
}

function closeConfirm(): void {
  if (confirmBusy.value) return;
  confirmState.value = null;
  confirmError.value = null;
}

async function confirmAction(): Promise<void> {
  const current = confirmState.value;
  if (!current || confirmBusy.value) return;
  confirmBusy.value = true;
  confirmError.value = null;
  try {
    if (current.kind === "green") {
      const result = await window.api.removeGreenDir(current.entry.dir);
      greenDirs.value = result.dirs;
      await load();
      await loadIconSettings();
      showToast(`已移除绿色软件目录，删除 ${result.deleted} 个应用`, "info");
    } else if (current.kind === "missing") {
      /* ids 来自 ref 深层代理，IPC 结构化克隆会失败，传纯数组副本 */
      const deleted = await window.api.deleteMissingApps([...current.ids]);
      missingSelected.value = new Set();
      await load();
      showToast(`已删除 ${deleted} 个缺失应用`, "info");
    } else if (current.kind === "backup-import") {
      const counts = await window.api.backupApplyImport(current.filePath);
      await load();
      showToast(`备份已导入：应用 ${counts.apps} · 分组 ${counts.groups}`, "info");
      /* 换机场景磁盘与备份不一致，导入后立即扫描对账缺失 */
      void scan();
    } else if (current.kind === "grouping-import") {
      const result = await window.api.groupingApplyImport(current.filePath);
      await load();
      const parts = [`已导入 ${result.groups} 个分组`, `${result.members} 个应用`];
      if (result.notesIncluded) parts.push(`${result.notes} 条备注`);
      const missing = result.missingCreated > 0 ? `；${result.missingCreated} 个应用记为缺失` : "";
      showToast(`${parts.join("、")}${missing}`, "info");
    } else {
      await window.api.deleteGroup(current.group.id);
      if (scope.value.kind === "group" && scope.value.groupId === current.group.id) {
        scope.value = { kind: "ungrouped" };
        clearSelection();
      }
      await loadGroups();
      showToast(`已删除分组「${current.group.name}」`, "info");
    }
    confirmState.value = null;
    if (current.kind === "group") {
      await nextTick();
      sidebar.value?.focusUngrouped();
    }
  } catch (error) {
    confirmError.value = errorMessage(error);
  } finally {
    confirmBusy.value = false;
  }
}

const backupWorking = ref(false);

async function exportBackup(): Promise<void> {
  if (backupWorking.value) return;
  backupWorking.value = true;
  try {
    const result = await window.api.backupExport();
    if (result.path) showToast("备份已导出", "info");
  } catch (error) {
    showToast(`导出备份失败：${errorMessage(error)}`, "error");
  } finally {
    backupWorking.value = false;
  }
}

/** 选好备份文件后走确认弹窗，确认动作在 confirmAction 的 backup-import 分支 */
async function importBackup(): Promise<void> {
  if (backupWorking.value) return;
  backupWorking.value = true;
  try {
    const picked = await window.api.backupPickImport();
    void window.api.log(
      "debug",
      `[backup] pick 返回 ${picked ? `filePath=${picked.filePath}` : "null"}`,
    );
    if (!picked) return;
    confirmError.value = null;
    confirmState.value = {
      kind: "backup-import",
      filePath: picked.filePath,
      stats: picked.stats,
    };
    void window.api.log("debug", "[backup] confirmState 已设置，确认弹窗应已打开");
  } catch (error) {
    showToast(`导入备份失败：${errorMessage(error)}`, "error");
  } finally {
    backupWorking.value = false;
  }
}

async function exportGrouping(): Promise<void> {
  if (backupWorking.value) return;
  backupWorking.value = true;
  try {
    const result = await window.api.groupingExport();
    if (result.path) showToast("分组信息已导出", "info");
  } catch (error) {
    showToast(`导出分组信息失败：${errorMessage(error)}`, "error");
  } finally {
    backupWorking.value = false;
  }
}

/** 选好分组信息文件后走确认弹窗，确认动作在 confirmAction 的 grouping-import 分支 */
async function importGrouping(): Promise<void> {
  if (backupWorking.value) return;
  backupWorking.value = true;
  try {
    const picked = await window.api.groupingPickImport();
    if (!picked) return;
    confirmError.value = null;
    confirmState.value = {
      kind: "grouping-import",
      filePath: picked.filePath,
      stats: picked.stats,
    };
  } catch (error) {
    showToast(`导入分组信息失败：${errorMessage(error)}`, "error");
  } finally {
    backupWorking.value = false;
  }
}

async function updateIcons(force: boolean): Promise<void> {
  if (iconUpdating.value) return;
  iconUpdating.value = true;
  iconForce.value = force;
  iconProgress.value = null;
  if (iconProgressTimer) clearTimeout(iconProgressTimer);
  iconProgressTimer = setTimeout(() => {
    if (iconUpdating.value) showIconProgress.value = true;
  }, 150);
  try {
    await window.api.updateIcons({ force });
    showIconProgress.value = false;
    await load();
    await loadIconSettings();
    showToast(force ? "图标缓存已重建" : "图标缓存已更新", "info");
  } catch (error) {
    showToast(`更新图标失败：${errorMessage(error)}`, "error");
  } finally {
    iconUpdating.value = false;
    iconProgress.value = null;
    showIconProgress.value = false;
    if (iconProgressTimer) clearTimeout(iconProgressTimer);
    iconProgressTimer = null;
  }
}

function onIconProgress(progress: IconUpdateProgress): void {
  iconProgress.value = progress;
}

function clearSelection(): void {
  selected.value = new Set();
  lastSelectedIndex.value = null;
}

function clearMissingSelection(): void {
  missingSelected.value = new Set();
}

function toggleMissing(app: AppEntry): void {
  const next = new Set(missingSelected.value);
  if (next.has(app.id)) next.delete(app.id);
  else next.add(app.id);
  missingSelected.value = next;
}

function toggleMissingAll(): void {
  missingSelected.value = missingAllSelected.value
    ? new Set()
    : new Set(filteredMissing.value.map((app) => app.id));
}

function requestDeleteMissingApps(ids: string[], name?: string): void {
  if (ids.length === 0) return;
  confirmError.value = null;
  confirmState.value = { kind: "missing", ids, name };
}

function onSelect(app: AppEntry, event: MouseEvent, list: AppEntry[] = filteredApps.value): void {
  const index = list.findIndex((item) => item.id === app.id);
  const next = new Set(selected.value);
  if (event.shiftKey && lastSelectedIndex.value !== null) {
    const start = Math.min(lastSelectedIndex.value, index);
    const end = Math.max(lastSelectedIndex.value, index);
    for (let i = start; i <= end; i += 1) {
      const item = list[i];
      if (item) next.add(item.id);
    }
    lastSelectedIndex.value = index;
  } else if (event.ctrlKey || event.metaKey) {
    if (next.has(app.id)) next.delete(app.id);
    else next.add(app.id);
    lastSelectedIndex.value = index;
  } else if (next.has(app.id)) {
    /* 再次点击已选中行：取消该行选中 */
    next.delete(app.id);
    lastSelectedIndex.value = index;
  } else {
    next.clear();
    next.add(app.id);
    lastSelectedIndex.value = index;
  }
  selected.value = next;
}

function toggleSelect(app: AppEntry, list: AppEntry[] = filteredApps.value): void {
  const next = new Set(selected.value);
  if (next.has(app.id)) next.delete(app.id);
  else next.add(app.id);
  selected.value = next;
  lastSelectedIndex.value = list.findIndex((item) => item.id === app.id);
}

async function launch(app: AppEntry): Promise<void> {
  const result = await window.api.launchApp(app.id);
  if (!result.ok) {
    showToast(`启动失败：${result.error ?? "未知错误"}`, "error");
    await load();
  }
}

async function assignTo(groupId: string): Promise<void> {
  if (!groupId || selected.value.size === 0) return;
  try {
    await window.api.addMembers(Array.from(selected.value), groupId);
    const name = groupName(groupId);
    clearSelection();
    await loadGroups();
    showToast(`已加入「${name}」`, "info");
  } catch (error) {
    showToast(errorMessage(error), "error");
  }
}

async function removeFromCurrentGroup(): Promise<void> {
  if (scope.value.kind !== "group" || selected.value.size === 0) return;
  try {
    await window.api.removeMembers(Array.from(selected.value), scope.value.groupId);
    clearSelection();
    await loadGroups();
    showToast("已移出分组", "info");
  } catch (error) {
    showToast(errorMessage(error), "error");
  }
}

async function onDropApps(groupId: string, appIds: string[]): Promise<void> {
  try {
    const hadManual = appIds.some((id) => manualIgnoredIds.value.has(id));
    await window.api.addMembers(appIds, groupId);
    clearSelection();
    if (hadManual) await load();
    else await loadGroups();
    showToast(`已加入「${groupName(groupId)}」`, "info");
  } catch (error) {
    showToast(errorMessage(error), "error");
  }
}

function onDragStart(app: AppEntry, event: DragEvent): void {
  const ids = selected.value.has(app.id) ? Array.from(selected.value) : [app.id];
  if (!selected.value.has(app.id)) selected.value = new Set([app.id]);
  dragIds.value = ids;
  event.dataTransfer?.setData("application/x-pg-apps", JSON.stringify(ids));
  if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
}

function onMenuClose(): void {
  groupMenuId.value = null;
}

function openCreate(): void {
  dialogError.value = null;
  dialog.value = { kind: "create" };
}

function openRename(group: GroupEntry): void {
  dialogError.value = null;
  dialog.value = { kind: "rename", group };
}

function requestDeleteGroup(group: GroupEntry): void {
  confirmError.value = null;
  confirmState.value = { kind: "group", group };
}

function closeDialog(): void {
  if (dialogBusy.value) return;
  dialog.value = null;
  dialogError.value = null;
}

function openGroupMenu(group: GroupEntry, request: RowContextRequest): void {
  menuSeq += 1;
  groupMenuId.value = group.id;
  menuItems.value = [
    {
      label: "重命名分组",
      disabled: false,
      separatorAfter: true,
      run: () => openRename(group),
    },
    {
      label: "删除分组",
      disabled: false,
      danger: true,
      run: () => requestDeleteGroup(group),
    },
  ];
  void nextTick(() => contextMenu.value?.openAt(request.x, request.y, request.anchor));
}

async function confirmDialog(name: string): Promise<void> {
  const current = dialog.value;
  if (!current || dialogBusy.value) return;
  dialogBusy.value = true;
  dialogError.value = null;
  try {
    if (current.kind === "create") {
      const created = await window.api.createGroup(name);
      await loadGroups();
      targetGroupId.value = created.id;
    } else {
      await window.api.renameGroup(current.group.id, name);
      await loadGroups();
    }
    dialog.value = null;
  } catch (error) {
    dialogError.value = errorMessage(error);
  } finally {
    dialogBusy.value = false;
  }
}

onMounted(async () => {
  unsubscribeScan = window.api.onScanProgress(onScanProgress);
  unsubscribeIcons = window.api.onIconProgress(onIconProgress);
  try {
    await load();
    await loadGreenDirs();
  } catch (error) {
    showToast(`读取数据失败：${errorMessage(error)}`, "error");
  }
  await scan();
});

onBeforeUnmount(() => {
  unsubscribeScan?.();
  unsubscribeIcons?.();
  if (toastTimer) clearTimeout(toastTimer);
  if (progressTimer) clearTimeout(progressTimer);
  if (iconProgressTimer) clearTimeout(iconProgressTimer);
});
</script>

<template>
  <div class="flex h-full flex-col bg-[#0b0d12]">
    <div v-if="scanError" role="alert" class="fixed inset-x-0 top-3 z-40 flex justify-center px-4">
      <div
        class="flex w-full max-w-xl items-start gap-3 rounded-xl border border-rose-500/40 bg-[#2a1216] px-4 py-3 text-sm text-rose-200 shadow-2xl"
      >
        <span class="min-w-0 flex-1">扫描失败：{{ scanError }}</span>
        <button
          type="button"
          class="shrink-0 rounded-md px-2 py-0.5 text-xs text-rose-300 transition hover:bg-white/10 hover:text-rose-100"
          @click="scanError = null"
        >
          关闭
        </button>
      </div>
    </div>

    <div class="flex min-h-0 flex-1">
      <AppSidebar
        ref="sidebar"
        :groups="sortedGroups"
        :sort-mode="groupSortMode"
        :sort-direction="groupSortDirection"
        :recent-count="recentTotal"
        :total-count="apps.length"
        :ungrouped-count="ungroupedCount"
        :ignored-count="ignoredCount"
        :missing-count="missingCount"
        :active="scope"
        :scanning="scanning"
        :dragging="dragIds.length > 0"
        :menu-open-group-id="groupMenuId"
        @select="selectScope"
        @create="openCreate"
        @menu="openGroupMenu"
        @sort-mode-change="setGroupSortMode"
        @sort-direction-change="setGroupSortDirection"
        @reorder="reorderGroups"
        @drop-apps="onDropApps"
        @drop-ignored="onDropIgnored"
      />

      <main class="relative flex min-w-0 flex-1 flex-col">
        <header
          class="relative flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-white/10 px-5 py-2.5"
        >
          <h1 class="shrink-0 text-base font-semibold text-slate-100">{{ currentTitle }}</h1>
          <span
            v-if="scope.kind === 'settings'"
            class="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 text-xs tabular-nums text-slate-500"
          >
            Program Groups v{{ version }}
          </span>
          <div
            v-if="scope.kind === 'recent'"
            class="flex items-center gap-1.5 text-xs text-slate-400"
          >
            <label for="recent-window-days">最近</label>
            <input
              id="recent-window-days"
              type="number"
              min="1"
              max="365"
              step="1"
              class="h-6 w-14 rounded-md border border-white/10 bg-white/5 px-1.5 text-center text-xs text-slate-200 outline-none focus:border-indigo-400/60 user-invalid:border-rose-400/60"
              :value="recentWindowDraft"
              :aria-invalid="recentWindowError"
              :aria-describedby="recentWindowError ? 'recent-window-error' : undefined"
              @input="onWindowInput"
              @blur="commitWindowDays"
              @keydown.enter.prevent="commitWindowDays"
              @keydown.esc.prevent="resetWindowDraft"
            />
            <span>天</span>
          </div>
          <p
            v-if="scope.kind === 'recent' && recentWindowError"
            id="recent-window-error"
            class="text-xs text-rose-300"
          >
            请输入 1–365 的整数
          </p>
          <div
            v-if="showSourceFilter"
            role="group"
            aria-label="按来源筛选"
            class="flex flex-wrap items-center gap-1.5"
          >
            <FilterChip
              v-for="option in sourceOptions"
              :key="option.value"
              :label="option.label"
              :count="option.count"
              :active="activeSourceFilter === option.value"
              @select="activeSourceFilter = option.value"
            />
          </div>
          <label
            v-if="scope.kind === 'all'"
            class="flex cursor-pointer items-center gap-1.5 text-xs text-slate-400"
          >
            <input v-model="includeIgnored" type="checkbox" class="accent-indigo-500" />
            包含已忽略项
          </label>
          <div
            v-if="scope.kind === 'recent' && recentKindVisible"
            role="group"
            aria-label="按变化类型筛选"
            class="flex flex-wrap items-center gap-1.5"
          >
            <FilterChip
              v-for="option in recentKindOptions"
              :key="option.kind"
              :label="option.label"
              :count="option.count"
              :active="recentKindFilter === option.kind"
              @select="recentKindFilter = option.kind"
            />
          </div>
          <div v-if="scope.kind !== 'settings'" class="ml-auto flex items-center gap-2">
            <input
              v-model="search"
              type="search"
              aria-label="搜索应用"
              placeholder="搜索当前列表"
              class="h-8 w-56 rounded-lg border border-white/10 bg-white/5 px-3 text-sm text-slate-200 outline-none placeholder:text-slate-600 focus:border-indigo-400/60"
            />
            <button
              class="h-8 w-[68px] rounded-lg border border-white/10 bg-white/5 text-sm text-slate-300 transition hover:border-white/20 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
              :disabled="scanning"
              :aria-busy="scanning"
              @click="scan"
            >
              刷新
            </button>
          </div>
        </header>

        <div
          data-testid="main-scroll"
          class="min-h-0 flex-1 overflow-y-auto overscroll-contain scroll-pt-12 px-5 pb-5 [scrollbar-gutter:stable]"
        >
          <SettingsPage
            v-if="scope.kind === 'settings'"
            :settings="iconSettings"
            :busy="iconUpdating"
            :green-dirs="greenDirs"
            :backup-busy="backupWorking || scanning || iconUpdating"
            @update="updateIcons"
            @pick-green="pickGreenDir"
            @remove-green="requestRemoveGreen"
            @export-backup="exportBackup"
            @import-backup="importBackup"
            @export-grouping="exportGrouping"
            @import-grouping="importGrouping"
          />

          <div v-else-if="scope.kind === 'ignored'" class="h-full">
            <div
              v-if="ignoredGroups.length > 0 || manualIgnoredMatches.length > 0"
              class="space-y-2 pt-5"
            >
              <AccordionSection
                v-if="manualIgnoredMatches.length > 0"
                title="手动忽略"
                :count="manualIgnoredMatches.length"
                :open="manualOpen"
                @toggle="manualOpen = !manualOpen"
              >
                <div class="flex flex-col">
                  <table class="w-full table-fixed border-separate border-spacing-0 text-sm">
                    <caption class="sr-only">
                      手动忽略
                    </caption>
                    <colgroup>
                      <col class="w-[4%]" />
                      <col class="w-[5%]" />
                      <col class="w-[30%]" />
                      <col class="w-[18%]" />
                      <col class="w-[10%]" />
                      <col class="w-[17%]" />
                      <col class="w-[16%]" />
                    </colgroup>
                    <tbody>
                      <IgnoredRow
                        v-for="app in manualIgnoredMatches"
                        :key="app.id"
                        :name="app.name"
                        :source="app.source"
                        :title="`${app.name}\n${app.exePath}\n拖动左侧握把可归组；右键查看更多`"
                        :drag-payload="ignoredPayloadForApp(app)"
                        :icon-url="app.iconUrl"
                        :date="app.firstSeenAt"
                        :group-names="groupNamesOf(app)"
                        :note="appNote(app.id)"
                        @save-note="saveAppNote(app.id, $event)"
                        @run="launch(app)"
                        @restore="restoreIgnored(ignoredPayloadForApp(app))"
                        @contextmenu="openRowMenu($event, appMenuSpec(app))"
                      />
                    </tbody>
                  </table>
                </div>
              </AccordionSection>
              <AccordionSection
                v-for="group in ignoredGroups"
                :key="group.reason"
                :title="group.label"
                :count="group.items.length"
                :open="isGroupOpen(group.reason)"
                @toggle="toggleGroup(group.reason)"
              >
                <p
                  v-if="group.reason === 'duplicate'"
                  class="border-t border-white/5 px-4 py-2 text-xs text-slate-500"
                >
                  这些快捷方式指向已收录的应用，可直接删除
                </p>
                <table class="w-full table-fixed border-separate border-spacing-0 text-sm">
                  <caption class="sr-only">
                    {{
                      group.label
                    }}
                  </caption>
                  <colgroup>
                    <col class="w-[4%]" />
                    <col class="w-[5%]" />
                    <col class="w-[30%]" />
                    <col class="w-[18%]" />
                    <col class="w-[10%]" />
                    <col class="w-[17%]" />
                    <col class="w-[16%]" />
                  </colgroup>
                  <tbody>
                    <IgnoredRow
                      v-for="item in group.items"
                      :key="item.launchPath"
                      :name="item.name"
                      :source="item.source"
                      :title="item.target || '（无目标）'"
                      :drag-payload="ignoredPayloadForItem(item)"
                      :note="shortcutNote(item.launchPath)"
                      :meta-label="item.keptAs ? `已收录为「${item.keptAs}」` : undefined"
                      :meta-title="item.keptAs ? `已收录为「${item.keptAs}」` : undefined"
                      @save-note="saveShortcutNote(item.launchPath, $event)"
                      @run="runShortcut(item)"
                      @restore="restoreIgnored(ignoredPayloadForItem(item))"
                      @contextmenu="openRowMenu($event, shortcutMenuSpec(item))"
                    />
                  </tbody>
                </table>
              </AccordionSection>
            </div>
            <div v-else class="flex h-full items-center justify-center text-sm text-slate-500">
              {{ emptyText }}
            </div>
          </div>

          <div v-else-if="scope.kind === 'missing'" class="h-full">
            <div class="flex items-center gap-3 px-3 pt-5">
              <label class="flex items-center gap-2 text-xs text-slate-400">
                <input
                  type="checkbox"
                  class="size-4 accent-indigo-500"
                  :checked="missingAllSelected"
                  :indeterminate.prop="missingSomeSelected"
                  :disabled="filteredMissing.length === 0"
                  aria-label="全选缺失应用"
                  @change="toggleMissingAll"
                />
                共 {{ filteredMissing.length }} 个缺失应用
              </label>
            </div>

            <table
              v-if="filteredMissing.length > 0"
              class="mt-2 w-full table-fixed border-separate border-spacing-y-1.5 text-sm"
            >
              <caption class="sr-only">
                缺失应用
              </caption>
              <colgroup>
                <col class="w-[4%]" />
                <col class="w-[5%]" />
                <col class="w-[30%]" />
                <col class="w-[18%]" />
                <col class="w-[10%]" />
                <col class="w-[17%]" />
                <col class="w-[16%]" />
              </colgroup>
              <tbody>
                <MissingAppRow
                  v-for="app in filteredMissing"
                  :key="app.id"
                  :app="app"
                  selectable
                  :selected="missingSelected.has(app.id)"
                  @toggle="toggleMissing(app)"
                  @remove="requestDeleteMissingApps([app.id], app.name)"
                />
              </tbody>
            </table>
            <div v-else class="mt-16 text-center text-sm text-slate-500">{{ emptyText }}</div>
          </div>

          <div v-else-if="scope.kind === 'recent'" class="h-full">
            <div v-if="recentVisibleTotal > 0" class="space-y-5 pt-5">
              <section v-if="recentFiltered.added.length > 0" data-testid="recent-added">
                <div class="px-3 pb-1.5 text-xs text-slate-500">
                  新增 {{ recentFiltered.added.length }}
                </div>
                <table class="w-full table-fixed border-separate border-spacing-y-1.5 text-sm">
                  <caption class="sr-only">
                    近期变化 · 新增
                  </caption>
                  <colgroup>
                    <col class="w-[4%]" />
                    <col class="w-[5%]" />
                    <col class="w-[30%]" />
                    <col class="w-[18%]" />
                    <col class="w-[10%]" />
                    <col class="w-[17%]" />
                    <col class="w-[16%]" />
                  </colgroup>
                  <tbody>
                    <AppRow
                      v-for="app in recentFiltered.added"
                      :key="app.id"
                      :app="app"
                      :selected="selected.has(app.id)"
                      :dragging="dragIds.includes(app.id)"
                      :note="appNote(app.id)"
                      :group-names="groupNamesOf(app)"
                      @select="onSelect(app, $event, recentFiltered.added)"
                      @toggle="toggleSelect(app, recentFiltered.added)"
                      @run="launch(app)"
                      @contextmenu="openRowMenu($event, appMenuSpec(app))"
                      @dragstart="onDragStart(app, $event)"
                      @dragend="onDragEnd"
                      @save-note="saveAppNote(app.id, $event)"
                    >
                      <template #actions>
                        <button
                          type="button"
                          class="h-8 shrink-0 rounded-lg border border-white/10 px-2.5 text-xs text-slate-400 transition hover:border-white/20 hover:bg-white/10 hover:text-slate-200"
                          :aria-label="`手动忽略「${app.name}」`"
                          @click.stop="manualIgnore(app)"
                        >
                          忽略
                        </button>
                      </template>
                    </AppRow>
                  </tbody>
                </table>
              </section>
              <section v-if="recentFiltered.restored.length > 0" data-testid="recent-restored">
                <div class="px-3 pb-1.5 text-xs text-slate-500">
                  恢复 {{ recentFiltered.restored.length }}
                </div>
                <table class="w-full table-fixed border-separate border-spacing-y-1.5 text-sm">
                  <caption class="sr-only">
                    近期变化 · 恢复
                  </caption>
                  <colgroup>
                    <col class="w-[4%]" />
                    <col class="w-[5%]" />
                    <col class="w-[30%]" />
                    <col class="w-[18%]" />
                    <col class="w-[10%]" />
                    <col class="w-[17%]" />
                    <col class="w-[16%]" />
                  </colgroup>
                  <tbody>
                    <AppRow
                      v-for="app in recentFiltered.restored"
                      :key="app.id"
                      :app="app"
                      :date="app.statusChangedAt || app.firstSeenAt"
                      :selected="selected.has(app.id)"
                      :dragging="dragIds.includes(app.id)"
                      :note="appNote(app.id)"
                      :group-names="groupNamesOf(app)"
                      @select="onSelect(app, $event, recentFiltered.restored)"
                      @toggle="toggleSelect(app, recentFiltered.restored)"
                      @run="launch(app)"
                      @contextmenu="openRowMenu($event, appMenuSpec(app))"
                      @dragstart="onDragStart(app, $event)"
                      @dragend="onDragEnd"
                      @save-note="saveAppNote(app.id, $event)"
                    >
                      <template #actions>
                        <button
                          type="button"
                          class="h-8 shrink-0 rounded-lg border border-white/10 px-2.5 text-xs text-slate-400 transition hover:border-white/20 hover:bg-white/10 hover:text-slate-200"
                          :aria-label="`手动忽略「${app.name}」`"
                          @click.stop="manualIgnore(app)"
                        >
                          忽略
                        </button>
                      </template>
                    </AppRow>
                  </tbody>
                </table>
              </section>
              <section v-if="recentFiltered.missing.length > 0" data-testid="recent-missing">
                <div class="px-3 pb-1.5 text-xs text-slate-500">
                  缺失 {{ recentFiltered.missing.length }}
                </div>
                <table class="w-full table-fixed border-separate border-spacing-y-1.5 text-sm">
                  <caption class="sr-only">
                    近期变化 · 缺失
                  </caption>
                  <colgroup>
                    <col class="w-[4%]" />
                    <col class="w-[5%]" />
                    <col class="w-[30%]" />
                    <col class="w-[18%]" />
                    <col class="w-[10%]" />
                    <col class="w-[17%]" />
                    <col class="w-[16%]" />
                  </colgroup>
                  <tbody>
                    <MissingAppRow
                      v-for="app in recentFiltered.missing"
                      :key="app.id"
                      :app="app"
                      @remove="requestDeleteMissingApps([app.id], app.name)"
                    />
                  </tbody>
                </table>
              </section>
            </div>
            <div v-else class="flex h-full items-center justify-center text-sm text-slate-500">
              {{ recentTotal === 0 ? `近 ${recentWindowDays} 天没有变化` : "没有匹配的应用" }}
            </div>
          </div>

          <template v-else>
            <p role="status" class="sr-only">{{ sortAnnouncement }}</p>
            <table
              v-if="filteredApps.length > 0"
              id="app-table"
              data-testid="app-list"
              class="mt-5 w-full table-fixed border-separate border-spacing-y-1.5 text-sm"
              @command="onSortCommand"
              @click.self="clearSelection"
            >
              <caption class="sr-only">
                {{
                  appListCaption
                }}
              </caption>
              <colgroup>
                <col class="w-[4%]" />
                <col class="w-[5%]" />
                <col class="w-[30%]" />
                <col class="w-[18%]" />
                <col class="w-[10%]" />
                <col class="w-[17%]" />
                <col class="w-[16%]" />
              </colgroup>
              <RowHeader :sort="appSort" @sort-change="onSortChange" />
              <tbody>
                <AppRow
                  v-for="app in filteredApps"
                  :key="app.id"
                  :app="app"
                  :selected="selected.has(app.id)"
                  :dragging="dragIds.includes(app.id)"
                  :note="appNote(app.id)"
                  :group-names="groupNamesOf(app)"
                  @select="onSelect(app, $event)"
                  @toggle="toggleSelect(app)"
                  @run="launch(app)"
                  @contextmenu="openRowMenu($event, appMenuSpec(app))"
                  @dragstart="onDragStart(app, $event)"
                  @dragend="onDragEnd"
                  @save-note="saveAppNote(app.id, $event)"
                >
                  <template #actions>
                    <button
                      type="button"
                      class="h-8 shrink-0 rounded-lg border border-white/10 px-2.5 text-xs text-slate-400 transition hover:border-white/20 hover:bg-white/10 hover:text-slate-200"
                      :aria-label="`手动忽略「${app.name}」`"
                      @click.stop="manualIgnore(app)"
                    >
                      忽略
                    </button>
                  </template>
                </AppRow>
              </tbody>
            </table>
            <section
              v-if="allIgnoredTotal > 0"
              data-testid="all-ignored"
              class="mt-5 overflow-hidden rounded-xl border border-white/10"
            >
              <div class="px-3 py-2 text-xs text-slate-500">已忽略项</div>
              <table class="w-full table-fixed border-separate border-spacing-0 text-sm">
                <caption class="sr-only">
                  已忽略项列表
                </caption>
                <colgroup>
                  <col class="w-[4%]" />
                  <col class="w-[5%]" />
                  <col class="w-[30%]" />
                  <col class="w-[18%]" />
                  <col class="w-[10%]" />
                  <col class="w-[17%]" />
                  <col class="w-[16%]" />
                </colgroup>
                <tbody>
                  <IgnoredRow
                    v-for="app in manualIgnoredMatches"
                    :key="app.id"
                    :name="app.name"
                    :source="app.source"
                    :title="app.exePath"
                    :drag-payload="ignoredPayloadForApp(app)"
                    :icon-url="app.iconUrl"
                    :note="appNote(app.id)"
                    meta-label="手动忽略"
                    @save-note="saveAppNote(app.id, $event)"
                    @run="launch(app)"
                    @contextmenu="openRowMenu($event, appMenuSpec(app))"
                    @restore="restoreIgnored(ignoredPayloadForApp(app))"
                  />
                  <IgnoredRow
                    v-for="item in ignoredMatches"
                    :key="item.launchPath"
                    :name="item.name"
                    :source="item.source"
                    :title="item.target || '（无目标）'"
                    :drag-payload="ignoredPayloadForItem(item)"
                    :note="shortcutNote(item.launchPath)"
                    :meta-label="reasonLabel(item.reason)"
                    @save-note="saveShortcutNote(item.launchPath, $event)"
                    @run="runShortcut(item)"
                    @restore="restoreIgnored(ignoredPayloadForItem(item))"
                    @contextmenu="openRowMenu($event, shortcutMenuSpec(item))"
                  />
                </tbody>
              </table>
            </section>
            <div
              v-if="filteredApps.length === 0 && allIgnoredTotal === 0"
              class="flex h-full items-center justify-center text-sm text-slate-500"
            >
              {{ emptyText }}
            </div>
          </template>
        </div>

        <footer
          v-if="scope.kind !== 'settings'"
          class="flex items-center justify-between border-t border-white/10 px-5 py-2 text-xs text-slate-500"
        >
          <span>
            共 {{ apps.length }} 个应用 · 未分组 {{ ungroupedCount }}
            <span v-if="missingCount > 0"> · 缺失 {{ missingCount }}</span>
          </span>
        </footer>

        <div
          v-if="selectedCount > 0 && scope.kind !== 'ignored' && scope.kind !== 'missing'"
          class="pointer-events-none absolute inset-x-0 bottom-12 z-20 flex justify-center px-4"
        >
          <div
            class="pointer-events-auto flex items-center gap-2 rounded-full border border-white/15 bg-[#151b25] px-4 py-2 text-sm text-slate-200 shadow-2xl"
          >
            <span class="text-xs text-slate-400">已选 {{ selectedCount }} 项</span>
            <template v-if="sortedGroups.length > 0">
              <select
                v-model="targetGroupId"
                aria-label="选择分组"
                :title="targetGroupId ? groupName(targetGroupId) : '加入分组…'"
                class="h-8 w-24 rounded-lg border border-white/10 bg-white/5 px-2 text-xs text-slate-200 outline-none"
              >
                <!-- 用 component 渲染 button：HTML 规范不允许 button 直接作为 select 子元素，Vue 编译器会告警 -->
                <component :is="'button'" type="button">
                  <selectedcontent></selectedcontent>
                  <span aria-hidden="true" class="text-[10px] leading-none text-slate-400">▾</span>
                </component>
                <option value="" disabled>加入分组…</option>
                <option v-for="group in sortedGroups" :key="group.id" :value="group.id">
                  {{ group.name }}
                </option>
              </select>
              <button
                class="h-8 rounded-lg bg-indigo-500 px-3 text-xs font-medium text-white transition hover:bg-indigo-400 disabled:opacity-40"
                :disabled="!targetGroupId"
                @click="assignTo(targetGroupId)"
              >
                加入
              </button>
            </template>
            <button
              v-else
              class="h-8 rounded-lg bg-indigo-500 px-3 text-xs font-medium text-white transition hover:bg-indigo-400"
              @click="openCreate"
            >
              新建分组
            </button>
            <button
              v-if="scope.kind === 'group'"
              class="h-8 rounded-lg border border-white/10 px-3 text-xs text-slate-300 transition hover:bg-white/10"
              @click="removeFromCurrentGroup"
            >
              移出本组
            </button>
            <button
              class="h-8 rounded-lg px-2 text-xs text-slate-500 transition hover:text-slate-200"
              @click="clearSelection"
            >
              取消
            </button>
          </div>
        </div>

        <div
          v-if="scope.kind === 'missing' && missingSelected.size > 0"
          class="pointer-events-none absolute inset-x-0 bottom-12 z-20 flex justify-center px-4"
        >
          <div
            class="pointer-events-auto flex items-center gap-2 rounded-full border border-white/15 bg-[#151b25] px-4 py-2 text-sm text-slate-200 shadow-2xl"
          >
            <span class="text-xs text-slate-400">已选 {{ missingSelected.size }} 项</span>
            <button
              class="h-8 rounded-lg bg-rose-500 px-3 text-xs font-medium text-white transition hover:bg-rose-400"
              @click="requestDeleteMissingApps(Array.from(missingSelected))"
            >
              删除所选
            </button>
            <button
              class="h-8 rounded-lg px-2 text-xs text-slate-500 transition hover:text-slate-200"
              @click="clearMissingSelection"
            >
              取消
            </button>
          </div>
        </div>
      </main>
    </div>

    <GroupDialog
      :mode="dialog?.kind ?? null"
      :group="dialog?.kind === 'rename' ? dialog.group : null"
      :error="dialogError"
      :busy="dialogBusy"
      @confirm="confirmDialog"
      @cancel="closeDialog"
      @closed="closeDialog"
      @input="dialogError = null"
    />

    <ConfirmDialog
      :open="confirmState !== null"
      :title="confirmTitle"
      :description="confirmDescription"
      :confirm-label="confirmLabel"
      :busy="confirmBusy"
      :busy-label="confirmBusyLabel"
      :error="confirmError"
      @confirm="confirmAction"
      @cancel="closeConfirm"
    />

    <RowContextMenu ref="contextMenu" :items="menuItems" :label="menuLabel" @close="onMenuClose" />

    <AppToast v-if="toast" :message="toast.message" :kind="toast.kind" />

    <ProgressBar v-if="activeProgress" :progress="activeProgress" />
  </div>
</template>
