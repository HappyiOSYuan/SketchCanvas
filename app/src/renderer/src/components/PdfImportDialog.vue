<script setup lang="ts">
import { tildePath } from '../../../shared/paths';
import { growHooks } from '../lib/growFrom';
const zoomGrow = growHooks({ target: '.pi-zoom-img' });
const modalGrow = growHooks({ target: '.modal' });
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { t } from '../lib/i18n';
import { defaultRows, filterRows, isDirErr, isNameErr, isPrefixErr, isTodoErr, pdfImport, rowDir, rowErrors, rowStates, summarize } from '../lib/pdfImport';
import type { CreatedPackage, PdfFilter, PdfRow } from '../lib/pdfImport';
import ActionBtn from './ActionBtn.vue';
import DirPicker from './DirPicker.vue';
import Icon from './Icon.vue';
import { useReducedMotion } from '../lib/useReducedMotion';
import { useZoomPan } from '../lib/useZoomPan';
import { prefetchSheet } from '../lib/splitClient';

const st = pdfImport.state!;
const urls = st.pages.map((p) => URL.createObjectURL(new Blob([p as BlobPart], { type: 'image/png' })));
onBeforeUnmount(() => urls.forEach((u) => URL.revokeObjectURL(u)));

const rows = ref<PdfRow[]>(defaultRows(st.pages.length, st.currentName, st.currentEmpty));
const repo = ref(localStorage.getItem('sa.trunk') ?? '');
const repoState = ref<{ state: 'pending' | 'empty' | 'missing' | 'inside' | 'ok'; root?: string }>({ state: 'pending' });
const repoOk = computed(() => repoState.value.state === 'ok');
let checkSeq = 0;
async function checkRepo() {
  const seq = ++checkSeq;
  const r = await window.sa.checkRepo(repo.value);
  if (seq === checkSeq) repoState.value = r;
}
watch(repo, () => { void checkRepo(); }, { immediate: true });
function setRepo(v: string) { repo.value = v; localStorage.setItem('sa.trunk', v); }
async function chooseRepo() {
  const p = await window.sa.chooseDirectory(t('选择 trunk 根目录'), repo.value || undefined);
  if (!p) return;
  const home = await window.sa.homeDir();
  setRepo(tildePath(p, home));
}
async function fixRepo() {
  if (!repoState.value.root) return;
  setRepo(repoState.value.root);
  await checkRepo();
}

// ---------- 状态 ----------
type Phase = 'edit' | 'building' | 'done';
const phase = ref<Phase>('edit');
const view = ref<'grid' | 'preview'>('grid');
const filter = ref<PdfFilter>('all');
const cur = ref(0);
const total = st.pages.length;
/** 已建好的页（下标 → 包）；失败重试时这些不重复建 */
const built = ref<Record<number, { name: string; dir: string; prefix: string; codeDir: string }>>({});
const rowStatus = reactive<Record<number, 'wait' | 'making' | 'done' | 'fail'>>({});
const prog = reactive({ i: 0, n: 0, name: '' });
const failures = ref<{ i: number; name: string; message: string }[]>([]);
let batchId = '';

const rawErrs = computed(() => rowErrors(rows.value));
/** 已建好的页不再报错 */
const errs = computed(() => rawErrs.value.map((e, i) => (built.value[i] ? '' : e)));
const states = computed(() => rowStates(rows.value.map((r, i) => (built.value[i] ? { ...r, target: 'skip' as const } : r)), errs.value));
const sum = computed(() => summarize(rows.value.map((r, i) => (built.value[i] ? { ...r, target: 'skip' as const } : r)), errs.value));
const builtCount = computed(() => Object.keys(built.value).length);
const skipCount = computed(() => rows.value.filter((r, i) => r.target === 'skip' && !built.value[i]).length);
const shown = computed(() => filterRows(rows.value, errs.value, filter.value));
/** 点了「打开第 1 个」：弹窗留着转圈，由调用方打开完再关 */
const opening = ref(false);
const locked = computed(() => phase.value === 'building' || opening.value);
const canGo = computed(() => phase.value === 'edit' && sum.value.created + sum.value.current > 0 && sum.value.errors === 0 && sum.value.todo === 0 && (sum.value.created === 0 || repoOk.value));
const created = computed<CreatedPackage[]>(() => Object.entries(built.value).map(([i, b]) => ({ name: b.name, dir: b.dir, page: Number(i) })).sort((a, b) => a.page - b.page));

/** 卡片上就近显示的错误：还没填不算错，不显示 */
const shownErr = (i: number) => (errs.value[i] && !isTodoErr(errs.value[i]) ? errs.value[i] : '');
const nameBad = (i: number) => isNameErr(shownErr(i));
const prefixBad = (i: number) => isPrefixErr(shownErr(i));
const dirBad = (i: number) => isDirErr(shownErr(i));
const classPrefix = (r: PdfRow) => `GF${r.prefix.trim() || t('前缀')}${t('<页面id>')}`;

const truncated = st.total > st.pages.length;
const tildeRepo = computed(() => repo.value.trim() || t('未设置'));
const outPath = (r: PdfRow) => `${repo.value.trim() || t('<trunk 根目录>')}/ModuleDocs/Specs/${r.name.trim() || t('<模块名>')}/`;

// ---------- 操作 ----------
const picking = ref<number | null>(null);
function pickDir(rel: string) {
  if (picking.value !== null) rows.value[picking.value].dir = rel;
  picking.value = null;
}
function setCurrent(i: number) {
  // 当前需求包只能接收一页（一页 = 一张拼图）；选了别的页就把原来那页改成新建
  rows.value = rows.value.map((r, j) => (j === i ? { ...r, target: 'current' } : r.target === 'current' ? { ...r, target: 'new' } : r));
}
function onTarget(i: number, v: PdfRow['target']) {
  if (locked.value || built.value[i]) return;
  if (v === 'current') setCurrent(i);
  else rows.value[i] = { ...rows.value[i], target: v };
}
function openPreview(i: number) { cur.value = i; view.value = 'preview'; }
function go(d: number) { cur.value = Math.min(total - 1, Math.max(0, cur.value + d)); }
const focusId = (id: string) => { void nextTick(() => (document.getElementById(id) as HTMLInputElement | null)?.focus()); };
watch([view, cur], () => { if (view.value === 'preview' && phase.value === 'edit') focusId('pi-pv-name'); });
// 逐页大图：胶片条里当前页跟着滚到可见（大图本身不做滑动，连按 ← → 才不会排队）
const reduced = useReducedMotion();
watch([view, cur], async () => {
  if (view.value !== 'preview') return;
  await nextTick();
  document.querySelector('.pi-film.cur')?.scrollIntoView({ behavior: reduced.value ? 'auto' : 'smooth', inline: 'nearest', block: 'nearest' });
});

