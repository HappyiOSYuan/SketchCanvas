<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { growHooks } from '../lib/growFrom';
import { langPref, setLang, t } from '../lib/i18n';
import type { LangPref } from '../lib/i18n';
import { updateUi } from '../lib/updater';
import UpdateSettings from './UpdateSettings.vue';
import '../styles/updater.css';

const modalGrow = growHooks({ target: '.modal' });
const done = ref<HTMLButtonElement | null>(null);
let back: HTMLElement | null = null;
const langs = computed<{ value: LangPref; label: string }[]>(() => [
  { value: 'system', label: t('跟随系统') },
  { value: 'zh', label: '简体中文' },
  { value: 'en', label: 'English' },
]);
const close = () => { updateUi.settingsOpen = false; };
watch(() => updateUi.settingsOpen, async (open) => {
  if (!open) { back?.focus(); return; }
  back = document.activeElement as HTMLElement | null;
  await nextTick();
  done.value?.focus();
}, { immediate: true });
</script>

<template>
  <Transition :css="false" v-bind="modalGrow">
    <!-- 键盘事件不外传：开着设置时画布快捷键不该生效 -->
    <div v-if="updateUi.settingsOpen" class="modal-mask" @click.self="close" @keydown.stop @keydown.esc.stop="close">
      <div class="modal settings" role="dialog" aria-modal="true" :aria-label="t('设置')" tabindex="-1">
        <header>{{ t('设置') }}</header>
        <div class="set-body">
          <section class="set-group">
            <h3>{{ t('语言') }}</h3>
            <div class="set-row">
              <div class="set-seg" role="radiogroup" :aria-label="t('语言')">
                <button v-for="o in langs" :key="o.value" type="button" role="radio" :aria-checked="langPref === o.value" @click="setLang(o.value)">{{ o.label }}</button>
              </div>
            </div>
          </section>
          <UpdateSettings />
        </div>
        <footer>
          <span />
          <button ref="done" type="button" class="btn primary" @click="close">{{ t('完成') }}</button>
        </footer>
      </div>
    </div>
  </Transition>
</template>
