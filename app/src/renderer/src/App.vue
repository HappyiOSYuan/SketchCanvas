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
import { pdfImport } from './lib/pdfImport';
import { parseSplash } from './lib/splash';
import { canvasBus, goStart, saveBeforeLeave, onSpecChanged, openDir, params, recheck, redo, save, store, undo, windowTitle } from './store';

const splash = ref(parseSplash(params, window.matchMedia('(prefers-reduced-motion: reduce)').matches));
const start = ref<InstanceType<typeof StartView> | null>(null);
let off: (() => void) | undefined;
let offSpec: (() => void) | undefined;

async function onMenu(a: MenuAction) {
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
  else if (a === 'save-and-close') { if (await save()) await window.sa.closeNow(); }
  else if (a === 'new') { if (!(await saveBeforeLeave())) return; goStart(); setTimeout(() => start.value?.focusName(), 50); }
  else if (a === 'open') {
    const p = await window.sa.chooseDirectory('选择含 spec.yaml 的需求包文件夹');
    if (p && await saveBeforeLeave()) await openDir(p);
  }
}

onMounted(async () => {
  off = window.sa.onMenu((a) => { void onMenu(a); });
  offSpec = window.sa.onSpecChanged((t) => { void onSpecChanged(t); });
  const dir = params.get('open');
  if (dir) { await openDir(dir); if (store.view !== 'canvas') window.__saReady = true; }
  else window.__saReady = true;
});
onBeforeUnmount(() => { off?.(); offSpec?.(); });
watch([() => store.dirty, windowTitle], ([d, t]) => { void window.sa.setDirty(d, t); }, { immediate: true });
watch(() => store.view, (v) => { void window.sa.setTrafficLights(v === 'canvas' ? 'canvas' : 'default'); }, { immediate: true });
</script>

<template>
  <SplashOverlay v-if="splash" :mode="splash" @done="splash = null" />
  <CanvasView v-if="store.view === 'canvas' && store.pkg" :key="store.seq" :pkg="store.pkg" />
  <ErrorView v-else-if="store.view === 'error' && store.error" :error="store.error" />
  <StartView v-else ref="start" />
  <Transition :css="false" v-bind="modalGrow">
    <PdfImportDialog v-if="pdfImport.state" :key="pdfImport.state.pages.length + ':' + pdfImport.state.total" />
  </Transition>
</template>
