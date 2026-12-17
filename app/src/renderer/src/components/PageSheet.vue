<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { KINDS, kindLabel } from '../../../../../spec-core/src/types';
import { fileToPng } from '../lib/image';
import { unconfirmedStates } from '../lib/specEdit';
import {
  acceptOcrSuggest, addAttachment, clearField, confirmAllDefaults, confirmKind, deleteScreen, deleteLink, draftBust, editField, links, openPopover, renameScreen, replaceDraft,
  removeAttachment, requestReveal, screenById, screenIds, setKind, store, addLink, updateLink,
} from '../store';
import type { Link } from '../../../shared/api';
import { cleanLink } from '../lib/specEdit';
import DirPicker from './DirPicker.vue';
import ImageViewer from './ImageViewer.vue';
import Icon from './Icon.vue';
import LinkForm from './LinkForm.vue';
import SheetApis from './SheetApis.vue';
import SheetMore from './SheetMore.vue';

const screen = computed(() => screenById(store.ui.sheetId));
const root = ref<HTMLElement | null>(null);
const body = ref<HTMLElement | null>(null);
const more = ref<InstanceType<typeof SheetMore> | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);
const picking = ref(false);
const idDraft = ref('');
const idError = ref('');
const module_ = computed(() => store.spec.module);
const moduleName = computed(() => module_.value?.name ?? '');
const defaultDir = computed(() => module_.value?.dir ?? '');
const ocrTitled = computed(() => {
  const s = screen.value;
  const t = s ? store.ocr[s.id]?.title : undefined;
  return !!s && !!t && s.title === t;
});
const ocrSuggest = computed(() => {
  const s = screen.value;
  const t = s ? store.ocr[s.id]?.suggest : undefined;
  return t && t !== (s?.title ?? '') ? t : '';
});
const attachments = computed(() => (Array.isArray(screen.value?.attachments) ? screen.value!.attachments!.filter((x) => typeof x === 'string') : []));
const attSrc = (rel: string) => `sa-draft://pkg/${rel.split('/').map(encodeURIComponent).join('/')}`;
const viewerAt = ref<number | null>(null);
async function pasteAttachment() {
  const s = screen.value;
  if (!s) return;
  const png = await window.sa.readClipboardImage();
  if (!png) { store.toast = '剪贴板里没有图片'; return; }
  await addAttachment(s.id, png);
}
const dirIsDefault = computed(() => !screen.value?.dir);
const effectiveDir = computed(() => screen.value?.dir || defaultDir.value);
const draftRel = computed(() => (screen.value && typeof screen.value.draft === 'string' && screen.value.draft !== 'none' && screen.value.draft !== '' ? screen.value.draft : ''));
const draftSrc = computed(() => (draftRel.value ? `sa-draft://pkg/${draftRel.value.split('/').map(encodeURIComponent).join('/')}?v=${draftBust.value}` : ''));
const draftMissing = computed(() => !!screen.value && store.draftMissing.includes(screen.value.id));
const kindDefault = computed(() => !!screen.value && store.kindDefault.includes(screen.value.id));
const unconfirmedCount = computed(() => unconfirmedStates(screen.value).length + (kindDefault.value ? 1 : 0));
const errCount = computed(() => (store.checks?.design ?? []).filter((f) => f.screen === screen.value?.id && f.level === 'error').length);
const outLinks = computed(() => links.value.map((l, i) => ({ l, i })).filter((x) => x.l && x.l.from === screen.value?.id));
const expanded = ref<number | null>(null);
const draftLink = ref<Link | null>(null);
const targets = computed(() => screenIds.value);

watch(() => screen.value?.id, (v) => { idDraft.value = v ?? ''; idError.value = ''; expanded.value = null; draftLink.value = null; }, { immediate: true });

async function commitId() {
  const s = screen.value;
  if (!s || idDraft.value === s.id) { idError.value = ''; return; }
  const err = await renameScreen(s.id, idDraft.value);
  idError.value = err ?? '';
  if (err) return;
}

function scrollTo(section: string) {
  const el = body.value?.querySelector(`[data-sec="${section}"]`) as HTMLElement | null;
  el?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  if (section === 'more') more.value?.open();
}

async function applyFocus() {
  await nextTick();
  const ui = store.ui;
  if (ui.sheetSection) scrollTo(ui.sheetSection);
  await nextTick();
  const f = ui.sheetFocus;
  if (!f) return;
  const sel = f === 'ignore-reason' ? '[data-focus="ignore-reason"][data-empty="1"], [data-focus="ignore-reason"]' : `[data-focus="${f}"]`;
  const el = root.value?.querySelector(sel) as HTMLElement | null;
  if (!el) return;
  // 分区已经滚到顶了；只有更深处的字段（忽略原因）才再居中
  if (f === 'ignore-reason' || !ui.sheetSection) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.focus({ preventScroll: true });
}
watch(() => store.ui.focusTick, () => { void applyFocus(); });
onMounted(() => { void applyFocus(); });

