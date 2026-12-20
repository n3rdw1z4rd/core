/**
 * The game engine: runs a `World` (from `./three`) of entities and components, in edit mode (the
 * scene stays alive while you edit; each component's `animate` field opts it out) or play mode
 * (everything runs).
 *
 * - {@link Runtime}: the loop, the edit/play mode, and the component kinds it runs.
 * - Components: built-in ({@link defineBuiltins}: `Mesh`, `Light`, `Camera`), or scripts, written
 *   as ES modules and compiled at run time ({@link compileScript}).
 * - Projects: `project.json`, scenes and scripts in a folder ({@link loadProject}).
 * - {@link createPlayer}: runs a project in a page.
 *
 * ```ts
 * import { createPlayer, fetchSource } from '@n3rdw1z4rd/core/engine';
 *
 * const player = await createPlayer(document.body, fetchSource('./my-game/'));
 * ```
 *
 * See `src/engine/DESIGN.md` for the plan this follows.
 *
 * @packageDocumentation
 * @module @n3rdw1z4rd/core/engine
 */
export * from './assets';
export * from './builtins';
export * from './export';
export * from './kinds';
export {
    audioListener, audioOf, materialAsset, materialDoc, MATERIAL_FORMAT, modelAnimations, modelError, modelOf, modelParts, textureAsset,
    type AudioComponent, type MaterialDoc, type ModelComponent,
} from './media';
export * from './physics';
export * from './player';
export * from './prefabs';
export * from './project';
export * from './runtime';
export * from './script';
export * from './visual';
export * from './unity';
