<script setup lang="ts">
import { clipboardPng } from '../lib/clipboardImage';
import { t } from '../lib/i18n';
import { growHooks } from '../lib/growFrom';
const viewerGrow = growHooks({ target: '.viewer-img' });
const modalGrow = growHooks({ target: '.modal' });
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { KINDS, kindLabel } from '../../../../../spec-core/src/types';
import { fileToPng } from '../lib/image';
import { isVariant, unconfirmedStates, variantIdsOf } from '../lib/specEdit';
import { useReducedMotion } from '../lib/useReducedMotion';
import {
  acceptOcrSuggest, addAttachment, clearField, confirmAllDefaults, confirmKind, deleteScreen, deleteLink, draftBust, editField, links, openPopover, renameScreen, replaceDraft, setDraftNone,
  removeAttachment, openNotes, requestReveal, screenById, screenIds, setExistingChange, setExistingPick, setKind, setSource, setVariantOf, changeVariantMain, openSheet, store, addLink, updateLink,
} from '../store';
import type { Link } from '../../../shared/api';
import { cleanLink } from '../lib/specEdit';
import { firstLines, notesForScreen } from '../lib/notes';
import DirPicker from './DirPicker.vue';
import FilePicker from './FilePicker.vue';
import ImageViewer from './ImageViewer.vue';
import Icon from './Icon.vue';
import ActionBtn from './ActionBtn.vue';
import LinkForm from './LinkForm.vue';
import SheetApis from './SheetApis.vue';
import SheetMore from './SheetMore.vue';

