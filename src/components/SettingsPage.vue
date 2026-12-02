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

type UpdateMode = "incremental" | "full";
const mode = ref<UpdateMode>("incremental");
const stats = computed(() => props.settings?.stats ?? null);
const missing = computed(() =>
  stats.value ? Math.max(0, stats.value.total - stats.value.cached) : 0,
);
const percent = computed(() => {
  if (!stats.value || stats.value.total === 0) return 0;
  return Math.round((stats.value.cached / stats.value.total) * 100);
});
const canUpdate = computed(() => !props.busy);
const fullRebuild = computed(() => mode.value === "full");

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

      <fieldset
        class="mt-5 flex flex-wrap items-center gap-3 border-t border-white/10 pt-4"
        :disabled="busy"
      >
        <legend class="sr-only">更新方式</legend>
        <div class="inline-flex items-center gap-0.5 rounded-lg bg-white/5 p-0.5">
          <label
            class="relative flex cursor-pointer items-center rounded-md px-3 py-1.5 text-sm transition has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-indigo-400"
            :class="
              mode === 'incremental'
                ? 'bg-indigo-500/15 text-indigo-100'
                : 'text-slate-400 hover:text-slate-200'
            "
          >
            <input
              v-model="mode"
              type="radio"
              name="icon-update-mode"
              value="incremental"
              class="sr-only"
              :disabled="busy"
            />
            增量更新
          </label>
          <label
            class="relative flex cursor-pointer items-center rounded-md px-3 py-1.5 text-sm transition has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-indigo-400"
            :class="
              mode === 'full'
                ? 'bg-indigo-500/15 text-indigo-100'
                : 'text-slate-400 hover:text-slate-200'
            "
          >
            <input
              v-model="mode"
              type="radio"
              name="icon-update-mode"
              value="full"
              class="sr-only"
              :disabled="busy"
            />
            全量重建
          </label>
        </div>
        <p class="text-sm text-slate-500">
          {{ fullRebuild ? "删除旧图标后重新提取全部来源。" : "只补齐尚未缓存的图标。" }}
        </p>
      </fieldset>

      <div class="mt-4 grid grid-cols-3 gap-4 border-b border-white/10 pb-4">
        <div>
          <div class="text-xs text-slate-400">已缓存</div>
          <div class="mt-1 text-2xl font-semibold tabular-nums text-slate-100">
            {{ stats ? stats.cached : "—" }}
          </div>
        </div>
        <div>
          <div class="text-xs text-slate-400">未缓存</div>
          <div class="mt-1 text-2xl font-semibold tabular-nums text-slate-100">
            {{ stats ? missing : "—" }}
          </div>
        </div>
        <div>
          <div class="text-xs text-slate-400">覆盖率</div>
          <div class="mt-1 text-2xl font-semibold tabular-nums text-slate-100">
            {{ stats ? `${percent}%` : "—" }}
          </div>
        </div>
      </div>

      <progress
        v-if="stats && stats.total > 0"
        aria-label="图标缓存进度"
        :value="stats.cached"
        :max="stats.total"
        class="mt-4 h-1.5 w-full appearance-none overflow-clip rounded-full border-0 bg-white/10 [&::-webkit-progress-bar]:bg-transparent [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-indigo-500"
      ></progress>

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
