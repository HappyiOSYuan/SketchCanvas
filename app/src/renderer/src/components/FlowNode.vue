<script setup lang="ts">
defineProps<{ data: { name: string; state: string; variants?: { count: number } | null } }>();
</script>

<template>
  <div v-if="data.variants" class="flow-box variants-box" data-test="variants-box">
    <div class="flow-title"><b>{{ data.name }}</b><span>· {{ data.variants.count }} 种展示</span></div>
  </div>
  <div v-else class="flow-box">
    <div class="flow-title"><b>流程：{{ data.name }}</b><span v-if="data.state">共享状态：{{ data.state }}</span></div>
  </div>
</template>