const reduced = useReducedMotion();
const scrollBehavior = () => (reduced.value ? 'auto' : 'smooth');
const screen = computed(() => screenById(store.ui.sheetId));
const root = ref<HTMLElement | null>(null);
const body = ref<HTMLElement | null>(null);
const more = ref<InstanceType<typeof SheetMore> | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);
const picking = ref(false);
const pickingFile = ref(false);
const classChoices = ref<string[]>([]);
const ex = computed(() => (screen.value?.existing && typeof screen.value.existing === 'object' ? screen.value.existing : null));
const isEx = computed(() => !!ex.value);
/** 某页的另一种展示：类型 / 接口 / 状态表等以主页面为准 */
const isVar = computed(() => isVariant(screen.value));
const mainId = computed(() => (typeof screen.value?.variant_of === 'string' ? screen.value.variant_of : ''));
const whenVal = computed(() => (typeof screen.value?.when === 'string' ? screen.value.when : ''));
const mainChoices = computed(() => (Array.isArray(store.spec.screens) ? store.spec.screens : []).filter((x) => x && typeof x.id === 'string' && x.id !== screen.value?.id && !isVariant(x)).map((x) => x.id));
const canBeVariant = computed(() => !!screen.value && !variantIdsOf(store.spec, screen.value.id).length);
/** 改名撞名：撞上的是普通页（不是展示页），且本页自己没有展示 → 给「设为 X 的另一种展示」捷径 */
const dupTarget = computed(() => {
  // 不匹配提示文字（它跟着界面语言变）：出错时记下想改成的 id，看它是不是已有页面
  const hit = idError.value && errorId.value ? screenById(errorId.value) : undefined;
  return hit && hit.id !== screen.value?.id && !isVariant(hit) && canBeVariant.value ? hit.id : '';
});
async function makeVariantOfDup() {
  const s = screen.value;
  const target = dupTarget.value;
  if (!s || !target) return;
  await setVariantOf(s.id, target, { forceRename: true, focusWhen: true });
  idError.value = '';
}
function onMain(v: string) {
  const s = screen.value;
  if (!s || !v) return;
  if (!mainId.value) void setVariantOf(s.id, v, { focusWhen: true });
  else changeVariantMain(s.id, v);
}
function onWhen(v: string) {
  const s = screen.value;
  if (!s) return;
  if (v.trim() === '') clearField(s.id, ['when'], t('什么时候显示')); else editField(s.id, ['when'], v, t('什么时候显示'));
}
const noteVal = computed(() => (typeof screen.value?.note === 'string' ? screen.value.note : ''));
const idDraft = ref('');
const idError = ref('');
const errorId = ref('');
const module_ = computed(() => store.spec.module);
const moduleName = computed(() => module_.value?.name ?? '');
const defaultDir = computed(() => module_.value?.dir ?? '');
const ocrTitled = computed(() => {
  const s = screen.value;
  const hit = s ? store.ocr[s.id]?.title : undefined;
  return !!s && !!hit && s.title === hit;
});
const ocrSuggest = computed(() => {
  const s = screen.value;
  const hit = s ? store.ocr[s.id]?.suggest : undefined;
  return hit && hit !== (s?.title ?? '') ? hit : '';
});
const attachments = computed(() => (Array.isArray(screen.value?.attachments) ? screen.value!.attachments!.filter((x) => typeof x === 'string') : []));
const attSrc = (rel: string) => `sa-draft://pkg/${rel.split('/').map(encodeURIComponent).join('/')}`;
const viewerAt = ref<number | null>(null);
async function pasteAttachment() {
  const s = screen.value;
  if (!s) return;
  const r = await clipboardPng();
  if ('error' in r) { store.toast = r.error; return; }
  await addAttachment(s.id, r.png);
}
const codeVal = computed(() => (typeof screen.value?.code === 'string' ? screen.value.code : ''));
const codeDup = computed(() => {
  const c = codeVal.value.trim();
  const me = screen.value?.id;
  return !!c && (Array.isArray(store.spec.screens) ? store.spec.screens : []).some((x) => x && x.id !== me && typeof x.code === 'string' && x.code.trim() === c);
});
function onCode(v: string) {
  const s = screen.value;
  if (!s) return;
  if (v.trim() === '') clearField(s.id, ['code'], t('文档编号')); else editField(s.id, ['code'], v, t('文档编号'));
}
const pageNotes = computed(() => (screen.value ? notesForScreen(store.spec, screen.value.id) : []));
const dirIsDefault = computed(() => !screen.value?.dir);
const effectiveDir = computed(() => screen.value?.dir || defaultDir.value);
const draftRel = computed(() => (screen.value && typeof screen.value.draft === 'string' && screen.value.draft !== 'none' && screen.value.draft !== '' ? screen.value.draft : ''));
const draftSrc = computed(() => (draftRel.value ? `sa-draft://pkg/${draftRel.value.split('/').map(encodeURIComponent).join('/')}?v=${draftBust.value}` : ''));
const draftNone = computed(() => screen.value?.draft === 'none');
const draftMissing = computed(() => !!screen.value && store.draftMissing.includes(screen.value.id));
const kindDefault = computed(() => !!screen.value && store.kindDefault.includes(screen.value.id));
const unconfirmedCount = computed(() => unconfirmedStates(screen.value).length + (kindDefault.value && !isEx.value ? 1 : 0));
const errCount = computed(() => (store.checks?.design ?? []).filter((f) => f.screen === screen.value?.id && f.level === 'error').length);
const outLinks = computed(() => links.value.map((l, i) => ({ l, i })).filter((x) => x.l && x.l.from === screen.value?.id));
const expanded = ref<number | null>(null);
const draftLink = ref<Link | null>(null);
const targets = computed(() => screenIds.value);

watch(() => [screen.value?.id, ex.value?.file] as const, async ([, file]) => {
  classChoices.value = [];
  const repo = module_.value?.repo;
  if (!file || !repo) return;
  const names = await window.sa.readTrunkClasses(repo, file);
  if (ex.value?.file === file) classChoices.value = names;
}, { immediate: true });
/** 浮卡壳体不重建；切到另一页时只有内容（.sheet-body，按页 id 重建）轻淡入 */
const swapped = ref(false);
const activeSec = ref<string | null>(null);
watch(() => screen.value?.id, (v, old) => {
  idDraft.value = v ?? ''; idError.value = ''; expanded.value = null; draftLink.value = null;
  if (old === undefined) return;
  swapped.value = !!old && !!v;
  activeSec.value = null;
  picking.value = false; pickingFile.value = false; viewerAt.value = null;
}, { immediate: true });

async function commitId() {
  const s = screen.value;
  if (!s || idDraft.value === s.id) { idError.value = ''; return; }
  const next = idDraft.value.trim();
  const err = await renameScreen(s.id, idDraft.value);
  errorId.value = err ? next : '';
  idError.value = err ?? '';
  if (err) return;
}

