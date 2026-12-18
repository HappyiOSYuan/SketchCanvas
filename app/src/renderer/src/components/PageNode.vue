<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { Handle, Position } from '@vue-flow/core';
import { PORT_H, PORT_TOP, portWidth } from '../lib/graph';
import type { PageData } from '../lib/graph';
import { setDraftAspect } from '../lib/draftSize';
import { fileToPng } from '../lib/image';
import { dropTarget, entering } from '../lib/motion';
import { draftBust, flash, openSheet, renameScreen, replaceDraft, store } from '../store';
import Icon from './Icon.vue';
import { kindLabel } from '../../../../../spec-core/src/types';

const props = defineProps<{ data: PageData; selected?: boolean }>();
const src = computed(() => (props.data.draftRel ? `sa-draft://pkg/${props.data.draftRel.split('/').map(encodeURIComponent).join('/')}?v=${draftBust.value}` : ''));
function onImgLoad(e: Event) {
  const img = e.target as HTMLImageElement;
  if (props.data.draftRel) setDraftAspect(props.data.draftRel, img.naturalWidth, img.naturalHeight);
}
const shownChips = computed(() => props.data.chips.slice(0, 3));
const moreChips = computed(() => props.data.chips.length - shownChips.value.length);

const renaming = computed(() => store.ui.renamingId === props.data.id);
const draft = ref(props.data.id);
const inputEl = ref<HTMLInputElement | null>(null);
let finishing = false;
watch(renaming, (v) => {
  if (!v) return;
  draft.value = props.data.id;
  finishing = false;
  void nextTick(() => { inputEl.value?.focus(); inputEl.value?.select(); });
}, { immediate: true });

const fileInput = ref<HTMLInputElement | null>(null);
async function onFile(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0];
  (e.target as HTMLInputElement).value = '';
  if (!f) return;
  try { await replaceDraft(props.data.id, await fileToPng(f)); } catch { flash('这张图读不出来'); }
}
async function pasteReplace() {
  const png = await window.sa.readClipboardImage();
  if (!png) { flash('剪贴板里没有图片'); return; }
  await replaceDraft(props.data.id, png);
}

async function finish(save: boolean) {
  if (!renaming.value || finishing) return;
  finishing = true;
  const old = props.data.id;
  const next = draft.value.trim();
  if (save && next !== old) {
    const err = await renameScreen(old, next);
    if (err) {
      flash(err);
      finishing = false;
      void nextTick(() => inputEl.value?.focus());
      return;
    }
  }
  store.ui.renamingId = null;
  openSheet(save && next ? next : old);
}
</script>

