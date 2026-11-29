<script setup lang="ts">
import { onMounted, useTemplateRef } from "vue";
import { APP_SORT_LABELS, type AppSortKey, type AppSortState } from "../lib/app-sort";

const props = defineProps<{ sort: AppSortState | null }>();

const emit = defineEmits<{ sortChange: [key: AppSortKey] }>();

const head = useTemplateRef<HTMLTableSectionElement>("head");

function ariaSort(key: AppSortKey): "ascending" | "descending" | undefined {
  if (props.sort?.key !== key) return undefined;
  return props.sort.dir === "asc" ? "ascending" : "descending";
}

/* 指南兜底：仅当 invoker commands 不可用时补 click 监听，支持环境不注册避免双重触发 */
onMounted(() => {
  if ("commandForElement" in HTMLButtonElement.prototype) return;
  for (const el of head.value?.querySelectorAll<HTMLButtonElement>("button[data-sort]") ?? []) {
    el.addEventListener("click", () => emit("sortChange", el.dataset.sort as AppSortKey));
  }
});
</script>

<template>
  <thead ref="head" data-testid="list-header" class="sticky top-0 z-10 bg-[#0b0d12]">
    <tr class="h-9 text-xs">
      <th scope="col" class="p-0 font-normal"><span class="sr-only">拖拽</span></th>
      <th scope="col" class="p-0 font-normal"><span class="sr-only">图标</span></th>
      <th scope="col" class="p-0 font-normal" data-testid="sort-name" :aria-sort="ariaSort('name')">
        <button
          type="button"
          commandfor="app-table"
          command="--sort"
          data-sort="name"
          class="flex h-7 w-full items-center gap-1 rounded-md text-left text-xs text-slate-500 transition hover:bg-white/5 hover:text-slate-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400 motion-reduce:transition-none"
        >
          <span>{{ APP_SORT_LABELS.name }}</span>
          <svg aria-hidden="true" viewBox="0 0 10 10" class="h-2.5 w-2.5 shrink-0 fill-current">
            <path d="M5 1.5 9 7.5H1Z" />
          </svg>
        </button>
      </th>
      <th scope="col" class="p-0 font-normal" data-testid="sort-note" :aria-sort="ariaSort('note')">
        <button
          type="button"
          commandfor="app-table"
          command="--sort"
          data-sort="note"
          class="flex h-7 w-full items-center gap-1 rounded-md text-left text-xs text-slate-500 transition hover:bg-white/5 hover:text-slate-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400 motion-reduce:transition-none"
        >
          <span>{{ APP_SORT_LABELS.note }}</span>
          <svg aria-hidden="true" viewBox="0 0 10 10" class="h-2.5 w-2.5 shrink-0 fill-current">
            <path d="M5 1.5 9 7.5H1Z" />
          </svg>
        </button>
      </th>
      <th scope="col" class="p-0 font-normal" data-testid="sort-date" :aria-sort="ariaSort('date')">
        <button
          type="button"
          commandfor="app-table"
          command="--sort"
          data-sort="date"
          class="flex h-7 w-full items-center gap-1 rounded-md text-left text-xs text-slate-500 transition hover:bg-white/5 hover:text-slate-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400 motion-reduce:transition-none"
        >
          <span>{{ APP_SORT_LABELS.date }}</span>
          <svg aria-hidden="true" viewBox="0 0 10 10" class="h-2.5 w-2.5 shrink-0 fill-current">
            <path d="M5 1.5 9 7.5H1Z" />
          </svg>
        </button>
      </th>
      <th scope="col" class="p-0 font-normal"><span class="sr-only">标签</span></th>
      <th scope="col" class="p-0 font-normal"><span class="sr-only">操作</span></th>
    </tr>
  </thead>
</template>
