<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { apiUsage } from '../lib/apiList';
import { testRows } from '../lib/testMount';
import type { MountState, TestRow } from '../lib/testMount';
import {
  apiDocStale, appendField, appendPath, chooseApiDoc, editPath, editPathText, loadApiDoc, loadTests, openSheet, proposeApiDoc, recheck, removePathAt, requestReveal, screenIds, store,
} from '../store';
import { tildePath } from '../lib/kickoff';
import { pendingApis } from '../lib/apiPending';
import Icon from './Icon.vue';

type Seg = 'todo' | 'suggested' | 'unmounted' | 'all';
const seg = ref<Seg>('todo');
const skipping = ref<string | null>(null);
const skipReason = ref('');
const newSkip = ref<{ id: string; reason: string } | null>(null);
const closeBtn = ref<HTMLButtonElement | null>(null);
onMounted(() => closeBtn.value?.focus());

const sources = computed(() => store.spec.module?.sources ?? {});
const usage = computed(() => apiUsage(store.apiDoc, store.spec));
const usedCount = computed(() => usage.value.filter((u) => u.pages.length).length);
const rows = computed<TestRow[]>(() => testRows(store.spec, store.tests.items));
const count = (...st: MountState[]) => rows.value.filter((r) => st.includes(r.state)).length;
const shownRows = computed(() => {
  const r = rows.value;
  if (seg.value === 'todo') return r.filter((x) => x.state === 'suggested' || x.state === 'unmounted');
  if (seg.value === 'suggested') return r.filter((x) => x.state === 'suggested');
  if (seg.value === 'unmounted') return r.filter((x) => x.state === 'unmounted');
  return r;
});

interface SkipRow { where: string; path: (string | number)[]; id: string; reason: string }
const skips = computed<SkipRow[]>(() => {
  const out: SkipRow[] = [];
  const mod = store.spec.module?.tests_skip;
  (Array.isArray(mod) ? mod : []).forEach((k, i) => out.push({ where: 'module', path: ['module', 'tests_skip', i], id: String(k?.id ?? ''), reason: String(k?.reason ?? '') }));
  (Array.isArray(store.spec.screens) ? store.spec.screens : []).forEach((s, si) => {
    (Array.isArray(s?.tests_skip) ? s.tests_skip : []).forEach((k, i) => out.push({ where: s.id, path: ['screens', si, 'tests_skip', i], id: String(k?.id ?? ''), reason: String(k?.reason ?? '') }));
  });
  return out;
});

async function chooseDoc(kind: 'api_doc' | 'tests') {
  if (kind === 'api_doc') { await chooseApiDoc(); return; } // 先对比再换，见 store.chooseApiDoc
  const p = await window.sa.chooseFile('选择测试清单（.md）', ['md', 'markdown', 'txt']);
  if (!p) return;
  const home = await window.sa.homeDir();
  editPath('换测试清单', ['module', 'sources', 'tests'], tildePath(p, home));
  await loadTests();
}
/** 原地改了内容（路径没变）：查看变化并确认这一版 */
function viewChanges() { if (sources.value.api_doc) void proposeApiDoc(sources.value.api_doc, 'confirm'); }
const pendings = computed(() => pendingApis(store.spec));
function gotoPending(id: string) {
  store.ui.dialog = null;
  openSheet(id, 'api');
  requestReveal([id]);
}
async function reparse() {
  await Promise.all([loadApiDoc(), loadTests()]);
  await recheck();
}

function mount(r: TestRow, screenId: string) {
  if (!screenId) return;
  appendField(screenId, ['tests'], r.item.id, `挂测试 ${r.item.id}`);
}
function startSkip(r: TestRow) { skipping.value = r.item.id; skipReason.value = ''; }
function confirmSkip(r: TestRow) {
  const reason = skipReason.value.trim();
  if (!reason) return;
  appendPath(`跳过测试 ${r.item.id}`, ['module', 'tests_skip'], { id: r.item.id, reason });
  skipping.value = null;
}
function addSkip() {
  const n = newSkip.value;
  if (!n || !n.id.trim() || !n.reason.trim()) return;
  appendPath(`跳过测试 ${n.id.trim()}`, ['module', 'tests_skip'], { id: n.id.trim(), reason: n.reason.trim() });
  newSkip.value = null;
}
const clip = (t: string, n = 70) => (t.length > n ? `${t.slice(0, n)}…` : t);
const stateLabel: Record<MountState, string> = { mounted: '已挂', skipped: '已跳过', suggested: '程序猜测', unmounted: '未挂' };
</script>

