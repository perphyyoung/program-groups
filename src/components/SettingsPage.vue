<script setup lang="ts">
import { computed, ref } from "vue";
import type { GreenDirEntry, IconSettings, IconUpdateProgress } from "../lib/types";

const props = defineProps<{
  settings: IconSettings | null;
  busy: boolean;
  progress: IconUpdateProgress | null;
  greenDirs: GreenDirEntry[];
  /** 备份互斥：扫描 / 图标更新 / 备份进行中一律禁用导出导入 */
  backupBusy: boolean;
}>();

const emit = defineEmits<{
  update: [force: boolean];
  pickGreen: [];
  removeGreen: [entry: GreenDirEntry];
  exportBackup: [];
  importBackup: [];
}>();

const fullRebuild = ref(false);
const stats = computed(() => props.settings?.stats ?? null);
const uncached = computed(() =>
  stats.value ? Math.max(0, stats.value.total - stats.value.cached - stats.value.failed) : 0,
);
const canUpdate = computed(() => !props.busy);

function startUpdate(): void {
  if (!canUpdate.value) return;
  emit("update", fullRebuild.value);
}
</script>

<template>
  <section class="w-full pt-5" aria-labelledby="settings-green-title">
    <div class="w-full rounded-xl border border-white/10 bg-[#0f131a] px-6 py-5">
      <div class="flex flex-wrap items-start justify-between gap-4">
        <div class="min-w-0">
          <h2 id="settings-green-title" class="text-sm font-semibold text-slate-100">绿色软件</h2>
          <div class="mt-1 flex items-center gap-1.5">
            <p class="text-sm text-slate-400">
              扫描所选目录下的全部 exe，不想要的应用在列表中手动忽略。
            </p>
            <span class="group relative inline-flex">
              <button
                type="button"
                aria-label="绿色软件扫描规则说明"
                aria-describedby="green-scan-tip"
                class="flex size-4 items-center justify-center rounded-full border border-slate-600/70 text-xs leading-none text-slate-400 transition hover:border-slate-500 hover:text-slate-200 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-indigo-400"
              >
                ?
              </button>
              <span
                id="green-scan-tip"
                role="tooltip"
                class="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1.5 hidden -translate-x-1/2 whitespace-nowrap rounded-md border border-white/10 bg-[#151b25] px-2 py-1 text-xs text-slate-300 shadow-xl group-hover:block group-focus-within:block"
              >
                最多 3 层；跳过符号链接；每个目录最多 1000 个 exe
              </span>
            </span>
          </div>
        </div>
        <div class="flex shrink-0 items-center gap-3">
          <span class="text-xs tabular-nums text-slate-500">{{ greenDirs.length }} / 5</span>
          <button
            type="button"
            class="h-9 min-w-[96px] rounded-lg border border-slate-600/70 bg-white/5 text-sm text-slate-300 transition hover:border-slate-500 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-indigo-400 disabled:cursor-not-allowed disabled:opacity-40"
            :disabled="greenDirs.length >= 5"
            :title="greenDirs.length >= 5 ? '最多添加 5 个绿色软件目录' : undefined"
            @click="emit('pickGreen')"
          >
            选择目录
          </button>
        </div>
      </div>
      <ul v-if="greenDirs.length > 0" class="mt-4 space-y-2 border-t border-white/10 pt-4">
        <li v-for="entry in greenDirs" :key="entry.dir" class="flex items-center gap-3">
          <span class="min-w-0 flex-1 truncate text-sm text-slate-300" :title="entry.dir">
            {{ entry.dir }}
          </span>
          <button
            type="button"
            class="shrink-0 rounded-md border border-white/10 px-2 py-0.5 text-xs text-slate-400 transition hover:border-slate-500 hover:text-slate-200"
            :aria-label="`移除 ${entry.dir}`"
            @click="emit('removeGreen', entry)"
          >
            移除
          </button>
        </li>
      </ul>
      <p v-else class="mt-4 border-t border-white/10 pt-4 text-sm text-slate-500">未选择目录</p>
    </div>
  </section>

  <section class="w-full pt-5" aria-labelledby="settings-icon-title">
    <div class="w-full rounded-xl border border-white/10 bg-[#0f131a] px-6 py-5">
      <div class="flex flex-wrap items-start justify-between gap-4">
        <div class="min-w-0">
          <h2 id="settings-icon-title" class="text-sm font-semibold text-slate-100">图标缓存</h2>
          <p class="mt-1 text-sm text-slate-400">扫描只读取已缓存图标，提取单独进行。</p>
        </div>
        <div class="flex shrink-0 items-center gap-3">
          <div class="flex items-center gap-1.5">
            <label class="flex w-fit cursor-pointer items-center gap-2 text-sm text-slate-300">
              <input
                v-model="fullRebuild"
                type="checkbox"
                class="size-4 accent-indigo-500"
                :disabled="busy"
              />
              全量重建
            </label>
            <span class="group relative inline-flex">
              <button
                type="button"
                aria-label="全量重建说明"
                aria-describedby="icon-full-rebuild-tip"
                class="flex size-4 items-center justify-center rounded-full border border-slate-600/70 text-xs leading-none text-slate-400 transition hover:border-slate-500 hover:text-slate-200 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-indigo-400"
              >
                ?
              </button>
              <span
                id="icon-full-rebuild-tip"
                role="tooltip"
                class="pointer-events-none absolute right-0 top-full z-10 mt-1.5 hidden whitespace-nowrap rounded-md border border-white/10 bg-[#151b25] px-2 py-1 text-xs text-slate-300 shadow-xl group-hover:block group-focus-within:block"
              >
                删除旧图标后重新提取全部来源，耗时更长
              </span>
            </span>
          </div>
          <button
            type="button"
            class="h-9 min-w-[128px] shrink-0 rounded-lg border border-slate-600/70 bg-white/5 text-sm text-slate-300 transition hover:border-slate-500 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-indigo-400 disabled:cursor-not-allowed disabled:opacity-40"
            :disabled="!canUpdate"
            :aria-busy="busy"
            @click="startUpdate"
          >
            {{ busy ? "更新中…" : fullRebuild ? "重建图标缓存" : "更新图标缓存" }}
          </button>
        </div>
      </div>

      <dl class="mt-5 grid grid-cols-3 gap-4 border-t border-white/10 pt-4">
        <div>
          <dt class="text-xs text-slate-400">已缓存</dt>
          <dd class="mt-1 text-2xl font-semibold tabular-nums text-slate-100">
            {{ stats ? stats.cached : "—" }}
          </dd>
        </div>
        <div>
          <dt class="text-xs text-slate-400" title="提取失败，源文件未变前不会重试">缓存失败</dt>
          <dd class="mt-1 text-2xl font-semibold tabular-nums text-rose-300">
            {{ stats ? stats.failed : "—" }}
          </dd>
        </div>
        <div>
          <dt class="text-xs text-slate-400" title="尚未尝试提取">未缓存</dt>
          <dd class="mt-1 text-2xl font-semibold tabular-nums text-slate-100">
            {{ stats ? uncached : "—" }}
          </dd>
        </div>
      </dl>

      <p
        v-if="busy && progress"
        role="status"
        aria-live="polite"
        class="mt-4 text-sm tabular-nums text-slate-400"
      >
        <template v-if="progress.total === 0">
          {{ progress.detail ?? "读取 Store 应用" }}…
        </template>
        <template v-else>
          已处理 {{ progress.done }} / {{ progress.total }} · 新增 {{ progress.extracted }} · 复用
          {{ progress.cached }} · 失败 {{ progress.failed }}
        </template>
      </p>
    </div>
  </section>

  <section class="w-full pt-5" aria-labelledby="settings-backup-title">
    <div class="w-full rounded-xl border border-white/10 bg-[#0f131a] px-6 py-5">
      <div class="flex flex-wrap items-start justify-between gap-4">
        <div class="min-w-0">
          <h2 id="settings-backup-title" class="text-sm font-semibold text-slate-100">全量备份</h2>
          <p class="mt-1 text-sm text-slate-400">
            导出全部应用、分组、备注与设置；不含图标缓存，恢复后可在下方重建。
          </p>
        </div>
        <div class="flex shrink-0 items-center gap-3">
          <button
            type="button"
            class="h-9 min-w-[96px] rounded-lg border border-slate-600/70 bg-white/5 text-sm text-slate-300 transition hover:border-slate-500 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-indigo-400 disabled:cursor-not-allowed disabled:opacity-40"
            :disabled="backupBusy"
            @click="emit('importBackup')"
          >
            导入备份
          </button>
          <button
            type="button"
            class="h-9 min-w-[96px] rounded-lg border border-slate-600/70 bg-white/5 text-sm text-slate-300 transition hover:border-slate-500 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-indigo-400 disabled:cursor-not-allowed disabled:opacity-40"
            :disabled="backupBusy"
            @click="emit('exportBackup')"
          >
            导出备份
          </button>
        </div>
      </div>
    </div>
  </section>
</template>
