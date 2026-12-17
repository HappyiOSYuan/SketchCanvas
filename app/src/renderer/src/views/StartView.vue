<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import type { RecentEntry } from '../../../shared/api';
import DirPicker from '../components/DirPicker.vue';
import Icon from '../components/Icon.vue';
import { openDir, store } from '../store';
import { openPdfImport } from '../lib/pdfImport';

const home = ref('');
const repo = ref(localStorage.getItem('sa.trunk') ?? '');
const name = ref('');
const prefix = ref('');
const dirOverride = ref<string | null>(null);
const picking = ref(false);
const recent = ref<RecentEntry[]>([]);
const busy = ref(false);
const createError = ref('');

const tilde = (p: string) => (home.value && (p === home.value || p.startsWith(home.value + '/')) ? '~' + p.slice(home.value.length) : p);
const defaultDir = computed(() => `Modules/${name.value.trim() || '模块名'}`);
const dir = computed(() => dirOverride.value ?? defaultDir.value);
const specDirLabel = computed(() => `${repo.value || '<trunk 根目录>'}/ModuleDocs/Specs/${name.value.trim() || '<模块名>'}/`);
const prefixOk = computed(() => /^[A-Za-z][A-Za-z0-9]*$/.test(prefix.value.trim()));
const canCreate = computed(() => repo.value.trim() !== '' && name.value.trim() !== '' && prefixOk.value && !busy.value);
const createHint = computed(() => {
  if (!repo.value.trim()) return '先填 trunk 根目录';
  if (!name.value.trim()) return '先填模块名';
  if (!prefix.value.trim()) return '类名前缀必填：类名 = GF + 前缀 + 页面 id，缺了建不了文件';
  if (!prefixOk.value) return '类名前缀只能含字母和数字，且以字母开头';
  return '';
});

onMounted(async () => {
  home.value = await window.sa.homeDir();
  recent.value = await window.sa.recentList();
  focusName();
});
function focusName() { document.getElementById('sa-name')?.focus(); }
defineExpose({ focusName, chooseOpen, pastePdf });

// ---------- 从多页 PDF 新建（每页一个需求包） ----------
const pdfMsg = ref('');
async function importPdf(r: { pages: Uint8Array[]; total: number } | null) {
  pdfMsg.value = '';
  if (!r || !r.pages.length) { pdfMsg.value = 'PDF 读不出来（加密的 PDF 先解除密码）'; return; }
  const res = await openPdfImport({ pages: r.pages, total: r.total, currentName: null, currentEmpty: false });
  if (!res || !res.created.length) return;
  recent.value = await window.sa.recentList();
  // 只建了一个：直接打开切框；多个：在「最近打开」里逐个打开，打开时切框
  if (res.created.length === 1) await openDir(res.created[0].dir);
  else pdfMsg.value = `新建了 ${res.created.length} 个需求包：${res.created.map((c) => c.name).join('、')}。在下面「最近打开」里逐个打开，打开时切框`;
}
async function choosePdf() {
  const p = await window.sa.chooseFile('选择 PDF（WPS / Excel 导出，每页一个 sheet）', ['pdf']);
  if (p) await importPdf(await window.sa.renderPdf(p));
}
async function pastePdf() {
  const r = await window.sa.readClipboardPages();
  // 开始页只接 PDF：普通图片要先打开一个需求包再贴
  if (!r || !r.pdf) { pdfMsg.value = '开始页只能粘贴 PDF；图片请先新建或打开需求包再贴'; return; }
  await importPdf(r);
}
async function onDrop(e: DragEvent) {
  const f = [...(e.dataTransfer?.files ?? [])].find((x) => x.type === 'application/pdf' || /\.pdf$/i.test(x.name));
  if (!f) { pdfMsg.value = '开始页只接 PDF；图片请先新建或打开需求包再拖'; return; }
  await importPdf(await window.sa.renderPdf(new Uint8Array(await f.arrayBuffer())));
}

function saveRepo() { localStorage.setItem('sa.trunk', repo.value); }
async function chooseRepo() {
  const p = await window.sa.chooseDirectory('选择 trunk 根目录', repo.value || undefined);
  if (p) { repo.value = tilde(p); localStorage.setItem('sa.trunk', repo.value); }
}
async function chooseOpen() {
  const p = await window.sa.chooseDirectory('选择含 spec.yaml 的需求包文件夹');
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
function when(t: number): string {
  const d = new Date(t);
  const hm = d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  const today = new Date();
  const y = new Date(today.getTime() - 86400000);
  if (d.toDateString() === today.toDateString()) return `今天 ${hm}`;
  if (d.toDateString() === y.toDateString()) return `昨天 ${hm}`;
  return d.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }).replace(/\//g, '-');
}
</script>

