import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Page } from "@playwright/test";
import {
  clearActiveApps,
  createFakeShortcuts,
  createShortcut,
  refreshLibrary as refresh,
} from "./e2e-helper";
import { expect, test } from "./fixtures";

const DAY_MS = 24 * 60 * 60 * 1000;
const at = (daysAgo: number) => new Date(Date.now() - daysAgo * DAY_MS).toISOString();

/** 行序断言：AppRow 携带 data-app-row，aria-label 即应用名 */
function rowNames(page: Page): Promise<(string | null)[]> {
  return page
    .locator("[data-app-row]")
    .evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
}

async function openUngrouped(page: Page): Promise<void> {
  await page.getByRole("button", { name: "未分组", exact: true }).click();
}

test("名称表头三态循环：升序、降序、回原序", async ({ slot }) => {
  const { page } = slot;
  await openUngrouped(page);
  await clearActiveApps(page, slot.scanDir);
  await expect(page.getByTestId("list-header")).toHaveCount(0);

  /* fixture 应用用 slot.fixtureExe 原位恢复（rowid 不变）；其余应用走批量 fake exe。
     同批扫描的 rowid 按目录枚举序（NTFS 文件名序）：Z排序(0x5A) 在 排序b/c 之前 */
  createShortcut(slot.scanDir, "测试应用", slot.fixtureExe);
  createFakeShortcuts(slot.scanDir, join(slot.base, "apps"), ["Z排序", "排序b", "排序c"]);
  await refresh(page);
  await expect(page.getByTestId("list-header")).toBeVisible();

  /* 原序 = 收录顺序（rowid）：fixture 应用最早，其余按目录枚举序 */
  expect(await rowNames(page)).toEqual(["测试应用", "Z排序", "排序b", "排序c"]);

  const header = page.getByTestId("list-header");
  const nameBtn = header.getByRole("button", { name: "名称", exact: true });
  await nameBtn.click();
  /* zh collator：hanzi 按拼音在拉丁字母前，升序 测(cè) < 排(pái-b) < 排(pái-c) < Z(latin) */
  expect(await rowNames(page)).toEqual(["测试应用", "排序b", "排序c", "Z排序"]);
  await expect(page.getByTestId("sort-name")).toHaveAttribute("aria-sort", "ascending");
  await expect(header.locator("[aria-sort]")).toHaveCount(1);

  await nameBtn.click();
  expect(await rowNames(page)).toEqual(["Z排序", "排序c", "排序b", "测试应用"]);
  await expect(page.getByTestId("sort-name")).toHaveAttribute("aria-sort", "descending");

  await nameBtn.click();
  expect(await rowNames(page)).toEqual(["测试应用", "Z排序", "排序b", "排序c"]);
  await expect(header.locator("[aria-sort]")).toHaveCount(0);
});

test("收录日期表头按 first_seen_at 排序", async ({ slot }) => {
  const { page } = slot;
  await openUngrouped(page);
  await clearActiveApps(page, slot.scanDir);
  createFakeShortcuts(slot.scanDir, join(slot.base, "apps"), ["日期中", "日期新", "日期旧"]);
  await refresh(page);

  /* 日期来自主进程时间戳，只能 SQL seed：先 refresh 保证行存在，再关实例改库重启 */
  await slot.app.close().catch(() => undefined);
  const db = new DatabaseSync(join(slot.appData, "pg.db"));
  db.prepare("UPDATE apps SET first_seen_at = ? WHERE name = ?").run(at(10), "日期中");
  db.prepare("UPDATE apps SET first_seen_at = ? WHERE name = ?").run(at(1), "日期新");
  db.prepare("UPDATE apps SET first_seen_at = ? WHERE name = ?").run(at(30), "日期旧");
  db.close();
  await slot.relaunch();

  const page2 = slot.page;
  await openUngrouped(page2);
  await expect(page2.getByTestId("list-header")).toBeVisible();
  /* 原序仍是收录顺序，与日期无关 */
  expect(await rowNames(page2)).toEqual(["日期中", "日期新", "日期旧"]);

  const dateBtn = page2
    .getByTestId("list-header")
    .getByRole("button", { name: "收录日期", exact: true });
  await dateBtn.click();
  expect(await rowNames(page2)).toEqual(["日期旧", "日期中", "日期新"]);
  await expect(page2.getByRole("row", { name: "日期旧", exact: true })).toContainText(
    /\d{4}-\d{2}-\d{2}/,
  );

  await dateBtn.click();
  expect(await rowNames(page2)).toEqual(["日期新", "日期中", "日期旧"]);
});

test("备注表头排序：空备注按空串参与比较", async ({ slot }) => {
  const { page } = slot;
  await openUngrouped(page);
  await clearActiveApps(page, slot.scanDir);
  createFakeShortcuts(slot.scanDir, join(slot.base, "apps"), ["注c", "注a", "注b"]);
  await refresh(page);
  expect(await rowNames(page)).toEqual(["注c", "注a", "注b"]);

  /* 行内加备注：hover 显示「＋ 备注」，Enter 提交 */
  await page.getByRole("row", { name: "注b", exact: true }).hover();
  await page.getByRole("button", { name: "添加「注b」的备注", exact: true }).click();
  const noteB = page.getByLabel("备注「注b」", { exact: true });
  await noteB.fill("note-1");
  await noteB.press("Enter");
  await page.getByRole("row", { name: "注c", exact: true }).hover();
  await page.getByRole("button", { name: "添加「注c」的备注", exact: true }).click();
  const noteC = page.getByLabel("备注「注c」", { exact: true });
  await noteC.fill("note-2");
  await noteC.press("Enter");

  const noteBtn = page
    .getByTestId("list-header")
    .getByRole("button", { name: "备注", exact: true });
  await noteBtn.click();
  expect(await rowNames(page)).toEqual(["注a", "注b", "注c"]);

  await noteBtn.click();
  expect(await rowNames(page)).toEqual(["注c", "注b", "注a"]);
});
