import { Plugin, TFile, CachedMetadata } from 'obsidian';
import { extractMap, MapRecord, MapOccurrence } from './mm/indexProjection';

/** Saved-file index only. No editor, recovery, or vault-writing dependencies. */
export class NativeMapIndex {
  entries = new Map<string, MapRecord>();
  reverse = new Map<string, { record: MapRecord; occurrence: MapOccurrence }[]>();
  private listeners = new Set<() => void>();
  private revisions = new Map<string, number>();
  private pending = new Set<string>();
  private running = false;
  private disposed = false;
  constructor(private plugin: Plugin) {
    const { vault, workspace, metadataCache } = plugin.app;
    const refresh = (file: any) => { if (file instanceof TFile && file.extension === 'mm') this.schedule(file.path); };
    plugin.registerEvent(vault.on('create', file => { refresh(file); this.resolve(); }));
    plugin.registerEvent(vault.on('modify', refresh));
    plugin.registerEvent(vault.on('delete', file => { this.remove(file.path); this.resolve(); }));
    plugin.registerEvent(vault.on('rename', (file, old) => { this.remove(old); refresh(file); this.resolve(); }));
    plugin.registerEvent(metadataCache.on('resolved', () => this.resolve(false)));
    workspace.onLayoutReady(() => { if (!this.disposed) for (const file of vault.getFiles()) refresh(file); });
    plugin.register(() => { this.disposed = true; this.pending.clear(); this.entries.clear(); this.reverse.clear(); this.listeners.clear(); });
  }
  isIgnored(path: string) { return !!(this.plugin.app.metadataCache as any).isUserIgnored?.(path); }
  records() { return [...this.entries.values()].filter(r => !this.isIgnored(r.path)); }
  get(path: string) { return this.isIgnored(path) ? undefined : this.entries.get(path); }
  subscribe(fn: () => void) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  private notify() { if (!this.disposed) for (const fn of this.listeners) fn(); }
  private remove(path: string) {
    this.revisions.set(path, (this.revisions.get(path) || 0) + 1);
    this.pending.delete(path); this.entries.delete(path);
  }
  schedule(path: string) {
    this.revisions.set(path, (this.revisions.get(path) || 0) + 1);
    this.pending.add(path);
    if (!this.running) { this.running = true; queueMicrotask(() => void this.drain()); }
  }
  private async drain() {
    const { vault } = this.plugin.app;
    try {
      while (!this.disposed && this.pending.size) {
        const path = this.pending.values().next().value as string;
        this.pending.delete(path);
        const revision = this.revisions.get(path), file = vault.getAbstractFileByPath(path);
        if (!(file instanceof TFile) || file.extension !== 'mm') continue;
        try {
          const xml = await vault.read(file);
          if (this.disposed || revision !== this.revisions.get(path) || file.path !== path || vault.getAbstractFileByPath(path) !== file) continue;
          this.entries.set(path, extractMap(path, xml));
        } catch (error) {
          if (revision === this.revisions.get(path)) this.entries.delete(path);
          console.warn('Freeplane: cannot index ' + path, error);
        }
        this.resolve();
      }
    } finally { this.running = false; }
  }
  resolve(notify = true) {
    if (this.disposed) return;
    this.reverse.clear();
    const cache = this.plugin.app.metadataCache;
    for (const record of this.records()) for (const occurrence of record.links) {
      const raw = occurrence.link!.split('#')[0];
      let target = raw; try { target = decodeURIComponent(raw); } catch {}
      const file = cache.getFirstLinkpathDest(target || record.path, record.path);
      if (!file) continue;
      const list = this.reverse.get(file.path) || [];
      list.push({ record, occurrence }); this.reverse.set(file.path, list);
    }
    if (notify) this.notify();
  }
}

export function metadataFor(record: MapRecord, projected = false): CachedMetadata {
  const position = (start: number, end: number) => {
    const text = projected ? record.text : record.xml;
    const point = (offset: number) => ({ offset, line: text.slice(0, offset).split('\n').length - 1, col: offset - text.lastIndexOf('\n', offset - 1) - 1 });
    return { start: point(start), end: point(end) };
  };
  const item = (o: MapOccurrence) => ({ link: o.link!, original: record.xml.slice(o.xmlStart, o.xmlEnd), displayText: o.label,
    position: position(projected ? o.start : o.xmlStart, projected ? o.end : o.xmlEnd) });
  return {
    links: record.links.filter(o => !o.embed).map(item), embeds: record.links.filter(o => o.embed).map(item),
    tags: record.tags.map(o => ({ tag: o.tag!, position: position(projected ? o.start : o.xmlStart, projected ? o.end : o.xmlEnd) }))
  };
}