<template>
  <div class="dotted" style="position: absolute; inset: 0" />
  <div class="start" @dragover.prevent @drop.prevent="onDrop"><div class="start-inner">
    <section class="card new-card">
      <h2><span class="t"><Icon name="folder-plus" />新建需求包</span><span class="badge">写入 trunk/ModuleDocs/Specs</span></h2>
      <div class="fld">
        <div class="field-label"><span>trunk 根目录 (module.repo)</span><span class="hint">必填</span></div>
        <div class="with-btn">
          <input v-model="repo" class="input mono" placeholder="~/path/to/your/ios-repo" @change="saveRepo" />
          <button class="btn" @click="chooseRepo"><Icon name="folder-open" />选择目录</button>
        </div>
      </div>
      <div class="row2 fld">
        <div>
          <div class="field-label"><span>模块名 (module.name)</span><span class="hint">必填</span></div>
          <input id="sa-name" v-model="name" class="input" placeholder="例如 便签" @keydown.enter="canCreate && create()" />
        </div>
        <div>
          <div class="field-label"><span>类名前缀 (module.prefix)</span><span class="hint">必填</span></div>
          <input v-model="prefix" class="input mono" :class="{ bad: prefix.trim() !== '' && !prefixOk }" placeholder="Memo" @keydown.enter="canCreate && create()" />
        </div>
      </div>
      <div class="fld">
        <div class="field-label"><span>新页面代码目录 (module.dir)</span><span v-if="dirOverride === null" class="tag-default">程序默认</span></div>
        <div class="default-box" :class="{ confirmed: dirOverride !== null }">
          <span>{{ dir }}</span>
          <button class="btn sm" :disabled="!repo" :title="repo ? '' : '先选 trunk 根目录'" @click="picking = true">在 trunk 目录树里选</button>
        </div>
      </div>
      <div class="preview">
        <div class="ph"><span>即将创建的需求包结构</span><span>svn 已忽略，不改 trunk 业务代码</span></div>
        <pre>{{ specDirLabel }}
  spec.yaml
  drafts/</pre>
      </div>
      <div v-if="createError" class="err-text">{{ createError }}</div>
      <div class="foot">
        <span :class="{ 'foot-hint': createHint }">{{ createHint || `类名预览：GF${prefix.trim()}页面id` }}</span>
        <button class="btn primary lg" :disabled="!canCreate" @click="create"><Icon name="plus" />创建并进入画布</button>
      </div>
    </section>

    <section class="card open-card">
      <h2><span class="t"><Icon name="folder-open" />打开已有需求包</span><span class="badge mono">⌘O</span></h2>
      <div class="drop-box">
        <div><b>打开任意含 spec.yaml 的文件夹</b><span>不限于 trunk/ModuleDocs/Specs/</span></div>
        <button class="btn" @click="chooseOpen"><Icon name="folder-open" />选择文件夹</button>
      </div>
      <div class="drop-box">
        <div><b>从 PDF 新建</b><span>WPS / Excel 导出的多页 PDF，每页一个 sheet；选哪几页、各建一个需求包。也可以直接拖进来</span></div>
        <button class="btn" @click="choosePdf"><Icon name="file-text" />选择 PDF</button>
      </div>
      <div v-if="pdfMsg" class="err-text" style="margin: -8px 0 14px">{{ pdfMsg }}</div>
      <div v-if="store.openError" class="err-text" style="margin: -8px 0 14px">{{ store.openError }}</div>
      <div class="recent-h"><span class="l"><Icon name="clock" />最近打开</span><span class="r">{{ recent.length }} 个需求包</span></div>
      <div v-if="!recent.length" class="empty-recent">还没有打开过需求包</div>
      <button v-for="r in recent" :key="r.path" class="row-btn" :class="{ gone: r.exists === false }" :disabled="r.exists === false" :title="r.path" @click="openDir(r.path)">
        <div class="r1">
          <b>{{ r.name }}</b>
          <span class="badge">{{ r.pages }} 页</span>
          <span v-if="r.designErrors === 0" class="badge ok">设计门通过{{ r.designWarns ? ` · ${r.designWarns} 警` : '' }}</span>
          <span v-else class="badge err">设计门 {{ r.designErrors }} 错</span>
          <span class="when">{{ when(r.openedAt) }}</span>
        </div>
        <div class="r2">{{ tilde(r.path) }}</div>
      </button>
      <div class="grow" />
      <div class="foot" style="justify-content: flex-end"><span>⌘N 新建 · ⌘O 打开</span></div>
    </section>
  </div></div>
  <Transition name="modal">
    <DirPicker v-if="picking" :repo="repo" :initial="dir" @close="picking = false" @pick="(r) => { dirOverride = r; picking = false; }" />
  </Transition>
</template>
