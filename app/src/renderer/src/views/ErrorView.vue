<script setup lang="ts">
import type { ParseErrorInfo } from '../../../shared/api';
import ActionBtn from '../components/ActionBtn.vue';
import Icon from '../components/Icon.vue';
import { baseName } from '../../../shared/paths';
import { t } from '../lib/i18n';
import { goStart, openDir } from '../store';

const props = defineProps<{ error: ParseErrorInfo }>();
const open = () => window.sa.openInEditor(props.error.specPath);
</script>

<template>
  <div class="dotted" style="position: absolute; inset: 0" />
  <div class="island left">
    <Icon name="folder-open" /><span class="name">{{ baseName(error.dir) }}</span><span class="badge">{{ t('{n} 页', { n: 0 }) }}</span>
  </div>
  <div class="island center err">
    <Icon name="file-x" /><b>{{ t('spec.yaml 解析失败') }}</b><span v-if="error.line">{{ t('第 {line} 行第 {col} 列', { line: error.line, col: error.col ?? '' }) }}</span>
  </div>
  <div class="err-wrap">
    <div class="err-card">
      <div class="eh">
        <Icon name="circle-alert" />
        <div class="tt"><h1>{{ t('无法解析 spec.yaml，画布未加载') }}</h1><div class="p" :title="error.specPath">{{ error.specPath }}</div></div>
        <span v-if="error.line" class="badge err">{{ t('第 {line} 行 · 第 {col} 列', { line: error.line, col: error.col ?? '' }) }}</span>
      </div>
      <div class="eb">
        <div class="reason">
          <b>{{ t('解析失败原因') }}</b>
          <div class="r1"><span class="mono">{{ error.code ?? 'YAMLParseError' }}</span>{{ t('：') }}{{ error.reason }}</div>
          <div class="raw">{{ error.rawMessage }}</div>
        </div>
        <template v-if="error.context.length">
          <div class="ctx-h">{{ t('出错位置上下文（第 {from}–{to} 行）', { from: error.context[0].no, to: error.context[error.context.length - 1].no }) }}<span>{{ t('只读预览，不会改写原文件') }}</span></div>
          <div class="code">
            <template v-for="l in error.context" :key="l.no">
              <div class="ln" :class="{ hit: l.hit }"><span class="no">{{ l.no }}</span><span class="tx">{{ l.text || ' ' }}</span></div>
              <div v-if="l.hit && error.col" class="caret"><span class="no" /><span class="tx">{{ ' '.repeat(Math.max(0, error.col - 1)) }}^ {{ t('第 {col} 列', { col: error.col }) }}</span></div>
            </template>
          </div>
        </template>
        <div class="lt err-tip">{{ t('用文本编辑器改好并保存后，这里会自动重新载入；也可以点「重新载入」。画布不会改写这个文件。') }}</div>
        <div class="err-actions">
          <ActionBtn class="primary" icon="external-link" :run="open">{{ t('用文本编辑器打开') }}</ActionBtn>
          <ActionBtn icon="refresh-cw" :run="() => openDir(error.dir)">{{ t('重新载入') }}</ActionBtn>
          <span class="sp" />
          <button class="btn" @click="goStart">{{ t('返回启动页') }}</button>
        </div>
      </div>
    </div>
  </div>
</template>