<template>
  <div class="bigwin-mask" @click.self="store.ui.dialog = null">
    <section class="bigwin" role="dialog" aria-label="接口与清单">
      <header class="bw-head">
        <span class="bw-title"><Icon name="file-text" />接口与清单</span>
        <span class="tag">可选 · AI 会在写代码前问你、验收前自己补</span>
        <span class="src-tag">接口与测试条目均由源文件自动识别</span>
        <span class="sp" />
        <button class="btn" @click="reparse"><Icon name="refresh-cw" />重新解析源文件</button>
        <button ref="closeBtn" class="btn sm" aria-label="关闭" @click="store.ui.dialog = null"><Icon name="x" /></button>
      </header>

      <div class="bw-src">
        <div class="src-box">
          <span class="lt"><Icon name="file-text" /><b>接口文档</b><span class="mono pth" :title="store.apiDocPath || sources.api_doc">{{ sources.api_doc || '还没选' }}</span></span>
          <span v-if="store.apiDocState === 'missing'" class="tag err">文件读不到</span>
          <span v-if="apiDocStale" class="tag warn" data-test="apidoc-stale">已换版，未确认</span>
          <button v-if="apiDocStale" class="btn sm" data-test="apidoc-view" @click="viewChanges">查看变化</button>
          <button class="btn sm" @click="chooseDoc('api_doc')">{{ sources.api_doc ? '更换' : '选择' }}</button>
        </div>
        <div class="src-box">
          <span class="lt"><Icon name="list-checks" /><b>测试清单</b><span class="mono pth" :title="store.tests.path || sources.tests">{{ sources.tests || '还没选' }}</span></span>
          <span v-if="store.tests.state === 'missing'" class="tag err">文件读不到</span>
          <button class="btn sm" @click="chooseDoc('tests')">{{ sources.tests ? '更换' : '选择' }}</button>
        </div>
      </div>

      <div class="bw-main two">
        <div class="bw-col left">
          <div class="bw-cap"><span>接口文档条目（{{ usage.length }} 条 · {{ usedCount }} 条已引用）</span><span class="src-tag">文档识别</span></div>
          <div v-if="!store.apiDoc" class="bw-empty">{{ store.apiDocState === 'missing' ? '接口文档读不到，换一个文件' : '还没选接口文档' }}</div>
          <div class="bw-scroll">
            <div v-if="pendings.length" class="ap-card pend" data-test="pending-list">
              <div class="ap-top"><span class="tag pend">接口待文档</span><b>{{ pendings.length }} 个</b><span class="sp" /><span class="lt">文档到了以后在页面里「换成文档里的接口」</span></div>
              <div v-for="(p, i) in pendings" :key="i" class="ap-pages"><button class="tag mono ad-pg" @click="gotoPending(p.screen)">{{ p.screen }}</button><span class="ap-title">{{ p.purpose }}</span></div>
            </div>
            <div v-for="u in usage" :key="u.entry.endpoint + u.entry.ref" class="ap-card" :class="{ unused: !u.pages.length }">
              <div class="ap-top">
                <span class="tag mono">{{ u.entry.ref ? `#${u.entry.ref}` : '无编号' }}</span>
                <b class="mono ap-ep" :title="u.entry.endpoint">{{ u.entry.endpointName }}</b>
                <span class="sp" />
                <span v-if="u.entry.methodKnown" class="derived sm">{{ u.entry.method }}</span>
                <span v-else class="derived sm unk">文档未给出</span>
              </div>
              <div v-if="u.entry.title" class="ap-title" :title="u.entry.title">{{ u.entry.title }}</div>
              <div class="ap-pages">
                <template v-if="u.pages.length"><span class="lt">引用页：</span><span v-for="p in u.pages" :key="p" class="tag mono" :title="p">{{ p }}</span></template>
                <span v-else class="lt">还没有页面引用这个接口</span>
              </div>
            </div>
          </div>
        </div>

        <div class="bw-col right">
          <div class="bw-block grow">
            <div class="bw-cap">
              <span>测试条目挂载确认<span class="lt">（验收前才拦 · 已处理 {{ count('mounted', 'skipped') }} / 共 {{ rows.length }} 条）</span></span>
              <span class="seg">
                <button :class="{ on: seg === 'todo' }" @click="seg = 'todo'">待处理 {{ count('suggested', 'unmounted') }}</button>
                <button :class="{ on: seg === 'suggested' }" @click="seg = 'suggested'">有建议 {{ count('suggested') }}</button>
                <button :class="{ on: seg === 'unmounted' }" @click="seg = 'unmounted'">未挂 {{ count('unmounted') }}</button>
                <button :class="{ on: seg === 'all' }" @click="seg = 'all'">全部 {{ rows.length }}</button>
              </span>
            </div>
            <div v-if="store.tests.state !== 'ok'" class="bw-empty">{{ store.tests.state === 'missing' ? '测试清单读不到，换一个文件' : '还没选测试清单（验收前再选也行）' }}</div>
            <div v-else class="bw-table">
              <div class="tr th"><span class="c-id">编号</span><span class="c-tx">清单原文（文档识别）</span><span class="c-st">挂载状态</span><span class="c-ac">确认或调整</span></div>
              <div class="bw-scroll">
                <div v-if="!shownRows.length" class="bw-empty small">这一栏没有条目</div>
                <div v-for="r in shownRows" :key="r.item.id" class="tr" :class="r.state">
                  <span class="c-id mono">{{ r.item.id }}</span>
                  <span class="c-tx" :title="`${r.item.section}：${r.item.text}`">{{ clip(r.item.text, 90) }}</span>
                  <span class="c-st">
                    <span class="stag" :class="r.state">{{ stateLabel[r.state] }}</span>
                    <span v-if="r.where" class="mono wh" :title="r.where">{{ r.where === 'module' ? '本模块' : r.where }}</span>
                    <small v-if="r.reasons.length" :title="r.reasons.join('；')">依据：{{ clip(r.reasons[0], 30) }}</small>
                  </span>
                  <span class="c-ac">
                    <template v-if="skipping === r.item.id">
                      <input class="input mini" v-model="skipReason" placeholder="跳过原因（必填，写出处）" autofocus @keydown.enter.prevent="confirmSkip(r)" />
                      <button class="btn sm primary" :disabled="!skipReason.trim()" @click="confirmSkip(r)">确定</button>
                      <button class="btn sm" @click="skipping = null">取消</button>
                    </template>
                    <template v-else-if="r.state === 'suggested' || r.state === 'unmounted'">
                      <button v-if="r.state === 'suggested' && r.where" class="btn sm primary" @click="mount(r, r.where)"><Icon name="check" />确认</button>
                      <select class="input mini" :value="''" :aria-label="r.state === 'suggested' ? '改页' : '挂到页面'" @change="mount(r, ($event.target as HTMLSelectElement).value)">
                        <option value="" disabled>{{ r.state === 'suggested' ? '改页…' : '挂到页面…' }}</option>
                        <option v-for="id in screenIds" :key="id" :value="id">{{ id }}</option>
                      </select>
                      <button class="btn sm" @click="startSkip(r)">跳过</button>
                    </template>
                    <span v-else class="lt">—</span>
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div class="bw-block">
            <div class="bw-cap">
              <span>明确不做的测试条目 <span class="mono lt">tests_skip · {{ skips.length }} 项</span></span>
              <button class="btn sm" @click="newSkip = { id: '', reason: '' }"><Icon name="plus" />新增跳过项</button>
            </div>
            <div class="bw-table small">
              <div class="tr th"><span class="c-id wide">测试编号</span><span class="c-rs">跳过原因（用户填写 · 验收前放行的依据）</span><span class="c-del" /></div>
              <div class="skip-list">
                <div v-if="newSkip" class="tr">
                  <span class="c-id wide"><input v-model="newSkip.id" class="input mini mono" placeholder="T08 或 T71-T81" /></span>
                  <span class="c-rs"><input v-model="newSkip.reason" class="input mini" placeholder="原因（必填，写出处）" @keydown.enter.prevent="addSkip" /></span>
                  <span class="c-del"><button class="btn sm primary" :disabled="!newSkip.id.trim() || !newSkip.reason.trim()" @click="addSkip">添加</button><button class="btn sm" aria-label="取消" @click="newSkip = null"><Icon name="x" /></button></span>
                </div>
                <div v-for="k in skips" :key="k.path.join('.')" class="tr">
                  <span class="c-id wide mono" :title="k.where === 'module' ? '本模块' : `页面 ${k.where}`">{{ k.id }}<small v-if="k.where !== 'module'">{{ k.where }}</small></span>
                  <span class="c-rs"><input class="input mini" :class="{ bad: !k.reason.trim() }" :value="k.reason" placeholder="必填：为什么不做、出处" :title="k.reason" @input="editPathText(`跳过原因 ${k.id}`, [...k.path, 'reason'], ($event.target as HTMLInputElement).value, { keepEmpty: true })" /></span>
                  <span class="c-del"><button class="btn sm" aria-label="删除这一项" @click="removePathAt(`取消跳过 ${k.id}`, k.path.slice(0, -1), k.path[k.path.length - 1] as number)"><Icon name="trash-2" /></button></span>
                </div>
                <div v-if="!skips.length && !newSkip" class="bw-empty small">没有跳过项</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>
