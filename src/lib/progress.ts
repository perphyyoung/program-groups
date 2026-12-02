import type { IconUpdateProgress, ScanProgress } from "./types";

/** 进度浮层只消费这一套模型，扫描与图标更新共用 */
export interface ProgressState {
  title: string;
  detail?: string;
  done: number;
  total: number;
  meta?: string;
  /** 进度条与状态的读屏名称 */
  ariaLabel: string;
}

export function scanProgressState(progress: ScanProgress | null): ProgressState {
  const ariaLabel = "扫描进度";
  if (!progress) return { title: "准备扫描…", done: 0, total: 0, ariaLabel };
  const { done, total } = progress;
  if (progress.phase === "done") return { title: "整理完成", done, total, ariaLabel };
  const title =
    progress.phase === "start-menu"
      ? "扫描开始菜单"
      : progress.phase === "store"
        ? "扫描 Store 应用"
        : progress.phase === "green"
          ? "扫描绿色软件"
          : "检查图标";
  if (total <= 0) {
    const detail = progress.detail ?? (progress.phase === "green" ? "读取目录" : undefined);
    return { title, detail, done, total, ariaLabel };
  }
  if (progress.phase === "icons") {
    return {
      title,
      done,
      total,
      meta: `缓存 ${progress.cached ?? 0} · 提取 ${progress.extracted ?? 0} · 失败 ${progress.failed ?? 0}`,
      ariaLabel,
    };
  }
  return { title, done, total, ariaLabel };
}

export function iconProgressState(
  progress: IconUpdateProgress | null,
  force = false,
): ProgressState {
  const ariaLabel = "图标缓存更新进度";
  const name = force ? "重建图标缓存" : "更新图标缓存";
  if (!progress) return { title: name, done: 0, total: 0, ariaLabel };
  const { done, total } = progress;
  if (total <= 0) {
    return { title: name, detail: progress.detail ?? "读取 Store 应用", done, total, ariaLabel };
  }
  return {
    title: name,
    done,
    total,
    meta: `新增 ${progress.extracted} · 复用 ${progress.cached} · 失败 ${progress.failed}`,
    ariaLabel,
  };
}
