/**
 * The Core Modeler: a small model editor for one model at a time (a few meshes, their armature,
 * their materials and animations), not whole scenes. It opens `.glb`, `.gltf`, `.fbx` and `.obj`
 * files and the prefabs and models of Unity packages (`.unitypackage`), and exports glTF (`.glb`,
 * or `.gltf` with its files), OBJ and STL.
 *
 * ```ts
 * import { createModeler } from '@n3rdw1z4rd/core/modeler';
 * createModeler(document.getElementById('app')!);
 * ```
 *
 * The modeler app (web and desktop) is `apps/modeler` in core's repository. The library parts
 * (opening files, exporting) work without its UI.
 *
 * @module @n3rdw1z4rd/core/modeler
 */
export * from './export';
export * from './library';
export * from './load';
export * from './edit-mode';
export * from './edit-view';
export * from './mesh';
export * from './model';
export * from './save';
export * from './transform';
export * from './modeler';
export * from './viewport';
export { buildPrimitive, PRIMITIVE_NAMES, type PrimitiveKind, type PrimitiveOptions } from './primitives';
export * from './asset-library';
export * from './library-search';
export * from './thumbnails';
export * from './uv';
export * from './uv-view';
export * from './uv-edit';
export { BoneView, type BoneLook, type BoneViewState } from './bone-view';
export { ArmatureEdit, armatureEditOf, restoreArmature, snapshotArmature, type ArmatureSnapshot, type BoneEnd, type Joint } from './armature-edit';
