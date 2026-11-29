import { describe, expect, it } from "vitest";
import { cycleAppSort, sortAppEntries } from "./app-sort";
import type { AppEntry } from "./types";

function app(id: string, name: string = id, overrides: Partial<AppEntry> = {}): AppEntry {
  return {
    id,
    name,
    launchPath: `C:\\Apps\\${name}.lnk`,
    launchKind: "lnk",
    exePath: `C:\\Apps\\${name}.exe`,
    iconFile: null,
    source: "start",
    status: "active",
    firstSeenAt: "2026-11-20T00:00:00.000Z",
    lastSeenAt: "2026-11-20T00:00:00.000Z",
    statusChangedAt: null,
    groupIds: [],
    iconUrl: null,
    ...overrides,
  };
}

const noteOf = (entry: AppEntry) =>
  ({ b: "笔记乙", c: "笔记甲" })[entry.id as "b" | "c"];

describe("cycleAppSort", () => {
  it("原序 → 升序 → 降序 → 原序循环", () => {
    expect(cycleAppSort(null, "name")).toEqual({ key: "name", dir: "asc" });
    expect(cycleAppSort({ key: "name", dir: "asc" }, "name")).toEqual({ key: "name", dir: "desc" });
    expect(cycleAppSort({ key: "name", dir: "desc" }, "name")).toBeNull();
  });

  it("换列从升序重新开始", () => {
    expect(cycleAppSort({ key: "name", dir: "desc" }, "date")).toEqual({ key: "date", dir: "asc" });
  });
});

describe("sortAppEntries", () => {
  const apps = [app("mid", "看图王"), app("vlc", "VLC"), app("note", "记事本")];

  it("原序（null）原样返回，不做复制排序", () => {
    expect(sortAppEntries(apps, null)).toBe(apps);
  });

  it("名称按 zh 排序（hanzi 先于拉丁字母），升序降序对称", () => {
    expect(sortAppEntries(apps, { key: "name", dir: "asc" }).map((item) => item.id)).toEqual([
      "note",
      "mid",
      "vlc",
    ]);
    expect(sortAppEntries(apps, { key: "name", dir: "desc" }).map((item) => item.id)).toEqual([
      "vlc",
      "mid",
      "note",
    ]);
  });

  it("备注空值按空串参与比较", () => {
    const list = [app("a"), app("b"), app("c")];
    expect(sortAppEntries(list, { key: "note", dir: "asc" }, noteOf).map((item) => item.id)).toEqual(
      ["a", "c", "b"],
    );
    expect(sortAppEntries(list, { key: "note", dir: "desc" }, noteOf).map((item) => item.id)).toEqual(
      ["b", "c", "a"],
    );
  });

  it("日期按 ISO 字符串比较，不经格式化文本", () => {
    const list = [
      app("old", "旧", { firstSeenAt: "2026-01-01T00:00:00.000Z" }),
      app("new", "新", { firstSeenAt: "2026-12-01T00:00:00.000Z" }),
      app("mid", "中", { firstSeenAt: "2026-06-01T00:00:00.000Z" }),
    ];
    expect(sortAppEntries(list, { key: "date", dir: "asc" }).map((item) => item.id)).toEqual([
      "old",
      "mid",
      "new",
    ]);
    expect(sortAppEntries(list, { key: "date", dir: "desc" }).map((item) => item.id)).toEqual([
      "new",
      "mid",
      "old",
    ]);
  });

  it("稳定：同键值保持原序相对顺序", () => {
    const list = [app("1", "同"), app("2", "同"), app("3", "同")];
    expect(sortAppEntries(list, { key: "name", dir: "desc" }).map((item) => item.id)).toEqual([
      "1",
      "2",
      "3",
    ]);
  });
});
