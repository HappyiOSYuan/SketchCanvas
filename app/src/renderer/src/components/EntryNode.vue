<script setup lang="ts">
import { t } from '../lib/i18n';
import { Handle, Position } from '@vue-flow/core';
import type { EntryData } from '../lib/graph';
import Icon from './Icon.vue';

defineProps<{ data: EntryData }>();
</script>

<template>
  <div class="en-node">
    <Icon name="corner-down-right" />
    <div class="col">
      <div class="en-from" :title="data.from">{{ data.from }}</div>
      <div class="en-trig" :title="data.trigger">{{ data.trigger || t('入口') }}</div>
    </div>
    <Handle id="s-right" type="source" :position="Position.Right" class="hh" />
    <Handle id="t-left" type="target" :position="Position.Left" class="hh" />
  </div>
</template>
