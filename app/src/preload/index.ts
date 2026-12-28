import { contextBridge, ipcRenderer } from 'electron';
import type { LangState, MenuAction, SaApi, UpdateSnapshot } from '../shared/api';

const api: SaApi = {
  recentList: () => ipcRenderer.invoke('recent:list'),
  recentRemove: (dir) => ipcRenderer.invoke('recent:remove', dir),
  recentTrash: (dir) => ipcRenderer.invoke('recent:trash', dir),
  chooseDirectory: (title, defaultPath) => ipcRenderer.invoke('dialog:chooseDirectory', title, defaultPath),
  chooseFile: (title, extensions) => ipcRenderer.invoke('dialog:chooseFile', title, extensions),
  openPackage: (dir) => ipcRenderer.invoke('pkg:open', dir),
  createPackage: (args) => ipcRenderer.invoke('pkg:create', args),
  checkRepo: (repo) => ipcRenderer.invoke('trunk:check', repo),
  createPackageWithPages: (args, pngs, batch, batchPage) => ipcRenderer.invoke('pkg:createWithPages', args, pngs, batch, batchPage),
  peekInbox: (dir) => ipcRenderer.invoke('pkg:peekInbox', dir),
  clearInboxItem: (dir, file) => ipcRenderer.invoke('pkg:clearInboxItem', dir, file),
  discardUnsaved: (dir) => ipcRenderer.invoke('pkg:discardUnsaved', dir),
  recentThumb: (dir) => ipcRenderer.invoke('recent:thumb', dir),
  listTrunkDirs: (repo, rel) => ipcRenderer.invoke('trunk:listDirs', repo, rel),
  listTrunkPickDirs: (repo, rel) => ipcRenderer.invoke('trunk:listPickDirs', repo, rel),
  listTrunkFiles: (repo, rel) => ipcRenderer.invoke('trunk:listFiles', repo, rel),
  readTrunkClasses: (repo, rel) => ipcRenderer.invoke('trunk:readClasses', repo, rel),
  save: (dir, canvas, specText) => ipcRenderer.invoke('pkg:save', dir, canvas, specText),
  checkText: (dir, text) => ipcRenderer.invoke('pkg:checkText', dir, text),
  loadApiDoc: (dir, repo, apiDoc) => ipcRenderer.invoke('apidoc:load', dir, repo, apiDoc),
  apiDocDiff: (dir, repo, specText, newSource) => ipcRenderer.invoke('apidoc:diff', dir, repo, specText, newSource),
  apiDocAccept: (dir, repo, source) => ipcRenderer.invoke('apidoc:accept', dir, repo, source),
  loadTests: (dir, repo, tests, sections) => ipcRenderer.invoke('tests:load', dir, repo, tests, sections),
  saveCopy: (dir, dest, canvas, specText) => ipcRenderer.invoke('pkg:saveCopy', dir, dest, canvas, specText),
  writeClipboard: (text) => ipcRenderer.invoke('clipboard:writeText', text),
  onSpecChanged: (cb) => {
    const h = (_e: unknown, t: string | null) => cb(t);
    ipcRenderer.on('spec-changed', h);
    return () => ipcRenderer.removeListener('spec-changed', h);
  },
  writeDraft: (dir, rel, data) => ipcRenderer.invoke('draft:write', dir, rel, data),
  renameDraft: (dir, from, to) => ipcRenderer.invoke('draft:rename', dir, from, to),
  readClipboardImage: () => ipcRenderer.invoke('clipboard:readImage'),
  readClipboardPages: () => ipcRenderer.invoke('clipboard:readPages'),
  renderPdf: (src) => ipcRenderer.invoke('pdf:render', src),
  ocrNavTitle: (dir, rel) => ipcRenderer.invoke('draft:ocrNavTitle', dir, rel),
  ocrWarming: () => ipcRenderer.invoke('ocr:warming'),
  ocrLines: (png) => ipcRenderer.invoke('ocr:lines', png),
  ocrLinesOfDraft: (dir, rel) => ipcRenderer.invoke('ocr:linesOfDraft', dir, rel),
  recheck: (dir) => ipcRenderer.invoke('pkg:recheck', dir),
  revealInFinder: (p) => ipcRenderer.invoke('shell:reveal', p),
  openInEditor: (p) => ipcRenderer.invoke('shell:openInEditor', p),
  setDirty: (dirty, title) => ipcRenderer.invoke('win:setDirty', dirty, title),
  setTrafficLights: (mode, shade) => ipcRenderer.invoke('win:setTrafficLights', mode, shade),
  closeNow: () => ipcRenderer.invoke('win:closeNow'),
  closeAborted: () => ipcRenderer.invoke('win:closeAborted'),
  update: {
    getState: () => ipcRenderer.invoke('update:get-state'),
    check: () => ipcRenderer.invoke('update:check'),
    download: () => ipcRenderer.invoke('update:download'),
    install: () => ipcRenderer.invoke('update:install'),
    skip: (version) => ipcRenderer.invoke('update:skip', version),
    openRelease: () => ipcRenderer.invoke('update:open-release'),
    setPrefs: (patch) => ipcRenderer.invoke('update:set-prefs', patch),
    onState: (cb) => {
      const h = (_e: unknown, s: UpdateSnapshot) => cb(s);
      ipcRenderer.on('update:state', h);
      return () => ipcRenderer.removeListener('update:state', h);
    },
  },
  onMenu: (cb) => {
    const h = (_e: unknown, a: MenuAction) => cb(a);
    ipcRenderer.on('menu', h);
    return () => ipcRenderer.removeListener('menu', h);
  },
  homeDir: () => ipcRenderer.invoke('app:homeDir'),
  getLang: () => ipcRenderer.invoke('app:getLang'),
  setLang: (pref) => ipcRenderer.invoke('app:setLang', pref),
  onLangChanged: (cb) => {
    const h = (_e: unknown, s: LangState) => cb(s);
    ipcRenderer.on('lang-changed', h);
    return () => ipcRenderer.removeListener('lang-changed', h);
  },
  prepareKickoff: (dir) => ipcRenderer.invoke('kickoff:prepare', dir),
};

contextBridge.exposeInMainWorld('sa', api);
