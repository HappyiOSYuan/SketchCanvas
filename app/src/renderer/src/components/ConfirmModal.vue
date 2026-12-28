<script setup lang="ts">
import { t } from '../lib/i18n';
import { growHooks } from '../lib/growFrom';
const modalGrow = growHooks({ target: '.modal', allowMenu: true });
import { onMounted, ref } from 'vue';
import { store } from '../store';
import ActionBtn from './ActionBtn.vue';

const okBtn = ref<InstanceType<typeof ActionBtn> | null>(null);
onMounted(() => okBtn.value?.focus());
/** run 返回 Promise 时等它做完再关窗，期间取消 / Esc / 点遮罩都锁住 */
const running = ref(false);
function cancel() {
  if (!running.value) store.ui.confirm = null;
}
async function ok() {
  const c = store.ui.confirm;
  if (!c || running.value) return;
  try {
    const r = c.run();
    if (r instanceof Promise) { running.value = true; await r; }
  } finally {
    // 失败也关窗（异常照常抛出）
    running.value = false;
    if (store.ui.confirm === c) store.ui.confirm = null;
  }
}
</script>

<template>
  <Transition :css="false" v-bind="modalGrow">
  <div v-if="store.ui.confirm" class="modal-mask" @click.self="cancel" @keydown.esc.stop="cancel">
    <div class="modal confirm" role="alertdialog" :aria-label="store.ui.confirm.title">
      <header>{{ store.ui.confirm.title }}</header>
      <div class="cf-body"><p v-for="(l, i) in store.ui.confirm.lines" :key="i">{{ l }}</p></div>
      <footer>
        <span />
        <span style="display: flex; gap: 8px">
          <button class="btn" :disabled="running" @click="cancel">{{ t('取消') }}</button>
          <ActionBtn ref="okBtn" :class="store.ui.confirm.danger ? 'danger-solid' : 'primary'" :busy="running" :run="ok">{{ store.ui.confirm.okText }}</ActionBtn>
        </span>
      </footer>
    </div>
  </div>
  </Transition>
</template>
