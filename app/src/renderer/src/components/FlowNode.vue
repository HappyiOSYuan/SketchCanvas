<script setup lang="ts">
defineProps<{ data: { name: string; state: string } }>();
</script>

<template>
  <div class="flow-box">
    <div class="flow-title"><b>流程：{{ data.name }}</b><span v-if="data.state">共享状态：{{ data.state }}</span></div>
  </div>
</template>
