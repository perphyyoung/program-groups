import { createHash } from "node:crypto";
import { basename, resolve } from "node:path";

export interface ShortcutCandidate {
  id: string;
  name: string;
  launchPath: string;
  launchKind: "lnk";
  exePath: string;
  targetPath: string;
  arguments: string;
  iconLocation: string | null;
  iconIndex: number | null;
  relativePath: string;
}

export function normalizeExePath(input: string): string {
  const unquoted = input.trim().replace(/^"(.*)"$/u, "$1");
  return resolve(unquoted)
    .replace(/^\\\\\?\\/u, "")
    .replace(/\//gu, "\\")
    .toLowerCase();
}

export function appIdForExe(exePath: string): string {
  return createHash("sha1").update(normalizeExePath(exePath)).digest("hex").slice(0, 16);
}

export function cleanShortcutName(fileName: string): string {
  return fileName
    .replace(/\.lnk$/iu, "")
    .replace(/\s*-\s*快捷方式$/u, "")
    .trim();
}

function normalizeComparable(value: string): string {
  return value.replace(/\s+/gu, "").toLowerCase();
}

const AUTO_IGNORE_DIRS = new Set([
  "windows 附件",
  "windows 管理工具",
  "windows 系统工具",
  "windows 辅助工具",
  "windows powershell",
  "windows accessories",
  "windows kits",
  "accessibility",
  "administrative tools",
  "system tools",
]);

/** 开始菜单自动忽略：常见非主体应用；允许误伤，误伤可通过取消忽略恢复 */
export function isStartAutoIgnored(name: string, target: string, relativePath: string): boolean {
  const base = basename(target).toLowerCase();
  const lower = name.toLowerCase();

  if (/unins|uninstall|uninst/u.test(base)) return true;
  if (/^(setup|install)|update|updater/u.test(base)) return true;
  if (/help|readme|about|manual|documentation/u.test(base)) return true;

  if (/卸载|帮助|关于|说明|手册|教程|更新|升级|官网|修复/u.test(lower)) return true;
  if (/help|readme|about|manual|documentation|uninstall|update|repair/u.test(lower)) return true;

  const segments = relativePath.toLowerCase().split(/[\\/]/u);
  return AUTO_IGNORE_DIRS.has(lower) || segments.some((segment) => AUTO_IGNORE_DIRS.has(segment));
}

/** 同一 exe 的多个快捷方式只保留一个；按相对路径长度、名称稳定选择 */
export function pickBestShortcuts(candidates: ShortcutCandidate[]): ShortcutCandidate[] {
  const best = new Map<string, ShortcutCandidate>();
  for (const candidate of candidates) {
    const current = best.get(candidate.id);
    if (!current || compareCandidate(candidate, current) < 0) {
      best.set(candidate.id, candidate);
    }
  }
  return Array.from(best.values());
}

function parentFolder(relativePath: string): string {
  const segments = relativePath.split(/[\\/]/u);
  return segments.length >= 2 ? (segments[segments.length - 2] ?? "") : "";
}

function compareCandidate(a: ShortcutCandidate, b: ShortcutCandidate): number {
  const aMatchesParent =
    normalizeComparable(a.name) === normalizeComparable(parentFolder(a.relativePath));
  const bMatchesParent =
    normalizeComparable(b.name) === normalizeComparable(parentFolder(b.relativePath));
  if (aMatchesParent !== bMatchesParent) return aMatchesParent ? -1 : 1;

  if (a.relativePath.length !== b.relativePath.length) {
    return a.relativePath.length - b.relativePath.length;
  }
  const byName = a.name.localeCompare(b.name, "zh-CN");
  if (byName !== 0) return byName;
  return a.launchPath.localeCompare(b.launchPath, "zh-CN");
}