async function create() {
  if (!canGo.value) return;
  phase.value = 'building';
  failures.value = [];
  const todo = rows.value.flatMap((r, i) => (r.target === 'new' && !built.value[i] ? [i] : []));
  prog.n = todo.length;
  prog.i = 0;
  for (const i of todo) rowStatus[i] = 'wait';
  if (todo.length) { localStorage.setItem('sa.trunk', repo.value); batchId ||= String(Date.now()); }
  for (const i of todo) {
    const r = rows.value[i];
    const name = r.name.trim();
    prog.i++;
    prog.name = name;
    rowStatus[i] = 'making';
    let res: Awaited<ReturnType<typeof window.sa.createPackageWithPages>>;
    try {
      res = await window.sa.createPackageWithPages({ repo: repo.value, name, prefix: r.prefix.trim(), dir: rowDir(r) }, [st.pages[i]], batchId, i + 1);
    } catch (e) {
      res = { ok: false, message: (e as Error).message };
    }
    if (res.ok) {
      built.value[i] = { name, dir: res.dir, prefix: r.prefix.trim(), codeDir: rowDir(r) };
      rowStatus[i] = 'done';
    } else {
      rowStatus[i] = 'fail';
      failures.value.push({ i, name, message: res.message });
    }
  }
  if (failures.value.length) {
    phase.value = 'edit';
    view.value = 'grid';
    filter.value = 'all';
    cur.value = failures.value[0].i;
    await nextTick();
    document.getElementById(`pi-name-${failures.value[0].i}`)?.focus();
    return;
  }
  if (!builtCount.value) { st.resolve({ current: currentPages(), created: [], action: null }); return; }
  phase.value = 'done';
}
const currentPages = () => rows.value.flatMap((r, i) => (r.target === 'current' ? [i] : []));
function finish(action: 'open-first' | 'back' | null) {
  if (opening.value) return;
  opening.value = action === 'open-first';
  st.resolve({ current: currentPages(), created: created.value, action });
}
function cancel() {
  if (locked.value) return;
  if (phase.value === 'done') { finish(null); return; }
  st.resolve(builtCount.value ? { current: [], created: created.value, action: null } : null);
}
function toDone() { phase.value = 'done'; }

/** 完成态卡片用建包时存的缩略图（读不到就用内存里的原图） */
const doneThumbs = reactive<Record<number, string>>({});
watch(phase, async (p) => {
  if (p !== 'done') return;
  // 「打开第 1 个」要拆的就是这一页（inbox 里原样写的这些字节），趁用户还在看先算上
  const first = created.value[0];
  if (first) prefetchSheet(st.pages[first.page]);
  for (const c of created.value) {
    const png = await window.sa.recentThumb(c.dir);
    if (png) doneThumbs[c.page] = URL.createObjectURL(new Blob([png as BlobPart], { type: 'image/png' }));
  }
});
onBeforeUnmount(() => Object.values(doneThumbs).forEach((u) => URL.revokeObjectURL(u)));

// ---- 拼图放大查看层 ----
const zoomOpen = ref(false);
const { nat, zk, zDrag, zAnim, zx, zy, zFit, zOne, reset: zReset, onLoad: onZoomLoad, onWheel: onZoomWheel, onDown: onZoomDown, onMove: onZoomMove, onUp: onZoomUp, onBgClick: onZoomBgClick, onDbl: onZoomDbl } = useZoomPan(zoomOpen, () => { zoomOpen.value = false; });
function openZoom() { zReset(); zoomOpen.value = true; }
watch(cur, () => { if (zoomOpen.value) zReset(); });
watch([view, phase], () => { zoomOpen.value = false; });

function onKey(e: KeyboardEvent) {
  // 放大查看层开着：Esc 只关它，←/→ 切页，其余不碰表单
  if (zoomOpen.value && picking.value === null) {
    if (e.key === 'Escape') zoomOpen.value = false;
    else if (e.key === 'ArrowLeft') go(-1);
    else if (e.key === 'ArrowRight') go(1);
    else return;
    e.stopPropagation(); e.preventDefault();
    return;
  }
  if (e.key === 'Escape') {
    // 目录树开着：Esc 只关目录树，不关整个弹窗
    if (picking.value !== null) { picking.value = null; e.stopPropagation(); e.preventDefault(); return; }
    cancel();
    e.stopPropagation();
    return;
  }
  if (view.value !== 'preview' || phase.value !== 'edit' || picking.value !== null) return;
  const el = e.target as HTMLElement | null;
  if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')) return;
  if (e.key === 'ArrowLeft') { go(-1); e.preventDefault(); }
  else if (e.key === 'ArrowRight') { go(1); e.preventDefault(); }
}
onMounted(() => {
  window.addEventListener('keydown', onKey, true);
  focusId('pi-name-0');
});
onBeforeUnmount(() => window.removeEventListener('keydown', onKey, true));
</script>

