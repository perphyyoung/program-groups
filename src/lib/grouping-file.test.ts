import { describe, expect, it } from "vitest";
import {
  GROUPING_VERSION,
  buildGroupingFile,
  groupingAppId,
  groupingFileStats,
  groupingKeyForApp,
  groupingMatchKey,
  parseGroupingFile,
} from "./grouping-file";
import type { AppRecord } from "./types";

function record(overrides: Partial<AppRecord> = {}): AppRecord {
  return {
    id: "app",
    name: "应用",
    launchPath: "C:\\Apps\\App.exe",
    launchKind: "exe",
    exePath: "C:\\Apps\\App.exe",
    iconFile: null,
    source: "start",
    status: "active",
    firstSeenAt: "2026-12-11T00:00:00.000Z",
    lastSeenAt: "2026-12-11T00:00:00.000Z",
    statusChangedAt: null,
    ...overrides,
  };
}

function fileText(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    app: "program-groups",
    kind: "grouping",
    version: GROUPING_VERSION,
    exportedAt: "2026-12-11T00:00:00.000Z",
    groups: [
      {
        name: "开发",
        apps: [
          { source: "start", key: "C:\\Apps\\Paim.EXE", name: "paim" },
          { source: "store", key: "Vendor.App_123!App", name: "商店应用" },
        ],
      },
    ],
    manualIgnored: [{ source: "green", key: "D:\\Tools\\Helper.exe", name: "helper" }],
    ...overrides,
  });
}

describe("groupingKeyForApp", () => {
  it("start / green 用规范化 exe 路径，store 用 AUMID", () => {
    expect(groupingKeyForApp("start", "C:\\Apps\\Paim.EXE", "C:\\Links\\paim.lnk")).toBe(
      "c:\\apps\\paim.exe",
    );
    expect(groupingKeyForApp("green", "D:/Tools/Helper.exe", "")).toBe("d:\\tools\\helper.exe");
    expect(groupingKeyForApp("store", "", "Vendor.App_123!App")).toBe("Vendor.App_123!App");
  });
});

describe("groupingMatchKey", () => {
  it("抹平 start / green 差异，store 独立", () => {
    expect(groupingMatchKey("start", "C:\\Apps\\A.exe")).toBe(
      groupingMatchKey("green", "c:/apps/a.exe"),
    );
    expect(groupingMatchKey("store", "V!App")).not.toBe(groupingMatchKey("start", "V!App"));
  });

  it("同一 exe 的 start / green 得到相同 app id", () => {
    expect(groupingAppId({ source: "start", key: "c:\\apps\\a.exe" })).toBe(
      groupingAppId({ source: "green", key: "c:\\apps\\a.exe" }),
    );
  });
});

describe("buildGroupingFile", () => {
  it("按分组输出引用并保留空分组", () => {
    const file = buildGroupingFile({
      groups: [
        { name: "开发", apps: [record()] },
        { name: "空组", apps: [] },
      ],
      manualIgnored: [
        record({ name: "helper", source: "green", exePath: "D:\\Tools\\Helper.exe" }),
      ],
      notes: [
        { kind: "app", source: "start", key: "c:\\apps\\app.exe", note: "常用" },
        { kind: "shortcut", path: "C:\\Start\\Help.lnk", note: "帮助" },
      ],
      restoredAutoIgnored: [{ source: "start", key: "c:\\apps\\app.exe", name: "应用" }],
    });
    expect(file.groups).toHaveLength(2);
    expect(file.groups[0]!.apps[0]).toEqual({
      source: "start",
      key: "c:\\apps\\app.exe",
      name: "应用",
    });
    expect(file.groups[1]!.apps).toEqual([]);
    expect(file.notes).toEqual([
      { kind: "app", source: "start", key: "c:\\apps\\app.exe", note: "常用" },
      { kind: "shortcut", path: "C:\\Start\\Help.lnk", note: "帮助" },
    ]);
    expect(file.restoredAutoIgnored).toEqual([
      { source: "start", key: "c:\\apps\\app.exe", name: "应用" },
    ]);
    expect(groupingFileStats(file)).toEqual({
      groups: 2,
      members: 1,
      manualIgnored: 1,
      notes: 2,
    });
  });
});

