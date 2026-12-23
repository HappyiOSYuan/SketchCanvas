export interface TestItem { id: string; ref?: string; text: string; section: string }

export function parseTests(md: string): TestItem[] {
  const items: TestItem[] = [];
  let inMain = false;
  let section = '';
  for (const line of md.split('\n')) {
    if (/^##\s/.test(line)) { inMain = /待审核测试描述（iOS）/.test(line); section = ''; continue; }
    if (!inMain) continue;
    const h = line.match(/^###\s+(.*?)\s*$/);
    if (h) { section = h[1]; continue; }
    const m = line.match(/^-\s*\[[ xX]\]\s*\*\*(T\d+)\*\*\s*(?:`\[([^\]]*)\]`)?\s*(.*)$/);
    if (m) items.push({ id: m[1], ref: m[2], text: m[3], section });
  }
  return items;
}

export function filterSections(items: TestItem[], sections?: string[]): TestItem[] {
  if (!Array.isArray(sections) || sections.length === 0) return items;
  return items.filter((i) => sections.some((s) => i.section.includes(s)));
}

/** "T71-T81" -> T71..T81（宽度取起点 id）；普通 id 原样返回。 */
export function expandIds(ids: string[]): string[] {
  const out: string[] = [];
  for (const raw of ids) {
    const m = String(raw).trim().match(/^([A-Za-z]*)(\d+)\s*[-~–]\s*([A-Za-z]*)(\d+)$/);
    if (!m || (m[3] && m[3] !== m[1])) { out.push(String(raw).trim()); continue; }
    const w = m[2].length;
    for (let n = Number(m[2]); n <= Number(m[4]); n++) out.push(m[1] + String(n).padStart(w, '0'));
  }
  return out;
}
