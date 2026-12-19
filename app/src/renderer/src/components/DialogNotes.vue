<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import type { NoteInfo } from '../../../../../spec-core/src/notes';
import { growHooks } from '../lib/growFrom';
import { analyze, landedWhere, noteStats, unrecognizedAttachments } from '../lib/notes';
import {
  confirmNote, createExistingPageForCode, editNoteText, openSheet, recognizeAttachments, renameNote, requestReveal, screenIds, screens, setNoteScope, setNoteSkip, store, toggleNoteScreen,
} from '../store';
import ImageViewer from './ImageViewer.vue';
import Icon from './Icon.vue';

const modalGrow = growHooks({ target: '.viewer-img' });
const closeBtn = ref<HTMLButtonElement | null>(null);
const root = ref<HTMLElement | null>(null);
const viewer = ref<string | null>(null);
const busy = ref(false);
const idErr = ref<Record<number, string>>({});
const lit = ref<string | null>(null);

const analysis = computed(() => analyze(store.spec));
const infos = computed<NoteInfo[]>(() => analysis.value.notes);
const stats = computed(() => noteStats(infos.value));
const pendingImages = computed(() => unrecognizedAttachments(store.spec));
const pageOptions = computed(() => screens.value.map((s) => ({ id: s.id, label: s.code ? `${s.id}（${s.code}）` : s.id })));
const src = (rel: string) => `sa-draft://pkg/${rel.split('/').map(encodeURIComponent).join('/')}`;

const addable = (n: NoteInfo) => screenIds.value.filter((id) => !n.explicit.includes(id));
const autoToAdd = (n: NoteInfo) => n.auto.filter((a) => !n.explicit.includes(a.screen));
const skipKind = (n: NoteInfo) => (n.skipped ? String((n.note.skip as { kind?: string }).kind ?? 'out_of_scope') : 'none');
const skipReason = (n: NoteInfo) => (n.skipped ? String((n.note.skip as { reason?: string }).reason ?? '') : '');
const landed = (n: NoteInfo) => landedWhere(n);

function setSkip(n: NoteInfo, kind: string, reason = skipReason(n)) {
  if (kind === 'none') setNoteSkip(n.index, null);
  else setNoteSkip(n.index, { kind: kind as 'out_of_scope' | 'background', reason });
}
function onId(n: NoteInfo, e: Event) {
  const err = renameNote(n.index, (e.target as HTMLInputElement).value);
  idErr.value = { ...idErr.value, [n.index]: err ?? '' };
  if (!err) (e.target as HTMLInputElement).value = (e.target as HTMLInputElement).value.trim();
}
function newExisting(code: string) {
  const id = createExistingPageForCode(code);
  if (!id) return;
  store.ui.dialog = null;
  openSheet(id, 'basic');
  requestReveal([id]);
}
function gotoPage(id: string) {
  store.ui.dialog = null;
  openSheet(id, 'basic');
  requestReveal([id]);
}
async function recognize() {
  busy.value = true;
  try { await recognizeAttachments(); } finally { busy.value = false; }
}
async function focusNote() {
  const id = store.ui.noteFocus;
  await nextTick();
  if (!id) return;
  const el = root.value?.querySelector(`[data-note="${CSS.escape(id)}"]`) as HTMLElement | null;
  if (!el) return;
  el.scrollIntoView({ block: 'start', behavior: 'auto' });
  lit.value = id;
  setTimeout(() => { if (lit.value === id) lit.value = null; }, 1600);
}
watch(() => store.ui.focusTick, () => { void focusNote(); });
onMounted(() => { closeBtn.value?.focus(); void focusNote(); });
</script>

