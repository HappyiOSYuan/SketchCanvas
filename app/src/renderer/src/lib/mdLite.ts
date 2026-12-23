/** 更新说明用的最小 Markdown：解析成数据，不产出 HTML。链接只认 https。 */

export type Inline = { t: 'text' | 'code' | 'b' | 'i'; text: string } | { t: 'a'; text: string; href: string };
export type Block =
  | { t: 'h'; inline: Inline[] }
  | { t: 'ul' | 'ol'; items: Inline[][] }
  | { t: 'p'; inline: Inline[] }
  | { t: 'pre'; text: string }
  | { t: 'table'; head: Inline[][]; rows: Inline[][][] };

export function inline(src: string): Inline[] {
  const out: Inline[] = [];
  let rest = src.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  const re = /`([^`]+)`|\*\*([^*]+)\*\*|__([^_]+)__|\[([^\]]+)\]\(([^)\s]+)[^)]*\)|(?<![\w*])\*([^*\s][^*]*)\*(?!\w)|(?<![\w_])_([^_\s][^_]*)_(?!\w)/;
  while (rest) {
    const m = re.exec(rest);
    if (!m) {
      out.push({ t: 'text', text: rest });
      break;
    }
    if (m.index > 0) out.push({ t: 'text', text: rest.slice(0, m.index) });
    if (m[1] !== undefined) out.push({ t: 'code', text: m[1] });
    else if (m[2] !== undefined || m[3] !== undefined) out.push({ t: 'b', text: m[2] ?? m[3] });
    else if (m[4] !== undefined) {
      if (/^https:\/\//i.test(m[5])) out.push({ t: 'a', text: m[4], href: m[5] });
      else out.push({ t: 'text', text: m[4] });
    } else out.push({ t: 'i', text: m[6] ?? m[7] });
    rest = rest.slice(m.index + m[0].length);
  }
  return out;
}

const cells = (line: string): string[] => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
const isSep = (line: string) => /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(line);
const LIST = /^\s*([-*+]|\d+[.)])\s+(.*)$/;

export function parseMd(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  const isTableAt = (i: number) => lines[i].includes('|') && i + 1 < lines.length && isSep(lines[i + 1]);
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    if (/^\s*```/.test(line)) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) body.push(lines[i++]);
      i++;
      blocks.push({ t: 'pre', text: body.join('\n') });
      continue;
    }
    const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (h) {
      blocks.push({ t: 'h', inline: inline(h[2]) });
      i++;
      continue;
    }
    if (isTableAt(i)) {
      const head = cells(line).map(inline);
      i += 2;
      const rows: Inline[][][] = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(cells(lines[i++]).map(inline));
      blocks.push({ t: 'table', head, rows });
      continue;
    }
    const li = LIST.exec(line);
    if (li) {
      const ordered = /\d/.test(li[1]);
      const items: Inline[][] = [];
      while (i < lines.length) {
        const m = LIST.exec(lines[i]);
        if (!m || /\d/.test(m[1]) !== ordered) break;
        let text = m[2];
        i++;
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !LIST.test(lines[i])) text += ` ${lines[i++].trim()}`;
        items.push(inline(text));
      }
      blocks.push({ t: ordered ? 'ol' : 'ul', items });
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|\s*```|\s*([-*+]|\d+[.)])\s+)/.test(lines[i]) && !isTableAt(i)) para.push(lines[i++].trim());
    blocks.push({ t: 'p', inline: inline(para.join(' ')) });
  }
  return blocks;
}
