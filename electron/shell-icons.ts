import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { log } from "./logger";

/**
 * 一个 Shell 图标提取任务。
 * shellPath 既可以是 exe / 图标文件路径，也可以是 `shell:AppsFolder\<AUMID>`；
 * outPath 是最终 PNG 的绝对路径，成功时由 PowerShell 写入。
 */
export interface ShellIconTask {
  id: string;
  shellPath: string;
  outPath: string;
}

export interface ShellIconBatchResult {
  ok: Set<string>;
  failed: Set<string>;
}

/** 批量提取上限：正常 300+ 个应用约数秒，超时视为失败并走调用方兜底 */
const BATCH_TIMEOUT_MS = 120_000;

/**
 * PowerShell 5.1 兼容：不用字符串插值 / out var，避免 Add-Type 编译失败。
 * 逐行回传 `PGICON\t<id>\tok|fail`，主进程据此更新进度。
 * 任务 JSON 直接赋值给 $tasks，不要写成 @(... | ConvertFrom-Json)：
 * PowerShell 5.1 会把数组当成单个管道对象，@() 再包一层后 foreach 只跑一次。
 */
const EXTRACT_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

public static class ShellIconExtractor
{
    [StructLayout(LayoutKind.Sequential)]
    public struct SIZE { public int cx; public int cy; public SIZE(int cx, int cy) { this.cx = cx; this.cy = cy; } }

