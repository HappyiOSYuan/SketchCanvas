<script setup lang="ts">
import { computed } from 'vue';
import { t } from '../lib/i18n';
import { pillKind, updateUi, updateVersion } from '../lib/updater';
import Icon from './Icon.vue';
import '../styles/updater.css';

/** 顶栏里的更新胶囊：有新版 / 下载中 / 重启以更新 / 失败。compact 时只剩图标（下载中保留百分比）。 */
defineProps<{ compact?: boolean }>();
const pct = computed(() => {
  const s = updateUi.snap.state;
  return s.kind === 'downloading' ? Math.round(s.percent) : 0;
});
const icon = computed(() => ({ avail: 'download', dl: 'download', ready: 'refresh-cw', fail: 'circle-alert' })[pillKind.value ?? 'avail']);
const text = computed(() => {
  const s = updateUi.snap.state;
  const v = updateVersion.value;
  if (pillKind.value === 'avail') return t('新版本 {v}', { v });
  if (pillKind.value === 'dl') return t('下载中 {n}%', { n: pct.value });
  if (pillKind.value === 'ready') return t('重启以更新');
  if (s.kind !== 'error') return '';
  if (s.errorKind === 'nopackage') return t('新版本 {v}', { v });
  if (s.errorKind === 'location') return t('没法自动更新');
  return s.phase === 'check' ? t('检查更新失败') : t('更新下载失败');
});
const soft = computed(() => updateUi.snap.state.kind === 'error' && updateUi.snap.state.errorKind === 'nopackage');
</script>

<template>
  <button
    v-if="pillKind" type="button" data-au-pill :class="['btn', 'au-pill', `au-${soft ? 'avail' : pillKind}`]"
    :title="text" :aria-label="text" aria-haspopup="dialog" :aria-expanded="updateUi.panelOpen"
    @click="updateUi.panelOpen = !updateUi.panelOpen"
  >
    <span v-if="pillKind === 'dl'" class="ic spin" aria-hidden="true" />
    <Icon v-else :name="soft ? 'download' : icon" />
    <span v-if="!compact">{{ text }}</span>
    <span v-else-if="pillKind === 'dl'">{{ pct }}%</span>
    <span v-if="pillKind === 'dl'" class="au-bar"><i :style="{ width: pct + '%' }" /></span>
  </button>
</template>