<template>
  <div class="bigwin-mask" @click.self="store.ui.dialog = null">
    <section class="bigwin" role="dialog" aria-label="说明条目" data-test="notes-dialog">
      <header class="bw-head">
        <span class="bw-title"><Icon name="file-text" />说明条目</span>
        <span class="tag" data-test="note-stats">共 {{ stats.total }} 条</span>
        <span class="tag" :class="{ err: stats.unattached }" title="没挂到页面 / 模块、也没标本期不做的条目">未挂 {{ stats.unattached }}</span>
        <span class="tag" :class="{ warn: stats.unconfirmed }" title="文字是识别出来的，还没核对">识别未确认 {{ stats.unconfirmed }}</span>
        <span class="tag" :class="{ warn: stats.unmatched }" title="条目里提到的页面编号，包里没有对应页面">编号对不上 {{ stats.unmatched }}</span>
        <span class="sp" />
        <button ref="closeBtn" class="btn sm" aria-label="关闭" @click="store.ui.dialog = null"><Icon name="x" /></button>
      </header>

      <div v-if="pendingImages.length" class="nt-banner" data-test="notes-migrate">
        <span>有 {{ pendingImages.length }} 张附图还没识别成文字</span>
        <button class="btn sm primary" :disabled="busy" data-test="notes-recognize" @click="recognize">{{ busy ? '识别中…' : '识别成条目' }}</button>
      </div>

      <div ref="root" class="nt-scroll">
        <div v-if="!infos.length" class="bw-empty">还没有说明条目。拆图时的说明框会自动识别成条目；也可以对已有的附图点上面的「识别成条目」。</div>
        <article v-for="n in infos" :key="n.index" class="nt-card" :class="{ lit: lit === n.note.id, skipped: n.skipped }" :data-note="n.note.id">
          <div class="nt-top">
            <input class="input mono nt-id" :class="{ bad: idErr[n.index] }" :value="n.note.id" aria-label="条目编号" data-test="note-id" @change="onId(n, $event)" />
            <span v-if="n.note.ocr === true" class="src-tag" data-test="note-ocr">识别</span>
            <button v-if="n.note.ocr === true" class="btn sm" data-test="note-confirm" @click="confirmNote(n.index)"><Icon name="circle-check" />确认无误</button>
            <span v-if="n.skipped" class="tag">{{ skipKind(n) === 'background' ? '只是背景' : '本期不做' }}</span>
            <span v-else-if="!n.attached" class="tag err">没挂页面</span>
            <span class="sp" />
            <button v-if="n.note.image" class="nt-thumb" :title="n.note.image" aria-label="查看来源图" @click="viewer = n.note.image!"><img :src="src(n.note.image)" alt="来源图" draggable="false" /></button>
          </div>
          <div v-if="idErr[n.index]" class="lf-hint bad">{{ idErr[n.index] }}</div>
          <textarea class="input area nt-text" rows="3" :value="n.note.text" placeholder="说明原文（识别不出来的话在这里补）" data-test="note-text" @input="editNoteText(n.index, ($event.target as HTMLTextAreaElement).value)" />

          <div class="nt-row">
            <span class="nt-lab">归属</span>
            <div class="chips">
              <span v-for="sid in n.explicit" :key="sid" class="tag mono">{{ sid }}<button :aria-label="`取消挂到 ${sid}`" @click="toggleNoteScreen(n.index, sid)"><Icon name="x" /></button></span>
              <span v-if="n.moduleScope" class="tag">整个模块</span>
              <select class="input mini nt-add" :value="''" aria-label="加页面" @change="toggleNoteScreen(n.index, ($event.target as HTMLSelectElement).value); ($event.target as HTMLSelectElement).value = ''">
                <option value="" disabled>加页面…</option>
                <option v-for="o in pageOptions.filter((p) => addable(n).includes(p.id))" :key="o.id" :value="o.id">{{ o.label }}</option>
              </select>
              <label class="nt-chk"><input type="checkbox" :checked="n.moduleScope" data-test="note-scope" @change="setNoteScope(n.index, ($event.target as HTMLInputElement).checked)" />整个模块</label>
            </div>
          </div>
          <div class="nt-row">
            <span class="nt-lab">本期</span>
            <span class="seg" role="group" aria-label="本期是否做">
              <button :class="{ on: skipKind(n) === 'none' }" @click="setSkip(n, 'none')">要做</button>
              <button :class="{ on: skipKind(n) === 'out_of_scope' }" data-test="note-skip" @click="setSkip(n, 'out_of_scope')">本期不做</button>
              <button :class="{ on: skipKind(n) === 'background' }" @click="setSkip(n, 'background')">只是背景</button>
            </span>
            <input v-if="n.skipped" class="input nt-reason" :class="{ bad: !skipReason(n).trim() }" :value="skipReason(n)" placeholder="原因（必填）" @input="setSkip(n, skipKind(n), ($event.target as HTMLInputElement).value)" />
          </div>

          <template v-if="!n.skipped">
            <div v-for="a in n.auto" :key="a.code" class="nt-hint">
              提到 <b class="mono">{{ a.code }}</b> → <button class="linklike mono" @click="gotoPage(a.screen)">{{ a.screen }}</button>（自动）
              <button v-if="autoToAdd(n).includes(a)" class="btn sm" data-test="note-auto-add" @click="toggleNoteScreen(n.index, a.screen)">加进归属</button>
            </div>
            <div v-for="code in n.unmatched" :key="code" class="nt-hint warn" data-test="note-unmatched">
              <b class="mono">{{ code }}</b>：包里没有这个编号的页面
              <button class="btn sm" data-test="note-new-existing" @click="newExisting(code)">新建已有页面（existing）</button>
              <button class="btn sm" @click="setSkip(n, 'out_of_scope', `${code} 是包外的已有页面，本期不改`)">这条本期不做</button>
            </div>
            <div class="nt-land" data-test="note-land">
              <template v-if="landed(n).length || n.note.manual">
                <span class="nt-lab">落字段</span>
                <span v-for="w in landed(n)" :key="w" class="tag mono">{{ w }}</span>
                <span v-if="n.note.manual" class="lt">{{ n.note.manual }}</span>
              </template>
              <span v-else class="lt">还没落字段（AI 会在写代码前问你）</span>
            </div>
          </template>
        </article>
      </div>
    </section>
    <Teleport to="body">
      <Transition :css="false" v-bind="modalGrow">
        <ImageViewer v-if="viewer" :srcs="[src(viewer)]" title="说明来源图" @close="viewer = null" />
      </Transition>
    </Teleport>
  </div>
</template>
