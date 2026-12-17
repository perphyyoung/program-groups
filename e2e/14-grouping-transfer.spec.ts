import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  createFakeExe,
  createFakeShortcuts,
  createShortcuts,
  launchApp,
  makeWorkdir,
  refreshLibrary,
} from "./e2e-helper";
import { expect, test } from "./fixtures";

test("导出：只包含分组、组内应用、手动忽略与备注", async () => {
  const base = await makeWorkdir("pg-grouping-export-");
  const appData = join(base, "appdata");
  const scanDir = join(base, "scan");
  const appsDir = join(base, "apps");
  const outDir = join(base, "out");
  mkdirSync(appData, { recursive: true });
  mkdirSync(outDir, { recursive: true });
  createFakeShortcuts(scanDir, appsDir, ["导出应用", "忽略应用"]);

  const { app, page } = await launchApp(appData, scanDir, [], { PG_BACKUP_DIR: outDir });
  try {
    await expect(page.getByText(/^扫描完成：/u)).toBeVisible();
    await page.getByRole("button", { name: "未分组", exact: true }).click();
    const exportRow = page.getByRole("row", { name: "导出应用", exact: true });
    await expect(exportRow).toBeVisible();
    await exportRow.hover();
    await page.getByRole("button", { name: "添加「导出应用」的备注", exact: true }).click();
    const noteInput = page.getByLabel("备注「导出应用」", { exact: true });
    await noteInput.fill("常用");
    await noteInput.press("Enter");
    await expect(
      page.getByRole("button", { name: "编辑「导出应用」的备注", exact: true }),
    ).toContainText("常用");

    await page.getByRole("button", { name: "新建分组", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "新建分组", exact: true });
    await dialog.getByLabel("分组名", { exact: true }).fill("迁移组");
    await dialog.getByRole("button", { name: "创建分组", exact: true }).click();

    await page.getByRole("row", { name: "导出应用", exact: true }).click();
    await page.getByLabel("选择分组").selectOption({ label: "迁移组" });
    await page.getByRole("button", { name: "加入", exact: true }).click();
    await expect(page.getByRole("button", { name: "迁移组", exact: true })).toContainText("1");

    await page.getByRole("button", { name: "手动忽略「忽略应用」", exact: true }).click();
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await page.getByRole("button", { name: "导出分组信息", exact: true }).click();
    await expect(page.getByText("分组信息已导出", { exact: true })).toBeVisible();

    const jsonPath = join(outDir, "pg-groups-e2e.json");
    await expect.poll(() => existsSync(jsonPath)).toBe(true);
    const file = JSON.parse(readFileSync(jsonPath, "utf8")) as {
      app: string;
      kind: string;
      version: number;
      groups: { name: string; apps: { source: string; key: string; name: string }[] }[];
      manualIgnored: { source: string; key: string; name: string }[];
      notes: { kind: string; source?: string; key?: string; path?: string; note: string }[];
    };
    expect(file.app).toBe("program-groups");
    expect(file.kind).toBe("grouping");
    expect(file.version).toBe(1);
    expect(file.groups).toHaveLength(1);
    expect(file.groups[0]!.name).toBe("迁移组");
    expect(file.groups[0]!.apps).toHaveLength(1);
    expect(file.groups[0]!.apps[0]!.source).toBe("start");
    expect(file.groups[0]!.apps[0]!.key).toMatch(/\\fake-1\.exe$/u);
    expect(file.manualIgnored).toHaveLength(1);
    expect(file.manualIgnored[0]!.key).toMatch(/\\fake-2\.exe$/u);
    expect(file.notes).toHaveLength(1);
    expect(file.notes[0]).toEqual({
      kind: "app",
      source: "start",
      key: expect.stringMatching(/\\fake-1\.exe$/u),
      note: "常用",
    });
  } finally {
    await app.close().catch(() => undefined);
    rmSync(base, { recursive: true, maxRetries: 3, retryDelay: 100 });
  }
});

