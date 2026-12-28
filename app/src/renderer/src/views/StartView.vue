<script setup lang="ts">
import { clipboardPages } from '../lib/clipboardImage';
import { foldPath, tildePath } from '../../../shared/paths';
import { growHooks } from '../lib/growFrom';
const modalGrow = growHooks({ target: '.modal' });
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import type { RecentEntry } from '../../../shared/api';
import ActionBtn from '../components/ActionBtn.vue';
import DirPicker from '../components/DirPicker.vue';
import ConfirmModal from '../components/ConfirmModal.vue';
import Icon from '../components/Icon.vue';
import Toast from '../components/Toast.vue';
import UpdatePill from '../components/UpdatePill.vue';
import { flash, openDir, params, store } from '../store';
import { closePdfImport, openPdfImport, pdfImport } from '../lib/pdfImport';
import { pdfBatchGroup } from '../lib/recentBatch';
import { prefetchSheet, releasePrefetch } from '../lib/splitClient';
import { locale, t } from '../lib/i18n';
import { openSettings } from '../lib/updater';

type RepoState = { state: 'pending' | 'empty' | 'missing' | 'inside' | 'ok'; root?: string };

const home = ref('');
const repo = ref(localStorage.getItem('sa.trunk') ?? '');
const repoState = ref<RepoState>({ state: 'pending' });
const name = ref('');
const prefix = ref('');
const dirOverride = ref<string | null>(null);
const picking = ref(false);
const recent = ref<RecentEntry[]>([]);
const busy = ref(false);
const createError = ref('');

const tilde = (p: string) => tildePath(p, home.value);
const defaultDir = computed(() => `Modules/${name.value.trim() || t('模块名')}`);
const dir = computed(() => dirOverride.value ?? defaultDir.value);
const prefixOk = computed(() => /^[A-Za-z][A-Za-z0-9]*$/.test(prefix.value.trim()));
const prefixBad = computed(() => prefix.value.trim() !== '' && !prefixOk.value);
const repoOk = computed(() => repoState.value.state === 'ok');
const canCreate = computed(() => repoOk.value && name.value.trim() !== '' && prefixOk.value && !busy.value);

/** 输出路径条：选成 trunk 子目录时，把多出来的那段单独标出 */
const outPath = computed(() => {
  const r = repo.value.trim();
  const tail = `/ModuleDocs/Specs/${name.value.trim() || t('<模块名>')}/`;
  if (!r) return { head: t('<trunk 根目录>'), mark: '', tail };
  const st = repoState.value;
  const full = tilde(r).replace(/\/+$/, '');
  if (st.state === 'inside' && st.root && foldPath(full).startsWith(foldPath(st.root) + '/')) return { head: st.root, mark: full.slice(st.root.length), tail };
  return { head: full, mark: '', tail };
});

let checkSeq = 0;
async function checkRepo() {
  const seq = ++checkSeq;
  const r = await window.sa.checkRepo(repo.value);
  if (seq === checkSeq) repoState.value = r;
}
watch(repo, () => { void checkRepo(); });

// ---------- 最近打开 + 本次 PDF 导入分组 ----------
const batch = computed(() => pdfBatchGroup(recent.value));
const nextPending = computed(() => batch.value.group?.next ?? null);
function openNext() { if (nextPending.value) return openDir(nextPending.value.path); }
/** 下一个待拆图的包：空闲时先把它的第一张算好，点开就出拆图浮层 */
let idle = 0;
let gone = false;
function planPrefetch() {
  cancelIdleCallback(idle);
  // 导入弹窗开着时，预取的是它「打开第 1 个」要用的那张，别顶掉
  if (pdfImport.state) return;
  const path = nextPending.value?.path;
  if (!path) { releasePrefetch(); return; }
  idle = requestIdleCallback(async () => {
    const [first] = await window.sa.peekInbox(path);
    if (gone || pdfImport.state || nextPending.value?.path !== path) return;
    if (first) prefetchSheet(first.png); else releasePrefetch();
  }, { timeout: 1000 });
}
watch([() => nextPending.value?.path, () => !pdfImport.state], planPrefetch);
onBeforeUnmount(() => { gone = true; cancelIdleCallback(idle); });
const thumbs = reactive<Record<string, string>>({});
async function loadThumbs() {
  for (const e of batch.value.group?.items ?? []) {
    if (thumbs[e.path]) continue;
    const png = await window.sa.recentThumb(e.path);
    if (png) thumbs[e.path] = URL.createObjectURL(new Blob([png as BlobPart], { type: 'image/png' }));
  }
}
async function refreshRecent() {
  recent.value = await window.sa.recentList();
  await loadThumbs();
}
onBeforeUnmount(() => Object.values(thumbs).forEach((u) => URL.revokeObjectURL(u)));

