<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { defaultRows, pdfImport, rowDir, rowErrors } from '../lib/pdfImport';
import DirPicker from './DirPicker.vue';
import type { PdfRow } from '../lib/pdfImport';
import Icon from './Icon.vue';

const st = pdfImport.state!;
const urls = st.pages.map((p) => URL.createObjectURL(new Blob([p as BlobPart], { type: 'image/png' })));
onBeforeUnmount(() => urls.forEach((u) => URL.revokeObjectURL(u)));

const rows = ref<PdfRow[]>(defaultRows(st.pages.length, st.currentName, st.currentEmpty));
const repo = ref(localStorage.getItem('sa.trunk') ?? '');
const errs = computed(() => rowErrors(rows.value));
const newCount = computed(() => rows.value.filter((r) => r.target === 'new').length);
const curCount = computed(() => rows.value.filter((r) => r.target === 'current').length);
const busy = ref(false);
const failures = ref<string[]>([]);
const canGo = computed(() => !busy.value && (newCount.value + curCount.value) > 0 && errs.value.every((e) => !e) && (newCount.value === 0 || repo.value.trim() !== ''));
const preview = ref<number | null>(null);
/** 正在给第几页选代码目录 */
const picking = ref<number | null>(null);
function pickDir(rel: string) {
  if (picking.value !== null) rows.value[picking.value].dir = rel;
  picking.value = null;
}
/** 前几次点确定时已经建成的包（有失败时留在弹窗里重试，这些不重复建） */
const createdSoFar: { name: string; dir: string }[] = [];

async function chooseRepo() {
  const p = await window.sa.chooseDirectory('选择 trunk 根目录', repo.value || undefined);
  if (p) repo.value = p;
}

async function go() {
  busy.value = true;
  failures.value = [];
  const created: { name: string; dir: string }[] = [];
  try {
    if (newCount.value) localStorage.setItem('sa.trunk', repo.value);
    for (const [i, r] of rows.value.entries()) {
      if (r.target !== 'new') continue;
      const name = r.name.trim();
      const res = await window.sa.createPackageWithPages({ repo: repo.value, name, prefix: r.prefix.trim(), dir: rowDir(r) }, [st.pages[i]]);
      if (res.ok) created.push({ name, dir: res.dir });
      else failures.value.push(`第 ${i + 1} 页「${name}」：${res.message}`);
    }
  } finally { busy.value = false; }
  // 有失败：留在弹窗里显示原因；已建成功的那几页改成跳过，免得重试时重复建
  if (failures.value.length) {
    rows.value = rows.value.map((r) => (r.target === 'new' && created.some((c) => c.name === r.name.trim()) ? { ...r, target: 'skip' } : r));
    createdSoFar.push(...created);
    return;
  }
  st.resolve({ current: rows.value.flatMap((r, i) => (r.target === 'current' ? [i] : [])), created: [...createdSoFar, ...created] });
}
function cancel() {
  st.resolve(createdSoFar.length ? { current: [], created: createdSoFar } : null);
}
function setCurrent(i: number) {
  // 当前需求包只能接收一页（一页 = 一张拼图）；选了别的页就把原来那页改成新建
  rows.value = rows.value.map((r, j) => (j === i ? { ...r, target: 'current' } : r.target === 'current' ? { ...r, target: 'new' } : r));
}
function onTarget(i: number, v: string) {
  if (v === 'current') setCurrent(i);
  else rows.value[i] = { ...rows.value[i], target: v as PdfRow['target'] };
}
</script>

