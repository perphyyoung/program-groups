# 用 Windows Shell 的 IShellItemImageFactory 提取 256×256 图标，验证 pg 的图标方案。
# 用法：
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\shell-icon-extract.ps1 `
#     'C:\Path\App.exe' 'shell:AppsFolder\Microsoft.MicrosoftOfficeHub_8wekyb3d8bbwe!Microsoft.MicrosoftOfficeHub'
# 默认输出到 temp\shell-icons，可用 -OutDir 指定。
param(
  [Parameter(Mandatory = $true, Position = 0, ValueFromRemainingArguments = $true)]
  [string[]]$Path,
  [string]$OutDir,
  [int]$Size = 256
)

$ErrorActionPreference = 'Stop'
if (-not $OutDir) { $OutDir = Join-Path (Split-Path -Parent $PSCommandPath) '..\temp\shell-icons' }
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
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

    public static string Save(string path, int size, string outFile)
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
            using (var bmp = System.Drawing.Image.FromHbitmap(hbitmap))
            {
                bmp.Save(outFile, System.Drawing.Imaging.ImageFormat.Png);
                return string.Format("{0}x{1}", bmp.Width, bmp.Height);
            }
        }
        finally { DeleteObject(hbitmap); }
    }
}
'@ -ReferencedAssemblies System.Drawing

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$failures = 0
for ($i = 0; $i -lt $Path.Count; $i++) {
  $target = $Path[$i]
  $leaf = if ($target -like 'shell:AppsFolder\*') {
    ($target -split '\\')[-1]
  } else {
    [IO.Path]::GetFileNameWithoutExtension($target)
  }
  $safe = ($leaf -replace '[^\w\.\-]', '_')
  $out = Join-Path $OutDir ('{0:D2}-{1}.png' -f ($i + 1), $safe)
  try {
    $dims = [ShellIconExtractor]::Save($target, $Size, $out)
    $bytes = [IO.File]::ReadAllBytes($out)
    $hash = [BitConverter]::ToString([Security.Cryptography.MD5]::Create().ComputeHash($bytes)).Replace('-', '').ToLower()
    Write-Output "OK   $target -> $out $dims bytes=$($bytes.Length) md5=$hash"
  } catch {
    $failures++
    Write-Output "FAIL $target : $($_.Exception.Message)"
  }
}
if ($failures -gt 0) { exit 1 }
