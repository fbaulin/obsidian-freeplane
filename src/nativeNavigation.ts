import { Plugin, TFile } from 'obsidian';
import { FreeplaneView, VIEW_TYPE_FREEPLANE } from './FreeplaneView';
import { MapTarget } from './mm/indexProjection';

export async function openMapTarget(plugin: Plugin, file: TFile, target?: MapTarget) {
  const workspace = plugin.app.workspace;
  const existing = workspace.getLeavesOfType(VIEW_TYPE_FREEPLANE).find(l => (l.view as FreeplaneView).file?.path === file.path);
  const leaf = existing || workspace.getLeaf('tab');
  // Never reopen an existing map: it can contain an unsaved draft.
  if (!existing) await leaf.openFile(file);
  await workspace.revealLeaf(leaf);
  if (target && leaf.view instanceof FreeplaneView) leaf.view.revealIndexedTarget(target);
}

export function installNodeProtocol(plugin: Plugin) {
  plugin.registerObsidianProtocolHandler('freeplane-node', async params => {
    if (params.vault && params.vault !== plugin.app.vault.getName()) return;
    const file = plugin.app.vault.getAbstractFileByPath(params.file || '');
    if (!(file instanceof TFile) || file.extension !== 'mm') return;
    await openMapTarget(plugin, file, params.node ? { path: file.path, id: params.node, field: 'title', branch: [], revision: '' } : undefined);
  });
}