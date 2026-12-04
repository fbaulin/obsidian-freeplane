import { Plugin, TFile, Notice, apiVersion } from 'obsidian';
import { NativeMapIndex, metadataFor } from './nativeIndex';
import { MapRecord, targetAt } from './mm/indexProjection';
import { openMapTarget } from './nativeNavigation';

/** Private Obsidian 1.6.5 query-input protocol. No fake files/extensions. */
class QueryInput {
  data: Map<any, any> | null = null;
  constructor(public strings: Record<string, string>, public original: string, public keys: string[], public caseSensitive: boolean, public cache: any) {}
  clone() { const c = new QueryInput({ ...this.strings }, this.original, [...this.keys], this.caseSensitive, this.cache); c.data = this.data && new Map(this.data); return c; }
  cloneForPropertyContent(value: any) { const c = this.clone(); c.keys = ['content']; c.strings.content = String(value); return c; }
  setData(key: any, value: any) { (this.data ||= new Map()).set(key, value); }
  getData(key: any) { return this.data?.get(key) ?? null; }
  deleteData(key: any) { this.data?.delete(key); }
}

function matchMap(query: any, file: TFile, record: MapRecord) {
  return query._match(new QueryInput({ filename: file.name, filepath: file.path, content: record.text }, record.text,
    ['filename', 'content'], query.caseSensitive, metadataFor(record, true)));
}

