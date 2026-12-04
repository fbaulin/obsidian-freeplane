import { Plugin, CachedMetadata } from 'obsidian';
import { NativeMapIndex, metadataFor } from './nativeIndex';
import { extractMap } from './mm/indexProjection';

/** Raw XML offsets, never projected snippet offsets. */
export function mapLinkCache(xml: string): CachedMetadata { return metadataFor(extractMap('', xml)); }

export function installLinkIndex(plugin: Plugin, index: NativeMapIndex) {
  const cache = plugin.app.metadataCache;
  const originalFile = cache.getFileCache, originalPath = cache.getCache;
  const getFile: typeof cache.getFileCache = function(file) { const r = index.get(file.path); return r ? metadataFor(r) : originalFile.call(cache, file); };
  const getPath: typeof cache.getCache = function(path) { const r = index.get(path); return r ? metadataFor(r) : originalPath.call(cache, path); };
  cache.getFileCache = getFile; cache.getCache = getPath;
  const owned = new Set<string>();
  let emitting = false;
  const publish = () => {
    const live = new Set(index.records().map(r => r.path));
    for (const path of owned) if (!live.has(path)) { delete cache.resolvedLinks[path]; delete cache.unresolvedLinks[path]; owned.delete(path); }
    for (const record of index.records()) {
      const resolved: Record<string, number> = {}, unresolved: Record<string, number> = {};
      for (const item of record.links) {
        const raw = item.link!.split('#')[0]; let target = raw; try { target = decodeURIComponent(raw); } catch {}
        const file = cache.getFirstLinkpathDest(target || record.path, record.path), map = file ? resolved : unresolved, key = file?.path || raw;
        map[key] = (map[key] || 0) + 1;
      }
      cache.resolvedLinks[record.path] = resolved; cache.unresolvedLinks[record.path] = unresolved; owned.add(record.path);
    }
  };
  plugin.register(index.subscribe(() => {
    publish(); emitting = true;
    try { (cache as any).trigger('resolved'); } finally { emitting = false; }
  }));
  plugin.registerEvent(cache.on('resolved', () => { if (!emitting) publish(); }));
  plugin.register(() => {
    if (cache.getFileCache === getFile) cache.getFileCache = originalFile;
    if (cache.getCache === getPath) cache.getCache = originalPath;
    for (const path of owned) { delete cache.resolvedLinks[path]; delete cache.unresolvedLinks[path]; }
    (cache as any).trigger('resolved');
  });
}