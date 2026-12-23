<script setup lang="ts">
import { t } from '../lib/i18n';
import { computed, ref } from 'vue';
import type { Finding } from '../../../shared/api';
import { findingTitle, noteIdOfFinding, plainMessage } from '../lib/findings';
import { focusFinding, screenIds, store } from '../store';
import Icon from './Icon.vue';

const emit = defineEmits<{ close: [] }>();
defineProps<{ compact: boolean }>();

const open = ref<'code' | 'accept' | null>(null);
const design = computed(() => (store.checks?.design ?? []).filter((f) => f.level === 'error'));
const sameKey = (a: Finding, b: Finding) => a.id === b.id && a.screen === b.screen && a.message === b.message;
const extra = (hi: Finding[], lo: Finding[]) => hi.filter((f) => f.level === 'error' && !lo.some((g) => g.level === 'error' && sameKey(f, g)));
const codeExtra = computed(() => extra(store.checks?.code ?? [], store.checks?.design ?? []));
const acceptExtra = computed(() => extra(store.checks?.accept ?? [], store.checks?.code ?? []));

const groups = computed(() => {
  const out: { screen: string | null; items: Finding[] }[] = [];
  const mod = design.value.filter((f) => !f.screen);
  if (mod.length) out.push({ screen: null, items: mod });
  const seen = new Set<string>();
  for (const id of [...screenIds.value, ...design.value.map((f) => f.screen ?? '')]) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const items = design.value.filter((f) => f.screen === id);
    if (items.length) out.push({ screen: id, items });
  }
  return out;
});

const shown = (f: Finding) => plainMessage(f);
function go(f: Finding) {
  if (!f.screen && !noteIdOfFinding(f)) return;
  focusFinding(f);
}
const listFor = (k: 'code' | 'accept') => (k === 'code' ? codeExtra.value : acceptExtra.value);
</script>

<template>
  <aside class="todo" :class="{ compact }" role="dialog" :aria-label="t('设计门待办')">
    <div class="td-head">
      <span>{{ t('设计门待办 · {n} 项', { n: design.length }) }}</span>
      <button class="btn sm" :aria-label="t('关闭待办')" @click="emit('close')"><Icon name="x" /></button>
    </div>
    <div class="td-body">
      <div v-if="!groups.length" class="td-ok"><Icon name="circle-check" />{{ t('设计门没有待办，可以开工') }}</div>
      <div v-for="g in groups" :key="g.screen ?? '_module'" class="td-group">
        <div class="td-gt"><span v-if="g.screen" class="mono">{{ g.screen }}</span><span v-else>{{ t('模块 / 流程') }}</span><span class="badge err">{{ g.items.length }}</span></div>
        <button v-for="(f, i) in g.items" :key="i" class="td-item" :class="{ plain: !f.screen && !noteIdOfFinding(f) }" :title="findingTitle(f)" @click="go(f)">
          <Icon name="circle-alert" /><span>{{ shown(f) }}</span>
        </button>
      </div>
      <div class="td-sum">
        <template v-for="k in ['code', 'accept'] as const" :key="k">
          <button class="td-sumrow" :aria-expanded="open === k" @click="open = open === k ? null : k">
            <Icon name="chevron-right" class="chev-r" :class="{ open: open === k }" />
            <span>{{ k === 'code' ? t('写代码前 {n} 项（AI 会在停点 1 问你）', { n: codeExtra.length }) : t('验收前 {n} 项（AI 会在验收前补）', { n: acceptExtra.length }) }}</span>
          </button>
          <div v-if="open === k" class="td-readonly">
            <div v-if="!listFor(k).length" class="none">{{ t('没有') }}</div>
            <div v-for="(f, i) in listFor(k)" :key="i" class="ro" :title="findingTitle(f)"><span v-if="f.screen" class="mono">{{ f.screen }}</span>{{ shown(f) }}</div>
          </div>
        </template>
      </div>
    </div>
  </aside>
</template>
