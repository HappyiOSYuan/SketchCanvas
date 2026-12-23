<script setup lang="ts">
import { t } from '../lib/i18n';
import { computed, onMounted, ref } from 'vue';
import { growHooks } from '../lib/growFrom';
import { groupChanges, changeText } from '../lib/apiDocChange';
import { applyApiDoc, flash, openSheet, requestReveal, store } from '../store';

const modalGrow = growHooks({ target: '.modal', allowMenu: true });
const okBtn = ref<HTMLButtonElement | null>(null);
onMounted(() => okBtn.value?.focus());
const d = computed(() => store.ui.apiDocDiff);
const base = (p: string) => p.split('/').filter(Boolean).pop() ?? p;
const title = computed(() => (d.value ? t('接口文档换版：{old} → {next}', { old: d.value.oldSource ? base(d.value.oldSource) : t('上一版'), next: base(d.value.newSource) }) : ''));
const groups = computed(() => groupChanges(d.value?.changes ?? []));
const busy = ref(false);

function close() { store.ui.apiDocDiff = null; }
function goto(id: string) {
  close();
  store.ui.dialog = null;
  openSheet(id, 'api');
  requestReveal([id]);
}
async function ok() {
  const cur = d.value;
  if (!cur || busy.value) return;
  busy.value = true;
  try {
    await applyApiDoc(cur.mode, cur.newSource);
    close();
    flash(cur.mode === 'replace' ? t('已换成 {name}，请按变化清单检查受影响的页面', { name: base(cur.newSource) }) : t('已确认这一版接口文档'));
  } finally { busy.value = false; }
}
</script>

<template>
  <Transition :css="false" v-bind="modalGrow">
    <div v-if="d" class="modal-mask" @click.self="close" @keydown.esc.stop="close">
      <div class="modal confirm apidiff" role="alertdialog" :aria-label="title">
        <header>{{ title }}</header>
        <div class="cf-body">
          <p v-if="!d.changes.length">{{ t('没有影响本包引用的接口的变化。') }}</p>
          <p v-else class="ad-lead">{{ t('只列本包引用到的接口；点页面名可以直接去看。') }}</p>
          <section v-for="g in groups" :key="g.key" class="ad-group" :class="g.tone">
            <h4>{{ g.title }}<span class="ad-n">{{ g.items.length }}</span></h4>
            <div v-for="(c, i) in g.items" :key="i" class="ad-item" :data-kind="c.kind">
              <span class="ad-tx">{{ changeText(c) }}</span>
              <span class="ad-who">
                <template v-if="c.screens.length"><span class="lt">{{ t('影响：') }}</span><button v-for="s in c.screens" :key="s" class="tag mono ad-pg" @click="goto(s)">{{ s }}</button></template>
                <span v-else class="lt">{{ t('没有页面引用（可能只在流程里用到）') }}</span>
              </span>
            </div>
          </section>
        </div>
        <footer>
          <span />
          <span style="display: flex; gap: 8px">
            <button class="btn" @click="close">{{ t('取消') }}</button>
            <button ref="okBtn" class="btn primary" :disabled="busy" data-test="apidoc-ok" @click="ok">{{ d.mode === 'replace' ? t('替换') : t('确认这一版') }}</button>
          </span>
        </footer>
      </div>
    </div>
  </Transition>
</template>
