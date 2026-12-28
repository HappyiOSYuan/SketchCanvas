<script setup lang="ts">
import { t } from '../lib/i18n';
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { Readiness } from '../lib/readiness';
import Icon from './Icon.vue';
import ActionBtn from './ActionBtn.vue';
import UpdatePill from './UpdatePill.vue';
import { openSettings } from '../lib/updater';

const props = defineProps<{
  name: string;
  pathLabel: string;
  pages: number;
  readiness: Readiness | null;
  panelOpen: boolean;
  compact: boolean;
  dirty: boolean;
  saving: boolean;
  readOnly: boolean;
  /** 开工指令刚复制过（2 秒内） */
  copied: boolean;
  /** 需求包不在 <repo>/ModuleDocs/Specs/ 下 */
  outsideTrunk: boolean;
  /** 待文档接口：数量、徽标文字、悬停列表；没有时为 null */
  pending?: { count: number; text: string; title: string } | null;
  /** 会读写文件的操作传函数进来，按钮才能等它做完 */
  save: () => unknown;
  recheck: () => unknown;
  reveal: () => unknown;
  kickoff: () => unknown;
  home: () => unknown;
}>();
const emit = defineEmits<{ togglePanel: []; openApis: []; openFlows: []; openNotes: [] }>();

const menuOpen = ref(false);
const ok = computed(() => (props.readiness?.designErrors ?? 0) === 0);
/** 设计门从「有错」变成「通过」的那一刻，图标轻弹一次、开工按钮扩一圈绿光（只在跨过阈值时，不在刚打开时） */
const crossed = ref(false);
let crossTimer: ReturnType<typeof setTimeout> | undefined;
watch(() => (props.readiness ? ok.value : null), (now, was) => {
  if (was !== false || now !== true) return;
  crossed.value = true;
  clearTimeout(crossTimer);
  crossTimer = setTimeout(() => { crossed.value = false; }, 520);
});
onBeforeUnmount(() => clearTimeout(crossTimer));
const rest = computed(() => {
  const r = props.readiness;
  if (!r) return '';
  // 顶部只看设计门；写代码前 / 验收前的项留在待办面板里（AI 会在停点问或补）
  return props.compact ? '' : t('查看待办');
});
/** 菜单项做完再收菜单，转圈才看得见 */
async function runInMenu(fn: () => unknown) {
  try { await fn(); } finally { menuOpen.value = false; }
}
function pick(a: 'apis' | 'flows' | 'notes' | 'settings') {
  menuOpen.value = false;
  if (a === 'settings') openSettings();
  else if (a === 'apis') emit('openApis');
  else if (a === 'notes') emit('openNotes');
  else emit('openFlows');
}
const kickTitle = computed(() => {
  const n = props.readiness?.designErrors ?? 0;
  return n > 0 ? t('设计门还差 {n} 项，清零后可以复制开工指令', { n }) : t('保存并复制一句话开工指令，贴到 trunk 的 AI 会话（⇧⌘C）');
});
</script>

<template>
  <div class="island left" :class="{ compact }">
    <ActionBtn bare class="home-btn" icon="house" :title="t('回开始页：打开其他包或新建（有改动先自动保存）')" :aria-label="t('回开始页')" :run="home" />
    <span class="name">{{ name }}</span>
    <span v-if="!compact" class="path" :title="pathLabel">{{ pathLabel }}</span>
    <span class="badge">{{ t('{n} 页', { n: pages }) }}</span>
  </div>

  <div v-if="readiness" class="island center">
    <button class="capsule" :aria-expanded="panelOpen" @click="emit('togglePanel')">
      <span class="main" :class="ok ? 'ok' : 'bad'">
        <Icon :name="ok ? 'circle-check' : 'circle-alert'" :class="{ 'gate-pop': crossed }" />
        {{ ok ? t('设计门通过 · 0 错') : t('设计门 {n} 错', { n: readiness.designErrors }) }}
      </span>
      <span v-if="readiness.designWarns" class="badge warn">{{ t('{n} 警', { n: readiness.designWarns }) }}</span>
      <span v-if="rest" class="rest">{{ rest }}</span>
      <Icon name="chevron-down" class="chev" />
    </button>
    <button v-if="pending" class="badge pend" data-test="pending-badge" :title="`${pending.title}\n${t('（点击打开「接口与清单」）')}`" @click="emit('openApis')">{{ compact ? t('{n} 待文档', { n: pending.count }) : pending.text }}</button>
    <ActionBtn class="sm kick" :class="{ done: copied, 'just-ready': crossed }" :icon="copied ? 'circle-check' : 'copy'" :disabled="!ok" :title="kickTitle" :run="kickoff">
      {{ copied ? t('已复制') : compact ? t('开工指令') : t('复制开工指令') }}
    </ActionBtn>
  </div>
  <div v-if="readiness && ok && outsideTrunk" class="kick-note" role="note"><Icon name="triangle-alert" />{{ t('需求包不在 trunk 里，trunk 的 AI 可能读不到') }}</div>

  <div class="island right">
    <UpdatePill :compact="compact" />
    <div style="position: relative">
      <button class="btn" :aria-expanded="menuOpen" @click="menuOpen = !menuOpen"><Icon name="more-horizontal" />{{ t('更多') }}<Icon name="chevron-down" /></button>
      <Transition name="menu-pop">
        <div v-if="menuOpen" class="menu" @mouseleave="menuOpen = false">
          <button @click="pick('apis')"><Icon name="file-text" />{{ t('接口与清单') }}<kbd>{{ t('⌘.') }}</kbd></button>
          <button @click="pick('flows')"><Icon name="workflow" />{{ t('流程与决策') }}</button>
          <button data-test="menu-notes" @click="pick('notes')"><Icon name="file-text" />{{ t('说明条目') }}</button>
          <div class="menu-note">{{ t('可选：AI 会在写代码前问你、验收前自己补') }}</div>
          <div class="menu-sep" />
          <ActionBtn bare icon="refresh-cw" :run="() => runInMenu(recheck)">{{ t('重新检查') }}</ActionBtn>
          <ActionBtn bare icon="folder-open" :run="() => runInMenu(reveal)">{{ t('在 Finder 中显示') }}</ActionBtn>
          <div class="menu-sep" />
          <button data-test="menu-settings" @click="pick('settings')"><Icon name="settings" />{{ t('设置…') }}<kbd>{{ t('⌘,') }}</kbd></button>
        </div>
      </Transition>
    </div>
    <ActionBtn class="primary" icon="save" :busy="saving" :disabled="readOnly" :title="dirty ? t('有未保存的修改（⌘S）') : t('保存（⌘S）')" :run="save">
      {{ t('保存') }}<Transition name="dot"><span v-if="dirty" class="dirty-dot" :aria-label="t('未保存')">•</span></Transition>
    </ActionBtn>
  </div>
</template>
