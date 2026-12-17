<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import Icon from './Icon.vue';

/** 全屏看图：附图放大、总览图查看共用。多张时左右切换（按钮或 ← →），Esc / 点空白关闭。 */
const props = defineProps<{ srcs: string[]; start?: number; title?: string }>();
const emit = defineEmits<{ close: [] }>();
const i = ref(Math.min(Math.max(props.start ?? 0, 0), Math.max(props.srcs.length - 1, 0)));
const go = (d: number) => { i.value = (i.value + d + props.srcs.length) % props.srcs.length; };
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); emit('close'); }
  else if (props.srcs.length > 1 && e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); go(-1); }
  else if (props.srcs.length > 1 && e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); go(1); }
}
onMounted(() => window.addEventListener('keydown', onKey, true));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey, true));
</script>

<template>
  <div class="viewer-mask" role="dialog" :aria-label="title ?? '查看图片'" @click.self="emit('close')">
    <img v-if="srcs.length" :src="srcs[i]" class="viewer-img" draggable="false" alt="" />
    <div class="viewer-bar">
      <button v-if="srcs.length > 1" class="btn sm" aria-label="上一张" @click="go(-1)"><Icon name="chevron-right" style="transform: rotate(180deg)" /></button>
      <span class="viewer-cap">{{ title ?? '' }}<template v-if="srcs.length > 1"> {{ i + 1 }} / {{ srcs.length }}</template></span>
      <button v-if="srcs.length > 1" class="btn sm" aria-label="下一张" @click="go(1)"><Icon name="chevron-right" /></button>
      <button class="btn sm" aria-label="关闭" @click="emit('close')"><Icon name="x" /></button>
    </div>
  </div>
</template>