async function onFile(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0];
  (e.target as HTMLInputElement).value = '';
  if (!f || !screen.value) return;
  try { await replaceDraft(screen.value.id, await fileToPng(f)); } catch { store.toast = '这张图读不出来'; }
}
async function pasteReplace() {
  if (!screen.value) return;
  const png = await window.sa.readClipboardImage();
  if (!png) { store.toast = '剪贴板里没有图片'; return; }
  await replaceDraft(screen.value.id, png);
}
function pickDir(rel: string) {
  picking.value = false;
  const s = screen.value;
  if (!s) return;
  if (rel === defaultDir.value) clearField(s.id, ['dir'], '代码目录');
  else editField(s.id, ['dir'], rel, '代码目录');
}
function onTitle(v: string) {
  const s = screen.value;
  if (!s) return;
  delete store.ocr[s.id];
  if (v.trim() === '') clearField(s.id, ['title'], '标题'); else editField(s.id, ['title'], v, '标题');
}

function startDraftLink() {
  const s = screen.value;
  if (!s) return;
  draftLink.value = { from: s.id, trigger: '', action: 'stay' };
  expanded.value = null;
}
function addDraft() {
  const l = draftLink.value;
  if (!l || !String(l.trigger).trim()) return;
  const NO = new Set(['stay', 'pop', 'dismiss']);
  if (!NO.has(l.action) && !l.to) return;
  if (addLink(cleanLink(l)) !== null) draftLink.value = null;
}
function editLink(i: number, l: Link) { openPopover({ kind: 'edit', index: i }); requestReveal([l.from, ...(typeof l.to === 'string' ? [l.to] : [])], true); }
const actionText = (l: Link) => `${l.action}${l.to ? ` → ${l.to}` : ''}`;
function close() { store.ui.sheetId = null; }
</script>

