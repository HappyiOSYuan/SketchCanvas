<script setup lang="ts">
import { nextTick, ref, watch } from 'vue';
import { store } from '../store';

/** 轻提示：入场上浮、离场下沉；连续触发时元素复用，只让文案轻闪一下。 */
const pulse = ref(false);
watch(() => store.toast, (now, was) => {
  if (!now || !was || now === was) return;
  pulse.value = false;
  void nextTick(() => { pulse.value = true; });
});
</script>

<template>
  <Transition name="toast">
    <div v-if="store.toast" class="toast"><span class="toast-txt" :class="{ pulse }" @animationend="pulse = false">{{ store.toast }}</span></div>
  </Transition>
</template>
