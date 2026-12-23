<script setup lang="ts">
import { t } from '../lib/i18n';
import { growHooks } from '../lib/growFrom';
const modalGrow = growHooks({ target: '.modal', allowMenu: true });
import { onMounted, ref } from 'vue';
import { store } from '../store';

const okBtn = ref<HTMLButtonElement | null>(null);
onMounted(() => okBtn.value?.focus());
function ok() {
  const c = store.ui.confirm;
  store.ui.confirm = null;
  c?.run();
}
</script>

<template>
  <Transition :css="false" v-bind="modalGrow">
  <div v-if="store.ui.confirm" class="modal-mask" @click.self="store.ui.confirm = null" @keydown.esc.stop="store.ui.confirm = null">
    <div class="modal confirm" role="alertdialog" :aria-label="store.ui.confirm.title">
      <header>{{ store.ui.confirm.title }}</header>
      <div class="cf-body"><p v-for="(l, i) in store.ui.confirm.lines" :key="i">{{ l }}</p></div>
      <footer>
        <span />
        <span style="display: flex; gap: 8px">
          <button class="btn" @click="store.ui.confirm = null">{{ t('取消') }}</button>
          <button ref="okBtn" class="btn" :class="store.ui.confirm.danger ? 'danger-solid' : 'primary'" @click="ok">{{ store.ui.confirm.okText }}</button>
        </span>
      </footer>
    </div>
  </div>
  </Transition>
</template>