/** 滚到目标分区后，分区标题淡蓝闪一下，方便在底部（滚不到顶的「出线 / 更多」）找到位置 */
function pingCap(el: HTMLElement) {
  const cap = el.querySelector('.sec-cap') as HTMLElement | null;
  if (!cap || reduced.value) return;
  cap.classList.remove('ping');
  void cap.offsetWidth;
  cap.classList.add('ping');
  cap.addEventListener('animationend', () => cap.classList.remove('ping'), { once: true });
}
function scrollTo(section: string) {
  const el = body.value?.querySelector(`[data-sec="${section}"]`) as HTMLElement | null;
  const b = body.value;
  const top0 = b?.scrollTop ?? 0;
  el?.scrollIntoView({ block: 'start', behavior: scrollBehavior() });
  if (section === 'more') more.value?.open();
  if (!el || !b) return;
  let fired = false;
  const fire = () => { if (fired) return; fired = true; b.removeEventListener('scrollend', fire); pingCap(el); };
  b.addEventListener('scrollend', fire, { once: true });
  // 没有真的滚动（已经在位置上）：不等 scrollend，直接提示
  setTimeout(() => { if (b.scrollTop === top0) fire(); }, 80);
  setTimeout(fire, 700);
}
function onAnchor(section: string) {
  activeSec.value = section;
  scrollTo(section);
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
  if (f === 'ignore-reason' || !ui.sheetSection) el.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
  el.focus({ preventScroll: true });
}
watch(() => store.ui.focusTick, () => { void applyFocus(); });
onMounted(() => { void applyFocus(); });

