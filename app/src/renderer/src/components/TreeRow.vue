<script setup lang="ts">
import { t } from '../lib/i18n';
import { ref } from 'vue';
import Icon from './Icon.vue';

export interface TreeItem { name: string; rel: string; children: TreeItem[] | null; open: boolean; isNew?: boolean; isFile?: boolean }

const props = defineProps<{ item: TreeItem; depth: number; selected: string; load: (rel: string) => Promise<string[]>; loadFiles?: (rel: string) => Promise<string[]> }>();
const emit = defineEmits<{ select: [rel: string]; addFolder: [parent: TreeItem, name: string] }>();

const adding = ref(false);
const newName = ref('');

async function toggle() {
  const it = props.item;
  if (!it.open && it.children === null) {
    const names = await props.load(it.rel);
    const sub = (n: string) => (it.rel ? `${it.rel}/${n}` : n);
    it.children = names.map((n) => ({ name: n, rel: sub(n), children: null, open: false }));
    if (props.loadFiles) it.children.push(...(await props.loadFiles(it.rel)).map((n) => ({ name: n, rel: sub(n), children: [], open: false, isFile: true })));
  }
  it.open = !it.open;
}
function commit() {
  const n = newName.value.trim();
  if (n && !/[\\/]/.test(n) && n !== '.' && n !== '..') emit('addFolder', props.item, n);
  adding.value = false;
  newName.value = '';
}
</script>

<template>
  <div>
    <div v-if="item.isFile" class="tree-row file" :class="{ sel: selected === item.rel }" :style="{ paddingLeft: depth * 14 + 18 + 'px' }">
      <span class="nm" @click="emit('select', item.rel)"><Icon name="file-text" />{{ item.name }}</span>
    </div>
    <div v-else class="tree-row" :class="{ sel: selected === item.rel }" :style="{ paddingLeft: depth * 14 + 'px' }">
      <button class="chev" :aria-label="item.open ? t('收起') : t('展开')" @click="toggle"><Icon :name="item.open ? 'chevron-down' : 'chevron-right'" /></button>
      <span class="nm" @click="emit('select', item.rel)" @dblclick="toggle"><Icon :name="item.open ? 'folder-open' : 'folder'" />{{ item.name }}<span v-if="item.isNew" class="newtag">{{ t('新建 · 只记路径') }}</span></span>
      <button v-if="selected === item.rel && !loadFiles" class="btn sm" @click="adding = true"><Icon name="folder-plus" />{{ t('新建文件夹') }}</button>
    </div>
    <div v-if="adding" class="tree-new" :style="{ paddingLeft: (depth + 1) * 14 + 18 + 'px' }">
      <input v-model="newName" class="input" style="height: 26px" :placeholder="t('文件夹名')" autofocus @keydown.enter="commit" @keydown.esc="adding = false" />
      <button class="btn sm primary" @click="commit">{{ t('添加') }}</button>
    </div>
    <template v-if="item.open && item.children">
      <TreeRow v-for="c in item.children" :key="c.rel" :item="c" :depth="depth + 1" :selected="selected" :load="load" :load-files="loadFiles" @select="emit('select', $event)" @add-folder="(p, n) => emit('addFolder', p, n)" />
    </template>
  </div>
</template>
