<script setup lang="ts">
import { computed } from "vue";
import type { ProgressState } from "../lib/progress";

const props = defineProps<{
  progress: ProgressState;
}>();

const percent = computed(() => {
  if (props.progress.total <= 0) return null;
  return Math.min(100, Math.round((props.progress.done / props.progress.total) * 100));
});

const text = computed(() =>
  [props.progress.title, props.progress.detail].filter(Boolean).join(" · "),
);
</script>

<template>
  <div
    role="status"
    aria-live="polite"
    aria-label="任务进度"
    class="pointer-events-auto fixed bottom-6 right-6 z-40 flex h-9 w-[min(600px,calc(100vw-3rem))] items-center gap-2 rounded-full border border-white/10 bg-[#12151d]/95 px-3 text-sm shadow-2xl"
  >
    <span
      class="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-indigo-400/40 border-t-indigo-300 motion-reduce:animate-none"
    ></span>
    <span class="min-w-0 flex-1 truncate text-slate-200" :title="text">{{ text }}</span>
    <span
      role="progressbar"
      :aria-label="progress.ariaLabel"
      :aria-valuemin="progress.total > 0 ? 0 : undefined"
      :aria-valuemax="progress.total > 0 ? progress.total : undefined"
      :aria-valuenow="progress.total > 0 ? progress.done : undefined"
      class="h-1 w-40 shrink-0 overflow-hidden rounded-full bg-white/10"
    >
      <span
        v-if="percent !== null"
        class="block h-full rounded-full bg-indigo-400 transition-[width] duration-200"
        :style="{ width: `${percent}%` }"
      />
      <span
        v-else
        class="block h-full w-1/3 animate-pulse rounded-full bg-indigo-400 motion-reduce:animate-none"
      />
    </span>
    <span
      v-if="progress.total > 0"
      class="shrink-0 text-xs tabular-nums whitespace-nowrap text-slate-300"
    >
      {{ progress.done }}/{{ progress.total }}
    </span>
    <span
      v-if="progress.meta"
      class="hidden shrink-0 text-xs tabular-nums whitespace-nowrap text-slate-400 min-[560px]:inline"
    >
      {{ progress.meta }}
    </span>
  </div>
</template>
