import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createShortcut, refreshLibrary } from "./e2e-helper";
import { expect, test } from "./fixtures";

test("扫描只收录 exe 目标，非 exe 与坏链接静默跳过", async ({ slot }) => {
  const { page } = slot;
  /* 默认栏是近期变化，先切到未分组 */
  await page.getByRole("button", { name: "未分组", exact: true }).click();

  const appCard = page.getByRole("row", { name: "测试应用", exact: true });
  await expect(appCard).toBeVisible();
  /* 只有 start 一个来源时不显示来源筛选 */
  await expect(page.getByRole("group", { name: "按来源筛选", exact: true })).toHaveCount(0);
  await expect(page.getByText(/^扫描完成：新增 1，缺失 0，忽略 0，重复 0$/u)).toBeVisible();

  /* 扫描只读缓存，首次没有图标，显示首字母占位 */
  await expect(appCard.getByRole("img", { name: "测试应用", exact: true })).toHaveCount(0);
  await expect(appCard.getByText("测", { exact: true })).toBeVisible();

  const ignoredNav = page.getByRole("button", { name: "已忽略", exact: true });
  await expect(ignoredNav).toContainText("0");
  await ignoredNav.click();
  await expect(page.getByRole("heading", { name: "已忽略", exact: true })).toBeVisible();
  await expect(page.getByText("没有被忽略的应用", { exact: true })).toBeVisible();

  /* 非 exe 与目标缺失的快捷方式都不进入任何列表 */
  const chm = join(slot.base, "help.chm");
  writeFileSync(chm, "");
  createShortcut(slot.scanDir, "帮助文件", chm);
  createShortcut(slot.scanDir, "失效应用", "C:\\PG-Missing\\missing.exe");
  await refreshLibrary(page);
  await expect(page.getByText(/^扫描完成：新增 0，缺失 0，忽略 0，重复 0$/u)).toBeVisible();
  await expect(ignoredNav).toContainText("0");

  await page.getByRole("button", { name: "未分组", exact: true }).click();
  await expect(appCard).toBeVisible();
  await expect(page.getByText("帮助文件", { exact: true })).toHaveCount(0);
  await expect(page.getByText("失效应用", { exact: true })).toHaveCount(0);

  /* 全部应用栏没有可展开的已忽略项区块 */
  await page.getByRole("button", { name: "全部应用", exact: true }).click();
  const includeIgnored = page.getByLabel("包含已忽略项", { exact: true });
  await includeIgnored.check();
  await expect(page.getByTestId("all-ignored")).toHaveCount(0);
  await includeIgnored.uncheck();
});
