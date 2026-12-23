<script setup lang="ts">
import { computed } from 'vue';
import { parseMd } from '../lib/mdLite';
import MdInline from './MdInline.vue';

/** 更新说明正文：只渲染解析出的数据，不渲染原始 HTML。链接由主进程交给系统浏览器。 */
const props = defineProps<{ source: string }>();
const blocks = computed(() => parseMd(props.source));
</script>

<template>
  <template v-for="(b, bi) in blocks" :key="bi">
    <h4 v-if="b.t === 'h'"><MdInline :parts="b.inline" /></h4>
    <p v-else-if="b.t === 'p'"><MdInline :parts="b.inline" /></p>
    <component :is="b.t" v-else-if="b.t === 'ul' || b.t === 'ol'">
      <li v-for="(item, ii) in b.items" :key="ii"><MdInline :parts="item" /></li>
    </component>
    <pre v-else-if="b.t === 'pre'">{{ b.text }}</pre>
    <table v-else-if="b.t === 'table'">
      <thead><tr><th v-for="(c, ci) in b.head" :key="ci"><MdInline :parts="c" /></th></tr></thead>
      <tbody><tr v-for="(r, ri) in b.rows" :key="ri"><td v-for="(c, ci) in r" :key="ci"><MdInline :parts="c" /></td></tr></tbody>
    </table>
  </template>
</template>
