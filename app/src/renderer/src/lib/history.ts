export type Positions = Record<string, { x: number; y: number }>;
export interface Snap { text: string; positions: Positions }
export interface FileMove { from: string; to: string }
export interface HistEntry {
  label: string;
  before: Snap;
  after: Snap;
  /** 这一步改过的草稿图文件名（撤销时反向改回） */
  files?: FileMove[];
  /** 同一个 key 的连续小改动（逐字输入）合并成一步 */
  key?: string;
  t: number;
}

/** 补丁栈：每一步记前后两份快照（spec 文本 + 节点位置）；撤销 = 回到 before，重做 = 回到 after。 */
export class History {
  undoStack: HistEntry[] = [];
  redoStack: HistEntry[] = [];
  constructor(private limit = 100, private mergeMs = 1200) {}

  push(e: HistEntry): void {
    const last = this.undoStack[this.undoStack.length - 1];
    if (e.key && last && last.key === e.key && e.t - last.t < this.mergeMs) {
      last.after = e.after;
      last.t = e.t;
      if (e.files) last.files = [...(last.files ?? []), ...e.files];
    } else {
      this.undoStack.push(e);
      if (this.undoStack.length > this.limit) this.undoStack.shift();
    }
    this.redoStack = [];
  }

  takeUndo(): HistEntry | undefined {
    const e = this.undoStack.pop();
    if (e) this.redoStack.push(e);
    return e;
  }

  takeRedo(): HistEntry | undefined {
    const e = this.redoStack.pop();
    if (e) this.undoStack.push(e);
    return e;
  }

  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }
  clear() { this.undoStack = []; this.redoStack = []; }
}