// ---------- 行菜单：从列表移除 / 删除需求包 ----------
const menu = ref<{ r: RecentEntry; x: number; y: number } | null>(null);
function toggleMenu(r: RecentEntry, ev: MouseEvent) {
  if (menu.value?.r.path === r.path) { menu.value = null; return; }
  const b = (ev.currentTarget as HTMLElement).getBoundingClientRect();
  menu.value = { r, x: Math.max(8, Math.min(b.right - 168, window.innerWidth - 176)), y: Math.min(b.bottom + 4, window.innerHeight - 90) };
}
function closeMenu() { menu.value = null; }
/** 移除一行：离场项先固定成当前的位置和大小再脱离网格，其余卡片才能平滑补位 */
function pinLeaving(el: Element) {
  const e = el as HTMLElement;
  e.style.position = 'absolute';
  e.style.left = `${e.offsetLeft}px`;
  e.style.top = `${e.offsetTop}px`;
  e.style.width = `${e.offsetWidth}px`;
  e.style.height = `${e.offsetHeight}px`;
}
function onDocDown(e: MouseEvent) {
  if (menu.value && !(e.target as HTMLElement).closest('.row-menu, .more-btn')) closeMenu();
}
function onDocKey(e: KeyboardEvent) { if (e.key === 'Escape' && menu.value) closeMenu(); }
onMounted(() => { document.addEventListener('mousedown', onDocDown); document.addEventListener('keydown', onDocKey); });
onBeforeUnmount(() => { document.removeEventListener('mousedown', onDocDown); document.removeEventListener('keydown', onDocKey); });
async function removeFromList(r: RecentEntry) {
  // 做完再收菜单，转圈才看得见
  try {
    await window.sa.recentRemove(r.path);
    await refreshRecent();
    flash(t('已从列表移除 {name}', { name: r.name }));
  } finally { if (menu.value?.r.path === r.path) closeMenu(); }
}
function askTrash(r: RecentEntry) {
  closeMenu();
  store.ui.confirm = {
    title: t('删除需求包 {name}？', { name: r.name }),
    lines: [r.path, t('会移到废纸篓，可从废纸篓恢复。')],
    okText: t('移到废纸篓'),
    danger: true,
    run: async () => {
      const res = await window.sa.recentTrash(r.path);
      if (!res.ok) { store.openError = res.message; return; }
      store.openError = '';
      await refreshRecent();
      flash(t('已移到废纸篓：{name}', { name: r.name }));
    },
  };
}

onMounted(async () => {
  home.value = await window.sa.homeDir();
  await Promise.all([checkRepo(), refreshRecent()]);
  focusName();
  // 截图模式：用 PDF 路径打开导入弹窗（不等它关闭）
  if (params.get('shot') === '1') (window as unknown as { __saStart: unknown }).__saStart = { openPdf: async (p: string) => { void importPdf(await window.sa.renderPdf(p)); } };
});
function focusName() { document.getElementById('sa-name')?.focus(); }
defineExpose({ focusName, chooseOpen, pastePdf });

// ---------- 从多页 PDF 新建（每页一个需求包） ----------
const pdfMsg = ref('');
async function importPdf(r: { pages: Uint8Array[]; total: number } | null) {
  pdfMsg.value = '';
  if (!r || !r.pages.length) { pdfMsg.value = t('PDF 读不出来（加密的 PDF 先解除密码）'); return; }
  const res = await openPdfImport({ pages: r.pages, total: r.total, currentName: null, currentEmpty: false });
  repoSync();
  if (res?.action !== 'open-first') { await refreshRecent(); return; }
  // 弹窗还开着转圈：直接打开，打不开再刷新列表
  let opened = false;
  try {
    if (res.created[0]) opened = await openDir(res.created[0].dir);
  } finally {
    try { if (!opened) await refreshRecent(); } finally { closePdfImport(); }
  }
}
/** 弹窗里可能改了 trunk 根目录（写回了 localStorage） */
function repoSync() {
  const v = localStorage.getItem('sa.trunk') ?? '';
  if (v !== repo.value) repo.value = v;
}
async function choosePdf() {
  const p = await window.sa.chooseFile(t('选择 PDF（WPS / Excel 导出，每页一个 sheet）'), ['pdf']);
  if (!p) return;
  const r = await window.sa.renderPdf(p);
  // 不等弹窗关闭：按钮只在选文件和渲染期间转
  void importPdf(r);
}
async function pastePdf() {
  const r = await clipboardPages();
  if (r && 'error' in r) { pdfMsg.value = r.error; return; }
  // 开始页只接 PDF：普通图片要先打开一个需求包再贴
  if (!r || !r.pdf) { pdfMsg.value = t('开始页只能粘贴 PDF；图片请先打开需求包再贴进画布'); return; }
  await importPdf(r);
}