<template>
  <div class="modal-mask" @click.self="cancel" @keydown.esc.stop="cancel">
    <div class="modal pdf-import" role="dialog" aria-label="导入多页 PDF">
      <header>
        导入多页 PDF（{{ st.pages.length }} 页{{ st.total > st.pages.length ? `，共 ${st.total} 页只取前 ${st.pages.length} 页` : '' }}）
        <small>每页是一张拼图。选哪几页要转，每个新包的模块名、类名前缀、代码目录各填各的；{{ st.currentName ? `导入当前的「${st.currentName}」，或` : '' }}各自新建一个需求包；新建的包打开时再切框。</small>
      </header>
      <div class="pi-list">
        <div v-for="(r, i) in rows" :key="i" class="pi-row" :class="{ off: r.target === 'skip' }">
          <button class="pi-thumb" :title="`第 ${i + 1} 页：点开看大图`" @click="preview = i"><img :src="urls[i]" alt="" /><span class="pi-no">{{ i + 1 }}</span></button>
          <div class="pi-fields">
            <select class="input" :value="r.target" :aria-label="`第 ${i + 1} 页怎么处理`" @change="onTarget(i, ($event.target as HTMLSelectElement).value)">
              <option value="new">新建需求包</option>
              <option v-if="st.currentName" value="current">导入当前「{{ st.currentName }}」</option>
              <option value="skip">跳过</option>
            </select>
            <template v-if="r.target === 'new'">
              <input v-model="r.name" class="input" placeholder="模块名，如 领料拆包" :aria-label="`第 ${i + 1} 页模块名`" />
              <input v-model="r.prefix" class="input mono" placeholder="类名前缀，如 Split" :aria-label="`第 ${i + 1} 页类名前缀`" />
              <div class="pi-dir" :class="{ set: r.dir !== null }">
                <span class="lbl">代码目录</span>
                <span class="path" :title="rowDir(r)">{{ rowDir(r) }}</span>
                <span v-if="r.dir === null" class="def">默认</span>
                <button v-else class="btn sm" title="恢复默认 Modules/模块名" @click="r.dir = null">默认</button>
                <button class="btn sm" :disabled="!repo.trim()" :title="repo.trim() ? '' : '先填下面的 trunk 根目录'" @click="picking = i">在目录树里选</button>
              </div>
            </template>
            <span v-if="errs[i]" class="pi-err">{{ errs[i] }}</span>
          </div>
        </div>
      </div>
      <div v-if="newCount" class="pi-repo">
        <span class="lbl">trunk 根目录</span>
        <input v-model="repo" class="input mono" placeholder="~/path/to/trunk" />
        <button class="btn sm" @click="chooseRepo"><Icon name="folder" />选择</button>
      </div>
      <div v-if="failures.length" class="pi-fail"><p v-for="f in failures" :key="f">{{ f }}</p></div>
      <footer>
        <span class="sel-path">{{ newCount ? `新建 ${newCount} 个需求包` : '' }}{{ newCount && curCount ? '，' : '' }}{{ curCount ? `导入当前包 ${curCount} 页` : '' }}</span>
        <span style="display: flex; gap: 8px">
          <button class="btn" @click="cancel">取消</button>
          <button class="btn primary" :disabled="!canGo" @click="go">{{ busy ? '正在建…' : '确定' }}</button>
        </span>
      </footer>
    </div>
    <div v-if="preview !== null" class="pi-preview" @click="preview = null"><img :src="urls[preview]" alt="" /></div>
  </div>
  <DirPicker v-if="picking !== null" :repo="repo" :initial="rowDir(rows[picking])" @close="picking = null" @pick="pickDir" />
</template>

<style scoped>
.pdf-import { width: 640px; }
.pi-list { flex: 1; min-height: 0; overflow: auto; margin: 0 12px; display: flex; flex-direction: column; gap: 8px; }
.pi-row { display: flex; gap: 10px; align-items: flex-start; padding: 8px; background: var(--bg-subtle); border: 1px solid var(--border-subtle); border-radius: 8px; }
.pi-row.off { opacity: 0.55; }
.pi-thumb { position: relative; flex: none; width: 150px; height: 96px; padding: 0; border: 1px solid var(--border-subtle); border-radius: 6px; background: #fff; overflow: hidden; cursor: zoom-in; }
.pi-thumb img { width: 100%; height: 100%; object-fit: contain; }
.pi-no { position: absolute; left: 4px; top: 4px; padding: 0 5px; font-size: 11px; color: #fff; background: rgba(27, 29, 33, 0.6); border-radius: 4px; }
.pi-fields { flex: 1; min-width: 0; display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.pi-fields select { grid-column: 1 / -1; }
.pi-dir { grid-column: 1 / -1; display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 12px; }
.pi-dir .lbl { flex: none; color: var(--text-secondary); }
.pi-dir .path { flex: 1; min-width: 0; font-family: var(--mono); font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pi-dir .def { flex: none; font-size: 11px; color: var(--text-tertiary); }
.pi-dir.set .path { color: var(--accent); }
.pi-err { grid-column: 1 / -1; font-size: 11.5px; color: var(--err); }
.pi-repo { display: flex; align-items: center; gap: 8px; margin: 10px 12px 0; }
.pi-repo .lbl { flex: none; font-size: 12px; color: var(--text-secondary); }
.pi-repo .input { flex: 1; min-width: 0; }
.pi-fail { margin: 8px 12px 0; padding: 8px 10px; font-size: 12px; color: var(--err); background: var(--err-bg); border: 1px solid var(--err-border); border-radius: 8px; }
.pi-fail p { margin: 0; }
.pi-preview { position: fixed; inset: 0; z-index: 70; display: flex; align-items: center; justify-content: center; padding: 40px; background: rgba(27, 29, 33, 0.7); cursor: zoom-out; }
.pi-preview img { max-width: 100%; max-height: 100%; background: #fff; border-radius: 6px; }
</style>
