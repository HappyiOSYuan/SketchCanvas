<script setup lang="ts">
import { t } from '../lib/i18n';
import { onMounted, ref } from 'vue';
import { keepMine, reloadFromDisk, store } from '../store';
import ActionBtn from './ActionBtn.vue';

const btn = ref<HTMLButtonElement | null>(null);
const reloading = ref(false);
async function reload() {
  reloading.value = true;
  try { await reloadFromDisk(); } finally { reloading.value = false; }
}
onMounted(() => btn.value?.focus());
</script>

<template>
  <div v-if="store.conflict" class="modal-mask">
    <div class="modal confirm" role="alertdialog" :aria-label="t('spec.yaml 被外部修改')">
      <header>{{ t('文件被外部修改') }}</header>
      <div class="cf-body">
        <p>{{ t('spec.yaml 在画布外面被改了，而画布里还有没保存的改动。') }}</p>
        <p>{{ t('重新载入会丢掉画布里没保存的改动；保留我的改动则以画布为准，下次保存会覆盖外部的修改。') }}</p>
      </div>
      <footer>
        <span />
        <span style="display: flex; gap: 8px">
          <button ref="btn" class="btn" :disabled="reloading" @click="keepMine">{{ t('保留我的改动') }}</button>
          <ActionBtn class="primary" :busy="reloading" :run="reload">{{ t('重新载入') }}</ActionBtn>
        </span>
      </footer>
    </div>
  </div>
</template>