// ---------- 拖入：整个窗口都接，dragenter / dragleave 计数 ----------
const dragging = ref(false);
let dragDepth = 0;
const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files');
function onDragEnter(e: DragEvent) { if (!hasFiles(e)) return; dragDepth++; dragging.value = true; }
function onDragLeave(e: DragEvent) {
  if (!hasFiles(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) dragging.value = false;
}
async function onDrop(e: DragEvent) {
  dragDepth = 0;
  dragging.value = false;
  if (pdfImport.state) return;
  const f = [...(e.dataTransfer?.files ?? [])].find((x) => x.type === 'application/pdf' || /\.pdf$/i.test(x.name));
  if (!f) { pdfMsg.value = t('开始页只接 PDF；图片请先打开需求包再拖进画布'); return; }
  await importPdf(await window.sa.renderPdf(new Uint8Array(await f.arrayBuffer())));
}

// ---------- trunk 根目录 ----------
function saveRepo(v: string) { repo.value = v; localStorage.setItem('sa.trunk', v); }
async function chooseRepo() {
  const p = await window.sa.chooseDirectory(t('选择 trunk 根目录'), repo.value || undefined);
  if (p) saveRepo(tilde(p));
}
async function fixRepo() {
  if (!repoState.value.root) return;
  saveRepo(repoState.value.root);
  await checkRepo();
}
async function chooseOpen() {
  const p = await window.sa.chooseDirectory(t('选择含 spec.yaml 的需求包文件夹'));
  if (p) await openDir(p);
}
async function create() {
  createError.value = '';
  busy.value = true;
  try {
    localStorage.setItem('sa.trunk', repo.value);
    const r = await window.sa.createPackage({ repo: repo.value, name: name.value, prefix: prefix.value, dir: dir.value });
    if (!r.ok) { createError.value = r.message; return; }
    await openDir(r.dir);
  } finally { busy.value = false; }
}
function when(at: number): string {
  const d = new Date(at);
  const zh = locale.value === 'zh';
  const hm = d.toLocaleTimeString(zh ? 'zh-CN' : 'en-US', zh ? { hour: '2-digit', minute: '2-digit', hour12: false } : { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const today = new Date();
  const y = new Date(today.getTime() - 86400000);
  if (d.toDateString() === today.toDateString()) return t('今天 {time}', { time: hm });
  if (d.toDateString() === y.toDateString()) return t('昨天 {time}', { time: hm });
  if (!zh) return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
  return d.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }).replace(/\//g, '-');
}
</script>

<template>
  <div class="dotted" style="position: absolute; inset: 0" />
  <div class="sv" @dragenter.prevent="onDragEnter" @dragleave.prevent="onDragLeave" @dragover.prevent @drop.prevent="onDrop">
    <!-- 顶部通栏：trunk 根目录 + 快捷键 -->
    <header class="b-header" :class="{ warn: repoState.state === 'inside' }">
      <div class="b-h-left">
        <span class="brand">Sketch Canvas</span>
        <span class="vsep" />
        <span class="repo-lbl" :class="{ warn: repoState.state === 'inside' }">
          <Icon :name="repoState.state === 'inside' ? 'triangle-alert' : 'folder'" />{{ t('trunk 根目录') }}
        </span>
        <span class="repo-path" :class="{ warn: repoState.state === 'inside' }" :title="repo">{{ repo.trim() || t('未设置') }}</span>
        <ActionBtn class="sm" :run="chooseRepo">{{ repo.trim() ? t('更改目录') : t('选择目录') }}</ActionBtn>
      </div>
      <div class="b-h-right">
        <span><span class="kbd">{{ t('⌘N') }}</span> {{ t('新建') }}</span>
        <span><span class="kbd">{{ t('⌘O') }}</span> {{ t('打开文件夹') }}</span>
        <span><span class="kbd">{{ t('⌘V') }}</span> {{ t('粘贴 PDF') }}</span>
      </div>
      <UpdatePill />
      <button type="button" class="btn sm b-settings" :title="t('设置（⌘,）')" :aria-label="t('设置（⌘,）')" @click="openSettings"><Icon name="settings" /></button>
    </header>
    <div v-if="repoState.state === 'inside'" class="b-warn-strip">
      <div class="b-warn-inner">
        <span class="rw-ic"><Icon name="triangle-alert" /></span>
        <div class="rw-body">
          <b>{{ t('选到了 trunk 里面的子目录') }}</b>
          <span>{{ t('trunk 根目录应是有 ModuleDocs 的那一层：') }}</span>
          <span class="rw-fix">{{ repoState.root }}</span>
        </div>
        <div class="rw-actions">
          <ActionBtn class="sm warn-solid" :run="fixRepo">{{ t('一键改正为 trunk') }}</ActionBtn>
          <ActionBtn class="sm" :run="chooseRepo">{{ t('重新选择') }}</ActionBtn>
        </div>
      </div>
    </div>
    <div v-else-if="repoState.state === 'missing'" class="b-warn-strip">
      <div class="b-warn-inner">
        <span class="rw-ic"><Icon name="triangle-alert" /></span>
        <div class="rw-body"><b>{{ t('目录不存在') }}</b><span class="rw-fix">{{ repo }}</span></div>
        <div class="rw-actions"><ActionBtn class="sm" :run="chooseRepo">{{ t('重新选择') }}</ActionBtn></div>
      </div>
    </div>

    <div class="b-main">
      <!-- 上层卡：新建需求包（左空白新建 | 右从 PDF 新建） -->
      <section class="card b-new-card">
        <div class="card-head">
          <h2><span class="t"><Icon name="folder-plus" />{{ t('新建需求包') }}</span><span class="head-r"><span class="badge">{{ t('写入 trunk/ModuleDocs/Specs') }}</span><span class="badge">{{ t('svn 已忽略，不改 trunk 业务代码') }}</span></span></h2>
        </div>
        <div class="b-new-grid">
          <div class="b-blank-col">
            <div class="row2">
              <div>
                <div class="field-label"><span>{{ t('模块名') }} <span class="key">module.name</span></span><span class="hint">{{ t('必填') }}</span></div>
                <input id="sa-name" v-model="name" class="input" :placeholder="t('例如 便签')" @keydown.enter="canCreate && create()" />
              </div>
              <div>
                <div class="field-label"><span>{{ t('类名前缀') }} <span class="key">module.prefix</span></span><span class="hint">{{ t('必填 · 字母开头仅字母数字') }}</span></div>
                <input v-model="prefix" class="input mono" :class="{ bad: prefixBad }" :placeholder="t('例如 Memo')" @keydown.enter="canCreate && create()" />
              </div>
            </div>
            <div class="b-blank-row2">
              <div class="dir-col">
                <div class="field-label"><span>{{ t('新页面代码目录') }} <span class="key">module.dir</span></span><span v-if="dirOverride === null" class="tag-default">{{ t('程序默认') }}</span></div>
                <div class="default-box" :class="{ confirmed: dirOverride !== null }">
                  <span>{{ dir }}</span>
                  <button class="btn sm" :disabled="!repoOk" :title="repoOk ? '' : t('先设好 trunk 根目录')" @click="picking = true">{{ t('在 trunk 目录树里选') }}</button>
                </div>
              </div>
              <ActionBtn class="primary lg" style="flex: none" icon="plus" :busy="busy" :disabled="!canCreate" :run="create">{{ t('创建并进入画布') }}</ActionBtn>
            </div>
            <div class="b-blank-meta">
              <div class="out-strip" :class="{ warn: !!outPath.mark }" :title="outPath.head + outPath.mark + outPath.tail">
                <span class="os-path">
                  <span class="os-lbl">{{ t('输出') }}</span>
                  <span class="os-val">{{ outPath.head }}<mark v-if="outPath.mark">{{ outPath.mark }}</mark>{{ outPath.tail }}</span>
                </span>
                <span class="os-note">{{ t('含 spec.yaml · drafts/') }}</span>
              </div>
              <span v-if="prefixBad" class="cls-rule bad">{{ t('类名前缀只能含字母和数字，且以字母开头') }}</span>
              <span v-else-if="prefixOk" class="cls-rule">{{ t('类名预览：') }}<span class="mono accent">GF{{ prefix.trim() }}{{ t('<页面id>') }}</span></span>
              <span v-else class="cls-rule">{{ t('类名 =') }} <span class="mono">{{ t('GF + 前缀 + 页面id') }}</span></span>
            </div>
            <div v-if="createError" class="err-text" style="margin-top: 0">{{ createError }}</div>
          </div>

          <div class="b-pdf-col">
            <div class="b-pdf-panel">
              <div>
                <div class="pdf-box-title"><Icon name="file-text" />{{ t('从 PDF 新建') }}</div>
                <div class="pdf-box-desc">{{ t('WPS / Excel 导出的多页 PDF，每页一个 sheet；可选其中几页，各自新建需求包。') }}</div>
                <div v-if="pdfMsg" class="err-text" style="margin-top: 6px">{{ pdfMsg }}</div>
              </div>
              <div class="pdf-act-row">
                <span class="pdf-hint">{{ t('支持拖入窗口 / ⌘V') }}</span>
                <ActionBtn icon="file-text" :run="choosePdf">{{ t('选择 PDF…') }}</ActionBtn>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- 下层卡：打开需求包 -->
      <section class="card b-open-card">
        <div class="card-head">
          <h2>
            <span class="t"><Icon name="folder-open" />{{ t('打开需求包') }}<span class="sub-count">{{ t('最近打开 · {n} 个', { n: recent.length }) }}</span></span>
            <span class="head-r">
              <span class="open-tip">{{ t('支持任意含 spec.yaml 的文件夹') }}</span>
              <ActionBtn icon="folder-open" :run="chooseOpen">{{ t('打开文件夹…') }} <span class="kbd">{{ t('⌘O') }}</span></ActionBtn>
            </span>
          </h2>
        </div>
        <div v-if="store.openError" class="err-text" style="margin: 0 0 10px">{{ store.openError }}</div>
        <div class="b-open-body">
          <!-- 本次 PDF 导入 -->
          <div v-if="batch.group" class="batch-box">
            <div class="batch-hd">
              <div class="batch-hd-l">
                <Icon name="file-text" />
                <b>{{ t('本次 PDF 导入') }}</b>
                <span class="badge ok">{{ t('已拆图 {done} / {total}', { done: batch.group.done, total: batch.group.total }) }}</span>
                <span class="batch-mini-bar"><i :style="{ width: `${(batch.group.done / batch.group.total) * 100}%` }" /></span>
              </div>
              <ActionBtn v-if="nextPending" class="sm primary" :run="openNext">{{ t('继续拆：{name}', { name: nextPending.name }) }}<Icon name="arrow-right" /></ActionBtn>
            </div>
            <div class="batch-list">
              <div v-for="r in batch.group.items" :key="r.path" class="batch-row" :class="{ done: !r.pendingSplit, next: r.path === nextPending?.path }">
                <div class="batch-mini-thumb"><img v-if="thumbs[r.path]" :src="thumbs[r.path]" alt="" /></div>
                <div class="batch-info">
                  <div class="br1">
                    <b :title="r.name">{{ r.name }}</b>
                    <span v-if="r.pendingSplit" class="badge pending-split">{{ t('待拆图') }}</span>
                    <span v-else class="badge ok"><Icon name="check" />{{ t('已拆图 · {n} 页', { n: r.pages }) }}</span>
                    <span v-if="r.prefix" class="badge">GF{{ r.prefix }}</span>
                  </div>
                  <div class="br2" :title="r.path">{{ r.codeDir || tilde(r.path) }}</div>
                </div>
                <ActionBtn class="sm" :class="{ primary: r.path === nextPending?.path }" :disabled="r.exists === false" :run="() => openDir(r.path)">{{ r.pendingSplit ? t('打开并拆图') : t('打开画布') }}</ActionBtn>
                <button class="btn sm more-btn" :title="t('更多')" :aria-label="t('更多')" @click="toggleMenu(r, $event)"><Icon name="more-horizontal" /></button>
              </div>
            </div>
          </div>
          <div v-if="!recent.length" class="empty-recent">{{ t('还没有打开过需求包') }}</div>
          <TransitionGroup tag="div" name="recent-list" class="b-recent-grid" @before-leave="pinLeaving">
            <div v-for="r in batch.rest" :key="r.path" class="row-item">
              <ActionBtn v-slot="{ busy: opening }" bare class="row-btn" :class="{ gone: r.exists === false }" :disabled="r.exists === false" :title="r.path" :run="() => openDir(r.path)">
                <div class="r1">
                  <span v-if="opening" class="ic spin" aria-hidden="true" />
                  <b>{{ r.name }}</b>
                  <span class="badge">{{ t('{n} 页', { n: r.pages }) }}</span>
                  <span v-if="r.designErrors === 0" class="badge ok">{{ t('设计门通过') }}{{ r.designWarns ? t(' · {n} 警', { n: r.designWarns }) : '' }}</span>
                  <span v-else class="badge err">{{ t('设计门 {n} 错', { n: r.designErrors }) }}</span>
                  <span class="when">{{ when(r.openedAt) }}</span>
                </div>
                <div class="r2">{{ tilde(r.path) }}</div>
              </ActionBtn>
              <button class="btn sm more-btn" :title="t('更多')" :aria-label="t('更多')" @click="toggleMenu(r, $event)"><Icon name="more-horizontal" /></button>
            </div>
          </TransitionGroup>
        </div>
      </section>
    </div>

    <!-- 拖入 PDF：全窗反馈 -->
    <div v-if="dragging" class="drop-overlay">
      <div class="drop-frame">
        <div class="drop-card">
          <div class="drop-icon-circle"><Icon name="file-text" /></div>
          <h3>{{ t('松开以从 PDF 新建需求包') }}</h3>
          <p>{{ t('将打开「导入多页 PDF」窗口，逐页选择要新建的模块并填写模块名与类名前缀。') }}</p>
          <div class="drop-target-pill"><span>{{ t('写入工作区') }}</span><span class="mono">{{ (repo.trim() || t('<trunk 根目录>')) + '/ModuleDocs/Specs/' }}</span></div>
          <div class="drop-sub-note">{{ t('仅接受 PDF；普通截图请先打开需求包后再拖入画布') }}</div>
        </div>
      </div>
    </div>
  </div>
  <Transition name="menu-pop">
    <div v-if="menu" class="menu row-menu" :style="{ left: menu.x + 'px', top: menu.y + 'px' }" role="menu">
      <ActionBtn bare role="menuitem" icon="x" :run="() => removeFromList(menu!.r)">{{ t('从列表移除') }}</ActionBtn>
      <button role="menuitem" class="danger" :disabled="menu.r.exists === false" :title="menu.r.exists === false ? t('文件夹已不存在') : ''" @click="askTrash(menu.r)"><Icon name="trash-2" />{{ t('删除需求包…') }}</button>
    </div>
  </Transition>
  <ConfirmModal />
  <Toast />
  <Transition :css="false" v-bind="modalGrow">
    <DirPicker v-if="picking" :repo="repo" :initial="dir" @close="picking = false" @pick="(r) => { dirOverride = r; picking = false; }" />
  </Transition>
</template>

<style scoped>
.sv { position: absolute; inset: 0; display: flex; flex-direction: column; }
.kbd { display: inline-block; padding: 0 4px; font-family: var(--mono); font-size: 10.5px; color: var(--text-secondary); background: var(--bg-subtle); border: 1px solid var(--border-base); border-radius: 4px; }
.key { font-family: var(--mono); font-size: 10.5px; color: var(--text-tertiary); }

/* 顶部通栏 */
.b-header { flex: none; height: 48px; display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 0 20px 0 88px; background: rgba(255, 255, 255, 0.94); border-bottom: 1px solid var(--border-base); -webkit-app-region: drag; }
.b-header.warn { background: #FFFDF7; border-bottom-color: var(--warn-border); }
.b-h-left { display: flex; align-items: center; gap: 12px; min-width: 0; margin-right: auto; }
.b-settings { flex: none; width: 28px; justify-content: center; padding: 0; font-size: 14px; }
.b-h-right { display: flex; align-items: center; gap: 10px; flex: none; font-size: 11px; color: var(--text-tertiary); }
.brand { flex: none; font-size: 13px; font-weight: 600; }
.vsep { flex: none; width: 1px; height: 16px; background: var(--border-base); }
.repo-lbl { flex: none; display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; color: var(--text-secondary); }
.repo-lbl.warn { color: var(--warn); }
.repo-path { min-width: 0; padding: 3px 8px; font-family: var(--mono); font-size: 11.5px; background: var(--bg-subtle); border: 1px solid var(--border-base); border-radius: 6px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; -webkit-app-region: no-drag; user-select: text; }
.repo-path.warn { color: var(--warn); background: var(--warn-bg); border-color: var(--warn-border); text-decoration: underline wavy var(--warn); text-underline-offset: 3px; }

/* 纠错条 */
.b-warn-strip { flex: none; display: flex; justify-content: center; padding: 7px 24px; background: var(--warn-bg); border-bottom: 1px solid var(--warn-border); }
.b-warn-inner { width: 1120px; max-width: 100%; display: flex; align-items: center; gap: 10px; font-size: 11.5px; }
.b-warn-inner .rw-ic { flex: none; font-size: 15px; color: var(--warn); }
.b-warn-inner .rw-body { flex: 1; min-width: 0; display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px; }
.b-warn-inner .rw-body b { color: var(--warn); }
.b-warn-inner .rw-fix { padding: 1px 6px; font-family: var(--mono); font-size: 11px; background: rgba(255, 255, 255, 0.85); border: 1px solid var(--warn-border); border-radius: 4px; user-select: text; }
.b-warn-inner .rw-actions { display: inline-flex; gap: 6px; flex: none; }
.btn.warn-solid { background: var(--warn); border-color: var(--warn); color: #fff; }
.btn.warn-solid:hover:not(:disabled) { background: #7f4803; }

/* 主体 */
.b-main { flex: 1; min-height: 0; width: min(1120px, calc(100% - 48px)); margin: 0 auto; padding: 18px 0 22px; display: flex; flex-direction: column; gap: 16px; overflow-y: auto; }
.b-main > .card { -webkit-app-region: no-drag; }
.card-head h2 { margin: 0; padding-bottom: 10px; margin-bottom: 13px; }
.card-head .head-r { display: inline-flex; align-items: center; gap: 8px; font-weight: 400; }
.sub-count { margin-left: 4px; font-size: 11.5px; font-weight: 400; color: var(--text-tertiary); }
.open-tip { font-size: 11px; color: var(--text-tertiary); }

.b-new-card { flex: none; padding: 16px 22px 18px; }
.b-new-grid { display: grid; grid-template-columns: minmax(0, 1fr) 330px; gap: 22px; align-items: stretch; }
.b-blank-col { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.b-blank-row2 { display: flex; align-items: flex-end; gap: 10px; }
.b-blank-row2 .dir-col { flex: 1; min-width: 0; }
.b-blank-meta { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-top: 2px; }
.out-strip { flex: 1; min-width: 0; display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 5px 10px; font-size: 11px; color: var(--text-derived); background: var(--bg-derived); border: 1px solid var(--border-derived); border-radius: 7px; }
.out-strip.warn { color: var(--warn); background: var(--warn-bg); border-color: var(--warn-border); }
.out-strip .os-path { display: flex; align-items: center; gap: 6px; min-width: 0; overflow: hidden; }
.out-strip .os-lbl { flex: none; font-weight: 500; color: var(--text-secondary); }
.out-strip.warn .os-lbl { color: var(--warn); }
.out-strip .os-val { font-family: var(--mono); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; user-select: text; }
.out-strip .os-val mark { padding: 0 3px; font-weight: 600; color: #7a4400; background: rgba(217, 155, 38, 0.28); border-radius: 3px; }
.out-strip .os-note { flex: none; color: var(--text-tertiary); white-space: nowrap; }
.cls-rule { flex: none; font-size: 11px; color: var(--text-tertiary); white-space: nowrap; }
.cls-rule .mono { color: var(--text-secondary); }
.cls-rule .mono.accent { color: var(--accent); font-weight: 600; }
.cls-rule.bad { color: var(--err); }

.b-pdf-col { display: flex; flex-direction: column; padding-left: 22px; border-left: 1px solid var(--border-subtle); }
.b-pdf-panel { flex: 1; display: flex; flex-direction: column; justify-content: space-between; gap: 10px; padding: 13px 15px; background: var(--bg-subtle); border: 1px solid var(--border-base); border-radius: 10px; }
.pdf-box-title { display: flex; align-items: center; gap: 6px; font-size: 12.5px; font-weight: 600; }
.pdf-box-title .ic { color: var(--accent); }
.pdf-box-desc { margin-top: 3px; font-size: 11.5px; color: var(--text-secondary); }
.pdf-act-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.pdf-hint { font-size: 11px; color: var(--text-tertiary); }

.b-open-card { flex: 1; min-height: 240px; display: flex; flex-direction: column; padding: 16px 22px 18px; }
.b-open-body { flex: 1; min-height: 0; overflow-y: auto; }
.b-recent-grid { position: relative; display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.b-recent-grid .row-btn { margin-bottom: 0; min-width: 0; padding-right: 44px; }
.row-item { position: relative; min-width: 0; }
.more-btn { flex: none; width: 26px; padding: 0; justify-content: center; }
.row-item .more-btn { position: absolute; top: 7px; right: 8px; border-color: transparent; background: transparent; }
.row-item .more-btn { transition: opacity var(--motion-instant) var(--ease-std), background-color var(--motion-instant) var(--ease-std), border-color var(--motion-instant) var(--ease-std); }
.row-item .more-btn:hover { background: var(--bg-subtle); border-color: var(--border-base); }
.row-menu { position: fixed; right: auto; z-index: 70; min-width: 168px; width: max-content; }
.row-menu button:disabled { opacity: 0.4; cursor: default; }
.row-menu button:disabled:hover { background: transparent; }
.row-menu button.danger { color: var(--err); }
.batch-row .more-btn { margin-left: -4px; }
.b-open-body .empty-recent { grid-column: 1 / -1; }

/* 本次 PDF 导入 */
.batch-box { margin-bottom: 12px; padding: 9px 10px 10px; background: #f6faff; border: 1px solid var(--accent-border); border-radius: 11px; }
.batch-hd { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.batch-hd-l { display: flex; align-items: center; gap: 6px; min-width: 0; }
.batch-hd-l .ic { color: var(--accent); font-size: 14px; }
.batch-hd-l b { font-size: 12px; white-space: nowrap; }
.batch-mini-bar { width: 48px; height: 5px; flex: none; overflow: hidden; background: rgba(0, 102, 204, 0.16); border-radius: 999px; }
.batch-mini-bar i { display: block; height: 100%; background: var(--ok); border-radius: 999px; }
.batch-list { display: grid; grid-template-columns: 1fr 1fr; gap: 5px 10px; }
.batch-row { display: flex; align-items: center; gap: 9px; min-width: 0; padding: 6px 8px; background: var(--bg-surface); border: 1px solid var(--border-base); border-radius: 8px; }
.batch-row.next { border-color: var(--accent); box-shadow: 0 2px 8px rgba(0, 102, 204, 0.1); }
.batch-row.done { background: rgba(255, 255, 255, 0.72); border-color: var(--border-subtle); }
.batch-mini-thumb { width: 48px; height: 31px; flex: none; overflow: hidden; background: #fff; border: 1px solid var(--border-base); border-radius: 4px; }
.batch-mini-thumb img { width: 100%; height: 100%; object-fit: cover; object-position: left top; display: block; }
.batch-row.done .batch-mini-thumb { opacity: 0.7; }
.batch-info { flex: 1; min-width: 0; }
.batch-info .br1 { display: flex; align-items: center; gap: 6px; min-width: 0; }
.batch-info .br1 b { min-width: 0; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.batch-info .br1 .badge { flex: none; }
.batch-row.done .batch-info .br1 b { color: var(--text-secondary); }
.batch-info .br2 { margin-top: 1px; font-family: var(--mono); font-size: 10.5px; color: var(--text-tertiary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.badge.pending-split { color: var(--warn); background: var(--bg-default); border: 1px dashed var(--border-default); }
.badge .ic { margin-right: 3px; }

/* 拖入反馈 */
.drop-overlay { position: absolute; inset: 0; z-index: 50; display: flex; align-items: center; justify-content: center; padding: 16px; background: rgba(247, 247, 245, 0.82); backdrop-filter: blur(1.5px); pointer-events: none; }
.drop-frame { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; background: rgba(235, 244, 255, 0.38); border: 2px dashed var(--accent); border-radius: 12px; }
.drop-card { width: 440px; display: flex; flex-direction: column; align-items: center; padding: 28px 30px 24px; text-align: center; background: var(--bg-surface); border: 1px solid var(--accent-border); border-radius: 16px; box-shadow: 0 18px 46px rgba(0, 102, 204, 0.14), 0 4px 12px rgba(15, 23, 42, 0.06); }
.drop-icon-circle { width: 52px; height: 52px; display: flex; align-items: center; justify-content: center; margin-bottom: 14px; font-size: 24px; color: var(--accent); background: var(--accent-bg); border: 1px solid var(--accent-border); border-radius: 14px; }
.drop-card h3 { margin: 0 0 6px; font-size: 16px; font-weight: 600; }
.drop-card p { margin: 0 0 14px; font-size: 12px; line-height: 1.5; color: var(--text-secondary); }
.drop-target-pill { display: inline-flex; align-items: center; gap: 6px; max-width: 100%; margin-bottom: 10px; padding: 5px 10px; font-size: 11px; color: var(--text-derived); background: var(--bg-derived); border: 1px solid var(--border-derived); border-radius: 7px; }
.drop-target-pill .mono { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.drop-sub-note { font-size: 11px; color: var(--text-tertiary); }

/* 窗口变窄：上层卡改纵向 */
@media (max-width: 1039px) {
  .b-new-grid { grid-template-columns: minmax(0, 1fr); gap: 14px; }
  .b-pdf-col { padding-left: 0; padding-top: 14px; border-left: 0; border-top: 1px solid var(--border-subtle); }
  .b-blank-row2 { flex-wrap: wrap; }
  .b-blank-meta { flex-wrap: wrap; }
  .b-h-right { display: none; }
  .b-recent-grid, .batch-list { grid-template-columns: 1fr; }
}
</style>
