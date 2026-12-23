<script setup lang="ts">
import { t } from '../lib/i18n';
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import Icon from './Icon.vue';
import { useZoomPan } from '../lib/useZoomPan';

/** 全屏看图：附图放大、总览图查看共用。滚轮缩放、拖拽平移、双击 适应↔100%；多张时左右切换（按钮或 ← →），Esc / 点空白关闭。 */
const props = defineProps<{ srcs: string[]; start?: number; title?: string }>();
const emit = defineEmits<{ close: [] }>();
const i = ref(Math.min(Math.max(props.start ?? 0, 0), Math.max(props.srcs.length - 1, 0)));
const go = (d: number) => { i.value = (i.value + d + props.srcs.length) % props.srcs.length; };
const opened = ref(true);
const { nat, zk, zx, zy, zDrag, zAnim, zFit, zOne, reset, onLoad, onWheel, onDown, onMove, onUp, onBgClick, onDbl } = useZoomPan(opened, () => emit('close'));
watch(i, reset);
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); emit('close'); }
  else if (props.srcs.length > 1 && e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); go(-1); }
  else if (props.srcs.length > 1 && e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); go(1); }
}
onMounted(() => window.addEventListener('keydown', onKey, true));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey, true));
</script>

<template>
  <div class="viewer-mask" :class="{ grabbing: zDrag }" role="dialog" :aria-label="title ?? t('查看图片')" @wheel.prevent="onWheel" @pointerdown="onDown" @pointermove="onMove" @pointerup="onUp" @pointercancel="onUp" @click="onBgClick">
    <img v-if="srcs.length" :key="i" :src="srcs[i]" class="viewer-img" :class="{ 'z-anim': zAnim, loaded: nat.w > 0 }" draggable="false" alt="" :style="{ visibility: nat.w ? 'visible' : 'hidden', width: nat.w + 'px', height: nat.h + 'px', transform: `translate(${zx}px, ${zy}px) scale(${zk})` }" @load="onLoad" @dblclick="onDbl" />
    <div class="viewer-bar" @pointerdown.stop @click.stop @dblclick.stop>
      <button v-if="srcs.length > 1" class="btn sm" :aria-label="t('上一张')" @click="go(-1)"><Icon name="chevron-right" style="transform: rotate(180deg)" /></button>
      <span class="viewer-cap">{{ title ?? '' }}<template v-if="srcs.length > 1"> {{ i + 1 }} / {{ srcs.length }}</template></span>
      <button v-if="srcs.length > 1" class="btn sm" :aria-label="t('下一张')" @click="go(1)"><Icon name="chevron-right" /></button>
      <span class="viewer-pct">{{ Math.round(zk * 100) }}%</span>
      <button class="btn sm" :aria-label="t('适应窗口')" @click="zFit()">{{ t('适应') }}</button>
      <button class="btn sm" :aria-label="t('原始大小')" @click="zOne()">1:1</button>
      <button class="btn sm" :aria-label="t('关闭')" @click="emit('close')"><Icon name="x" /></button>
    </div>
  </div>
</template>
