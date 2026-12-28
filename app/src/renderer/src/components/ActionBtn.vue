<script setup lang="ts">
import { computed, ref } from 'vue';
import { createBusy } from '../lib/busy';
import Icon from './Icon.vue';

/** 会读写文件 / 走 IPC / 处理图片的按钮：点击后转圈，期间不能再点。class、title、data-test、aria-* 原样透传。 */
const props = defineProps<{
  run?: () => unknown;
  /** 外部控制的忙（操作不是从这次点击开始，或比点击回调活得久） */
  busy?: boolean;
  disabled?: boolean;
  icon?: string;
  /** 不带 .btn 样式（菜单项、列表行）；没有 icon 时转圈由插槽参数 busy 自己摆 */
  bare?: boolean;
}>();

const own = ref(false);
const guard = createBusy((on) => { own.value = on; });
const spinning = computed(() => own.value || !!props.busy);
const el = ref<HTMLButtonElement | null>(null);
defineExpose({ focus: () => el.value?.focus() });

// 返回 Promise：出错时由 Vue 照常报出来
function onClick() {
  if (!props.disabled && !props.busy) return guard(props.run);
}
</script>

<template>
  <button ref="el" type="button" :class="{ btn: !bare, 'is-busy': spinning }" :disabled="disabled || spinning" :aria-busy="spinning ? 'true' : undefined" @click="onClick">
    <span v-if="spinning && (icon || !bare)" class="ic spin" aria-hidden="true" />
    <Icon v-else-if="icon" :name="icon" />
    <slot :busy="spinning" />
  </button>
</template>