<template>
  <div class="modal-mask" @click.self="cancel">
    <div class="pi-modal" role="dialog" :aria-label="t('导入多页 PDF')">
      <!-- 顶栏 -->
      <div class="pi-head" :class="{ okh: phase === 'done' }">
        <div class="pi-head-l">
          <div v-if="phase === 'edit'" class="pi-head-title">
            {{ t('导入多页 PDF') }}
            <span v-if="truncated" class="badge warn">{{ t('共 {total} 页 · 只取前 {n} 页', { total: st.total, n: total }) }}</span>
            <span v-else class="badge accent">{{ t('{n} 页', { n: total }) }}</span>
            <span v-if="st.currentName" class="badge">{{ t('当前画布：{name}', { name: st.currentName }) }}</span>
          </div>
          <div v-else-if="phase === 'building'" class="pi-head-title">{{ t('正在新建需求包') }}</div>
          <div v-else class="pi-head-title ok">
            <Icon name="circle-check" />{{ t('已新建 {n} 个需求包', { n: created.length }) }}
            <span class="badge pending-split">{{ t('全部待拆图（0 / {n}）', { n: created.length }) }}</span>
          </div>
          <div class="pi-head-sub">
            <template v-if="phase === 'edit'">{{ t('每页是一张拼图；新建的包先暂存拼图，首次打开再自动切框。最多取前 20 页。') }}</template>
            <template v-else-if="phase === 'building'">{{ t('正在写入 {path} 并暂存每页拼图…', { path: `${repo}/ModuleDocs/Specs/` }) }}</template>
            <template v-else>{{ t('每个包的拼图已暂存完毕，首次打开会自动进入拆图切框；已同步置顶到开始页「最近打开」，随时可逐个继续。') }}</template>
          </div>
        </div>
        <div class="pi-head-r">
          <div v-if="phase !== 'done'" class="pi-repo-chip" :class="{ warn: repoState.state === 'inside' || repoState.state === 'missing' }">
            <span>trunk</span>
            <span class="rp" :title="repo">{{ tildeRepo }}</span>
            <ActionBtn class="sm" :disabled="locked" :run="chooseRepo">{{ t('更改') }}</ActionBtn>
          </div>
          <button class="pi-close" :disabled="locked" :aria-label="t('关闭')" @click="cancel"><Icon name="x" /></button>
        </div>
      </div>
      <div v-if="phase === 'edit' && repoState.state === 'inside'" class="pi-warn-strip">
        <Icon name="triangle-alert" />
        <span>{{ t('检测到上级 trunk 根目录：') }}<span class="rw-fix">{{ repoState.root }}</span></span>
        <span class="sp" />
        <ActionBtn class="sm warn-solid" :run="fixRepo">{{ t('一键改正为 trunk') }}</ActionBtn>
        <ActionBtn class="sm" :run="chooseRepo">{{ t('重新选择') }}</ActionBtn>
      </div>
      <div v-else-if="phase === 'edit' && repoState.state === 'missing'" class="pi-warn-strip">
        <Icon name="triangle-alert" /><span>{{ t('目录不存在：') }}<span class="rw-fix">{{ repo }}</span></span>
        <span class="sp" />
        <ActionBtn class="sm" :run="chooseRepo">{{ t('重新选择') }}</ActionBtn>
      </div>

      <!-- 建包进度 -->
      <div v-if="phase === 'building'" class="pi-prog-bar">
        <span class="pi-prog-txt">{{ t('正在创建第 {i} / {n} 个：{name}', { i: prog.i, n: prog.n, name: prog.name }) }}</span>
        <div class="pi-prog-track"><div class="pi-prog-fill" :style="{ width: `${prog.n ? ((prog.i - 1 + 0.5) / prog.n) * 100 : 0}%` }" /></div>
        <span class="pi-prog-pct">{{ prog.n ? Math.round(((prog.i - 1) / prog.n) * 100) : 0 }}%</span>
      </div>
      <!-- 部分失败 -->
      <div v-if="phase === 'edit' && failures.length" class="pi-fail-banner">
        <Icon name="circle-alert" />
        <div>
          <b>{{ t('有 {n} 个没建成：', { n: failures.length }) }}</b>
          <span v-for="(f, k) in failures" :key="f.i">{{ k ? t('；') : '' }}{{ t('第 {n} 页「{name}」{message}', { n: f.i + 1, name: f.name, message: f.message }) }}</span>
          <span>{{ t('。已建好的 {n} 个会自动跳过，改完直接重试。', { n: builtCount }) }}</span>
        </div>
      </div>

      <!-- 工具条 -->
      <div v-if="phase === 'edit'" class="pi-bar">
        <div class="pi-bar-l">
          <template v-if="view === 'grid'">
            <div class="pi-filter">
              <button :class="{ on: filter === 'all' }" @click="filter = 'all'">{{ t('全部 {n}', { n: total }) }}</button>
              <button :class="{ on: filter === 'new' }" @click="filter = 'new'">{{ t('新建 {n}', { n: rows.filter((r) => r.target === 'new').length }) }}</button>
              <button :class="{ on: filter === 'skip' }" @click="filter = 'skip'">{{ t('跳过 {n}', { n: rows.filter((r) => r.target === 'skip').length }) }}</button>
              <button v-if="sum.errors" class="err-tab" :class="{ on: filter === 'err' }" @click="filter = 'err'"><i class="dot" />{{ t('有错 {n}', { n: sum.errors }) }}</button>
            </div>
            <span class="pi-bar-tip">{{ t('点击任意缩略图可放大看清内容，并在大图旁逐页连续填写') }}</span>
          </template>
          <template v-else>
            <span class="pi-bar-tip strong">{{ t('正在查看第 {i} / {n} 页', { i: cur + 1, n: total }) }}</span>
            <span class="pi-bar-tip">{{ sum.todo ? t('还有 {n} 页未填', { n: sum.todo }) : t('都填好了') }}{{ skipCount ? ` · ${t('跳过 {n} 页', { n: skipCount })}` : '' }}</span>
          </template>
        </div>
        <div class="pi-view-seg">
          <button :class="{ on: view === 'grid' }" @click="view = 'grid'"><Icon name="layout-grid" />{{ t('网格总览') }}</button>
          <button :class="{ on: view === 'preview' }" @click="view = 'preview'"><Icon name="image" />{{ t('逐页大图') }}</button>
        </div>
      </div>

      <!-- 主体 -->
      <div class="pi-body">
        <!-- 完成态 -->
        <div v-if="phase === 'done'" class="pi-grid-wrap">
          <div class="pi-grid">
            <div v-for="(c, k) in created" :key="c.page" class="pi-done-card" :class="{ 'next-hl': k === 0 }" :style="{ '--i': k }">
              <div class="pi-done-thumb"><img :src="doneThumbs[c.page] ?? urls[c.page]" alt="" /></div>
              <div class="pi-done-meta">
                <div class="pi-done-r1"><b>{{ c.name }}</b><span class="badge pending-split">{{ t('待拆图') }}</span></div>
                <div class="pi-done-r2" :title="built[c.page].codeDir">{{ built[c.page].codeDir }} · GF{{ built[c.page].prefix }}</div>
                <div class="pi-done-act"><span class="from">{{ t('来自第 {n} 页', { n: c.page + 1 }) }}</span></div>
              </div>
            </div>
          </div>
        </div>

        <!-- 网格总览 -->
        <div v-else-if="view === 'grid'" class="pi-grid-wrap">
          <div class="pi-grid">
            <div v-for="i in shown" :key="i" class="pi-card" :class="{ 'is-err': states[i] === 'err', 'is-cur': rows[i].target === 'current', 'is-skip': rows[i].target === 'skip' && !built[i], 'is-done': !!built[i], 'is-building': rowStatus[i] === 'making' }">
              <div class="pi-card-hd">
                <span class="pi-pg-no" :class="{ okc: !!built[i], errc: states[i] === 'err', curc: rowStatus[i] === 'making' }">
                  <span v-if="built[i] || states[i] === 'ok'" class="ok-dot">✓</span>
                  <span v-else-if="states[i] === 'err'" class="err-dot">!</span>
                  {{ t('第 {n} 页', { n: i + 1 }) }}<template v-if="built[i] || rowStatus[i]"> · {{ built[i]?.name ?? rows[i].name }}</template>
                </span>
                <span v-if="built[i] && phase === 'edit'" class="badge ok">{{ t('已建好') }}</span>
                <template v-else-if="phase === 'building'">
                  <span v-if="rowStatus[i] === 'done'" class="badge ok">{{ t('已建好') }}</span>
                  <span v-else-if="rowStatus[i] === 'making'" class="badge accent">{{ t('创建中…') }}</span>
                  <span v-else-if="rowStatus[i] === 'wait'" class="badge">{{ t('等待中') }}</span>
                </template>
                <span v-else class="pi-seg">
                  <button :class="{ on: rows[i].target === 'new' }" @click="onTarget(i, 'new')">{{ t('新建') }}</button>
                  <button v-if="st.currentName" :class="{ 'on-cur': rows[i].target === 'current' }" :title="t('导入当前「{name}」', { name: st.currentName })" @click="onTarget(i, 'current')">{{ t('导入「{name}」', { name: st.currentName }) }}</button>
                  <button :class="{ 'on-skip': rows[i].target === 'skip' }" @click="onTarget(i, 'skip')">{{ t('跳过') }}</button>
                </span>
              </div>
              <button class="pi-thumb-box" :title="t('第 {n} 页：点开看大图', { n: i + 1 })" @click="openPreview(i)">
                <span class="pi-thumb-sheet"><img :src="urls[i]" alt="" /></span>
                <span v-if="rows[i].target === 'skip' && !built[i]" class="pi-skip-stamp">{{ t('已跳过') }}</span>
                <span v-else class="pi-zoom-pill"><Icon name="maximize" />{{ t('放大') }}</span>
              </button>
              <div v-if="built[i]" class="pi-card-note done"><b>{{ t('已建好 · 自动跳过') }}</b><span>{{ built[i].codeDir }} · GF{{ built[i].prefix }}</span></div>
              <div v-else-if="rows[i].target === 'skip'" class="pi-card-note"><span>{{ t('此页不导入，不创建需求包') }}</span><span class="sm">{{ t('点右上角「新建」可恢复') }}</span></div>
              <div v-else-if="rows[i].target === 'current'" class="pi-card-note cur"><b>{{ t('导入「{name}」', { name: st.currentName ?? '' }) }}</b><span>{{ t('确定后直接进入拆图切框') }}</span></div>
              <div v-else class="pi-card-form">
                <div class="pi-in-row">
                  <input :id="`pi-name-${i}`" v-model="rows[i].name" class="pi-in" :class="{ bad: nameBad(i) }" :disabled="locked" :placeholder="t('模块名，如 便签')" :aria-label="t('第 {n} 页模块名', { n: i + 1 })" />
                  <input v-model="rows[i].prefix" class="pi-in mono" :class="{ bad: prefixBad(i) }" :disabled="locked" :placeholder="t('类名前缀')" :aria-label="t('第 {n} 页类名前缀', { n: i + 1 })" />
                </div>
                <div class="pi-dir-strip" :class="{ custom: rows[i].dir !== null, bad: dirBad(i) }">
                  <span class="dl">{{ t('目录') }}</span>
                  <span class="dv" :title="rowDir(rows[i])">{{ rowDir(rows[i]) }}</span>
                  <button v-if="rows[i].dir !== null" class="dbtn" :disabled="locked" :title="t('恢复默认 Modules/模块名')" @click="rows[i].dir = null">{{ t('默认') }}</button>
                  <button class="dbtn" :disabled="locked || !repoOk" :title="repoOk ? '' : t('先设好 trunk 根目录')" @click="picking = i">{{ t('选目录') }}</button>
                </div>
                <div v-if="shownErr(i)" class="pi-card-err"><Icon name="circle-alert" />{{ shownErr(i) }}</div>
                <div v-else-if="rowStatus[i] === 'fail'" class="pi-card-err"><Icon name="circle-alert" />{{ failures.find((f) => f.i === i)?.message }}</div>
              </div>
            </div>
            <div v-if="!shown.length" class="pi-empty">{{ t('没有符合的页') }}</div>
          </div>
        </div>

        <!-- 逐页大图 -->
        <template v-else>
          <div class="pi-preview-split">
            <div class="pi-stage">
              <img class="pi-big" :src="urls[cur]" alt="" :title="t('点击放大')" @click="openZoom" />
              <button class="pi-nav-btn prev" :disabled="cur === 0" :aria-label="t('上一页')" @click="go(-1)"><Icon name="chevron-down" style="transform: rotate(90deg)" /></button>
              <button class="pi-nav-btn next" :disabled="cur === total - 1" :aria-label="t('下一页')" @click="go(1)"><Icon name="chevron-down" style="transform: rotate(-90deg)" /></button>
              <span class="pi-stage-meta">{{ t('第 {n} 页 · 拼图原图预览 · 点击放大', { n: cur + 1 }) }}</span>
            </div>
            <div class="pi-sideform">
              <div class="pi-sf-head">
                <b>{{ t('第 {n} 页设置', { n: cur + 1 }) }}</b>
                <span v-if="built[cur]" class="badge ok">{{ t('已建好') }}</span>
                <span v-else class="pi-seg">
                  <button :class="{ on: rows[cur].target === 'new' }" @click="onTarget(cur, 'new')">{{ t('新建需求包') }}</button>
                  <button v-if="st.currentName" :class="{ 'on-cur': rows[cur].target === 'current' }" @click="onTarget(cur, 'current')">{{ t('导入「{name}」', { name: st.currentName }) }}</button>
                  <button :class="{ 'on-skip': rows[cur].target === 'skip' }" @click="onTarget(cur, 'skip')">{{ t('跳过') }}</button>
                </span>
              </div>
              <div v-if="built[cur]" class="pi-side-note done"><b>{{ t('已建好 · 自动跳过') }}</b><span>{{ built[cur].codeDir }} · GF{{ built[cur].prefix }}</span></div>
              <div v-else-if="rows[cur].target === 'skip'" class="pi-side-note">{{ t('此页不导入，不创建需求包。点右上角「新建需求包」可恢复。') }}</div>
              <div v-else-if="rows[cur].target === 'current'" class="pi-side-note cur"><b>{{ t('导入「{name}」', { name: st.currentName ?? '' }) }}</b><span>{{ t('确定后直接进入拆图切框') }}</span></div>
              <template v-else>
                <div class="fld">
                  <div class="field-label"><span>{{ t('模块名') }} <span class="key">name</span></span><span class="hint">{{ t('必填 · 不能含 / \\') }}</span></div>
                  <input id="pi-pv-name" v-model="rows[cur].name" class="input" :class="{ bad: nameBad(cur) }" :placeholder="t('例如 便签')" />
                </div>
                <div class="fld">
                  <div class="field-label"><span>{{ t('类名前缀') }} <span class="key">prefix</span></span><span class="hint">{{ t('必填 · 字母开头') }}</span></div>
                  <input v-model="rows[cur].prefix" class="input mono" :class="{ bad: prefixBad(cur) }" :placeholder="t('例如 Memo')" />
                  <div class="rule-line">
                    <span>{{ t('类名预览：') }}</span>
                    <span class="mono" :class="{ accent: rows[cur].prefix.trim() }">{{ classPrefix(rows[cur]) }}</span>
                  </div>
                </div>
                <div class="fld">
                  <div class="field-label"><span>{{ t('新页面代码目录') }} <span class="key">dir</span></span><span v-if="rows[cur].dir === null" class="tag-default">{{ t('默认') }}</span></div>
                  <div class="default-box" :class="{ confirmed: rows[cur].dir !== null, bad: dirBad(cur) }">
                    <span class="dv">{{ rowDir(rows[cur]) }}</span>
                    <span class="btns">
                      <button v-if="rows[cur].dir !== null" class="btn sm" @click="rows[cur].dir = null">{{ t('默认') }}</button>
                      <button class="btn sm" :disabled="!repoOk" :title="repoOk ? '' : t('先设好 trunk 根目录')" @click="picking = cur">{{ t('在目录树里选') }}</button>
                    </span>
                  </div>
                </div>
                <div class="out-strip"><span class="os-lbl">{{ t('写入') }}</span><span class="os-val" :title="outPath(rows[cur])">{{ outPath(rows[cur]) }}</span></div>
                <div v-if="shownErr(cur)" class="pi-card-err side"><Icon name="circle-alert" />{{ shownErr(cur) }}</div>
              </template>
              <div class="pi-sf-nav">
                <span class="tip">{{ cur + 1 }} / {{ total }} · <span class="kbd">←</span> <span class="kbd">→</span></span>
                <span class="btns">
                  <button class="btn sm" :disabled="cur === 0" @click="go(-1)">{{ t('上一页') }}</button>
                  <button class="btn sm" :disabled="cur === total - 1" @click="go(1)">{{ t('下一页') }}</button>
                </span>
              </div>
            </div>
          </div>
          <div class="pi-filmstrip">
            <button v-for="(_, i) in total" :key="i" class="pi-film" :class="{ cur: i === cur, skip: states[i] === 'skip' && !built[i] }" :title="t('第 {n} 页', { n: i + 1 })" @click="cur = i">
              <img :src="urls[i]" alt="" />
              <span class="pi-film-no">{{ i + 1 }}</span>
              <span class="pi-film-st" :class="built[i] || states[i] === 'ok' || states[i] === 'cur' ? 'ok' : states[i]">{{ built[i] || states[i] === 'ok' || states[i] === 'cur' ? '✓' : states[i] === 'skip' ? '—' : states[i] === 'err' ? '!' : '' }}</span>
            </button>
          </div>
        </template>
      </div>

      <!-- 底栏 -->
      <div class="pi-foot">
        <div class="pi-foot-sum">
          <template v-if="phase === 'done'">{{ t('已写入') }} <span class="mono">{{ repo }}/ModuleDocs/Specs/</span>{{ t('（{n} 个目录）', { n: created.length }) }}</template>
          <template v-else-if="phase === 'building'">{{ t('正在建包，请稍候…') }}</template>
          <template v-else-if="failures.length">
            {{ t('已建好') }} <b>{{ builtCount }}</b> {{ t('个 · 待重试') }} <b>{{ sum.created }}</b> {{ t('个|量词') }}<template v-if="skipCount"> · {{ t('跳过|汇总') }} <b>{{ skipCount }}</b> {{ t('页|量词') }}</template>
            <span v-if="sum.errors" class="err-pill">{{ t('{n} 处要改', { n: sum.errors }) }}</span>
          </template>
          <template v-else>
            <span v-if="sum.current">{{ t('导入当前「{name}」', { name: st.currentName ?? '' }) }}<b>{{ sum.current }}</b> {{ t('页|量词') }} · </span>{{ t('新建') }} <b>{{ sum.created }}</b> {{ t('个|量词') }} · {{ t('跳过|汇总') }} <b>{{ skipCount }}</b> {{ t('页|量词') }}<template v-if="sum.todo"> · {{ t('还有 {n} 页未填', { n: sum.todo }) }}</template>
            <span v-if="sum.errors" class="err-pill">{{ t('{n} 处要改', { n: sum.errors }) }}</span>
            <span class="sub-rule">{{ t('类名 =') }} <span class="mono">{{ t('GF + 前缀 + 页面id') }}</span>{{ t('（字母开头，仅字母数字）') }}</span>
          </template>
        </div>
        <div class="pi-foot-acts">
          <template v-if="phase === 'done'">
            <ActionBtn :disabled="opening" :run="() => finish('back')">{{ t('回到开始页逐个处理') }}</ActionBtn>
            <ActionBtn class="primary" data-test="pi-open-first" :busy="opening" :run="() => finish('open-first')">{{ t('打开第 1 个「{name}」并拆图', { name: created[0]?.name ?? '' }) }}</ActionBtn>
          </template>
          <template v-else>
            <button class="btn" :disabled="locked" @click="cancel">{{ t('取消') }}</button>
            <button v-if="failures.length && builtCount" class="btn" :disabled="locked" @click="toDone">{{ t('跳过失败项，查看已建的 {n} 个', { n: builtCount }) }}</button>
            <ActionBtn class="primary" :busy="phase === 'building'" :disabled="!canGo" :run="create">
              {{ locked ? t('正在建包…') : failures.length ? t('重试新建（{n}）', { n: sum.created }) : sum.created ? t('确定新建（{n}）', { n: sum.created }) : t('确定') }}
            </ActionBtn>
          </template>
        </div>
      </div>
    </div>
  <!-- 拼图放大查看层（放在 .modal-mask 里，组件保持单根节点才能整体做开合动画） -->
  <Transition :css="false" v-bind="zoomGrow">
  <div v-if="zoomOpen" class="pi-zoom" :class="{ grabbing: zDrag }" @wheel.prevent="onZoomWheel" @pointerdown="onZoomDown" @pointermove="onZoomMove" @pointerup="onZoomUp" @pointercancel="onZoomUp" @click="onZoomBgClick">
    <img class="pi-zoom-img" :class="{ 'z-anim': zAnim }" :src="urls[cur]" alt="" draggable="false" :style="{ visibility: nat.w ? 'visible' : 'hidden', width: nat.w + 'px', height: nat.h + 'px', transform: `translate(${zx}px, ${zy}px) scale(${zk})` }" @load="onZoomLoad" @dblclick="onZoomDbl" />
    <div class="pi-zoom-page">{{ t('第 {i} / {n} 页', { i: cur + 1, n: total }) }}</div>
    <div class="pi-zoom-tools" @pointerdown.stop @click.stop @dblclick.stop>
      <span class="pi-zoom-pct">{{ Math.round(zk * 100) }}%</span>
      <button :title="t('适应窗口')" @click="zFit">{{ t('适应') }}</button>
      <button :title="t('原图像素 1:1')" @click="zOne()">1:1</button>
      <button class="ic" :title="t('关闭（Esc）')" :aria-label="t('关闭')" @click="zoomOpen = false"><Icon name="x" /></button>
    </div>
    <button class="pi-zoom-nav prev" :disabled="cur === 0" :aria-label="t('上一页')" @pointerdown.stop @click.stop="go(-1)"><Icon name="chevron-down" style="transform: rotate(90deg)" /></button>
    <button class="pi-zoom-nav next" :disabled="cur === total - 1" :aria-label="t('下一页')" @pointerdown.stop @click.stop="go(1)"><Icon name="chevron-down" style="transform: rotate(-90deg)" /></button>
  </div>
  </Transition>
  <Transition :css="false" v-bind="modalGrow">
    <DirPicker v-if="picking !== null" :repo="repo" :initial="rowDir(rows[picking])" @close="picking = null" @pick="pickDir" />
  </Transition>
  </div>
