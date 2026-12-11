import { createHash } from "node:crypto";
import { resolve } from "node:path";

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
