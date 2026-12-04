import { parseMmReadOnly } from './xml';

export type MapField = 'title' | 'details' | 'note' | 'tags';
export interface MapTarget { path: string; id: string | null; branch: number[]; revision: string; field: MapField }
export interface MapTextRecord extends MapTarget { start: number; end: number; text: string }
export interface MapOccurrence { start: number; end: number; xmlStart: number; xmlEnd: number; target: MapTarget; link?: string; label?: string; embed?: boolean; tag?: string }
export interface MapRecord { path: string; xml: string; revision: string; text: string; fields: MapTextRecord[]; links: MapOccurrence[]; tags: MapOccurrence[] }
interface Source { value: string; start: number; end: number; literal?: boolean }
interface ElementSource { name: string; attrs: Record<string, Source>; children: (ElementSource | Source)[]; start: number; end: number }
interface Decoded { text: string; starts: number[]; ends: number[]; code: boolean[] }

export function revisionOf(text: string) {
  let a = 2166136261, b = 5381;
  for (let i = 0; i < text.length; i++) { a = Math.imul(a ^ text.charCodeAt(i), 16777619); b = Math.imul(b, 33) ^ text.charCodeAt(i); }
  return `${text.length}:${a >>> 0}:${b >>> 0}`;
}
/** XML is validated separately; this scanner retains the original UTF-16 spans. */
function scan(xml: string): ElementSource {
  const root: ElementSource = { name: '', attrs: {}, children: [], start: 0, end: xml.length }, stack = [root];
  const tokens = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE(?:[^>\[]|\[[\s\S]*?\])*?>|<\/?[\w:.-]+(?:"[^"]*"|'[^']*'|[^'">])*?>|[^<]+/g;
  for (const m of xml.matchAll(tokens)) {
    const value = m[0], start = m.index!, parent = stack[stack.length - 1];
    if (value.startsWith('<![CDATA[')) { parent.children.push({ value: value.slice(9, -3), start: start + 9, end: start + value.length - 3, literal: true }); continue; }
    if (/^<[!?]/.test(value)) continue;
    if (value.startsWith('</')) { const el = stack.pop()!; el.end = start + value.length; continue; }
    if (value.startsWith('<')) {
      const name = /^<([^\s/>]+)/.exec(value)![1], attrs: Record<string, Source> = {};
      const attr = /([^\s=<>]+)\s*=\s*(["'])([\s\S]*?)\2/g;
      for (const a of value.matchAll(attr)) {
        const pos = start + a.index! + a[0].indexOf(a[2]) + 1;
        attrs[a[1]] = { value: a[3], start: pos, end: pos + a[3].length };
      }
      const el: ElementSource = { name: name.toLowerCase(), attrs, children: [], start, end: start + value.length };
      parent.children.push(el); if (!value.endsWith('/>')) stack.push(el);
    } else parent.children.push({ value, start, end: start + value.length });
  }
  return root;
}
const elements = (el: ElementSource) => el.children.filter((c): c is ElementSource => 'name' in c);
function decoded(source: Source, code = false): Decoded {
  const out: Decoded = { text: '', starts: [], ends: [], code: [] };
  for (const m of source.value.matchAll(source.literal ? /[\s\S]/g : /&(?:#x[\da-f]+|#\d+|[\w]+);|[\s\S]/gi)) {
    const raw = m[0]; let value = raw;
    if (raw.startsWith('&') && !source.literal) { const el = document.createElement('textarea'); el.innerHTML = raw; value = el.value; }
    out.text += value;
    for (let i = 0; i < value.length; i++) { out.starts.push(source.start + m.index!); out.ends.push(source.start + m.index! + raw.length); out.code.push(code); }
  }
  return out;
}
const attrText = (el: ElementSource, key: string) => el.attrs[key] ? decoded(el.attrs[key]).text : '';
function append(out: Decoded, next: Decoded) { out.text += next.text; out.starts.push(...next.starts); out.ends.push(...next.ends); out.code.push(...next.code); }
function breakLine(out: Decoded, offset: number) {
  if (out.text && !out.text.endsWith('\n')) append(out, { text: '\n', starts: [offset], ends: [offset], code: [false] });
}
function htmlText(el: ElementSource, out: Decoded, anchors: { source: Source; start: number; end: number }[], inCode = false) {
  if (['head', 'script', 'style'].includes(el.name)) return;
  if (/^(p|div|tr|li|h[1-6]|pre)$/.test(el.name)) breakLine(out, el.start);
  const code = inCode || ['code', 'pre'].includes(el.name), start = out.text.length;
  for (const c of el.children) {
    if ('name' in c) htmlText(c, out, anchors, code);
    else {
      const d = decoded(c, code);
      if (!code && /^\s+$/.test(d.text) && /[\r\n]/.test(d.text)) continue;
      append(out, d);
    }
  }
  if (el.name === 'a' && el.attrs.href && !code) anchors.push({ source: el.attrs.href, start, end: out.text.length });
  if (/^(p|div|br|tr|td|th|li|h[1-6]|pre)$/.test(el.name)) breakLine(out, el.end);
}
export function validTag(tag: string) { return /^#[\p{L}\p{N}_\/-]+$/u.test(tag) && /[\p{L}_\/-]/u.test(tag) && !tag.endsWith('/') && !tag.includes('//'); }
function vaultLink(link: string) { return !!link && !/^(?:[a-z][\w+.-]*:|#|\/\/)/i.test(link); }

export function extractMap(path: string, xml: string): MapRecord {
  parseMmReadOnly(xml);
  const tree = scan(xml), map = elements(tree).find(e => e.name === 'map')!;
  const revision = revisionOf(xml), record: MapRecord = { path, xml, revision, text: '', fields: [], links: [], tags: [] };
  const nodes: { node: ElementSource; branch: number[] }[] = [];
  const visit = (node: ElementSource, branch: number[]) => {
    nodes.push({ node, branch }); elements(node).filter(c => c.name === 'node').forEach((c, i) => visit(c, [...branch, i]));
  };
  elements(map).filter(c => c.name === 'node').forEach((c, i) => visit(c, [i]));
  const ids = new Map<string, number>();
  for (const { node } of nodes) { const id = attrText(node, 'ID'); if (id) ids.set(id, (ids.get(id) || 0) + 1); }
  for (const { node, branch } of nodes) {
    const id = attrText(node, 'ID');
    for (const field of ['title', 'details', 'note', 'tags'] as MapField[]) {
      const target: MapTarget = { path, id: ids.get(id) === 1 ? id : null, branch, revision, field };
      const content: Decoded = { text: '', starts: [], ends: [], code: [] }, anchors: { source: Source; start: number; end: number }[] = [];
      const type = field === 'title' ? 'NODE' : field.toUpperCase();
      const rich = elements(node).find(c => c.name === 'richcontent' && attrText(c, 'TYPE') === type);
      if (field === 'tags' && node.attrs.TAGS) append(content, decoded(node.attrs.TAGS));
      else if (rich) htmlText(rich, content, anchors);
      else if (field === 'title' && node.attrs.TEXT) append(content, decoded(node.attrs.TEXT));
      if (!content.text && field === 'title' && node.attrs.LINK) append(content, decoded(node.attrs.LINK));
      if (!content.text) continue;
      const base = record.text.length;
      const occurrence = (start: number, end: number, source?: Source): MapOccurrence => ({ target, start: base + start, end: base + Math.max(start + 1, end),
        xmlStart: source?.start ?? content.starts[start] ?? node.start, xmlEnd: source?.end ?? content.ends[Math.max(start, end - 1)] ?? node.end });
      const blocked = [...content.code];
      const block = (start: number, end: number) => { for (let i = start; i < end; i++) blocked[i] = true; };
      for (const m of content.text.matchAll(/```[^\n]*\n[\s\S]*?(?:```|$)|~~~[^\n]*\n[\s\S]*?(?:~~~|$)|(`+)[^`]*?\1/g)) block(m.index!, m.index! + m[0].length);
      if (field !== 'tags') {
        for (const m of content.text.matchAll(/(!?)\[\[([^\]\n]+)\]\]/g)) {
          const start = m.index!, end = start + m[0].length, [link, ...alias] = m[2].split('|');
          if (!blocked[start] && vaultLink(link.trim())) record.links.push({ ...occurrence(start, end), link: link.trim(), label: alias.join('|') || link, embed: !!m[1] });
          block(start, end);
        }
        for (const m of content.text.matchAll(/(!?)\[([^\]\n]*)\]\(\s*(?:<([^>]+)>|([^\s)]+))(?:\s+"[^"]*")?\s*\)/g)) {
          const start = m.index!, end = start + m[0].length, link = m[3] || m[4];
          if (!blocked[start] && vaultLink(link)) record.links.push({ ...occurrence(start, end), link, label: m[2], embed: !!m[1] });
          block(start, end);
        }
        for (const a of anchors) {
          const link = decoded(a.source).text;
          if (vaultLink(link)) record.links.push({ ...occurrence(a.start, a.end, a.source), link, label: content.text.slice(a.start, a.end) });
          block(a.start, a.end);
        }
        if (field === 'title' && node.attrs.LINK) {
          const link = attrText(node, 'LINK');
          if (vaultLink(link)) record.links.push({ ...occurrence(0, content.text.length, node.attrs.LINK), link, label: content.text });
        }
        for (const m of content.text.matchAll(/(?:https?:\/\/|www\.)[^\s]+/gi)) block(m.index!, m.index! + m[0].length);
        for (const m of content.text.matchAll(/(^|[\s(\[{])((?:#[\p{L}\p{N}_/-]+))/gu)) {
          const start = m.index! + m[1].length, tag = m[2];
          if (!blocked[start] && validTag(tag)) record.tags.push({ ...occurrence(start, start + tag.length), tag });
        }
      } else {
        for (const m of content.text.matchAll(/[^\r\n]+/g)) {
          const name = m[0].trim(), tag = name.startsWith('#') ? name : '#' + name;
          if (validTag(tag)) record.tags.push({ ...occurrence(m.index!, m.index! + m[0].length), tag });
        }
      }
      record.fields.push({ ...target, start: base, end: base + content.text.length, text: content.text });
      record.text += content.text + '\n\n';
    }
  }
  return record;
}

export function targetAt(record: MapRecord, content: string, ranges: unknown): MapTarget | null {
  if (record.text !== content || !Array.isArray(ranges)) return null;
  const first = ranges[0];
  if (!Array.isArray(first) || !Number.isInteger(first[0])) return null;
  return record.fields.find(f => f.start <= first[0] && f.end > first[0]) || null;
}