</template>

<style scoped>
.pi-modal { width: min(1080px, calc(100vw - 80px)); height: min(620px, calc(100vh - 72px)); display: flex; flex-direction: column; overflow: hidden; background: var(--bg-surface); border: 1px solid var(--border-strong); border-radius: 14px; box-shadow: 0 24px 64px rgba(15, 23, 42, 0.22), 0 4px 14px rgba(15, 23, 42, 0.08); }
.key { font-family: var(--mono); font-size: 10.5px; color: var(--text-tertiary); }
.kbd { display: inline-block; padding: 0 4px; font-family: var(--mono); font-size: 10.5px; color: var(--text-secondary); background: var(--bg-subtle); border: 1px solid var(--border-base); border-radius: 4px; }
.badge.accent { color: var(--accent); background: var(--accent-bg); border-color: var(--accent-border); }
.badge.pending-split { color: var(--warn); background: var(--bg-default); border: 1px dashed var(--border-default); }
.btn.warn-solid { background: var(--warn); border-color: var(--warn); color: #fff; }

/* 顶栏 */
.pi-head { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 12px 18px 10px; border-bottom: 1px solid var(--border-subtle); }
.pi-head { transition: background-color var(--motion-base) var(--ease-std), border-color var(--motion-base) var(--ease-std); }
.pi-head.okh { background: #f7fdf9; border-bottom-color: var(--ok-border); }
.pi-head-l { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.pi-head-title { display: flex; align-items: center; gap: 8px; font-size: 14.5px; font-weight: 600; }
.pi-head-title.ok .ic { color: var(--ok); font-size: 16px; }
.pi-head-sub { font-size: 11.5px; color: var(--text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pi-head-r { display: flex; align-items: center; gap: 8px; flex: none; }
.pi-repo-chip { display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 6px 0 10px; font-size: 11px; color: var(--text-secondary); background: var(--bg-subtle); border: 1px solid var(--border-base); border-radius: 8px; }
.pi-repo-chip.warn { background: var(--warn-bg); border-color: var(--warn-border); color: var(--warn); }
.pi-repo-chip .rp { max-width: 240px; font-family: var(--mono); color: var(--text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pi-repo-chip .btn { height: 20px; padding: 0 7px; font-size: 10.5px; }
.pi-close { width: 28px; height: 28px; display: inline-flex; align-items: center; justify-content: center; font-size: 15px; color: var(--text-tertiary); background: transparent; border: 0; border-radius: 6px; }
.pi-close:hover:not(:disabled) { background: var(--bg-subtle); }
.pi-close:disabled { opacity: 0.4; }
.pi-warn-strip { flex: none; display: flex; align-items: center; gap: 8px; padding: 6px 18px; font-size: 11.5px; color: var(--warn); background: var(--warn-bg); border-bottom: 1px solid var(--warn-border); }
.pi-warn-strip .sp { flex: 1; }
.rw-fix { padding: 1px 6px; font-family: var(--mono); font-size: 11px; background: rgba(255, 255, 255, 0.85); border: 1px solid var(--warn-border); border-radius: 4px; user-select: text; }

/* 进度 / 失败 */
.pi-prog-bar { flex: none; display: flex; align-items: center; gap: 14px; padding: 10px 18px; background: var(--accent-bg); border-bottom: 1px solid var(--accent-border); }
.pi-prog-txt { font-size: 12px; font-weight: 600; color: var(--accent); white-space: nowrap; }
.pi-prog-pct { font-size: 11.5px; color: var(--accent); font-family: var(--mono); }
.pi-prog-track { flex: 1; height: 7px; overflow: hidden; background: rgba(0, 102, 204, 0.14); border-radius: 999px; }
.pi-prog-fill { position: relative; overflow: hidden; height: 100%; background: var(--accent); border-radius: 999px; transition: width var(--motion-slow) var(--ease-out); }
.pi-prog-fill::after { content: ''; position: absolute; inset: 0; background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.38), transparent); transform: translateX(-100%); animation: prog-sheen 1.4s linear infinite; }
@keyframes prog-sheen { to { transform: translateX(100%); } }
.pi-fail-banner { flex: none; display: flex; align-items: center; gap: 10px; padding: 9px 18px; font-size: 11.5px; background: var(--err-bg); border-bottom: 1px solid var(--err-border); }
.pi-fail-banner .ic { flex: none; font-size: 16px; color: var(--err); }
.pi-fail-banner b { color: var(--err); }

/* 工具条 */
.pi-bar { flex: none; height: 38px; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 0 18px; background: var(--bg-subtle); border-bottom: 1px solid var(--border-subtle); }
.pi-bar-l { display: flex; align-items: center; gap: 8px; min-width: 0; }
.pi-filter, .pi-view-seg { display: inline-flex; align-items: center; gap: 2px; padding: 2px; background: var(--bg-surface); border: 1px solid var(--border-base); border-radius: 7px; }
.pi-filter button, .pi-view-seg button { display: inline-flex; align-items: center; gap: 4px; height: 22px; padding: 0 8px; font-size: 11px; color: var(--text-secondary); background: transparent; border: 0; border-radius: 5px; }
.pi-filter button, .pi-view-seg button, .pi-seg button { transition: background-color 120ms var(--ease-std), color 120ms var(--ease-std), box-shadow 120ms var(--ease-std); }
.pi-filter button.on { font-weight: 600; color: var(--accent); background: var(--accent-bg); }
.pi-filter button.err-tab { color: var(--err); }
.pi-filter .dot { width: 6px; height: 6px; background: var(--err); border-radius: 50%; }
.pi-view-seg button.on { font-weight: 500; color: #fff; background: var(--text-primary); }
.pi-bar-tip { font-size: 11px; color: var(--text-tertiary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pi-bar-tip.strong { font-weight: 500; color: var(--text-secondary); }

/* 主体 / 网格 */
.pi-body { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; background: #f4f5f7; }
.pi-grid-wrap { flex: 1; min-height: 0; overflow-y: auto; padding: 10px 18px 12px; }
/* 网格 / 逐页大图切换：单向入场，不等旧视图退场 */
.pi-grid-wrap, .pi-preview-split { animation: pi-view-in var(--motion-fast) var(--ease-out); }
@keyframes pi-view-in { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
.pi-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.pi-empty { grid-column: 1 / -1; padding: 40px 0; text-align: center; color: var(--text-tertiary); }
.pi-card { display: flex; flex-direction: column; min-width: 0; overflow: hidden; background: var(--bg-surface); border: 1px solid var(--border-base); border-radius: 10px; box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04); }
.pi-card, .pi-card-hd { transition: border-color var(--motion-fast) var(--ease-std), background-color var(--motion-fast) var(--ease-std), box-shadow var(--motion-fast) var(--ease-std); }
.pi-card.is-building .badge.accent { animation: building-pulse 1.2s ease-in-out infinite; }
@keyframes building-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.58; } }
.pi-card.is-err { border-color: var(--err-border); box-shadow: 0 0 0 2px rgba(200, 35, 51, 0.1); }
.pi-card.is-cur { border-color: var(--accent-border); box-shadow: 0 0 0 2px rgba(0, 102, 204, 0.1); }
.pi-card.is-skip { background: #fafafb; border-color: var(--border-subtle); }
.pi-card.is-done { background: #f9fdfb; border-color: var(--ok-border); }
.pi-card.is-building { border-color: var(--accent); box-shadow: 0 0 0 2px rgba(0, 102, 204, 0.14); }
.pi-card-hd { height: 28px; display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 0 6px 0 8px; background: var(--bg-subtle); border-bottom: 1px solid var(--border-subtle); }
.pi-card.is-err .pi-card-hd { background: var(--err-bg); border-bottom-color: var(--err-border); }
.pi-card.is-cur .pi-card-hd, .pi-card.is-building .pi-card-hd { background: var(--accent-bg); border-bottom-color: var(--accent-border); }
.pi-card.is-done .pi-card-hd { background: var(--ok-bg); border-bottom-color: var(--ok-border); }
.pi-pg-no { display: inline-flex; align-items: center; gap: 5px; min-width: 0; font-size: 11px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pi-pg-no.okc { color: var(--ok); }
.pi-pg-no.errc { color: var(--err); }
.pi-pg-no.curc { color: var(--accent); }
.ok-dot, .err-dot { flex: none; width: 14px; height: 14px; display: inline-flex; align-items: center; justify-content: center; font-size: 9px; font-weight: 700; color: #fff; border-radius: 50%; }
.ok-dot { background: var(--ok); animation: pop-check 260ms var(--ease-out); }
@keyframes pop-check { from { opacity: 0; transform: scale(0.65); } to { opacity: 1; transform: scale(1); } }
.err-dot { background: var(--err); }
.pi-seg { display: inline-flex; align-items: center; gap: 1px; flex: none; padding: 1.5px; background: rgba(27, 29, 33, 0.06); border-radius: 5px; }
.pi-seg button { height: 18px; max-width: 150px; padding: 0 7px; font-size: 10.5px; color: var(--text-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; background: transparent; border: 0; border-radius: 4px; }
.pi-seg button.on { font-weight: 600; color: var(--text-primary); background: var(--bg-surface); box-shadow: 0 1px 2px rgba(15, 23, 42, 0.1); }
.pi-seg button.on-cur { font-weight: 500; color: #fff; background: var(--accent); }
.pi-seg button.on-skip { font-weight: 500; color: var(--text-tertiary); background: var(--bg-surface); }
.pi-thumb-box { position: relative; height: 106px; display: flex; align-items: center; justify-content: center; padding: 6px 8px; background: #eceef2; border: 0; border-bottom: 1px solid var(--border-subtle); cursor: zoom-in; }
.pi-thumb-sheet { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; overflow: hidden; background: #fff; border: 1px solid #d8dce3; border-radius: 5px; }
.pi-thumb-sheet img { width: 100%; height: 100%; object-fit: contain; }
.pi-card.is-skip .pi-thumb-sheet { opacity: 0.42; filter: grayscale(0.6); }
.pi-card.is-done .pi-thumb-sheet { opacity: 0.72; }
.pi-zoom-pill { position: absolute; right: 10px; bottom: 8px; display: inline-flex; align-items: center; gap: 3px; height: 19px; padding: 0 6px; font-size: 10px; color: #fff; background: rgba(27, 29, 33, 0.68); border-radius: 4px; }
.pi-skip-stamp { position: absolute; padding: 2px 10px; font-size: 11px; font-weight: 500; color: #fff; background: rgba(27, 29, 33, 0.68); border-radius: 999px; }
.pi-card-form { display: flex; flex-direction: column; gap: 5px; padding: 7px 8px 8px; }
.pi-in-row { display: grid; grid-template-columns: 1.15fr 0.85fr; gap: 5px; }
.pi-in { width: 100%; min-width: 0; height: 26px; padding: 0 7px; font-size: 11.5px; background: var(--bg-surface); border: 1px solid var(--border-strong); border-radius: 5px; outline: none; user-select: text; }
.pi-in:focus { border-color: var(--accent); box-shadow: 0 0 0 2.5px rgba(0, 102, 204, 0.14); }
.pi-in.bad { color: var(--err); background: #fff8f8; border-color: var(--err); }
.pi-in:disabled { color: var(--text-tertiary); background: var(--bg-subtle); }
.pi-dir-strip { height: 24px; display: flex; align-items: center; gap: 5px; padding: 0 4px 0 7px; font-size: 11px; color: var(--warn); background: var(--bg-default); border: 1px dashed var(--border-default); border-radius: 5px; }
.pi-dir-strip.custom { color: var(--accent); background: var(--accent-bg); border: 1px solid var(--accent-border); }
.pi-dir-strip.bad { color: var(--err); background: var(--err-bg); border: 1px solid var(--err-border); }
.pi-dir-strip .dl { flex: none; font-size: 10px; opacity: 0.85; }
.pi-dir-strip .dv { flex: 1; min-width: 0; font-family: var(--mono); font-size: 10.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dbtn { flex: none; height: 18px; display: inline-flex; align-items: center; padding: 0 5px; font-size: 10px; color: var(--text-secondary); background: rgba(255, 255, 255, 0.88); border: 1px solid rgba(27, 29, 33, 0.14); border-radius: 3.5px; }
.dbtn:disabled { opacity: 0.45; }
.pi-card-err { display: flex; align-items: center; gap: 4px; font-size: 10.5px; font-weight: 500; line-height: 1.3; color: var(--err); }
.pi-card-err.side { margin-top: 8px; font-size: 11.5px; }
.pi-card-note { height: 55px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; padding: 6px 10px; font-size: 11px; text-align: center; color: var(--text-tertiary); }
.pi-card-note .sm { font-size: 10px; opacity: 0.8; }
.pi-card-note.cur { align-items: flex-start; text-align: left; color: var(--accent); background: #f4f9ff; }
.pi-card-note.cur b { font-size: 11.5px; }
.pi-card-note.cur span { font-size: 10.5px; color: var(--text-secondary); }
.pi-card-note.done { align-items: flex-start; text-align: left; color: var(--ok); }
.pi-card-note.done b { font-size: 11.5px; }
.pi-card-note.done span { max-width: 100%; font-family: var(--mono); font-size: 10.5px; color: var(--text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* 逐页大图 */
.pi-preview-split { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr) 336px; }
.pi-stage { position: relative; display: flex; align-items: center; justify-content: center; padding: 18px 48px; overflow: hidden; background: #eceef2; }
.pi-big { max-width: 100%; max-height: 100%; object-fit: contain; background: #fff; border: 1px solid #cfd5df; border-radius: 8px; box-shadow: 0 8px 24px rgba(15, 23, 42, 0.09); }
.pi-big { cursor: zoom-in; }
.pi-zoom { position: fixed; inset: 0; z-index: 1000; display: flex; align-items: center; justify-content: center; overflow: hidden; background: rgba(15, 17, 21, 0.88); cursor: grab; user-select: none; touch-action: none; }
.pi-zoom.grabbing { cursor: grabbing; }
.pi-zoom-img { flex: none; max-width: none; background: #fff; transform-origin: center; user-select: none; -webkit-user-drag: none; }
.pi-zoom-page { position: absolute; top: 14px; left: 92px; padding: 4px 10px; font-size: 12px; color: #fff; background: rgba(24, 26, 31, 0.86); border-radius: 6px; pointer-events: none; }
.pi-zoom-tools { position: absolute; top: 12px; right: 14px; display: flex; align-items: center; gap: 4px; padding: 4px; background: rgba(24, 26, 31, 0.86); border-radius: 8px; box-shadow: 0 2px 10px rgba(0, 0, 0, 0.25); cursor: default; }
.pi-zoom-tools button { height: 24px; min-width: 28px; padding: 0 8px; font-size: 12px; color: #fff; background: transparent; border: 0; border-radius: 5px; }
.pi-zoom-tools button:hover { background: rgba(255, 255, 255, 0.2); }
.pi-zoom-pct { min-width: 44px; text-align: center; font-size: 12px; color: #fff; font-variant-numeric: tabular-nums; }
.pi-zoom-nav { position: absolute; top: 50%; width: 36px; height: 52px; margin-top: -26px; display: flex; align-items: center; justify-content: center; font-size: 18px; color: #fff; background: rgba(24, 26, 31, 0.78); border: 0; border-radius: 8px; cursor: pointer; }
.pi-zoom-nav:hover:not(:disabled) { background: rgba(24, 26, 31, 0.95); }
.pi-zoom-nav:disabled { opacity: 0.3; cursor: default; }
.pi-zoom-nav.prev { left: 14px; }
.pi-zoom-nav.next { right: 14px; }
.pi-nav-btn { position: absolute; top: 50%; width: 32px; height: 44px; display: flex; align-items: center; justify-content: center; margin-top: -22px; font-size: 16px; background: rgba(255, 255, 255, 0.94); border: 1px solid var(--border-base); border-radius: 8px; box-shadow: 0 2px 8px rgba(15, 23, 42, 0.08); }
.pi-nav-btn { transition: background-color var(--motion-instant) var(--ease-std), transform 120ms var(--ease-out); }
.pi-nav-btn:active:not(:disabled) { transform: scale(0.94); }
.pi-nav-btn:disabled { opacity: 0.35; }
.pi-nav-btn.prev { left: 10px; }
.pi-nav-btn.next { right: 10px; }
.pi-stage-meta { position: absolute; right: 12px; bottom: 10px; padding: 3px 8px; font-size: 11px; color: var(--text-secondary); background: rgba(255, 255, 255, 0.92); border: 1px solid var(--border-base); border-radius: 6px; }
.pi-sideform { display: flex; flex-direction: column; overflow-y: auto; padding: 14px 18px 12px; background: var(--bg-surface); border-left: 1px solid var(--border-base); }
.pi-sf-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 12px; padding-bottom: 10px; border-bottom: 1px solid var(--border-subtle); }
.pi-sf-head b { font-size: 14px; }
.pi-side-note { padding: 14px 0; font-size: 12px; color: var(--text-tertiary); }
.pi-side-note.cur, .pi-side-note.done { display: flex; flex-direction: column; gap: 3px; padding: 10px 12px; border-radius: 8px; }
.pi-side-note.cur { color: var(--accent); background: #f4f9ff; border: 1px solid var(--accent-border); }
.pi-side-note.done { color: var(--ok); background: var(--ok-bg); border: 1px solid var(--ok-border); }
.pi-side-note span { font-size: 11px; color: var(--text-secondary); font-family: var(--mono); }
.rule-line { display: flex; align-items: center; gap: 4px; margin-top: 5px; font-size: 11px; color: var(--text-tertiary); }
.rule-line .mono { color: var(--text-secondary); }
.rule-line .mono.accent { font-weight: 600; color: var(--accent); }
.default-box.bad { color: var(--err); background: var(--err-bg); border: 1px solid var(--err-border); }
.default-box .dv { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.default-box .btns { display: inline-flex; gap: 4px; flex: none; }
.out-strip { display: flex; align-items: center; gap: 6px; min-width: 0; padding: 6px 10px; font-size: 11px; color: var(--text-derived); background: var(--bg-derived); border: 1px solid var(--border-derived); border-radius: 7px; }
.out-strip .os-lbl { flex: none; font-weight: 500; color: var(--text-secondary); }
.out-strip .os-val { min-width: 0; font-family: var(--mono); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; user-select: text; }
.pi-sf-nav { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: auto; padding-top: 10px; border-top: 1px solid var(--border-subtle); }
.pi-sf-nav .tip { font-size: 11px; color: var(--text-tertiary); }
.pi-sf-nav .btns { display: inline-flex; gap: 6px; }
.pi-filmstrip { flex: none; height: 76px; display: grid; grid-auto-flow: column; grid-auto-columns: minmax(84px, 1fr); gap: 8px; padding: 8px 18px; overflow-x: auto; background: var(--bg-surface); border-top: 1px solid var(--border-base); }
.pi-film { transition: border-color 120ms var(--ease-std), box-shadow 120ms var(--ease-std), opacity 120ms var(--ease-std); position: relative; display: flex; align-items: center; justify-content: center; padding: 2px; overflow: hidden; background: #fff; border: 1.5px solid var(--border-base); border-radius: 6px; }
.pi-film img { width: 100%; height: 100%; object-fit: contain; }
.pi-film.cur { border-color: var(--accent); box-shadow: 0 0 0 2.5px rgba(0, 102, 204, 0.16); }
.pi-film.skip { opacity: 0.48; background: var(--bg-subtle); }
.pi-film-no { position: absolute; left: 3px; top: 3px; height: 15px; min-width: 15px; display: inline-flex; align-items: center; justify-content: center; padding: 0 4px; font-size: 9.5px; font-weight: 600; color: #fff; background: rgba(27, 29, 33, 0.68); border-radius: 3.5px; }
.pi-film.cur .pi-film-no { background: var(--accent); }
.pi-film-st { position: absolute; right: 3px; bottom: 3px; width: 14px; height: 14px; display: inline-flex; align-items: center; justify-content: center; font-size: 9px; font-weight: 700; border-radius: 50%; }
.pi-film-st.ok { color: #fff; background: var(--ok); }
.pi-film-st.skip { color: #fff; background: #8b93a3; }
.pi-film-st.err { color: #fff; background: var(--err); }
.pi-film-st.todo { background: #fff; border: 1.5px solid var(--border-strong); }

/* 完成态卡片 */
.pi-done-card { animation: card-rise var(--motion-base) var(--ease-out) both; animation-delay: calc(min(var(--i, 0), 5) * 36ms); }
@keyframes card-rise { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
.pi-done-card { display: flex; flex-direction: column; min-width: 0; overflow: hidden; background: var(--bg-surface); border: 1px solid var(--border-base); border-radius: 10px; box-shadow: 0 1px 4px rgba(15, 23, 42, 0.05); }
.pi-done-card.next-hl { border-color: var(--accent); box-shadow: 0 0 0 2px rgba(0, 102, 204, 0.14); }
.pi-done-thumb { height: 110px; padding: 7px 9px; background: #eceef2; border-bottom: 1px solid var(--border-subtle); }
.pi-done-thumb img { width: 100%; height: 100%; object-fit: contain; background: #fff; border: 1px solid #d8dce3; border-radius: 5px; }
.pi-done-meta { display: flex; flex-direction: column; gap: 6px; padding: 10px 11px 11px; }
.pi-done-r1 { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.pi-done-r1 b { min-width: 0; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pi-done-r2 { font-family: var(--mono); font-size: 10.5px; color: var(--text-tertiary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pi-done-act .from { font-size: 10.5px; color: var(--text-tertiary); }

/* 底栏 */
.pi-foot { flex: none; height: 52px; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 0 18px; background: var(--bg-surface); border-top: 1px solid var(--border-subtle); }
.pi-foot-sum { display: flex; align-items: center; gap: 10px; min-width: 0; font-size: 12px; color: var(--text-secondary); overflow: hidden; white-space: nowrap; }
.pi-foot-sum b { color: var(--text-primary); }
.pi-foot-sum .err-pill { display: inline-flex; align-items: center; height: 22px; padding: 0 8px; font-size: 11.5px; font-weight: 600; color: var(--err); background: var(--err-bg); border: 1px solid var(--err-border); border-radius: 5px; }
.pi-foot-sum .sub-rule { padding-left: 10px; font-size: 11px; color: var(--text-tertiary); border-left: 1px solid var(--border-base); }
.pi-foot-acts { display: flex; align-items: center; gap: 8px; flex: none; }

@media (max-width: 959px) {
  .pi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .pi-preview-split { grid-template-columns: minmax(0, 1fr) 280px; }
  .pi-foot-sum .sub-rule { display: none; }
}
</style>
