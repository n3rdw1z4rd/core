/**
 * The game editor: the game running full size, with panels on top. Pick an entity and the
 * inspector slides out over half the screen while the camera frames it in the other half. While
 * you edit, every component animates unless its "Animate" box is unticked; Play runs everything,
 * and Stop puts the game back while keeping the edits made while playing.
 *
 * ```ts
 * import { createEditor } from '@n3rdw1z4rd/core/editor';
 * createEditor(document.getElementById('app')!);
 * ```
 *
 * The editor app (web and desktop) is `apps/editor` in core's repository.
 *
 * @module @n3rdw1z4rd/core/editor
 */
export * from './editor';
export * from './fields';
export * from './history';
export * from './inspector';
export * from './script-panel';
export { GraphView } from './graph-view';
export * from './session';
export * from './settings';
export * from './store';
export * from './viewport';
export * from '../zip'; // moved to core's main entry point; still exported here as before