<template>
  <aside v-if="screen" ref="root" class="sheet" role="dialog" :aria-label="`页面 ${screen.id}`">
    <nav class="anchors" aria-label="分区">
      <button @click="scrollTo('basic')">基本</button>
      <button @click="scrollTo('api')">接口</button>
      <button @click="scrollTo('out')">出线</button>
      <span class="asep" />
      <button @click="scrollTo('more')">更多</button>
    </nav>
    <div ref="body" class="sheet-body">
      <header class="sheet-head">
        <span class="sh-id mono" :title="screen.id">{{ screen.id }}</span>
        <span v-if="errCount" class="badge err">{{ errCount }} 错</span>
        <span v-else class="badge ok">设计门通过</span>
        <span class="sp" />
        <button v-if="unconfirmedCount" class="btn sm" @click="confirmAllDefaults(screen.id)"><Icon name="circle-check" />全部确认默认（{{ unconfirmedCount }}）</button>
        <button class="btn sm" aria-label="删除页面" title="删除页面" @click="deleteScreen(screen.id)"><Icon name="trash-2" /></button>
        <button class="btn sm" aria-label="关闭浮卡" @click="close"><Icon name="x" /></button>
      </header>

      <section data-sec="basic" class="sec">
        <div class="sec-cap">基本</div>
        <div class="fld2">
          <div class="field-label"><span>页面名称 <span class="mono">id</span></span><span class="hint">类名 GF{{ module_?.prefix }}{{ screen.id }}</span></div>
          <input v-model="idDraft" class="input mono" :class="{ bad: idError }" data-focus="basic-first" @blur="commitId" @keydown.enter.prevent="($event.target as HTMLInputElement).blur()" />
          <div v-if="idError" class="lf-hint bad">{{ idError }}</div>
        </div>
        <div class="fld2">
          <div class="field-label"><span>导航标题 <span class="mono">title</span></span><span v-if="ocrTitled" class="derived" data-test="ocr-tag"><em>图中识别</em></span><span v-else class="hint">留空 = 模块名</span></div>
          <input class="input" :value="screen.title ?? ''" :placeholder="moduleName || '模块名'" @input="onTitle(($event.target as HTMLInputElement).value)" />
          <div v-if="ocrSuggest" class="lf-hint" data-test="ocr-suggest">图中识别为「{{ ocrSuggest }}」，<button class="btn sm" @click="acceptOcrSuggest(screen.id)">替换</button></div>
        </div>
        <div class="fld2">
          <div class="field-label"><span>页面类型 <span class="mono">kind</span></span><span v-if="kindDefault" class="tag-default">默认 · 未确认</span></div>
          <div class="kind-row" :class="{ def: kindDefault }">
            <select class="input" :value="screen.kind" @change="setKind(screen.id, ($event.target as HTMLSelectElement).value)">
              <option v-for="k in KINDS" :key="k" :value="k">{{ kindLabel(k) }}</option>
            </select>
            <button v-if="kindDefault" class="btn sm" @click="confirmKind(screen.id)">确认</button>
          </div>
        </div>
        <div class="fld2">
          <div class="field-label"><span>草稿图 <span class="mono">draft</span></span><span class="hint mono">{{ draftRel || '无' }}</span></div>
          <div class="draft-row">
            <div class="draft-thumb" :class="{ missing: draftMissing || !draftRel }">
              <img v-if="draftRel && !draftMissing" :src="draftSrc" :alt="screen.id" draggable="false" />
              <template v-else><Icon name="file-x" /><span>{{ draftRel ? '文件丢失' : '无草稿图' }}</span></template>
            </div>
            <div class="draft-btns">
              <button class="btn sm" @click="fileInput?.click()"><Icon name="image" />换图…</button>
              <button class="btn sm" @click="pasteReplace"><Icon name="copy" />粘贴替换</button>
              <input ref="fileInput" type="file" accept="image/*" hidden @change="onFile" />
            </div>
          </div>
        </div>
        <div class="fld2" data-test="attachments">
          <div class="field-label"><span>附图 <span class="mono">attachments</span></span><span class="hint">需求说明截图，执行时和草稿图一起看</span></div>
          <div v-if="attachments.length" class="att-list">
            <div v-for="(a, ai) in attachments" :key="a" class="att-item" :title="a">
              <button class="att-open" aria-label="放大查看附图" @click="viewerAt = ai"><img :src="attSrc(a)" alt="附图" draggable="false" /></button>
              <button class="att-del" aria-label="去掉这张附图（不删文件）" title="从 spec 去掉（文件不删）" @click="removeAttachment(screen.id, ai)"><Icon name="x" /></button>
            </div>
          </div>
          <button class="btn sm" @click="pasteAttachment"><Icon name="copy" />粘贴添加</button>
        </div>
        <div class="fld2">
          <div class="field-label"><span>代码目录 <span class="mono">dir</span></span><span v-if="dirIsDefault" class="tag-default">默认 = module.dir</span></div>
          <div class="default-box" :class="{ confirmed: !dirIsDefault }">
            <span>{{ effectiveDir }}</span>
            <span class="gap">
              <button v-if="!dirIsDefault" class="btn sm" @click="clearField(screen.id, ['dir'], '代码目录')">恢复默认</button>
              <button class="btn sm" :disabled="!module_?.repo" @click="picking = true">在 trunk 目录树里选</button>
            </span>
          </div>
        </div>
      </section>

      <section data-sec="api" class="sec">
        <SheetApis :screen="screen" />
      </section>

      <section data-sec="out" class="sec">
        <div class="sec-head">
          <span class="sec-cap">本页出线 <small>links</small></span>
          <span class="sp" />
          <button class="btn sm" @click="startDraftLink"><Icon name="plus" />新增出线</button>
        </div>
        <div class="out-tip">拖到另一张页面卡可以连线；stay / pop / dismiss 这类没有目标页的动作在这里加。</div>
        <div v-if="!outLinks.length && !draftLink" class="none-txt">本页还没有出线</div>
        <div v-for="o in outLinks" :key="o.i" class="out-row" :class="{ open: expanded === o.i }">
          <button class="out-sum" @click="expanded = expanded === o.i ? null : o.i">
            <Icon :name="expanded === o.i ? 'chevron-down' : 'chevron-right'" />
            <span class="trig">{{ o.l.trigger || '（没写触发）' }}</span>
            <span v-if="o.l.when" class="mono when">{{ o.l.when }}</span>
            <span class="mono act">{{ actionText(o.l) }}</span>
          </button>
          <button class="btn sm" title="在画布上编辑" aria-label="在画布上编辑" @click="editLink(o.i, o.l)"><Icon name="external-link" /></button>
          <button class="btn sm" aria-label="删除这条出线" @click="deleteLink(o.i)"><Icon name="trash-2" /></button>
          <div v-if="expanded === o.i" class="out-form">
            <LinkForm :key="`o${o.i}`" :id-prefix="`o${o.i}`" :model-value="o.l" :targets="targets" @update:model-value="(n) => updateLink(o.i, n)" />
          </div>
        </div>
        <div v-if="draftLink" class="out-row open">
          <div class="out-form">
            <LinkForm key="draft" id-prefix="od" :model-value="draftLink" :targets="targets" @update:model-value="(n) => (draftLink = n)" />
            <div class="lp-foot"><span class="sp" /><button class="btn sm" @click="draftLink = null">取消</button><button class="btn sm primary" :disabled="!String(draftLink.trigger).trim()" @click="addDraft">添加出线</button></div>
          </div>
        </div>
      </section>

      <section data-sec="more" class="sec">
        <SheetMore ref="more" :screen="screen" />
      </section>
    </div>
  </aside>
  <ImageViewer v-if="viewerAt !== null && attachments.length" :srcs="attachments.map(attSrc)" :start="viewerAt" title="附图" @close="viewerAt = null" />
  <Transition name="modal">
    <DirPicker v-if="picking && screen" :repo="module_?.repo ?? ''" :initial="effectiveDir" @close="picking = false" @pick="pickDir" />
  </Transition>
</template>
