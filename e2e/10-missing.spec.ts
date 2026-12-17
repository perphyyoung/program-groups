import { mkdirSync, rmSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import {
  createFakeExe,
  createFakeShortcuts,
  launchApp,
  makeWorkdir,
  refreshLibrary,
  type LaunchedApp,
} from "./e2e-helper";
import { expect, test } from "./fixtures";

interface MissingFixture extends LaunchedApp {
  scanDir: string;
  greenDir: string;
  cleanup: () => Promise<void>;
}

/** 建缺失场景实例：start 应用 + 可选 green 应用；每条用例独立自建自清，失败互不影响 */
async function launchMissingFixture(names: string[], withGreen: boolean): Promise<MissingFixture> {
  const base = await makeWorkdir("pg-missing-e2e-");
  const appData = join(base, "appdata");
  const scanDir = join(base, "scan");
  const greenDir = join(base, "green");
  mkdirSync(appData, { recursive: true });
  mkdirSync(greenDir, { recursive: true });
  createFakeShortcuts(scanDir, join(base, "apps"), names);
  if (withGreen) createFakeExe(greenDir, "缺失绿");

  const { app, page } = await launchApp(appData, scanDir, withGreen ? [greenDir] : []);
  const cleanup = async () => {
    await app.close().catch(() => undefined);
    rmSync(base, { recursive: true });
  };
  return { app, page, scanDir, greenDir, cleanup };
}

test("缺失应用列表与来源筛选", async () => {
  const fixture = await launchMissingFixture(["缺失甲", "缺失乙", "缺失丙"], true);
  const { page, scanDir, greenDir } = fixture;
  try {
    await expect(page.getByRole("row", { name: "缺失甲", exact: true })).toBeVisible();
    await expect(page.getByRole("row", { name: "缺失绿", exact: true })).toBeVisible();
    for (const name of ["缺失甲", "缺失乙", "缺失丙"]) {
      unlinkSync(join(scanDir, `${name}.lnk`));
    }
    unlinkSync(join(greenDir, "缺失绿.exe"));
    await refreshLibrary(page);
    await expect(page.getByText(/^扫描完成：新增 0，缺失 4，忽略 0，重复 0$/u)).toBeVisible();

    const missingNav = page.getByRole("button", { name: "缺失应用", exact: true });
    await missingNav.click();
    await expect(page.getByRole("heading", { name: "缺失应用", exact: true })).toBeVisible();
    await expect(page.getByText("共 4 个缺失应用", { exact: true })).toBeVisible();
    /* exe 路径不占列，放整行 title（批量 helper 生成 apps\fake-N.exe）；数据库存规范化小写路径，用忽略大小写匹配 */
    await expect(page.getByRole("row", { name: "缺失甲", exact: true })).toHaveAttribute(
      "title",
      /apps\\fake-1\.exe/iu,
    );

    /* 来源筛选：green 单独一类，计数随筛选变化 */
    await page.getByRole("button", { name: "green 1", exact: true }).click();
    await expect(page.getByText("共 1 个缺失应用", { exact: true })).toBeVisible();
    await expect(page.getByText("缺失绿", { exact: true })).toBeVisible();
    await expect(page.getByText("缺失甲", { exact: true })).toHaveCount(0);
  } finally {
    await fixture.cleanup();
  }
});

test("缺失应用逐个与批量删除", async () => {
  const fixture = await launchMissingFixture(["缺失甲", "缺失乙"], false);
  const { page, scanDir } = fixture;
  try {
    await expect(page.getByRole("row", { name: "缺失甲", exact: true })).toBeVisible();
    for (const name of ["缺失甲", "缺失乙"]) {
      unlinkSync(join(scanDir, `${name}.lnk`));
    }
    await refreshLibrary(page);
    await page.getByRole("button", { name: "缺失应用", exact: true }).click();
    await expect(page.getByText("共 2 个缺失应用", { exact: true })).toBeVisible();

    /* 逐个删除：确认框默认聚焦取消，取消保留 */
    const firstDialog = page.getByRole("dialog", {
      name: "删除缺失应用「缺失甲」？",
      exact: true,
    });
    await page.getByRole("button", { name: "删除「缺失甲」", exact: true }).click();
    await expect(firstDialog).toBeVisible();
    await expect(firstDialog.getByRole("button", { name: "取消", exact: true })).toBeFocused();
    await firstDialog.getByRole("button", { name: "取消", exact: true }).click();
    await expect(firstDialog).toBeHidden();
    await expect(page.getByText("缺失甲", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "删除「缺失甲」", exact: true }).click();
    await firstDialog.getByRole("button", { name: "删除", exact: true }).click();
    await expect(page.getByText("共 1 个缺失应用", { exact: true })).toBeVisible();
    await expect(page.getByText("缺失甲", { exact: true })).toHaveCount(0);

    /* 批量删除：全选后从底部选择栏删除，确认框含「不会删除磁盘文件」 */
    await page.getByRole("checkbox", { name: "全选缺失应用", exact: true }).check();
    await expect(page.getByText("已选 1 项", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "删除所选", exact: true }).click();
    const batchDialog = page.getByRole("dialog", {
      name: "删除 1 个缺失应用？",
      exact: true,
    });
    await expect(batchDialog.getByText(/不会删除磁盘文件/u)).toBeVisible();
    await batchDialog.getByRole("button", { name: "删除", exact: true }).click();
    await expect(page.getByText("没有缺失应用", { exact: true })).toBeVisible();
    await expect(page.getByText("共 0 个缺失应用", { exact: true })).toBeVisible();
  } finally {
    await fixture.cleanup();
  }
});
