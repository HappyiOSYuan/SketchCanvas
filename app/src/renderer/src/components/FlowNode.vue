<script setup lang="ts">
import { t } from '../lib/i18n';
defineProps<{ data: { name: string; state: string; variants?: { count: number } | null } }>();
</script>

<template>
  <div v-if="data.variants" class="flow-box variants-box" data-test="variants-box">
    <div class="flow-title"><b>{{ data.name }}</b><span>· {{ t('{n} 种展示', { n: data.variants.count }) }}</span></div>
  </div>
  <div v-else class="flow-box">
    <div class="flow-title"><b>{{ t('流程：{name}', { name: data.name }) }}</b><span v-if="data.state">{{ t('共享状态：{state}', { state: data.state }) }}</span></div>
  </div>
</template>
