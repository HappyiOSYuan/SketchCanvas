<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Readiness } from '../lib/readiness';
import Icon from './Icon.vue';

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
}>();
const emit = defineEmits<{ togglePanel: []; save: []; recheck: []; reveal: []; kickoff: []; openApis: []; openFlows: [] }>();

const menuOpen = ref(false);
const ok = computed(() => (props.readiness?.designErrors ?? 0) === 0);
const rest = computed(() => {
  const r = props.readiness;
  if (!r) return '';
  return props.compact ? `代码前 ${r.codeExtra} · 验收前 ${r.acceptExtra}` : `写代码前还要问 ${r.codeExtra} 项 · 验收前 ${r.acceptExtra} 项`;
});
function pick(a: 'recheck' | 'reveal' | 'apis' | 'flows') {
  menuOpen.value = false;
  if (a === 'recheck') emit('recheck');
  else if (a === 'reveal') emit('reveal');
  else if (a === 'apis') emit('openApis');
  else emit('openFlows');
}
const kickTitle = computed(() => {
  const n = props.readiness?.designErrors ?? 0;
  return n > 0 ? `设计门还差 ${n} 项，清零后可以复制开工指令` : '保存并复制一句话开工指令，贴到 trunk 的 AI 会话（⇧⌘C）';
});
</script>

<template>
  <div class="island left" :class="{ compact }">
    <Icon name="folder-open" />
    <span class="name">{{ name }}</span>
    <span v-if="!compact" class="path" :title="pathLabel">{{ pathLabel }}</span>
    <span class="badge">{{ pages }} 页</span>
  </div>

  <div v-if="readiness" class="island center">
    <button class="capsule" :aria-expanded="panelOpen" @click="emit('togglePanel')">
      <span class="main" :class="ok ? 'ok' : 'bad'">
        <Icon :name="ok ? 'circle-check' : 'circle-alert'" />
        {{ ok ? '设计门通过 · 0 错' : `设计门 ${readiness.designErrors} 错` }}
      </span>
      <span v-if="readiness.designWarns" class="badge warn">{{ readiness.designWarns }} 警</span>
      <span class="rest">{{ rest }}</span>
      <Icon name="chevron-down" />
    </button>
    <button class="btn sm kick" :class="{ done: copied }" :disabled="!ok" :title="kickTitle" @click="emit('kickoff')">
      <Icon :name="copied ? 'circle-check' : 'copy'" />{{ copied ? '已复制' : compact ? '开工指令' : '复制开工指令' }}
    </button>
  </div>
  <div v-if="readiness && ok && outsideTrunk" class="kick-note" role="note"><Icon name="triangle-alert" />需求包不在 trunk 里，trunk 的 AI 可能读不到</div>

  <div class="island right">
    <div style="position: relative">
      <button class="btn" :aria-expanded="menuOpen" @click="menuOpen = !menuOpen"><Icon name="more-horizontal" />更多<Icon name="chevron-down" /></button>
      <div v-if="menuOpen" class="menu" @mouseleave="menuOpen = false">
        <button @click="pick('apis')"><Icon name="file-text" />接口与清单<kbd>⌘.</kbd></button>
        <button @click="pick('flows')"><Icon name="workflow" />流程与决策</button>
        <div class="menu-note">非必填，写代码前 / 验收前用</div>
        <div class="menu-sep" />
        <button @click="pick('recheck')"><Icon name="refresh-cw" />重新检查</button>
        <button @click="pick('reveal')"><Icon name="folder-open" />在 Finder 中显示</button>
      </div>
    </div>
    <button class="btn primary" :disabled="readOnly || saving" :title="dirty ? '有未保存的修改（⌘S）' : '保存（⌘S）'" @click="emit('save')">
      <Icon name="save" />保存<span v-if="dirty" aria-label="未保存">•</span>
    </button>
  </div>
</template>
