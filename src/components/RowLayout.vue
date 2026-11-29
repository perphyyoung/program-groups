<script setup lang="ts">
import { computed } from "vue";
import type { RowContextRequest } from "../lib/row-menu";

const props = withDefaults(
  defineProps<{
    variant?: "card" | "flat";
    selected?: boolean;
    dragging?: boolean;
  }>(),
  { variant: "card", selected: false, dragging: false },
);

const emit = defineEmits<{
  contextmenu: [request: RowContextRequest];
}>();

/** 行背景放 tr，透过透明 td 呈现；卡片描边由各 td 按位置拼装 */
const rowSurface = computed(() => {
  if (props.dragging) return "opacity-40";
  if (props.variant === "flat") return "hover:bg-white/[0.03]";
  if (props.selected) return "bg-indigo-500/10";
  return "bg-white/[0.03] hover:bg-white/[0.06]";
});

const borderColor = computed(() => {
  if (props.dragging) return "border-indigo-400/40";
  if (props.selected) return "border-indigo-400/80";
  return "border-white/5 hover:border-white/15";
});

/** card = 圆角描边框；flat = 仅上分隔线 */
function cellClass(position: "first" | "mid" | "last"): string {
  const color = borderColor.value;
  if (props.variant === "flat") return `border-t ${color}`;
  const edges =
    position === "first"
      ? "border-l border-y rounded-l-lg"
      : position === "last"
        ? "border-r border-y rounded-r-lg"
        : "border-y";
  return `${edges} ${color}`;
}

function onContextMenu(event: MouseEvent): void {
  const target = event.target;
  /* 备注输入框内保留系统右键菜单，避免覆盖复制/粘贴 */
  if (target instanceof Element && target.closest("input, textarea, [contenteditable]")) return;
  event.preventDefault();
  const anchor = event.currentTarget;
  if (!(anchor instanceof HTMLElement)) return;

  let x = event.clientX;
  let y = event.clientY;
  /* 键盘（Shift+F10 / 菜单键）触发时坐标可能为 0，退回到行内左上角 */
  if (x === 0 && y === 0) {
    const rect = anchor.getBoundingClientRect();
    x = rect.left + 8;
    y = rect.top + Math.min(rect.height, 28);
  }

  anchor.focus({ preventScroll: true });
  emit("contextmenu", { x, y, anchor });
}
</script>

<template>
  <tr
    class="group min-h-12 text-left transition focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-indigo-400 motion-reduce:transition-none"
    :class="rowSurface"
    :aria-selected="selected"
    tabindex="-1"
    @contextmenu="onContextMenu"
  >
    <td :class="cellClass('first')" class="py-2 pl-3">
      <div class="flex items-center justify-center">
        <slot name="lead" />
      </div>
    </td>
    <td :class="cellClass('mid')" class="py-2 pr-3">
      <div class="flex h-8 w-8 items-center justify-center overflow-hidden rounded-md bg-white/5">
        <slot name="icon" />
      </div>
    </td>
    <td :class="cellClass('mid')" class="min-w-0 py-2 pr-3">
      <div class="min-w-0 overflow-hidden truncate text-sm text-slate-200">
        <slot name="name" />
      </div>
    </td>
    <td :class="cellClass('mid')" class="min-w-0 py-2 pr-3">
      <div class="min-w-0 overflow-hidden">
        <slot name="context" />
      </div>
    </td>
    <td :class="cellClass('mid')" class="min-w-0 py-2 pr-3">
      <div class="min-w-0 overflow-hidden">
        <slot name="date" />
      </div>
    </td>
    <td :class="cellClass('mid')" class="py-2 pr-3">
      <div class="flex items-center justify-end gap-1">
        <slot name="meta" />
      </div>
    </td>
    <td :class="cellClass('last')" class="py-2 pr-3">
      <div class="flex items-center justify-end gap-1">
        <slot name="actions" />
      </div>
    </td>
  </tr>
</template>
