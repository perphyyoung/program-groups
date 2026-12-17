import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { version } from "../package.json";
import { launchApp, makeWorkdir } from "./e2e-helper";
import { expect, test } from "./fixtures";

test("设置页按需更新图标缓存，支持全量重建", async ({ slot }) => {
  const { page } = slot;
  /* 默认栏是近期变化，先切到未分组确认应用在列 */
  await page.getByRole("button", { name: "未分组", exact: true }).click();
  await expect(page.getByRole("row", { name: "测试应用", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await expect(page.getByRole("heading", { name: "图标缓存", exact: true })).toBeVisible();
  await expect(page.getByText(`Program Groups v${version}`, { exact: true })).toBeVisible();
  /* 来源不再由用户选择：右上角只有全量重建复选框 */
  const full = page.getByRole("checkbox", { name: "全量重建", exact: true });
  await expect(full).not.toBeChecked();
  const iconRegion = page.getByRole("region", { name: "图标缓存", exact: true });
  const pendingBadge = iconRegion.getByText("待缓存", { exact: true });
  await expect(pendingBadge).toBeVisible();
  await expect(page.getByRole("button", { name: "刷新", exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "更新图标缓存", exact: true }).click();
  await expect(page.getByText("图标缓存已更新", { exact: true })).toBeVisible();
  await expect(pendingBadge).toHaveCount(0);

  await page.getByRole("button", { name: "未分组", exact: true }).click();
  const icon = page.getByRole("img", { name: "测试应用", exact: true });
  await expect(icon).toHaveAttribute("src", /^pg-icon:\/\//u);

  await page.getByRole("button", { name: "设置", exact: true }).click();
  await full.check();
  await expect(page.getByRole("button", { name: "重建图标缓存", exact: true })).toBeVisible();
  const legacy = join(slot.appData, "icons", "start_legacy.png");
  writeFileSync(legacy, "old");
  await page.getByRole("button", { name: "重建图标缓存", exact: true }).click();
  await expect(page.getByText("图标缓存已重建", { exact: true })).toBeVisible();
  await expect(pendingBadge).toHaveCount(0);
  await expect.poll(() => existsSync(legacy)).toBe(false);
});

test("Store 无图标资源的应用不计入待缓存", async () => {
  const base = await makeWorkdir("pg-noicon-e2e-");
  const appData = join(base, "appdata");
  const scanDir = join(base, "scan");
  mkdirSync(appData, { recursive: true });
  mkdirSync(scanDir, { recursive: true });
  const storeJson = JSON.stringify([
    {
      Name: "无图标应用",
      AppID: "Test.NoIcon_8wekyb3d8bbwe!App",
      SignatureKind: "Store",
      IconSource: "",
    },
  ]);

  const { app, page } = await launchApp(appData, scanDir, [], { PG_STORE_JSON: storeJson });
  try {
    await expect(page.getByRole("row", { name: "无图标应用", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "设置", exact: true }).click();
    const iconRegion = page.getByRole("region", { name: "图标缓存", exact: true });
    await expect(iconRegion.getByText("待缓存", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "更新图标缓存", exact: true }).click();
    await expect(page.getByText("图标缓存已更新", { exact: true })).toBeVisible();
    await expect(iconRegion.getByText("待缓存", { exact: true })).toHaveCount(0);
  } finally {
    await app.close().catch(() => undefined);
    rmSync(base, { recursive: true, force: true });
  }
});
