<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { ApiDoc } from '../../../shared/api';
import { apisOf } from '../lib/branches';
import { chooseApiDoc, screenById, store } from '../store';
import Icon from './Icon.vue';

type Entry = ApiDoc['entries'][number];
/** single：「换成文档里的接口」，只能选一个，也不再提供「接口待文档」入口 */
const props = defineProps<{ screenId: string; single?: boolean }>();
const emit = defineEmits<{ pick: [Entry[]]; pending: [string]; close: [] }>();

const pendOpen = ref(false);
const pendText = ref('');
const pendInput = ref<HTMLInputElement | null>(null);
function openPending() {
  pendOpen.value = true;
  setTimeout(() => pendInput.value?.focus(), 0);
}
function confirmPending() {
  const t = pendText.value.trim();
  if (t) emit('pending', t);
}

const q = ref('');
const input = ref<HTMLInputElement | null>(null);
onMounted(() => input.value?.focus());

const entries = computed(() => store.apiDoc?.entries ?? []);
const base = (e: string) => e.split('/').filter(Boolean).pop() ?? e;
const added = (e: Entry) => apisOf(screenById(props.screenId)).some((a) => (a.endpoint ? base(a.endpoint) === e.endpointName : false) && (!a.ref || String(a.ref) === e.ref || !e.ref));
const keyOf = (e: Entry) => `${e.ref}|${e.endpoint}`;
const chosen = ref<Entry[]>([]); // 按勾选顺序，不随搜索过滤丢失
const isChosen = (e: Entry) => chosen.value.some((c) => keyOf(c) === keyOf(e));
const hi = ref(-1);
function toggle(e: Entry) {
  if (added(e)) return;
  chosen.value = isChosen(e) ? chosen.value.filter((c) => keyOf(c) !== keyOf(e)) : props.single ? [e] : [...chosen.value, e];
}
function confirm() { if (chosen.value.length) emit('pick', [...chosen.value]); }
function onKey(ev: KeyboardEvent) {
  if (store.apiDocState !== 'ok') return;
  const n = filtered.value.length;
  if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
    ev.preventDefault();
    if (!n) return;
    hi.value = ev.key === 'ArrowDown' ? Math.min(n - 1, hi.value + 1) : Math.max(0, hi.value < 0 ? 0 : hi.value - 1);
    document.querySelectorAll('.pk-row')[hi.value]?.scrollIntoView({ block: 'nearest' });
  } else if (ev.key === ' ' && hi.value >= 0 && filtered.value[hi.value] && (ev.target as HTMLElement).tagName !== 'INPUT') {
    ev.preventDefault();
    toggle(filtered.value[hi.value]);
  } else if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey || hi.value < 0)) {
    ev.preventDefault();
    confirm();
  }
}
const filtered = computed(() => {
  const k = q.value.trim().toLowerCase();
  if (!k) return entries.value;
  return entries.value.filter((e) => `${e.endpoint} ${e.title} ${e.ref}`.toLowerCase().includes(k));
});
watch(q, () => { hi.value = -1; });

/** 选新文件：先对比变化，没有影响直接换，有影响弹确认窗（见 store.chooseApiDoc） */
const chooseDoc = chooseApiDoc;
</script>

<template>
  <div class="modal-mask" @click.self="emit('close')" @keydown.esc.stop="emit('close')" @keydown="onKey">
    <div class="modal picker" role="dialog" aria-label="选接口">
      <header>{{ single ? '换成文档里的接口' : '选接口' }}<small v-if="store.apiDocState === 'ok'">来自接口文档：{{ store.apiDocPath }}（共 {{ entries.length }} 个）</small><small v-else>需要先指定接口文档（module.sources.api_doc）</small></header>
      <div v-if="!single" class="pk-pend" data-test="pk-pend">
        <button v-if="!pendOpen" class="btn sm" data-test="pk-pend-open" @click="openPending"><Icon name="clock" />接口待文档</button>
        <template v-else>
          <input ref="pendInput" v-model="pendText" class="input" data-test="pk-pend-input" placeholder="这个接口用来做什么（例：保存便签）" @keydown.enter.prevent.stop="confirmPending" />
          <button class="btn sm primary" data-test="pk-pend-ok" :disabled="!pendText.trim()" @click="confirmPending">确定</button>
          <button class="btn sm" @click="pendOpen = false">取消</button>
        </template>
      </div>
      <template v-if="store.apiDocState === 'ok'">
        <div class="pk-search"><Icon name="search" /><input ref="input" v-model="q" class="input" placeholder="搜索 endpoint 或名称" /></div>
        <div class="pk-list">
          <div v-if="!filtered.length" class="pk-empty">没有匹配的接口</div>
          <button v-for="(e, i) in filtered" :key="e.ref + e.endpoint" class="pk-row" :class="{ hi: i === hi, on: isChosen(e) }" :disabled="added(e)" :aria-pressed="isChosen(e)" @click="hi = i; toggle(e)" @dblclick="!added(e) && emit('pick', [e])">
            <span class="pk-chk" :class="{ on: isChosen(e) }" aria-hidden="true"><Icon v-if="isChosen(e)" name="check" /></span>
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
        <p v-if="!single" class="pk-hint">文档还没给？先点上面的「接口待文档」，写一句用途就行，写代码前再补。</p>
        <button class="btn" @click="chooseDoc"><Icon name="file-text" />选择接口文档（.md）…</button>
      </div>
      <footer>
        <span v-if="store.apiDocState === 'ok' && !single" class="pk-count">已选 {{ chosen.length }} 个</span><span v-else />
        <span class="pk-acts">
          <button class="btn" @click="emit('close')">{{ store.apiDocState === 'ok' ? '取消' : '关闭' }}</button>
          <button v-if="store.apiDocState === 'ok'" class="btn primary" data-test="pk-confirm" :disabled="!chosen.length" @click="confirm">{{ single ? '换成这个接口' : `添加 ${chosen.length} 个接口` }}</button>
        </span>
      </footer>
    </div>
  </div>
</template>