    [Flags]
    public enum SIIGBF
    {
        RESIZETOFIT = 0x00,
        BIGGERSIZEOK = 0x01,
        MEMORYONLY = 0x02,
        ICONONLY = 0x04,
        THUMBNAILONLY = 0x08,
        INCACHEONLY = 0x10,
        CROPTOSQUARE = 0x20,
        WIDETHUMBNAILS = 0x40,
        ICONBACKGROUND = 0x80,
        SCALEUP = 0x100
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct BITMAPINFOHEADER
    {
        public uint biSize;
        public int biWidth;
        public int biHeight;
        public ushort biPlanes;
        public ushort biBitCount;
        public uint biCompression;
        public uint biSizeImage;
        public int biXPelsPerMeter;
        public int biYPelsPerMeter;
        public uint biClrUsed;
        public uint biClrImportant;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct BITMAPINFO
    {
        public BITMAPINFOHEADER bmiHeader;
        public uint bmiColors;
    }

    [ComImport]
    [Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellItemImageFactory
    {
        void GetImage(SIZE size, SIIGBF flags, out IntPtr phbm);
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    static extern int SHCreateItemFromParsingName(
        string pszPath,
        IntPtr pbc,
        ref Guid riid,
        [MarshalAs(UnmanagedType.Interface)] out IShellItemImageFactory shellItem);

    [DllImport("gdi32.dll")]
    static extern bool DeleteObject(IntPtr hObject);

    [DllImport("gdi32.dll")]
    static extern int GetDIBits(IntPtr hdc, IntPtr hbmp, uint uStartScan, uint cScanLines, byte[] lpvBits, ref BITMAPINFO lpbi, uint uUsage);

    [DllImport("user32.dll")]
    static extern IntPtr GetDC(IntPtr hWnd);

    [DllImport("user32.dll")]
    static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);

    public static void Save(string path, int size, string outFile)
    {
        var iid = typeof(IShellItemImageFactory).GUID;
        IShellItemImageFactory factory;
        int hr = SHCreateItemFromParsingName(path, IntPtr.Zero, ref iid, out factory);
        if (hr != 0 || factory == null) throw new COMException(string.Format("SHCreateItemFromParsingName failed 0x{0:X8}", hr), hr);
        IntPtr hbitmap;
        factory.GetImage(new SIZE(size, size), SIIGBF.BIGGERSIZEOK | SIIGBF.ICONONLY | SIIGBF.RESIZETOFIT, out hbitmap);
        if (hbitmap == IntPtr.Zero) throw new InvalidOperationException("GetImage returned 0");
        try
        {
            // Image.FromHbitmap 会丢掉 alpha，把透明区域写成不透明黑色；这里用 GetDIBits 保留 32bpp 像素
            var bmi = new BITMAPINFO();
            bmi.bmiHeader.biSize = (uint)Marshal.SizeOf(typeof(BITMAPINFOHEADER));
            bmi.bmiHeader.biWidth = size;
            bmi.bmiHeader.biHeight = -size;
            bmi.bmiHeader.biPlanes = 1;
            bmi.bmiHeader.biBitCount = 32;
            bmi.bmiHeader.biCompression = 0;
            var pixels = new byte[size * size * 4];
            IntPtr hdc = GetDC(IntPtr.Zero);
            int lines;
            try { lines = GetDIBits(hdc, hbitmap, 0, (uint)size, pixels, ref bmi, 0); }
            finally { ReleaseDC(IntPtr.Zero, hdc); }
            if (lines == 0) throw new InvalidOperationException("GetDIBits returned 0");
            using (var bmp = new Bitmap(size, size, PixelFormat.Format32bppArgb))
            {
                var data = bmp.LockBits(new Rectangle(0, 0, size, size), ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
                try { Marshal.Copy(pixels, 0, data.Scan0, pixels.Length); }
                finally { bmp.UnlockBits(data); }
                bmp.Save(outFile, ImageFormat.Png);
            }
        }
        finally { DeleteObject(hbitmap); }
    }
}
'@ -ReferencedAssemblies System.Drawing

$tasks = Get-Content -LiteralPath $args[0] -Raw -Encoding UTF8 | ConvertFrom-Json
foreach ($task in $tasks) {
  $out = [string]$task.outPath
  $tmp = $out + '.tmp'
  try {
    [void][ShellIconExtractor]::Save([string]$task.shellPath, 256, $tmp)
    if (Test-Path -LiteralPath $out) { Remove-Item -LiteralPath $out -Force }
    [IO.File]::Move($tmp, $out)
    [Console]::Out.WriteLine('PGICON' + [char]9 + $task.id + [char]9 + 'ok')
  } catch {
    if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
    [Console]::Out.WriteLine('PGICON' + [char]9 + $task.id + [char]9 + 'fail')
  }
}
`;

/** 用一次 PowerShell 子进程批量取图标；逐任务回调，未返回的任务一律计失败 */
export function extractShellIcons(
  tasks: ShellIconTask[],
  onTask?: (id: string, ok: boolean) => void,
): Promise<ShellIconBatchResult> {
  const ok = new Set<string>();
  const failed = new Set<string>();
  if (tasks.length === 0) return Promise.resolve({ ok, failed });

  let tempDir: string;
  try {
    tempDir = mkdtempSync(join(tmpdir(), "pg-shell-icons-"));
    writeFileSync(join(tempDir, "tasks.json"), JSON.stringify(tasks), "utf8");
    writeFileSync(join(tempDir, "extract.ps1"), EXTRACT_SCRIPT, "utf8");
  } catch (error) {
    log.warn(
      `[icons] 准备 Shell 提取任务失败：${error instanceof Error ? error.message : String(error)}`,
    );
    for (const task of tasks) failed.add(task.id);
    return Promise.resolve({ ok, failed });
  }

  const handleLine = (line: string): void => {
    const parts = line.split("\t");
    if (parts[0] !== "PGICON") return;
    const id = parts[1];
    if (!id || ok.has(id) || failed.has(id)) return;
    if (parts[2] === "ok") {
      ok.add(id);
      onTask?.(id, true);
    } else {
      failed.add(id);
      onTask?.(id, false);
    }
  };

  return new Promise((resolve) => {
    const scriptPath = join(tempDir, "extract.ps1");
    const tasksPath = join(tempDir, "tasks.json");
    const child = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        scriptPath,
        tasksPath,
      ],
      { windowsHide: true },
    );
    let buffer = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => {
      log.warn(`[icons] Shell 提取超时（${tasks.length} 个任务），终止进程`);
      child.kill();
    }, BATCH_TIMEOUT_MS);

    const finish = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      for (const line of buffer.split(/\r?\n/u)) {
        if (line.trim()) handleLine(line);
      }
      buffer = "";
      for (const task of tasks) {
        if (ok.has(task.id) || failed.has(task.id)) continue;
        failed.add(task.id);
        onTask?.(task.id, false);
      }
      log.info(
        `[icons] Shell 批量提取完成 ok=${ok.size} failed=${failed.size} total=${tasks.length}`,
      );
      try {
        rmSync(tempDir, { recursive: true, force: true });
      } catch (error) {
        log.warn(
          `[icons] 清理 Shell 提取临时目录失败 ${tempDir}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      resolve({ ok, failed });
    };

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buffer += chunk;
      const lines = buffer.split(/\r?\n/u);
      buffer = lines.pop() ?? "";
      for (const line of lines) handleLine(line);
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      if (stderr.length < 4000) stderr += chunk;
    });
    child.on("error", (error) => {
      log.warn(`[icons] 启动 Shell 提取进程失败：${error.message}`);
      finish();
    });
    child.on("close", (code) => {
      if (code !== 0) {
        log.warn(
          `[icons] Shell 提取进程退出码 ${String(code)}${stderr ? `：${stderr.trim()}` : ""}`,
        );
      }
      finish();
    });
  });
}
