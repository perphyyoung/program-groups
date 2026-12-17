<script setup lang="ts">
import { computed } from "vue";
import { formatChangeDate } from "../lib/recent-changes";
import type { AppEntry } from "../lib/types";
import RowLayout from "./RowLayout.vue";
import SourceBadge from "./SourceBadge.vue";

const props = withDefaults(
  defineProps<{
    app: AppEntry;
    /** 缺失应用栏传 true：行首渲染复选框用于批量删除 */
    selectable?: boolean;
    selected?: boolean;
  }>(),
  { selectable: false, selected: false },
);

const emit = defineEmits<{
  toggle: [];
  remove: [];
}>();

const pathText = computed(() => props.app.exePath || props.app.launchPath);
const changedAt = computed(() => props.app.statusChangedAt ?? "");
const dateLabel = computed(() => formatChangeDate(changedAt.value));
const title = computed(() =>
  changedAt.value
    ? `${props.app.name}\n${pathText.value}\n变化日期：${changedAt.value}`
    : `${props.app.name}\n${pathText.value}`,
);

function firstChar(name: string): string {
  return name.trim().charAt(0).toUpperCase() || "?";
}
</script>

<template>
  <RowLayout variant="card" :selected="selected" :title="title" :aria-label="app.name">
    <template v-if="selectable" #lead>
      <input
        type="checkbox"
        class="size-4 accent-indigo-500"
        :checked="selected"
        :aria-label="`选择「${app.name}」`"
        @change="emit('toggle')"
      />
    </template>

    <template #icon>
      <img
        v-if="app.iconUrl"
        :src="app.iconUrl"
        :alt="app.name"
        class="h-6 w-6 object-contain"
        draggable="false"
      />
      <span v-else class="text-base font-semibold text-slate-300">{{ firstChar(app.name) }}</span>
    </template>

    <template #name>
      <span class="flex min-w-0 items-center gap-1.5">
        <span class="truncate" :title="pathText">{{ app.name }}</span>
        <SourceBadge :source="app.source" />
      </span>
    </template>

    <template #context>
      <span class="block truncate text-xs text-slate-500" :title="pathText">
        {{ pathText }}
      </span>
    </template>

    <template #date>
      <span
        v-if="dateLabel"
        class="block truncate text-xs tabular-nums text-slate-500"
        :title="changedAt"
      >
        {{ dateLabel }}
      </span>
    </template>

    <template #actions>
      <button
        type="button"
        class="h-8 shrink-0 rounded-lg border border-white/10 px-2.5 text-xs text-slate-400 transition hover:border-rose-400/50 hover:bg-rose-500/10 hover:text-rose-200"
        :aria-label="`删除「${app.name}」`"
        @click.stop="emit('remove')"
      >
        删除
      </button>
    </template>
  </RowLayout>
</template>
