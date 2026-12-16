<script setup lang="ts">
import { computed } from 'vue';

const files = import.meta.glob('../assets/icons/*.svg', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const props = defineProps<{ name: string }>();
const svg = computed(() => (files[`../assets/icons/${props.name}.svg`] ?? '').replace(/<!--[\s\S]*?-->/g, ''));
</script>

<template>
  <span class="ic" aria-hidden="true" v-html="svg" />
</template>
