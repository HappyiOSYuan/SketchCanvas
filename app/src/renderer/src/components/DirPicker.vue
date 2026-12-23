<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import TreeRow from './TreeRow.vue';
import { t } from '../lib/i18n';
import type { TreeItem } from './TreeRow.vue';

const props = defineProps<{ repo: string; initial: string }>();
const emit = defineEmits<{ pick: [rel: string]; close: [] }>();

const root = reactive<TreeItem>({ name: 'Modules', rel: 'Modules', children: null, open: false });
const selected = ref(props.initial || 'Modules');
const load = (rel: string) => window.sa.listTrunkDirs(props.repo, rel);

onMounted(async () => {
  root.children = (await load('Modules')).map((n) => ({ name: n, rel: `Modules/${n}`, children: null, open: false }));
  root.open = true;
});

/** 新建文件夹只在内存里记路径，不会真的在 trunk 里建目录。 */
async function addFolder(parent: TreeItem, name: string) {
  if (parent.children === null) parent.children = (await load(parent.rel)).map((n) => ({ name: n, rel: `${parent.rel}/${n}`, children: null, open: false }));
  if (!parent.children.some((c) => c.name === name)) {
    parent.children.push({ name, rel: `${parent.rel}/${name}`, children: [], open: false, isNew: true });
  }
  parent.open = true;
  selected.value = `${parent.rel}/${name}`;
}
</script>

<template>
  <div class="modal-mask" @click.self="emit('close')" @keydown.esc="emit('close')">
    <div class="modal" role="dialog" :aria-label="t('选择新页面代码目录')">
      <header>{{ t('选择新页面代码目录') }}<small>{{ t('只列 trunk 的 Modules/ 下的目录；新建的文件夹只记路径，不会真的建目录。') }}</small></header>
      <div class="tree">
        <TreeRow :item="root" :depth="0" :selected="selected" :load="load" @select="selected = $event" @add-folder="addFolder" />
      </div>
      <footer>
        <span class="sel-path" :title="selected">{{ selected }}</span>
        <button class="btn" @click="emit('close')">{{ t('取消') }}</button>
        <button class="btn primary" @click="emit('pick', selected)">{{ t('选择') }}</button>
      </footer>
    </div>
  </div>
</template>