test("导入：覆盖分组、手动忽略与备注，未安装应用记为缺失并在重扫后归组", async () => {
  const base = await makeWorkdir("pg-grouping-import-");
  const appData = join(base, "appdata");
  const scanDir = join(base, "scan");
  const appsDir = join(base, "apps");
  const inDir = join(base, "in");
  mkdirSync(appData, { recursive: true });
  mkdirSync(inDir, { recursive: true });
  const importExe = createFakeExe(appsDir, "fake-1");
  const ignoredExe = createFakeExe(appsDir, "fake-2");
  const ghostExe = createFakeExe(appsDir, "ghost");
  createShortcuts(scanDir, [
    { name: "导入应用", target: importExe },
    { name: "保留忽略", target: ignoredExe },
  ]);
  writeFileSync(
    join(inDir, "pg-groups-e2e.json"),
    JSON.stringify(
      {
        app: "program-groups",
        kind: "grouping",
        version: 1,
        exportedAt: "2026-12-11T00:00:00.000Z",
        groups: [
          {
            name: "迁移组",
            apps: [
              { source: "start", key: importExe, name: "导入应用" },
              { source: "start", key: ghostExe, name: "未安装应用" },
            ],
          },
        ],
        manualIgnored: [{ source: "start", key: ignoredExe, name: "保留忽略" }],
        notes: [{ kind: "app", source: "start", key: importExe, note: "导入备注" }],
      },
      null,
      2,
    ),
    "utf8",
  );

  const { app, page } = await launchApp(appData, scanDir, [], { PG_BACKUP_DIR: inDir });
  try {
    await expect(page.getByText(/^扫描完成：/u)).toBeVisible();
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await page.getByRole("button", { name: "导入分组信息", exact: true }).click();

    const confirm = page.getByRole("dialog", { name: "导入分组信息？", exact: true });
    await expect(confirm).toBeVisible();
    await expect(
      confirm.getByText(
        "文件包含 1 个分组、2 个组内应用、1 个手动忽略应用、1 条备注。其中 1 个应用当前未安装，导入后会进入「缺失应用」栏，装好后自动回到原分组。导入会覆盖当前的分组、手动忽略和备注；完整应用列表与图标不受影响。",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(confirm.getByRole("button", { name: "取消", exact: true })).toBeFocused();
    await confirm.getByRole("button", { name: "导入分组信息", exact: true }).click();
    await expect(
      page.getByText("已导入 1 个分组、2 个应用、1 条备注；1 个应用记为缺失", { exact: true }),
    ).toBeVisible();

    await page.getByRole("button", { name: "缺失应用", exact: true }).click();
    /* 缺失行整行 aria-label 为应用名，与缺失应用栏共用 MissingAppRow；用名称单元格断言 */
    await expect(page.getByText("未安装应用", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "已忽略", exact: true }).click();
    await page.getByRole("button", { name: "手动忽略", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "取消忽略「保留忽略」", exact: true }),
    ).toBeVisible();

    /* 导入后应用直接回到分组，不再出现在未分组 */
    await page.getByRole("button", { name: "迁移组", exact: true }).click();
    const importedRow = page.getByRole("row", { name: "导入应用", exact: true });
    await expect(importedRow).toBeVisible();
    await expect(importedRow).toContainText("迁移组");
    await expect(
      page.getByRole("button", { name: "编辑「导入应用」的备注", exact: true }),
    ).toContainText("导入备注");

    /* 占位缺失记录在重新扫描到同一 exe 后恢复 active，并自动回到原分组 */
    createShortcuts(scanDir, [{ name: "未安装应用", target: ghostExe }]);
    await refreshLibrary(page);
    await expect(page.getByText(/^扫描完成：新增 0，缺失 0，忽略 0，重复 0$/u)).toBeVisible();
    const restored = page.getByRole("row", { name: "未安装应用", exact: true });
    await expect(restored).toBeVisible();
    await expect(restored).toContainText("迁移组");
  } finally {
    await app.close().catch(() => undefined);
    rmSync(base, { recursive: true, maxRetries: 3, retryDelay: 100 });
  }
});
