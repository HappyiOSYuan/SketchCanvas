<script setup lang="ts">
import { growHooks } from './lib/growFrom';
const modalGrow = growHooks({ target: '.pi-modal' });
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { MenuAction } from '../../shared/api';
import CanvasView from './views/CanvasView.vue';
import ErrorView from './views/ErrorView.vue';
import StartView from './views/StartView.vue';
import SplashOverlay from './components/SplashOverlay.vue';
import PdfImportDialog from './components/PdfImportDialog.vue';
import SettingsDialog from './components/SettingsDialog.vue';
import UpdatePanel from './components/UpdatePanel.vue';
import { checkNow, initUpdaterUi, openSettings, updateUi } from './lib/updater';
import { pdfImport } from './lib/pdfImport';
import { t } from './lib/i18n';
import { setChrome } from './lib/platform';
import { parseSplash } from './lib/splash';
import { canvasBus, flash, goStart, saveBeforeLeave, onSpecChanged, openDir, params, recheck, redo, save, store, undo, windowTitle } from './store';

const splash = ref(parseSplash(params, window.matchMedia('(prefers-reduced-motion: reduce)').matches));
const start = ref<InstanceType<typeof StartView> | null>(null);
let off: (() => void) | undefined;
let offSpec: (() => void) | undefined;

async function onMenu(a: MenuAction) {
  if (a === 'settings' || a === 'check-update') { openSettings(); if (a === 'check-update') await checkNow(); return; }
  // 开着设置时，菜单不操作背后的画布
  if (updateUi.settingsOpen && a !== 'save' && a !== 'save-and-close') return;
  if (a === 'save') await save();
  else if (a === 'recheck') await recheck();
  else if (a === 'undo' || a === 'redo') {
    const el = document.activeElement as HTMLElement | null;
    // 光标在输入框里：撤销 / 重做这个输入框自己的文字；否则撤销画布的编辑
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) document.execCommand(a);
    else if (store.view === 'canvas') await (a === 'undo' ? undo() : redo());
  }
  else if (a === 'zoom-in' || a === 'zoom-out' || a === 'zoom-fit' || a === 'zoom-reset' || a === 'toggle-todo' || a === 'open-apis' || a === 'open-flows' || a === 'copy-kickoff' || a === 'close-overlay') {
    if (store.view === 'canvas') canvasBus.run?.(a);
  }
  else if (a === 'paste-image') { if (store.view === 'canvas') await canvasBus.pasteImage?.(); else if (store.view !== 'error') await start.value?.pastePdf(); }
  else if (a === 'save-and-close') {
    const saved = await save().catch(() => false);
    await (saved ? window.sa.closeNow() : window.sa.closeAborted());
  }
  else if (a === 'new') { if (!(await saveBeforeLeave())) return; goStart(); setTimeout(() => start.value?.focusName(), 50); }
  else if (a === 'open') {
    const p = await window.sa.chooseDirectory(t('选择含 spec.yaml 的需求包文件夹'));
    if (p && await saveBeforeLeave()) await openDir(p);
  }
}

let offUpdate: (() => void) | undefined;

onMounted(async () => {
  offUpdate = initUpdaterUi((v) => flash(t('下载好了新版本 {v}，点顶栏的「重启以更新」', { v })));
  off = window.sa.onMenu((a) => { void onMenu(a); });
  offSpec = window.sa.onSpecChanged((t) => { void onSpecChanged(t); });
  const dir = params.get('open');
  if (dir) { await openDir(dir); if (store.view !== 'canvas') window.__saReady = true; }
  else window.__saReady = true;
});
onBeforeUnmount(() => { off?.(); offSpec?.(); offUpdate?.(); });
watch([() => store.dirty, windowTitle], ([d, t]) => { void window.sa.setDirty(d, t); }, { immediate: true });
watch(() => store.view, (v) => { setChrome(v === 'canvas' ? 'canvas' : 'default'); }, { immediate: true });
</script>

<template>
  <SplashOverlay v-if="splash" :mode="splash" @done="splash = null" />
  <CanvasView v-if="store.view === 'canvas' && store.pkg" :key="store.seq" :pkg="store.pkg" />
  <ErrorView v-else-if="store.view === 'error' && store.error" :error="store.error" />
  <StartView v-else ref="start" />
  <Transition :css="false" v-bind="modalGrow">
    <PdfImportDialog v-if="pdfImport.state" :key="pdfImport.state.pages.length + ':' + pdfImport.state.total" />
  </Transition>
  <UpdatePanel />
  <SettingsDialog />
</template>
