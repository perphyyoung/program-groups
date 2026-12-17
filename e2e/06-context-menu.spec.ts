import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { launchApp, makeWorkdir, refreshLibrary } from "./e2e-helper";
import { expect, test } from "./fixtures";

test("应用行右键菜单提供启动与两项路径定位", async ({ slot }) => {
  const { page } = slot;
  /* 默认栏是近期变化，先切到未分组 */
  await page.getByRole("button", { name: "未分组", exact: true }).click();
  const appRow = page.getByRole("row", { name: "测试应用", exact: true });
  await expect(appRow).toBeVisible();

  await appRow.click({ button: "right" });
  const menu = page.getByRole("menu", { name: "行操作", exact: true });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem")).toHaveCount(3);
  await expect(menu.getByRole("menuitem", { name: "启动", exact: true })).toBeEnabled();
  await expect(menu.getByRole("menuitem", { name: "打开目标路径", exact: true })).toBeEnabled();
  await expect(menu.getByRole("menuitem", { name: "打开链接路径", exact: true })).toBeEnabled();

  /* 鼠标悬停与键盘焦点保持同一项 */
  const targetItem = menu.getByRole("menuitem", { name: "打开目标路径", exact: true });
  await targetItem.hover();
  await expect(targetItem).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(appRow).toBeFocused();

  /* Tab 关闭菜单，焦点继续向后移动，不困在菜单里 */
  await appRow.click({ button: "right" });
  await expect(menu).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(menu).toBeHidden();
  await expect(appRow).not.toBeFocused();

  /* 键盘同样能打开同一菜单 */
  await appRow.focus();
  await page.keyboard.press("Shift+F10");
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  /* Enter / Space 只切换选中，不启动 */
  await appRow.focus();
  await page.keyboard.press("Space");
  await expect(page.getByText("已选 1 项", { exact: true })).toBeVisible();
  await page.keyboard.press("Space");
  await expect(page.getByText("已选 1 项", { exact: true })).toHaveCount(0);

  /* 单击选中，再次单击取消选中 */
  await appRow.click();
  await expect(page.getByText("已选 1 项", { exact: true })).toBeVisible();
  await appRow.click();
  await expect(page.getByText("已选 1 项", { exact: true })).toHaveCount(0);
});

test("Store 自动忽略行右键菜单：路径项置灰", async () => {
  const base = await makeWorkdir("pg-ignore-menu-");
  const appData = join(base, "appdata");
  const scanDir = join(base, "scan");
  mkdirSync(appData, { recursive: true });
  mkdirSync(scanDir, { recursive: true });
  const storeJson = JSON.stringify([
    {
      Name: "打包应用",
      AppID: "Test.Pkg_8wekyb3d8bbwe!App",
      SignatureKind: "System",
      IconSource: "",
    },
  ]);
  const { app, page } = await launchApp(appData, scanDir, [], { PG_STORE_JSON: storeJson });
  try {
    await page.getByRole("button", { name: "已忽略", exact: true }).click();
    const group = page.getByRole("button", { name: "Store 自动忽略应用", exact: true });
    await expect(group).toBeVisible();
    await group.click();

    const row = page.getByText("打包应用", { exact: true });
    await expect(row).toBeVisible();
    await row.click({ button: "right" });

    const menu = page.getByRole("menu", { name: "行操作", exact: true });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "启动", exact: true })).toBeEnabled();
    await expect(menu.getByRole("menuitem", { name: "打开目标路径", exact: true })).toBeDisabled();
    await expect(menu.getByRole("menuitem", { name: "打开链接路径", exact: true })).toBeDisabled();
    await page.keyboard.press("Escape");
  } finally {
    await app.close().catch(() => undefined);
    rmSync(base, { recursive: true, maxRetries: 3, retryDelay: 100 });
  }
});

test("Store 自动忽略行可取消忽略并保持", async () => {
  const base = await makeWorkdir("pg-store-restore-");
  const appData = join(base, "appdata");
  const scanDir = join(base, "scan");
  mkdirSync(appData, { recursive: true });
  mkdirSync(scanDir, { recursive: true });
  const storeJson = JSON.stringify([
    {
      Name: "打包应用",
      AppID: "Test.Pkg_8wekyb3d8bbwe!App",
      SignatureKind: "System",
      IconSource: "",
    },
  ]);
  const { app, page } = await launchApp(appData, scanDir, [], { PG_STORE_JSON: storeJson });
  try {
    await page.getByRole("button", { name: "已忽略", exact: true }).click();
    await page.getByRole("button", { name: "Store 自动忽略应用", exact: true }).click();
    await page.getByRole("button", { name: "取消忽略「打包应用」", exact: true }).click();
    await expect(page.getByText("已恢复「打包应用」", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "已忽略", exact: true })).toContainText("0");

    await page.getByRole("button", { name: "未分组", exact: true }).click();
    const row = page.getByRole("row", { name: "打包应用", exact: true });
    await expect(row).toBeVisible();
    await expect(row).toContainText("store");

    /* 再扫一次：恢复名单生效，不会回到忽略栏 */
    await refreshLibrary(page);
    await expect(page.getByRole("button", { name: "已忽略", exact: true })).toContainText("0");
    await expect(page.getByRole("row", { name: "打包应用", exact: true })).toBeVisible();
  } finally {
    await app.close().catch(() => undefined);
    rmSync(base, { recursive: true, maxRetries: 3, retryDelay: 100 });
  }
});

test("备注输入框内右键不弹出行菜单", async ({ slot }) => {
  const { page } = slot;
  /* 默认栏是近期变化，先切到未分组 */
  await page.getByRole("button", { name: "未分组", exact: true }).click();
  const appRow = page.getByRole("row", { name: "测试应用", exact: true });
  await expect(appRow).toBeVisible();
  await appRow.hover();
  await page.getByRole("button", { name: "添加「测试应用」的备注", exact: true }).click();

  const noteInput = page.getByLabel("备注「测试应用」", { exact: true });
  await expect(noteInput).toBeFocused();
  await noteInput.dispatchEvent("contextmenu");
  await expect(page.getByRole("menu", { name: "行操作", exact: true })).toHaveCount(0);
  await noteInput.press("Escape");
});
