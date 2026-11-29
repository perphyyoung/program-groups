import type { AppEntry } from "./types";

export type AppSortKey = "name" | "note" | "date";
export type AppSortDirection = "asc" | "desc";
export type AppSortState = { key: AppSortKey; dir: AppSortDirection };

/** 表头列名：按钮文案、排序播报与 e2e 定位共用同一来源 */
export const APP_SORT_LABELS: Record<AppSortKey, string> = {
  name: "名称",
  note: "备注",
  date: "收录日期",
};

const collator = new Intl.Collator("zh", { numeric: true, sensitivity: "base" });

/**
 * 表头三态循环：原序(null) → 升序 → 降序 → 原序；换列从升序重新开始。
 */
export function cycleAppSort(state: AppSortState | null, key: AppSortKey): AppSortState | null {
  if (!state || state.key !== key) return { key, dir: "asc" };
  if (state.dir === "asc") return { key, dir: "desc" };
  return null;
}

/**
 * 列排序（稳定）：同键值保持传入顺序，即 apps 表收录顺序。
 * 日期是 ISO 8601 字符串，字典序即时间序，直接比较不经过格式化文本。
 */
export function sortAppEntries(
  apps: AppEntry[],
  sort: AppSortState | null,
  noteOf?: (app: AppEntry) => string | undefined,
): AppEntry[] {
  if (!sort) return apps;
  const factor = sort.dir === "asc" ? 1 : -1;
  return apps.toSorted((a, b) => {
    if (sort.key === "date") {
      if (a.firstSeenAt < b.firstSeenAt) return -factor;
      if (a.firstSeenAt > b.firstSeenAt) return factor;
      return 0;
    }
    const value = (app: AppEntry) => (sort.key === "name" ? app.name : (noteOf?.(app) ?? ""));
    return factor * collator.compare(value(a), value(b));
  });
}