<template>
  <div
    class="sc-node" :class="{ sel: selected || store.ui.selectedNode === data.id, 'is-entering': entering.has(data.id), 'drop-target': dropTarget === data.id }"
    :style="{ height: `${data.height}px`, ...(entering.has(data.id) ? { animationDelay: `${entering.get(data.id)}ms` } : {}) }" @mouseenter="store.ui.hoverNode = data.id" @mouseleave="store.ui.hoverNode = null">
    <div v-if="data.chips.length" class="sc-chips">
      <span v-for="(c, i) in shownChips" :key="i" class="sc-chip" :class="{ ret: c.action !== 'stay' }" :title="`${c.action}：${c.text}`">{{ c.action }}: {{ c.text }}</span>
      <span v-if="moreChips > 0" class="sc-chip ret">+{{ moreChips }}</span>
    </div>
    <div class="sc-head">
      <input v-if="renaming" ref="inputEl" v-model="draft" class="sc-rename mono nodrag nopan" aria-label="页面名称" @blur="finish(true)" @keydown.enter.prevent="($event.target as HTMLInputElement).blur()" @keydown.esc.stop.prevent="finish(false)" @mousedown.stop @pointerdown.stop />
      <span v-else class="sc-id mono" :title="data.id">{{ data.id }}</span>
      <span v-if="data.existing" class="tag-existing" data-test="existing-tag" :title="data.existing.modify ? '工程里已有的共用页面，这次要改它' : '工程里已有的页面，只跳转、不改它的代码'">{{ data.existing.modify ? '已有 · 要改' : '已有' }}</span>
      <span v-if="data.errors" class="badge err" title="设计门 error">{{ data.errors }} 错</span>
      <span v-else-if="data.warns" class="badge warn" title="设计门 warn">{{ data.warns }} 警</span>
    </div>
    <div v-if="data.variant" class="sc-vrow">
      <span v-if="data.variant" class="tag-variant" data-test="variant-tag" :title="data.variant.of ? `${data.variant.of} 页的另一种展示（同一个类）` : '某页的另一种展示，还没选主页面'">{{ data.variant.of ? `${data.variant.of} 的展示` : '展示 · 未选主页' }}</span>
    </div>
    <div v-if="data.draftState === 'ok'" class="sc-thumb">
      <img :src="src" :alt="data.id" draggable="false" @load="onImgLoad" />
      <span v-if="data.dirTag" class="dir-tag" :title="`本页代码目录：${data.dirTag}`"><Icon name="folder" />{{ data.dirTag }}</span>
      <span v-if="data.attachCount" class="sc-att" :title="`${data.attachCount} 张需求说明截图（附图）`">附图 {{ data.attachCount }}</span>
    </div>
    <div v-else-if="data.draftState === 'missing'" class="sc-thumb missing" :title="data.draftRel ?? ''">
      <Icon name="file-x" />
      <span>草稿图文件丢失</span>
      <span class="miss-btns nodrag nopan">
        <button class="btn sm" @click.stop="fileInput?.click()" @pointerdown.stop @mousedown.stop>重新选择</button>
        <button class="btn sm" @click.stop="pasteReplace" @pointerdown.stop @mousedown.stop>粘贴替换</button>
        <input ref="fileInput" type="file" accept="image/*" hidden @change="onFile" />
      </span>
      <span v-if="data.dirTag" class="dir-tag"><Icon name="folder" />{{ data.dirTag }}</span>
    </div>
    <div v-else class="sc-thumb none" :class="{ blank: !data.draftDeclaredNone && !data.existing && !data.variant }">
      <Icon name="image" />
      <span>{{ data.existing ? '无草稿图' : data.draftDeclaredNone ? '本页无草稿图' : '还没有草稿图' }}</span>
      <span v-if="data.dirTag" class="dir-tag"><Icon name="folder" />{{ data.dirTag }}</span>
    </div>
    <div v-if="data.variant" class="sc-foot sc-foot-variant" data-test="variant-when">
      <span class="when" :class="{ empty: !data.variant.when.trim() }" :title="data.variant.when || '还没写什么时候显示成这样'">{{ data.variant.when.trim() || '还没写 when' }}</span>
    </div>
    <div v-else class="sc-foot">
      <span>{{ data.apiCount }} 接口</span>
      <span v-if="data.existing" class="kind mono" :title="data.existing.cls || '还没选文件'">{{ data.existing.cls || '还没选文件' }}</span>
      <span v-else class="kind mono" :class="{ def: data.kindDefault }" :title="data.kindDefault ? 'kind 还是默认值，没确认' : ''">{{ data.kindDefault ? `默认: ${kindLabel(data.kind)}` : kindLabel(data.kind) }}</span>
    </div>
    <div v-if="data.ports.length" class="ports" aria-label="跳转分支端口">
      <div
        v-for="(p, i) in data.ports" :key="p.key" class="port" :class="p.state"
        :data-port="`${data.id}|${p.key}`" :title="`${p.key}${p.state === 'ignored' ? '（已忽略）' : p.state === 'missing' ? '（还没连线）' : ''}`"
        :style="{ top: `${PORT_TOP + i * PORT_H}px`, width: `${portWidth(p.label)}px` }"
      >{{ p.label }}<Handle :id="`p:${p.key}`" type="source" :position="Position.Right" class="hh" /></div>
    </div>
    <span class="grip nodrag nopan" title="拖到另一张页面卡连线" />
    <Handle id="t-left" type="target" :position="Position.Left" class="hh" />
    <Handle id="s-right" type="source" :position="Position.Right" class="hh" />
    <Handle id="t-right" type="target" :position="Position.Right" class="hh" />
    <Handle id="s-left" type="source" :position="Position.Left" class="hh" />
  </div>
</template>