/** Install guarded, per-instance hooks; restore only wrappers we still own. */
export function installNativeHost(plugin: Plugin, index: NativeMapIndex) {
  const app = plugin.app, cache = app.metadataCache as any;
  const cleanups: (() => void)[] = [], searches = new Set<any>(), backlinks = new Set<any>();
  const queried = new WeakSet<object>();
  let disposed = false, scheduled = false;
  if (apiVersion !== '1.6.5') new Notice(`Freeplane native panes: Obsidian ${apiVersion} is unverified (tested target: 1.6.5).`);
  const warn = new Set<string>();
  const unavailable = (name: string, error?: unknown) => {
    if (warn.has(name)) return; warn.add(name);
    console.warn('Freeplane native ' + name + ' unavailable', error);
    new Notice(`Freeplane: native ${name} integration unavailable. Map editing and in-map search remain available.`);
  };
  const wrap = (obj: any, key: string, make: (original: any) => any) => {
    const original = obj[key], replacement = make(original); obj[key] = replacement;
    cleanups.push(() => { if (obj[key] === replacement) obj[key] = original; });
  };
  const wireResult = (result: any, record: MapRecord) => {
    if (!result || typeof result.renderContentMatches !== 'function') return;
    const render = result.renderContentMatches;
    result.renderContentMatches = function(...args: any[]) {
      const value = render.apply(this, args);
      for (const child of this.vChildren?.children || []) {
        if (!Array.isArray(child.matches)) continue;
        const target = targetAt(record, record.text, child.matches);
        if (!target) continue;
        child.onResultClick = (event: any) => {
          if (event.defaultPrevented || (typeof event.button === 'number' && event.button !== 0 && event.button !== 1)) return;
          event.preventDefault(); event.stopPropagation();
          const file = app.vault.getAbstractFileByPath(record.path);
          if (file instanceof TFile) void openMapTarget(plugin, file, target);
        };
        // Native constructor binds its original click method. Capture clicks before it.
        if (!child.el.dataset.fpNativeHit) {
          child.el.dataset.fpNativeHit = 'true';
          child.el.addEventListener('click', (e: MouseEvent) => { e.stopImmediatePropagation(); child.onResultClick(e); }, true);
          child.el.addEventListener('auxclick', (e: MouseEvent) => { if (e.button === 1) { e.stopImmediatePropagation(); child.onResultClick(e); } }, true);
        }
        const mutate = child.mutateEState;
        child.mutateEState = (state: any) => { mutate?.(state); state.freeplaneTarget = target; };
      }
      return value;
    };
  };
  const hookQuery = (query: any) => {
    if (!query?.matcher || typeof query._match !== 'function' || typeof query.match !== 'function') return false;
    if (queried.has(query)) return true;
    queried.add(query);
    const original = query.match;
    // Queries are short-lived: do not retain every prior query in cleanup closures.
    query.match = function(this: any, file: TFile, text: string) {
      if (disposed || file.extension !== 'mm') return original.call(this, file, text);
      const record = index.get(file.path);
      if (!record) return null;
      try { return matchMap(this, file, record); } catch (e) { unavailable('Search', e); return null; }
    };
    return true;
  };
  const refreshSearch = (view: any) => {
    if (!view.searchComponent?.getValue()?.trim() || !hookQuery(view.searchQuery)) return;
    for (const row of [...view.dom.vChildren.children]) if (row.file?.extension === 'mm' && !index.get(row.file.path)) view.dom.removeResult(row.file);
    for (const record of index.records()) {
      const file = app.vault.getAbstractFileByPath(record.path);
      if (!(file instanceof TFile)) continue;
      const result = view.searchQuery.match(file, record.text);
      if (result) view.dom.addResult(file, result, record.text)?.renderContentMatches();
      else view.dom.removeResult(file);
    }
    view.resultCountEl?.setText(String(view.dom.getMatchCount()));
  };
  const hookSearch = (view: any) => {
    if (searches.has(view)) return;
    const dom = view.dom;
    if (typeof view.startSearch !== 'function' || typeof dom?.addResult !== 'function' || typeof dom?.removeResult !== 'function') { unavailable('Search'); return; }
    searches.add(view);
    wrap(dom, 'addResult', original => function(this: any, file: TFile, result: any, text: string, ...args: any[]) {
      const record = file?.extension === 'mm' ? index.get(file.path) : undefined;
      const row = original.call(this, file, result, record?.text ?? text, ...args);
      if (record) wireResult(row, record);
      return row;
    });
    wrap(view, 'startSearch', original => function(this: any, ...args: any[]) {
      this.searchQuery = null;
      const value = original.apply(this, args);
      try { refreshSearch(this); } catch (e) { unavailable('Search', e); }
      return value;
    });
    view.startSearch();
  };
  const refreshBacklinks = (view: any) => {
    const target = view.file || view.backlinkFile, dom = view.backlinkDom;
    if (!dom || view.backlinkCollapsed) return;
    for (const row of [...dom.vChildren.children]) if (row.file?.extension === 'mm') dom.removeResult(row.file);
    if (!target) return;
    const groups = new Map<string, { record: MapRecord; ranges: number[][] }>();
    for (const { record, occurrence } of index.reverse.get(target.path) || []) {
      if (index.isIgnored(record.path) || record.path === target.path) continue;
      const g = groups.get(record.path) || { record, ranges: [] }; g.ranges.push([occurrence.start, occurrence.end]); groups.set(record.path, g);
    }
    for (const { record, ranges } of groups.values()) {
      const file = app.vault.getAbstractFileByPath(record.path);
      if (!(file instanceof TFile)) continue;
      if (view.searchQuery && hookQuery(view.searchQuery) && !view.searchQuery.match(file, record.text)) continue;
      const row = dom.addResult(file, { content: ranges }, record.text); row?.renderContentMatches();
    }
    view.backlinkCountEl?.setText(String(dom.getMatchCount()));
  };
  const hookBacklinks = (view: any) => {
    if (!view || backlinks.has(view)) return;
    if (typeof view.recomputeBacklink !== 'function' || typeof view.backlinkDom?.addResult !== 'function') { unavailable('Backlinks'); return; }
    backlinks.add(view);
    wrap(view.backlinkDom, 'addResult', original => function(this: any, file: TFile, result: any, text: string, ...args: any[]) {
      const record = file?.extension === 'mm' ? index.get(file.path) : undefined;
      if (!record) return original.call(this, file, result, text, ...args);
      const target = view.file || view.backlinkFile;
      const ranges = (index.reverse.get(target?.path) || []).filter(hit => hit.record.path === record.path).map(hit => [hit.occurrence.start, hit.occurrence.end]);
      const row = original.call(this, file, { content: ranges }, record.text, ...args);
      wireResult(row, record); return row;
    });
    wrap(view, 'recomputeBacklink', original => function(this: any, ...args: any[]) { const r = original.apply(this, args); refreshBacklinks(this); return r; });
    refreshBacklinks(view);
  };
  const scan = () => {
    if (disposed) return;
    for (const leaf of app.workspace.getLeavesOfType('search')) hookSearch(leaf.view);
    for (const leaf of app.workspace.getLeavesOfType('backlink')) hookBacklinks((leaf.view as any).backlink);
    for (const view of searches) { if (view.containerEl?.isConnected) refreshSearch(view); }
    for (const view of backlinks) refreshBacklinks(view);
  };
  const schedule = () => { if (!scheduled && !disposed) { scheduled = true; queueMicrotask(() => { scheduled = false; try { scan(); } catch (e) { console.warn('Freeplane native panes', e); } }); } };
  if (typeof cache.getTags === 'function') {
    wrap(cache, 'getTags', original => function(this: any) {
      const counts: Record<string, number> = { ...original.call(this) };
      for (const record of index.records()) for (const tag of record.tags.map(t => t.tag!)) {
        let current = tag;
        while (current) { counts[current] = (counts[current] || 0) + 1; const slash = current.lastIndexOf('/'); current = slash < 0 ? '' : current.slice(0, slash); }
      }
      const groups = new Map<string, { tag: string; count: number; max: number }>();
      for (const [tag, count] of Object.entries(counts)) { const key = tag.toLowerCase(), g = groups.get(key); if (!g) groups.set(key, { tag, count, max: count }); else { g.count += count; if (count > g.max) { g.tag = tag; g.max = count; } } }
      return Object.fromEntries([...groups.values()].map(g => [g.tag, g.count]));
    });
  } else unavailable('Tags');
  plugin.register(index.subscribe(schedule));
  plugin.registerEvent(app.workspace.on('layout-change', schedule));
  plugin.registerEvent(app.workspace.on('file-open', schedule));
  plugin.registerEvent(app.metadataCache.on('resolved', schedule));
  app.workspace.onLayoutReady(schedule);
  plugin.register(() => { disposed = true; for (const cleanup of cleanups.reverse()) cleanup(); for (const view of searches) view.startSearch(); for (const view of backlinks) view.recomputeBacklink(view.file); searches.clear(); backlinks.clear(); });
}