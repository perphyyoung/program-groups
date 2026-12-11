import { describe, expect, it } from "vitest";
import {
  appIdForExe,
  cleanShortcutName,
  normalizeExePath,
  pickBestShortcuts,
  type ShortcutCandidate,
} from "./scan-rules";

function candidate(overrides: Partial<ShortcutCandidate>): ShortcutCandidate {
  return {
    id: "abc",
    name: "示例",
    launchPath: "C:\\Start\\示例.lnk",
    launchKind: "lnk",
    exePath: "C:\\Apps\\demo.exe",
    targetPath: "C:\\Apps\\demo.exe",
    arguments: "",
    iconLocation: null,
    iconIndex: null,
    relativePath: "工具\\示例.lnk",
    ...overrides,
  };
}

describe("scan rules", () => {
  it("清理快捷方式名", () => {
    expect(cleanShortcutName("看图王 - 快捷方式.lnk")).toBe("看图王");
    expect(cleanShortcutName("VLC.lnk")).toBe("VLC");
  });

  it("规范化路径并生成稳定 ID", () => {
    const a = normalizeExePath('"C:\\Apps\\Demo.exe"');
    const b = normalizeExePath("c:/apps/demo.exe");
    expect(a).toBe(b);
    expect(appIdForExe(a)).toHaveLength(16);
    expect(appIdForExe(a)).toBe(appIdForExe(b));
  });

  it("同一 exe 只保留最浅、名称最稳定的快捷方式", () => {
    const picked = pickBestShortcuts([
      candidate({
        name: "Beta",
        relativePath: "a\\b\\Other.lnk",
        launchPath: "C:\\Start\\a\\b\\Other.lnk",
      }),
      candidate({ name: "A", relativePath: "A.lnk", launchPath: "C:\\Start\\A.lnk" }),
    ]);
    expect(picked).toHaveLength(1);
    expect(picked[0]?.name).toBe("A");
  });

  it("同一 exe 有多个入口时，优先选择与父文件夹同名的快捷方式", () => {
    const picked = pickBestShortcuts([
      candidate({
        name: "隔空传送",
        relativePath: "微信输入法\\隔空传送.lnk",
        launchPath: "C:\\Start\\微信输入法\\隔空传送.lnk",
      }),
      candidate({
        name: "微信输入法",
        relativePath: "微信输入法\\微信输入法.lnk",
        launchPath: "C:\\Start\\微信输入法\\微信输入法.lnk",
      }),
    ]);
    expect(picked).toHaveLength(1);
    expect(picked[0]?.name).toBe("微信输入法");
  });
});
