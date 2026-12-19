import type { Object3D } from 'three';
import type { ThreeEntity } from '../three/ecs';
import type { EntityDoc, Vec3, World } from '../three/world';

/** @category Engine */
export const PREFAB_FORMAT = 'n3rdw1z4rd.prefab';
/** @category Engine */
export const PREFAB_VERSION = 1;

/**
 * A prefab: an entity and everything under it, saved so copies can be placed in scenes or
 * spawned while the game runs. `entities[0]` is the root, at the origin.
 *
 * @category Engine
 */
export interface PrefabDoc {
    format: typeof PREFAB_FORMAT;
    version: number;
    name: string;
    entities: EntityDoc[];
}

/** Where a prefab called `name` is kept in a project. @category Engine */
export function prefabPath(name: string): string {
    return `prefabs/${name}.prefab.json`;
}

/**
 * A prefab of `entity` and what's under it, called `name`. The root keeps its rotation and scale,
 * but sits at the origin, so copies go where they're placed.
 *
 * @category Engine
 */
export function makePrefab(world: World, entity: ThreeEntity, name: string): PrefabDoc {
    const entities = structuredClone(world.serializeEntities([entity]));
    entities[0].parent = null;
    entities[0].position = [0, 0, 0];
    entities[0].name = name;
    return { format: PREFAB_FORMAT, version: PREFAB_VERSION, name, entities };
}

/** Reads a prefab file, checking its format and version. @category Engine */
export function parsePrefab(text: string): PrefabDoc {
    const doc = JSON.parse(text) as PrefabDoc;
    if (doc?.format !== PREFAB_FORMAT) throw new Error(`not a prefab: no "format": "${PREFAB_FORMAT}"`);
    if (doc.version > PREFAB_VERSION) throw new Error(`prefab version ${doc.version} is newer than this engine supports (${PREFAB_VERSION})`);
    if (!Array.isArray(doc.entities) || !doc.entities.length) throw new Error('the prefab has no entities');
    return doc;
}

/** Where a copy of a prefab goes. @category Engine */
export interface SpawnOptions {
    position?: Vec3 | { x: number; y: number; z: number };
    /** radians, XYZ; default the prefab's own */
    rotation?: Vec3 | { x: number; y: number; z: number };
    scale?: Vec3 | { x: number; y: number; z: number };
    /** default the world's root */
    parent?: Object3D;
    /** default the prefab's name */
    name?: string;
}

const triple = (v: Vec3 | { x: number; y: number; z: number }): Vec3 => (Array.isArray(v) ? [v[0], v[1], v[2]] : [v.x, v.y, v.z]);

/**
 * The entity docs of a copy of a prefab, placed as `options` say: what {@link Runtime.spawn}
 * and the editor's Add → Prefab instantiate (with new uuids).
 *
 * @category Engine
 */
export function prefabCopy(prefab: PrefabDoc, options: Omit<SpawnOptions, 'parent'> = {}): EntityDoc[] {
    const docs = structuredClone(prefab.entities);
    const root = docs[0];
    root.parent = null;
    root.name = options.name ?? prefab.name;
    if (options.position) root.position = triple(options.position);
    if (options.rotation) root.rotation = triple(options.rotation);
    if (options.scale) root.scale = triple(options.scale);
    return docs;
}
