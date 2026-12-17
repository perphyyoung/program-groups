import { expect, test } from "./fixtures";

test("应用备注持久化并参与搜索", async ({ slot }) => {
  const { page } = slot;
  /* 默认栏是近期变化，先切到未分组 */
  await page.getByRole("button", { name: "未分组", exact: true }).click();
  const appRow = page.getByRole("row", { name: "测试应用", exact: true });
  await expect(appRow).toBeVisible();

  await appRow.hover();
  await page.getByRole("button", { name: "添加「测试应用」的备注", exact: true }).click();
  const appNote = page.getByLabel("备注「测试应用」", { exact: true });
  await expect(appNote).toBeFocused();
  await expect.poll(() => page.evaluate(() => document.scrollingElement?.scrollTop ?? 0)).toBe(0);
  await appNote.fill("这是一条超过十个字的备注");
  await appNote.press("Enter");
  await expect(
    page.getByRole("button", { name: "编辑「测试应用」的备注", exact: true }),
  ).toContainText("这是一条超过十个字的备注");

  const search = page.getByPlaceholder("搜索当前列表", { exact: true });
  await search.fill("这是一条超过十个字的备注");
  await expect(appRow).toBeVisible();
  await search.fill("");

  await slot.relaunch();
  const restarted = slot.page;
  await restarted.getByRole("button", { name: "未分组", exact: true }).click();
  await expect(
    restarted.getByRole("button", { name: "编辑「测试应用」的备注", exact: true }),
  ).toContainText("这是一条超过十个字的备注");
});