describe("parseGroupingFile", () => {
  it("规范化路径并生成展示名称", () => {
    const file = parseGroupingFile(fileText());
    expect(file.groups[0]!.apps[0]).toEqual({
      source: "start",
      key: "c:\\apps\\paim.exe",
      name: "paim",
    });
    expect(file.groups[0]!.apps[1]!.key).toBe("Vendor.App_123!App");
    expect(file.manualIgnored[0]!.key).toBe("d:\\tools\\helper.exe");
  });

  it("组名大小写合并，成员与手动忽略去重", () => {
    const raw = fileText({
      groups: [
        { name: "开发", apps: [{ source: "start", key: "C:\\Apps\\A.exe" }] },
        { name: "开发", apps: [{ source: "green", key: "c:/apps/a.exe" }] },
        { name: "工具", apps: [{ source: "start", key: "C:\\Apps\\B.exe" }] },
      ],
      manualIgnored: [
        { source: "green", key: "D:\\Tools\\Helper.exe" },
        { source: "green", key: "d:/tools/helper.exe" },
      ],
    });
    const file = parseGroupingFile(raw);
    expect(file.groups).toHaveLength(2);
    expect(file.groups[0]!.apps).toHaveLength(1);
    expect(file.groups[0]!.apps[0]!.source).toBe("start");
    expect(file.manualIgnored).toHaveLength(1);
  });

  it("缺少名称时用文件名兜底", () => {
    const file = parseGroupingFile(
      fileText({
        groups: [{ name: "组", apps: [{ source: "start", key: "C:\\Apps\\Paim.exe" }] }],
      }),
    );
    expect(file.groups[0]!.apps[0]!.name).toBe("Paim");
  });

  it("拒绝非 exe 的 start / green 条目", () => {
    expect(() =>
      parseGroupingFile(
        fileText({
          groups: [{ name: "组", apps: [{ source: "start", key: "C:\\Apps\\readme.txt" }] }],
        }),
      ),
    ).toThrow("不是 exe 应用");
  });

  it("拒绝错误标识与较新版本", () => {
    expect(() => parseGroupingFile(fileText({ app: "other" }))).toThrow("不是 pg 的分组信息");
    expect(() => parseGroupingFile(fileText({ kind: "backup" }))).toThrow("不是 pg 的分组信息");
    expect(() => parseGroupingFile(fileText({ version: GROUPING_VERSION + 1 }))).toThrow(
      "版本较新",
    );
  });

  it("备注按应用身份与路径去重，后者覆盖前者", () => {
    const file = parseGroupingFile(
      fileText({
        notes: [
          { kind: "app", source: "start", key: "C:\\Apps\\A.exe", note: "旧" },
          { kind: "app", source: "green", key: "c:/apps/a.exe", note: "新" },
          { kind: "shortcut", path: "C:\\Start\\Help.lnk", note: "旧" },
          { kind: "shortcut", path: "c:\\start\\help.lnk", note: "新" },
        ],
      }),
    );
    expect(file.notes).toEqual([
      { kind: "app", source: "green", key: "c:\\apps\\a.exe", note: "新" },
      { kind: "shortcut", path: "c:\\start\\help.lnk", note: "新" },
    ]);
  });

  it("备注不限字数，长备注原样解析", () => {
    const longNote = "这是一条超过十个字的备注";
    const file = parseGroupingFile(
      fileText({
        notes: [
          {
            kind: "app",
            source: "start",
            key: "C:\\Apps\\A.exe",
            note: longNote,
          },
        ],
      }),
    );
    expect(file.notes).toEqual([
      { kind: "app", source: "start", key: "c:\\apps\\a.exe", note: longNote },
    ]);
  });

  it("notes 缺失表示不管理备注，空备注跳过", () => {
    const legacy = parseGroupingFile(
      JSON.stringify({
        app: "program-groups",
        kind: "grouping",
        version: GROUPING_VERSION,
        groups: [],
        manualIgnored: [],
      }),
    );
    expect(legacy.notes).toBeUndefined();
    expect(groupingFileStats(legacy).notes).toBe(0);

    const file = parseGroupingFile(
      fileText({ notes: [{ kind: "app", source: "start", key: "C:\\Apps\\A.exe", note: " " }] }),
    );
    expect(file.notes).toEqual([]);
  });

  it("取消忽略名单按应用身份去重", () => {
    const file = parseGroupingFile(
      fileText({
        restoredAutoIgnored: [
          { source: "start", key: "C:\\Apps\\A.exe", name: "A" },
          { source: "green", key: "c:/apps/a.exe", name: "A" },
        ],
      }),
    );
    expect(file.restoredAutoIgnored).toEqual([
      { source: "start", key: "c:\\apps\\a.exe", name: "A" },
    ]);
  });
});
