<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import type { ApiDoc } from '../../../shared/api';
import { apisOf } from '../lib/branches';
import { editPath, loadApiDoc, screenById, store } from '../store';
import Icon from './Icon.vue';

type Entry = ApiDoc['entries'][number];
const props = defineProps<{ screenId: string }>();
const emit = defineEmits<{ pick: [Entry]; close: [] }>();

const q = ref('');
const input = ref<HTMLInputElement | null>(null);
onMounted(() => input.value?.focus());

const entries = computed(() => store.apiDoc?.entries ?? []);
const base = (e: string) => e.split('/').filter(Boolean).pop() ?? e;
const added = (e: Entry) => apisOf(screenById(props.screenId)).some((a) => (a.endpoint ? base(a.endpoint) === e.endpointName : false) && (!a.ref || String(a.ref) === e.ref || !e.ref));
const filtered = computed(() => {
  const k = q.value.trim().toLowerCase();
  if (!k) return entries.value;
  return entries.value.filter((e) => `${e.endpoint} ${e.title} ${e.ref}`.toLowerCase().includes(k));
});

async function chooseDoc() {
  const p = await window.sa.chooseFile('选择接口文档（.md）', ['md', 'markdown', 'txt']);
  if (!p) return;
  const home = await window.sa.homeDir();
  const v = p === home ? '~' : p.startsWith(home + '/') ? `~/${p.slice(home.length + 1)}` : p;
  editPath('设置接口文档', ['module', 'sources', 'api_doc'], v);
  await loadApiDoc();
}
</script>

<template>
  <div class="modal-mask" @click.self="emit('close')" @keydown.esc.stop="emit('close')">
    <div class="modal picker" role="dialog" aria-label="选接口">
      <header>选接口<small v-if="store.apiDocState === 'ok'">来自接口文档：{{ store.apiDocPath }}（共 {{ entries.length }} 个）</small><small v-else>需要先指定接口文档（module.sources.api_doc）</small></header>
      <template v-if="store.apiDocState === 'ok'">
        <div class="pk-search"><Icon name="search" /><input ref="input" v-model="q" class="input" placeholder="搜索 endpoint 或名称" /></div>
        <div class="pk-list">
          <div v-if="!filtered.length" class="pk-empty">没有匹配的接口</div>
          <button v-for="e in filtered" :key="e.ref + e.endpoint" class="pk-row" :disabled="added(e)" @click="emit('pick', e)">
            <span class="ref mono">{{ e.ref ? `#${e.ref}` : '无编号' }}</span>
            <span class="nm"><b>{{ e.title || e.endpointName }}</b><span class="mono">{{ e.endpoint }}</span></span>
            <span class="mt" :class="{ unk: !e.methodKnown }">{{ e.methodKnown ? e.method : '文档未给出' }}</span>
            <span v-if="added(e)" class="badge ok">已添加</span>
          </button>
        </div>
      </template>
      <div v-else class="pk-none">
        <p v-if="store.apiDocState === 'missing'">接口文档读不到：<span class="mono">{{ store.apiDocPath }}</span></p>
        <p v-else>这个需求包还没有配置接口文档。</p>
        <button class="btn" @click="chooseDoc"><Icon name="file-text" />选择接口文档（.md）…</button>
      </div>
      <footer><span /><button class="btn" @click="emit('close')">关闭</button></footer>
    </div>
  </div>
</template>
