# scripts

临时验证后确认长期有用的脚本放这里，纳入版本管理；一次性脚本留在 `temp/`（已忽略）。

## shell-icon-extract.ps1

用途：验证 Windows Shell 图标提取。调用 `SHCreateItemFromParsingName` + `IShellItemImageFactory::GetImage`，从 exe 或 Store 应用（`shell:AppsFolder\<AUMID>`）取 256×256 PNG，用于排查「图标变成通用图 / 32×32 / Store 无资源」的问题。

用法：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\shell-icon-extract.ps1 `
  'C:\Path\App.exe' 'shell:AppsFolder\Microsoft.MicrosoftOfficeHub_8wekyb3d8bbwe!Microsoft.MicrosoftOfficeHub'
```

- 可传多个路径；默认输出到 `temp/shell-icons`，文件名 `<序号>-<名称>.png`，可用 `-OutDir` 指定。
- 每个目标输出 `OK ... 尺寸 bytes md5` 或 `FAIL ... 原因`；有失败时退出码为 1。
- 应用内的批量提取逻辑在 `electron/shell-icons.ts`，与本脚本使用同一套 Shell 接口；本脚本只用于人工诊断。
