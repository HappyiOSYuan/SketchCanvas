<script setup lang="ts">
import type { Inline } from '../lib/mdLite';

defineProps<{ parts: Inline[] }>();
</script>

<template>
  <template v-for="(p, i) in parts" :key="i">
    <code v-if="p.t === 'code'">{{ p.text }}</code>
    <b v-else-if="p.t === 'b'">{{ p.text }}</b>
    <i v-else-if="p.t === 'i'">{{ p.text }}</i>
    <a v-else-if="p.t === 'a'" :href="p.href" target="_blank" rel="noopener noreferrer">{{ p.text }}</a>
    <template v-else>{{ p.text }}</template>
  </template>
</template>