/** 正在读选来的图 / 读类名的页面 id（系统选择框、选文件面板关掉以后按钮接着转） */
const readingImage = ref<string | null>(null);
const readingClass = ref<string | null>(null);
async function onFile(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0];
  (e.target as HTMLInputElement).value = '';
  if (!f || !screen.value) return;
  const id = screen.value.id;
  readingImage.value = id;
  try { await replaceDraft(id, await fileToPng(f)); } catch { store.toast = t('这张图读不出来'); } finally { readingImage.value = null; }
}
async function pasteReplace() {
  if (!screen.value) return;
  const r = await clipboardPng();
  if ('error' in r) { store.toast = r.error; return; }
  await replaceDraft(screen.value.id, r.png);
}
function pickDir(rel: string) {
  picking.value = false;
  const s = screen.value;
  if (!s) return;
  if (rel === defaultDir.value) clearField(s.id, ['dir'], t('代码目录'));
  else editField(s.id, ['dir'], rel, t('代码目录'));
}
async function pickFile(rel: string) {
  pickingFile.value = false;
  const s = screen.value;
  const repo = module_.value?.repo;
  if (!s || !repo) return;
  let names: string[];
  readingClass.value = s.id;
  try { names = await window.sa.readTrunkClasses(repo, rel); } finally { readingClass.value = null; }
  if (!names.length) store.toast = t('{file} 里没找到 class / struct', { file: rel });
  setExistingPick(s.id, rel, names[0] ?? '');
  classChoices.value = names;
}
function onClass(v: string) {
  const s = screen.value;
  if (s && ex.value) setExistingPick(s.id, ex.value.file, v);
}
function onNote(v: string) {
  const s = screen.value;
  if (!s) return;
  if (v.trim() === '') clearField(s.id, ['note'], t('备注')); else editField(s.id, ['note'], v, t('备注'));
}
function onTitle(v: string) {
  const s = screen.value;
  if (!s) return;
  delete store.ocr[s.id];
  if (v.trim() === '') clearField(s.id, ['title'], t('标题')); else editField(s.id, ['title'], v, t('标题'));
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
  <aside v-if="screen" ref="root" class="sheet" role="dialog" :aria-label="t('页面 {id}', { id: screen.id })">
    <nav class="anchors" :aria-label="t('分区')">
      <button :class="{ active: activeSec === 'basic' }" @click="onAnchor('basic')">{{ t('基本') }}</button>
      <button v-if="!isVar" :class="{ active: activeSec === 'api' }" @click="onAnchor('api')">{{ t('接口|分区') }}</button>
      <button :class="{ active: activeSec === 'out' }" @click="onAnchor('out')">{{ t('出线') }}</button>
      <span class="asep" />
      <button :class="{ active: activeSec === 'more' }" @click="onAnchor('more')">{{ t('更多') }}</button>
    </nav>
    <div ref="body" :key="screen.id" class="sheet-body" :class="{ swapping: swapped }">
      <header class="sheet-head">
        <span class="sh-id mono" :title="screen.id">{{ screen.id }}</span>
        <span v-if="errCount" class="badge err">{{ t('{n} 错', { n: errCount }) }}</span>
        <span v-else class="badge ok">{{ t('设计门通过') }}</span>
        <span class="sp" />
        <button v-if="unconfirmedCount && !isEx && !isVar" class="btn sm" @click="confirmAllDefaults(screen.id)"><Icon name="circle-check" />{{ t('全部确认默认（{n}）', { n: unconfirmedCount }) }}</button>
        <button class="btn sm" :aria-label="t('删除页面')" :title="t('删除页面')" @click="deleteScreen(screen.id)"><Icon name="trash-2" /></button>
        <button class="btn sm" :aria-label="t('关闭浮卡')" @click="close"><Icon name="x" /></button>
      </header>

      <section data-sec="basic" class="sec">
        <div class="sec-cap">{{ t('基本') }}</div>
        <div class="fld2" data-test="source">
          <div class="field-label"><span>{{ t('页面来源') }} <span class="mono">existing</span></span></div>
          <span class="seg src-seg" role="group" :aria-label="t('页面来源')">
            <button :class="{ on: !isEx && !isVar }" @click="setSource(screen.id, 'new')">{{ t('新建') }}</button>
            <button :class="{ on: isEx }" @click="setSource(screen.id, 'existing')">{{ t('工程里已有') }}</button>
            <button :class="{ on: isVar }" :disabled="!canBeVariant && !isVar" :title="canBeVariant || isVar ? '' : t('它自己已有展示，不能再当别的页面的展示')" data-test="source-variant" @click="setSource(screen.id, 'variant')">{{ t('某页的另一种展示') }}</button>
          </span>
          <div v-if="isVar" class="variant-box" data-test="variant-box">
            <div class="ex-row">
              <span class="hint">{{ t('主页面') }}</span>
              <select class="input mono" :value="mainId" data-test="variant-main" @change="onMain(($event.target as HTMLSelectElement).value)">
                <option v-if="!mainId" value="">{{ t('选主页面…') }}</option>
                <option v-for="c in mainChoices" :key="c" :value="c">{{ c }}</option>
              </select>
            </div>
            <div class="field-label"><span>{{ t('什么时候显示成这样') }} <span class="mono">when</span> <b class="req">{{ t('必填') }}</b></span><span class="hint">{{ t('例：扫码接口返回 code=notAvailable') }}</span></div>
            <input class="input" :class="{ bad: !whenVal.trim() }" :value="whenVal" data-focus="variant-when" data-test="variant-when-input" :placeholder="t('例：接口返回 code=notAvailable')" @input="onWhen(($event.target as HTMLInputElement).value)" />
          </div>
          <div v-if="ex" class="existing-box" data-test="existing-box">
            <div class="ex-row">
              <span class="ex-file mono">{{ ex.file || t('还没选文件') }}</span>
              <span class="sp" />
              <ActionBtn class="sm" icon="folder-open" :busy="readingClass === screen.id" :disabled="!module_?.repo" :run="() => { pickingFile = true; }">{{ ex.file ? t('换文件') : t('选文件') }}</ActionBtn>
            </div>
            <div v-if="ex.file" class="ex-row">
              <span class="hint">{{ t('类名') }}</span>
              <select v-if="classChoices.length > 1" class="input mono" :value="ex.class" @change="onClass(($event.target as HTMLSelectElement).value)">
                <option v-for="c in classChoices" :key="c" :value="c">{{ c }}</option>
              </select>
              <span v-else class="mono">{{ ex.class || t('文件里没读到类名') }}</span>
            </div>
            <span class="seg" role="group" :aria-label="t('是否改它的代码')">
              <button :class="{ on: ex.change !== 'modify' }" @click="setExistingChange(screen.id, 'none')">{{ t('只跳转，不改') }}</button>
              <button :class="{ on: ex.change === 'modify' }" @click="setExistingChange(screen.id, 'modify')">{{ t('要改') }}</button>
            </span>
            <template v-if="ex.change === 'modify'">
              <div class="field-label"><span>{{ t('要改什么') }} <span class="mono">note</span> <b class="req">{{ t('必填') }}</b></span><span class="hint">{{ t('写清这次要改它什么') }}</span></div>
              <textarea class="input" rows="3" :value="noteVal" :class="{ bad: !noteVal.trim() }" :placeholder="t('例：确认按钮点击后多跳一个提示页；停点 1 前不会改代码')" @input="onNote(($event.target as HTMLTextAreaElement).value)" />
            </template>
          </div>
        </div>
        <div class="fld2">
          <div class="field-label"><span>{{ t('页面名称') }} <span class="mono">id</span></span><span class="hint">{{ isVar ? (mainId ? t('不生成类，用 {id} 的类', { id: mainId }) : t('画布里的名字')) : ex ? (ex.class ? t('类名 {name}（已有）', { name: ex.class }) : t('画布里的名字，不生成类名')) : t('类名 GF{name}', { name: `${module_?.prefix}${screen.id}` }) }}</span></div>
          <input v-model="idDraft" class="input mono" :class="{ bad: idError }" data-focus="basic-first" @blur="commitId" @keydown.enter.prevent="($event.target as HTMLInputElement).blur()" />
          <div v-if="idError" class="lf-hint bad">{{ idError }}<ActionBtn v-if="dupTarget" class="sm dup-btn" data-test="dup-to-variant" :run="makeVariantOfDup" @mousedown.prevent>{{ t('设为 {id} 的另一种展示', { id: dupTarget }) }}</ActionBtn></div>
        </div>
        <div class="fld2" data-test="doc-code">
          <div class="field-label"><span>{{ t('文档编号|字段') }} <span class="mono">code</span></span><span class="hint">{{ t('可选 · 文档里的页面编号，如 G7；说明提到会自动关联') }}</span></div>
          <input class="input mono" :class="{ bad: codeDup }" :value="codeVal" :placeholder="t('例：A12')" @input="onCode(($event.target as HTMLInputElement).value)" />
          <div v-if="codeDup" class="lf-hint bad">{{ t('别的页面已经用了这个编号') }}</div>
        </div>
        <div v-if="isVar" class="variant-inherit" data-test="variant-inherit">{{ t('类型、接口、状态表等以') }} <template v-if="mainId"><button class="linklike mono" @click="openSheet(mainId)">{{ mainId }}</button></template><template v-else>{{ t('主页面|句中') }}</template> {{ t('为准。') }}</div>
        <div v-if="!isEx && !isVar" class="fld2">
          <div class="field-label"><span>{{ t('导航标题') }} <span class="mono">title</span></span><span v-if="ocrTitled" class="derived" data-test="ocr-tag"><em>{{ t('图中识别') }}</em></span><span v-else class="hint">{{ t('留空 = 模块名') }}</span></div>
          <input class="input" :value="screen.title ?? ''" :placeholder="moduleName || t('模块名')" @input="onTitle(($event.target as HTMLInputElement).value)" />
          <div v-if="ocrSuggest" class="lf-hint" data-test="ocr-suggest">{{ t('图中识别为「{title}」，', { title: ocrSuggest }) }}<button class="btn sm" @click="acceptOcrSuggest(screen.id)">{{ t('替换') }}</button></div>
        </div>
        <div v-if="!isEx && !isVar" class="fld2">
          <div class="field-label"><span>{{ t('页面类型') }} <span class="mono">kind</span></span><span v-if="kindDefault" class="tag-default">{{ t('默认 · 未确认') }}</span></div>
          <div class="kind-row" :class="{ def: kindDefault }">
            <select class="input" :value="screen.kind" @change="setKind(screen.id, ($event.target as HTMLSelectElement).value)">
              <option v-for="k in KINDS" :key="k" :value="k">{{ kindLabel(k) }}</option>
            </select>
            <button v-if="kindDefault" class="btn sm" @click="confirmKind(screen.id)">{{ t('确认') }}</button>
          </div>
        </div>
        <div class="fld2">
          <div class="field-label"><span>{{ t('草稿图') }} <span class="mono">draft</span></span><span class="hint mono">{{ draftRel || t('无') }}</span></div>
          <div class="draft-row">
            <div class="draft-thumb" :class="{ missing: draftMissing || (!draftRel && !draftNone) }">
              <img v-if="draftRel && !draftMissing" :src="draftSrc" :alt="screen.id" draggable="false" />
              <template v-else><Icon name="file-x" /><span>{{ draftRel ? t('文件丢失') : draftNone ? t('本页无草稿图') : isEx ? t('无草稿图') : t('还没有草稿图') }}</span></template>
            </div>
            <div class="draft-btns">
              <ActionBtn class="sm" icon="image" :busy="readingImage === screen.id" :run="() => fileInput?.click()">{{ draftRel ? t('换图…') : t('选图…') }}</ActionBtn>
              <ActionBtn class="sm" icon="copy" :run="pasteReplace">{{ draftRel ? t('粘贴替换') : t('粘贴图') }}</ActionBtn>
              <button v-if="!draftRel && !isEx && !draftNone" class="btn sm" data-test="draft-none-on" @click="setDraftNone(screen.id, true)"><Icon name="file-x" />{{ t('本页无草稿图') }}</button>
              <input ref="fileInput" type="file" accept="image/*" hidden @change="onFile" />
            </div>
          </div>
        </div>
        <div v-if="draftNone && !isEx" class="fld2" data-test="draft-none-note">
          <div class="field-label"><span>{{ t('没有草稿图的原因') }} <span class="mono">note</span> <b class="req">{{ t('必填') }}</b></span><button class="btn sm" data-test="draft-none-off" @click="setDraftNone(screen.id, false)">{{ t('取消') }}</button></div>
          <textarea class="input" rows="3" :value="noteVal" :class="{ bad: !noteVal.trim() }" :placeholder="t('例：纯逻辑页，沿用现有列表样式；没有设计稿')" @input="onNote(($event.target as HTMLTextAreaElement).value)" />
        </div>
        <div class="fld2" data-test="attachments">
          <div class="field-label"><span>{{ t('附图') }} <span class="mono">attachments</span></span><span class="hint">{{ t('需求说明截图，执行时和草稿图一起看') }}</span></div>
          <div v-if="attachments.length" class="att-list">
            <div v-for="(a, ai) in attachments" :key="a" class="att-item" :title="a">
              <button class="att-open" :aria-label="t('放大查看附图')" @click="viewerAt = ai"><img :src="attSrc(a)" :alt="t('附图')" draggable="false" /></button>
              <button class="att-del" :aria-label="t('去掉这张附图（不删文件）')" :title="t('从 spec 去掉（文件不删）')" @click="removeAttachment(screen.id, ai)"><Icon name="x" /></button>
            </div>
          </div>
          <ActionBtn class="sm" icon="copy" :run="pasteAttachment">{{ t('粘贴添加') }}</ActionBtn>
        </div>
        <div v-if="pageNotes.length" class="fld2" data-test="page-notes">
          <div class="field-label"><span>{{ t('说明') }} <span class="mono">notes</span></span><span class="hint">{{ t('挂到本页的需求说明（{n} 条）', { n: pageNotes.length }) }}</span></div>
          <button v-for="n in pageNotes" :key="n.index" class="note-item" :title="n.note.text" @click="openNotes(n.note.id)">
            <b>{{ n.note.id }}</b><span v-if="n.moduleScope && !n.explicit.includes(screen.id)" class="nt-sc">{{ t('整个模块') }}</span><span v-else-if="!n.explicit.includes(screen.id)" class="nt-sc">{{ t('自动关联') }}</span>
            <span class="nt-tx">{{ firstLines(n.note.text) || t('（还没有文字）') }}</span>
          </button>
        </div>
        <div v-if="!isEx && !isVar" class="fld2">
          <div class="field-label"><span>{{ t('代码目录') }} <span class="mono">dir</span></span><span v-if="dirIsDefault" class="tag-default">{{ t('默认 = module.dir') }}</span></div>
          <div class="default-box" :class="{ confirmed: !dirIsDefault }">
            <span>{{ effectiveDir }}</span>
            <span class="gap">
              <button v-if="!dirIsDefault" class="btn sm" @click="clearField(screen.id, ['dir'], t('代码目录'))">{{ t('恢复默认') }}</button>
              <button class="btn sm" :disabled="!module_?.repo" @click="picking = true">{{ t('在 trunk 目录树里选') }}</button>
            </span>
          </div>
        </div>
      </section>

      <section v-if="!isVar" data-sec="api" class="sec">
        <SheetApis :screen="screen" />
      </section>

      <section data-sec="out" class="sec">
        <div class="sec-head">
          <span class="sec-cap">{{ t('本页出线') }} <small>links</small></span>
          <span class="sp" />
          <button class="btn sm" @click="startDraftLink"><Icon name="plus" />{{ t('新增出线') }}</button>
        </div>
        <div class="out-tip">{{ t('拖到另一张页面卡可以连线；stay / pop / dismiss 这类没有目标页的动作在这里加。') }}</div>
        <div v-if="!outLinks.length && !draftLink" class="none-txt">{{ t('本页还没有出线') }}</div>
        <div v-for="o in outLinks" :key="o.i" class="out-row" :class="{ open: expanded === o.i }">
          <button class="out-sum" @click="expanded = expanded === o.i ? null : o.i">
            <Icon name="chevron-right" class="chev-r" :class="{ open: expanded === o.i }" />
            <span class="trig">{{ o.l.trigger || t('（没写触发）') }}</span>
            <span v-if="o.l.when" class="mono when">{{ o.l.when }}</span>
            <span class="mono act">{{ actionText(o.l) }}</span>
          </button>
          <button class="btn sm" :title="t('在画布上编辑')" :aria-label="t('在画布上编辑')" @click="editLink(o.i, o.l)"><Icon name="external-link" /></button>
          <button class="btn sm" :aria-label="t('删除这条出线')" @click="deleteLink(o.i)"><Icon name="trash-2" /></button>
          <div v-if="expanded === o.i" class="out-form">
            <LinkForm :key="`o${o.i}`" :id-prefix="`o${o.i}`" :model-value="o.l" :targets="targets" @update:model-value="(n) => updateLink(o.i, n)" />
          </div>
        </div>
        <div v-if="draftLink" class="out-row open">
          <div class="out-form">
            <LinkForm key="draft" id-prefix="od" :model-value="draftLink" :targets="targets" @update:model-value="(n) => (draftLink = n)" />
            <div class="lp-foot"><span class="sp" /><button class="btn sm" @click="draftLink = null">{{ t('取消') }}</button><button class="btn sm primary" :disabled="!String(draftLink.trigger).trim()" @click="addDraft">{{ t('添加出线') }}</button></div>
          </div>
        </div>
      </section>

      <section data-sec="more" class="sec">
        <SheetMore ref="more" :screen="screen" :variant="isVar" />
      </section>
    </div>
    <!-- 全屏层搬到 body：让 aside 保持单根节点（<Transition name="sheet"> 才能作用在它上面），又不被浮卡的层叠 / 裁切影响 -->
    <Teleport to="body">
      <Transition :css="false" v-bind="viewerGrow">
        <ImageViewer v-if="viewerAt !== null && attachments.length" :srcs="attachments.map(attSrc)" :start="viewerAt" :title="t('附图')" @close="viewerAt = null" />
      </Transition>
      <Transition :css="false" v-bind="modalGrow">
        <FilePicker v-if="pickingFile && screen" :repo="module_?.repo ?? ''" :initial="ex?.file ?? ''" :fallback-dir="defaultDir" @close="pickingFile = false" @pick="pickFile" />
      </Transition>
      <Transition :css="false" v-bind="modalGrow">
        <DirPicker v-if="picking && screen" :repo="module_?.repo ?? ''" :initial="effectiveDir" @close="picking = false" @pick="pickDir" />
      </Transition>
    </Teleport>
  </aside>
</template>
