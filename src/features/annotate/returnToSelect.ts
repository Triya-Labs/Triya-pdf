// Return to Select after each markup (M15-08, D-85, ADR-036, Q26): a setting, off
// by default. Tools keep staying on after each markup as before; with the setting on,
// the markup and measuring tools go back to Select once they have made one markup,
// and Previous tool (W) picks the tool up again.
//
// A new markup is one the plugin's createAnnotation makes while such a tool is on:
// Redo and the Undo of a delete put markups back without it, and paste and import
// reload the page's markups, so none of them turns a tool off.
import type { PluginRegistry } from '@embedpdf/core';
import { appStore, type Tool } from '../../app/store/appStore';
import { mouseSettingsStore } from '../view/mouseSettings';
import { isEditingText } from './textEdit';
import { isDrawTool, isTextTool } from './tools/drawModel';
import { isMarkupTool } from './tools/markupModel';

/** Drawing tools that are not markup tools, or that end by themselves already. */
const NOT_ONE_SHOT: ReadonlySet<string> = new Set([
  'calibrate',
  'scaleViewport',
  'measureCutout',
  'signatureStamp',
  'signatureInk',
  'formTextField',
  'formCheckbox',
  'formRadioButton',
  'formListbox',
  'formCombobox',
  'formButton',
  'formImage',
  'formSignature',
  'formDate',
]);

/** Whether `tool` makes markups and so goes back to Select after one, with the setting on. */
export const isOneShot = (tool: Tool): boolean =>
  isMarkupTool(tool) || (isDrawTool(tool) && !NOT_ONE_SHOT.has(tool));

/** How long a text tool's new comment may take to open its editor (then: Select at once). */
const EDITOR_WAIT_MS = 2000;

interface CreateInternals {
  createAnnotation(...args: unknown[]): void;
}

/** Called once the plugin registry is up (DocumentHost); returns the uninstall. */
export function installReturnToSelect(registry: PluginRegistry): () => void {
  const plugin = registry.getPlugin('annotation') as unknown as CreateInternals | null;
  if (!plugin || typeof plugin.createAnnotation !== 'function') return () => undefined;
  const create = plugin.createAnnotation.bind(plugin);
  let pending: ReturnType<typeof setTimeout> | undefined;
  plugin.createAnnotation = (...args: unknown[]) => {
    const tool = appStore.getState().tool;
    create(...args);
    if (!mouseSettingsStore.getState().returnToSelect || !isOneShot(tool)) return;
    // After the tool's own handling of its new markup (selecting it, opening a
    // note's window) has run. A text box, typewriter or callout is edited first: a
    // tool change ends its editing, so Select comes once the editing has ended (Esc,
    // a click elsewhere), or if no editor opened at all.
    clearTimeout(pending);
    const until = performance.now() + EDITOR_WAIT_MS;
    let edited = false;
    const done = (): void => {
      if (appStore.getState().tool === tool) appStore.getState().setTool('select');
    };
    const wait = (): void => {
      if (appStore.getState().tool !== tool) return;
      if (isTextTool(tool)) {
        if (isEditingText()) edited = true;
        else if (edited || performance.now() > until) {
          done();
          return;
        }
        pending = setTimeout(wait, 100);
        return;
      }
      done();
    };
    pending = setTimeout(wait, 0);
  };
  return () => {
    clearTimeout(pending);
    plugin.createAnnotation = create;
  };
}
