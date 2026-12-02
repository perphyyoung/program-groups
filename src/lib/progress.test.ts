import { describe, expect, it } from "vitest";
import { iconProgressState, scanProgressState } from "./progress";

describe("progress", () => {
  it("扫描进度：标题固定，数字放在 done/total", () => {
    expect(scanProgressState(null)).toMatchObject({ title: "准备扫描…", total: 0 });

    expect(
      scanProgressState({ phase: "store", done: 3, total: 10, detail: "读取清单" }),
    ).toMatchObject({ title: "扫描 Store 应用", done: 3, total: 10 });

    expect(
      scanProgressState({
        phase: "icons",
        done: 5,
        total: 20,
        cached: 2,
        extracted: 2,
        failed: 1,
      }),
    ).toMatchObject({
      title: "检查图标",
      meta: "缓存 2 · 提取 2 · 失败 1",
    });
  });

  it("扫描进度：未开始计数时显示阶段详情", () => {
    expect(scanProgressState({ phase: "green", done: 0, total: 0 })).toMatchObject({
      title: "扫描绿色软件",
      detail: "读取目录",
    });
    expect(
      scanProgressState({ phase: "store", done: 0, total: 0, detail: "读取 Store 应用" }),
    ).toMatchObject({ title: "扫描 Store 应用", detail: "读取 Store 应用" });
  });

  it("图标更新进度：按模式命名并汇总新增 / 复用 / 失败", () => {
    expect(iconProgressState(null, true)).toMatchObject({
      title: "重建图标缓存",
      total: 0,
      ariaLabel: "图标缓存更新进度",
    });

    expect(
      iconProgressState({
        done: 4,
        total: 9,
        detail: "提取图标",
        extracted: 3,
        cached: 1,
        failed: 0,
      }),
    ).toMatchObject({
      title: "更新图标缓存",
      done: 4,
      total: 9,
      meta: "新增 3 · 复用 1 · 失败 0",
    });

    expect(
      iconProgressState(
        { done: 0, total: 0, detail: "清理旧图标", extracted: 0, cached: 0, failed: 0 },
        true,
      ),
    ).toMatchObject({
      title: "重建图标缓存",
      detail: "清理旧图标",
    });
  });
});
