<script setup lang="ts">
import { computed, useTemplateRef } from "vue";
import type { RowContextRequest } from "../lib/row-menu";
import { formatChangeDate } from "../lib/recent-changes";
import type { AppSource, IgnoredRestoreItem } from "../lib/types";
import { useNoteEditor } from "../lib/use-note-editor";
import RowLayout from "./RowLayout.vue";
import SourceBadge from "./SourceBadge.vue";

const props = withDefaults(
  defineProps<{
    name: string;
    source: AppSource;
    /** 行 hover 提示：目标路径，或名称 + exe + 操作说明 */
    title: string;
    /** 拖拽到分组时传给主进程的恢复信息 */
    dragPayload: IgnoredRestoreItem;
    iconUrl?: string | null;
    note?: string;
    /** 收录时间；已忽略栏的手动忽略行才传 */
    date?: string;
    groupNames?: string[];
    metaLabel?: string;
    metaTitle?: string;
  }>(),
  { iconUrl: null, groupNames: () => [] },
);

const emit = defineEmits<{
  saveNote: [note: string];
  run: [];
  restore: [];
  contextmenu: [request: RowContextRequest];
}>();

const inputRef = useTemplateRef<HTMLInputElement>("noteInput");

const {
  editing,
  draft,
  startEdit,
  commit,
  cancel,
  onEnter: onNoteEnter,
} = useNoteEditor(
  () => props.note,
  (note) => emit("saveNote", note),
  inputRef,
);

const label = computed(() => props.name || "（无名称）");
const ariaName = computed(() => props.name || "未命名");

function firstChar(name: string): string {
  return name.trim().charAt(0).toUpperCase() || "?";
}

function onDragStart(event: DragEvent): void {
  if (event.dataTransfer) {
    event.dataTransfer.setData("application/x-pg-ignored", JSON.stringify(props.dragPayload));
    event.dataTransfer.effectAllowed = "move";
  }
  const handle = event.currentTarget;
  const row = handle instanceof Element ? handle.closest("[data-app-row]") : null;
  if (row instanceof HTMLElement) {
    const rect = row.getBoundingClientRect();
    event.dataTransfer?.setDragImage(row, event.clientX - rect.left, event.clientY - rect.top);
  }
}
</script>

<template>
  <RowLayout
    data-app-row
    class="select-none"
    :title="title"
    @contextmenu="emit('contextmenu', $event)"
  >
    <template #lead>
      <span
        aria-hidden="true"
        :title="`拖动「${label}」到分组`"
        draggable="true"
        class="flex cursor-grab items-center rounded p-1 text-slate-600 transition group-hover:text-slate-400 active:cursor-grabbing motion-reduce:transition-none"
        @dragstart="onDragStart"
      >
        <svg viewBox="0 0 8 14" class="h-3.5 w-2 fill-current">
          <circle cx="2" cy="2" r="1.1" />
          <circle cx="6" cy="2" r="1.1" />
          <circle cx="2" cy="7" r="1.1" />
          <circle cx="6" cy="7" r="1.1" />
          <circle cx="2" cy="12" r="1.1" />
          <circle cx="6" cy="12" r="1.1" />
        </svg>
      </span>
    </template>

    <template #icon>
      <img
        v-if="iconUrl"
        :src="iconUrl"
        :alt="label"
        class="h-6 w-6 object-contain"
        loading="lazy"
        decoding="async"
      />
      <span v-else class="text-xs font-semibold text-slate-300">{{ firstChar(name) }}</span>
    </template>

    <template #name>
      <span class="flex min-w-0 items-center gap-1.5">
        <span class="truncate">{{ label }}</span>
        <SourceBadge :source="source" />
      </span>
    </template>

    <template #context>
      <form
        v-if="editing"
        class="flex min-w-0 items-center"
        @submit.prevent="commit"
        @click.stop
        @dblclick.stop
        @keydown.stop
      >
        <input
          ref="noteInput"
          v-model="draft"
          placeholder="备注"
          :aria-label="`备注「${ariaName}」`"
          class="h-6 w-full min-w-0 rounded border border-indigo-400/50 bg-white/5 px-1.5 text-xs text-slate-200 outline-none placeholder:text-slate-600 focus:border-indigo-400"
          @keydown.enter="onNoteEnter"
          @keydown.esc.stop.prevent="cancel"
          @blur="commit"
        />
        <button type="submit" class="sr-only">保存备注</button>
      </form>
      <div v-else class="flex min-w-0 items-center text-xs">
        <button
          v-if="note"
          type="button"
          class="min-w-0 truncate text-left text-slate-400 transition hover:text-slate-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400 motion-reduce:transition-none"
          :title="note"
          :aria-label="`编辑「${ariaName}」的备注`"
          @click.stop="startEdit"
          @dblclick.stop
          @keydown.stop
        >
          {{ note }}
        </button>
        <button
          v-else
          type="button"
          class="pointer-events-none min-w-0 truncate text-left text-slate-500 opacity-0 transition group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 hover:text-slate-300 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400 motion-reduce:transition-none"
          :aria-label="`添加「${ariaName}」的备注`"
          @click.stop="startEdit"
          @dblclick.stop
          @keydown.stop
        >
          ＋ 备注
        </button>
      </div>
    </template>

    <template #date>
      <span v-if="date" class="block truncate text-xs tabular-nums text-slate-500" :title="date">
        {{ formatChangeDate(date) }}
      </span>
    </template>

    <template #meta>
      <div
        v-if="groupNames.length > 0"
        class="flex max-w-[18rem] items-center justify-end gap-1 overflow-hidden"
      >
        <span
          v-for="groupName in groupNames.slice(0, 2)"
          :key="groupName"
          class="max-w-24 truncate rounded-full bg-white/5 px-2 py-0.5 text-[11px] text-slate-400"
        >
          {{ groupName }}
        </span>
        <span
          v-if="groupNames.length > 2"
          class="shrink-0 rounded-full bg-white/5 px-2 py-0.5 text-[11px] text-slate-500"
        >
          +{{ groupNames.length - 2 }}
        </span>
      </div>
      <span
        v-else-if="metaLabel"
        class="max-w-[14rem] truncate rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] text-slate-400"
        :title="metaTitle || metaLabel"
      >
        {{ metaLabel }}
      </span>
    </template>

    <template #actions>
      <button
        type="button"
        class="h-8 shrink-0 rounded-lg border border-white/10 px-2.5 text-xs text-slate-300 transition hover:border-indigo-400/50 hover:bg-indigo-500/10 hover:text-indigo-200"
        :aria-label="`取消忽略「${ariaName}」`"
        @click.stop="emit('restore')"
      >
        取消忽略
      </button>
      <button
        type="button"
        class="h-8 shrink-0 rounded-lg border border-white/10 px-2.5 text-xs text-slate-300 transition hover:border-white/20 hover:bg-white/10"
        :aria-label="`启动「${ariaName}」`"
        @click.stop="emit('run')"
      >
        启动
      </button>
    </template>
  </RowLayout>
</template>
