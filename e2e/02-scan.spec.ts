import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  createFakeExe,
  createShortcut,
  launchApp,
  makeWorkdir,
  refreshLibrary,
} from "./e2e-helper";
import { expect, test } from "./fixtures";

test("自动忽略行拖入分组：取消忽略并直接归组", async () => {
  const base = await makeWorkdir("pg-ignore-drag-");
  const appData = join(base, "appdata");
  const scanDir = join(base, "scan");
  mkdirSync(appData, { recursive: true });
  createShortcut(scanDir, "测试应用 帮助", createFakeExe(join(base, "apps"), "fake-2"));
  const { app, page } = await launchApp(appData, scanDir);
  try {
    await page.getByRole("button", { name: "已忽略", exact: true }).click();
    await page.getByRole("button", { name: "开始菜单自动忽略应用", exact: true }).click();

    await page.getByRole("button", { name: "新建分组", exact: true }).click();
    await page.getByLabel("分组名").fill("自动组");
    await page.getByRole("button", { name: "创建分组", exact: true }).click();

    const handle = page.getByTitle("拖动「测试应用 帮助」到分组", { exact: true });
    const groupNav = page.getByRole("button", { name: "自动组", exact: true });
    await handle.dragTo(groupNav);

    await expect(
      page.getByText("已恢复「测试应用 帮助」并加入「自动组」", { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "已忽略", exact: true })).toContainText("0");
    await expect(groupNav).toContainText("1");
    await groupNav.click();
    await expect(page.getByRole("row", { name: "测试应用 帮助", exact: true })).toBeVisible();
  } finally {
    await app.close().catch(() => undefined);
    rmSync(base, { recursive: true, maxRetries: 3, retryDelay: 100 });
  }
});

test("开始菜单自动忽略非主体应用，可取消忽略", async ({ slot }) => {
  const { page } = slot;
  /* 默认栏是近期变化，先切到未分组 */
  await page.getByRole("button", { name: "未分组", exact: true }).click();

  const appCard = page.getByRole("row", { name: "测试应用", exact: true });
  await expect(appCard).toBeVisible();
  await expect(page.getByRole("group", { name: "按来源筛选", exact: true })).toHaveCount(0);
  await expect(page.getByText(/^扫描完成：新增 1，缺失 0，忽略 1，重复 0$/u)).toBeVisible();
  await expect(appCard.getByRole("img", { name: "测试应用", exact: true })).toHaveCount(0);
  await expect(appCard.getByText("测", { exact: true })).toBeVisible();

  const ignoredNav = page.getByRole("button", { name: "已忽略", exact: true });
  await expect(ignoredNav).toContainText("1");
  await ignoredNav.click();
  const autoGroup = page.getByRole("button", { name: "开始菜单自动忽略应用", exact: true });
  await expect(autoGroup).toContainText("1");
  await autoGroup.click();
  await expect(page.getByText("测试应用 帮助", { exact: true })).toBeVisible();

  /* 取消忽略不重扫：直接收录为正常应用 */
  await page.getByRole("button", { name: "取消忽略「测试应用 帮助」", exact: true }).click();
  await expect(page.getByText("已恢复「测试应用 帮助」", { exact: true })).toBeVisible();
  await expect(ignoredNav).toContainText("0");
  await page.getByRole("button", { name: "未分组", exact: true }).click();
  await expect(page.getByRole("row", { name: "测试应用 帮助", exact: true })).toBeVisible();

  /* 非 exe 与目标缺失的快捷方式仍然静默跳过 */
  const chm = join(slot.base, "help.chm");
  writeFileSync(chm, "");
  createShortcut(slot.scanDir, "帮助文件", chm);
  createShortcut(slot.scanDir, "失效应用", "C:\\PG-Missing\\missing.exe");
  await refreshLibrary(page);
  await expect(page.getByText(/^扫描完成：新增 0，缺失 0，忽略 0，重复 0$/u)).toBeVisible();
  await expect(ignoredNav).toContainText("0");
  await expect(page.getByText("帮助文件", { exact: true })).toHaveCount(0);
  await expect(page.getByText("失效应用", { exact: true })).toHaveCount(0);

  /* 取消忽略名单持久化，重启后帮助入口仍未被自动忽略 */
  await slot.relaunch();
  const restarted = slot.page;
  await expect(restarted.getByRole("button", { name: "已忽略", exact: true })).toContainText("0");
  await restarted.getByRole("button", { name: "未分组", exact: true }).click();
  await expect(restarted.getByRole("row", { name: "测试应用 帮助", exact: true })).toBeVisible();
});
