import { describe, expect, it } from "vitest";
import { filterApps, matchesSearch } from "./app-filter";
import type { AppEntry } from "./types";

function app(
  id: string,
  name: string,
  groupIds: string[] = [],
  source: AppEntry["source"] = "start",
): AppEntry {
  return {
    id,
    name,
    launchPath: `C:\\Apps\\${name}.lnk`,
    launchKind: "lnk",
    exePath: `C:\\Apps\\${name}.exe`,
    iconFile: null,
    source,
    status: "active",
    firstSeenAt: "2026-11-20T00:00:00.000Z",
    lastSeenAt: "2026-11-20T00:00:00.000Z",
    statusChangedAt: null,
    groupIds,
    iconUrl: null,
  };
}

const apps = [app("1", "看图王"), app("2", "VLC", ["media"]), app("3", "记事本", ["office"])];
const noteOf = (entry: AppEntry) => (entry.id === "1" ? "截图与标注" : undefined);

describe("filterApps", () => {
  it("全部应用栏保持传入顺序（收录顺序），不在过滤层排序", () => {
    expect(filterApps(apps, { kind: "all" }, "").map((item) => item.name)).toEqual([
      "看图王",
      "VLC",
      "记事本",
    ]);
  });

  it("未分组栏只保留没有归属的应用", () => {
    expect(filterApps(apps, { kind: "ungrouped" }, "").map((item) => item.id)).toEqual(["1"]);
  });

  it("分组只保留该组应用", () => {
    expect(
      filterApps(apps, { kind: "group", groupId: "media" }, "").map((item) => item.id),
    ).toEqual(["2"]);
  });

  it("搜索名称与 exe 文件名，不区分大小写", () => {
    expect(matchesSearch(apps[1]!, "vlc")).toBe(true);
    expect(matchesSearch(apps[1]!, "vlc.exe")).toBe(true);
    expect(matchesSearch(apps[0]!, "记事")).toBe(false);
  });

  it("搜索备注", () => {
    expect(matchesSearch(apps[0]!, "截图", noteOf)).toBe(true);
    expect(matchesSearch(apps[1]!, "截图", noteOf)).toBe(false);
    expect(filterApps(apps, { kind: "all" }, "截图", noteOf).map((item) => item.name)).toEqual([
      "看图王",
    ]);
  });

  it("按来源过滤，与当前栏和搜索叠加", () => {
    const mixed = [
      app("s", "开始工具"),
      app("g", "绿色工具", [], "green"),
      app("g2", "绿色看图", [], "green"),
      app("st", "商店工具", [], "store"),
    ];
    expect(
      filterApps(mixed, { kind: "ungrouped" }, "", undefined, "green").map((i) => i.id),
    ).toEqual(["g", "g2"]);
    expect(
      filterApps(mixed, { kind: "ungrouped" }, "看图", undefined, "green").map((i) => i.id),
    ).toEqual(["g2"]);
    expect(filterApps(mixed, { kind: "ungrouped" }, "", undefined, "all")).toHaveLength(4);
  });
});
