import { Group, type Object3D } from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { extensionOf, normalizePath, type AssetLibrary } from '../engine/assets';
import type { ComponentKind } from '../engine/kinds';
import { mediaKinds, modelError, modelOf } from '../engine/media';
import { Runtime } from '../engine/runtime';
import { importUnity, readUnityPackage, unityContents, unityModelScale, unityProjectPath, type UnityContents, type UnityPackage } from '../engine/unity';
import type { ThreeEntity } from '../three/ecs';
import { isModelFile, loadModelFile } from './load';
import { emptyModel, type ModelDoc } from './model';

/** A file to open: its name (or path, in folders) and bytes. @category Modeler */
export interface ModelerFile {
    name: string;
    bytes: Uint8Array;
}

/** A `.unitypackage` that was read, to choose from. @category Modeler */
export interface OpenedPackage {
    /** its file name */
    name: string;
    pkg: UnityPackage;
    contents: UnityContents;
}

/** What to open from a Unity package: prefabs and models, by their Unity paths. @category Modeler */
export interface UnityPick {
    prefabs?: string[];
    models?: string[];
}

const stem = (path: string) => path.replace(/^.*\//, '').replace(/\.[^.]+$/, '');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The files the modeler has opened, and what reads them. It holds every file opened (models,
 * the `.bin`s and textures beside them, the files of Unity packages) by path, as `blob:` URLs, so
 * textures keep loading while a model is open. Prefabs from Unity packages are built with the
 * engine (its `Model` component and material assets), then copied out as plain three.js objects.
 *
 * @category Modeler
 */
export class ModelLibrary {
    /** builds Unity prefabs: its assets are the library's files */
    readonly runtime = new Runtime();

    constructor() {
        // only what shows a prefab: its models. A prefab's other components (colliders, bodies)
        // stay as data, so physics (Rapier) isn't loaded
        for (const kind of mediaKinds(this.runtime, () => null)) if (kind.type.schema.name === 'Model') this.runtime.define(kind as ComponentKind);
    }

    get files(): AssetLibrary {
        return this.runtime.assets;
    }

    /** Adds files under `folder` (default `files/`), replacing ones of the same path. Returns their paths. */
    addFiles(files: ModelerFile[], folder = 'files'): string[] {
        return files.map((f) => {
            const path = normalizePath(`${folder}/${f.name}`);
            this.files.set(path, f.bytes);
            return path;
        });
    }

    /** The model files among `paths`. */
    models(paths: string[] = this.files.paths()): string[] {
        return paths.filter(isModelFile);
    }

    /** Opens a model file of the library as a model of its own. */
    async openFile(path: string): Promise<ModelDoc> {
        const { scene, clips } = await loadModelFile(this.files, path).catch((e: unknown) => {
            throw new Error(`Couldn't read ${path.replace(/^.*\//, '')}: ${e instanceof Error ? e.message : String(e)}`);
        });
        const doc = emptyModel(stem(path));
        adopt(doc.root, scene, stem(path));
        doc.clips = clips;
        return doc;
    }

    /** Reads a `.unitypackage`; see {@link openUnity} to open what's in it. */
    async readPackage(file: ModelerFile): Promise<OpenedPackage> {
        const pkg = await readUnityPackage(file.bytes);
        return { name: file.name, pkg, contents: unityContents(pkg) };
    }

    /**
     * Opens prefabs and models of a Unity package as one model: each prefab built as Unity has
     * it (its meshes, with their materials and textures, mirrored into three's right-handed
     * space), each model file at the scale Unity imports it with.
     */
    async openUnity(opened: OpenedPackage, pick: UnityPick): Promise<ModelDoc> {
        const result = importUnity(opened.pkg, pick);
        for (const [path, bytes] of result.assets) this.files.set(path, bytes);
        const names = [...(pick.prefabs ?? []), ...(pick.models ?? [])];
        const doc = emptyModel(names.length === 1 ? stem(names[0]) : stem(opened.name));
        doc.notes.push(...result.notes);

        for (const prefab of result.prefabs) {
            this.runtime.prefabs.set(prefab.name, prefab);
            const entity = this.runtime.spawn(prefab.name);
            try {
                doc.notes.push(...(await this.loaded(entity)));
                // the groups the engine's Model components made, to fold into their entities
                const made = new Set<Object3D>();
                entity.traverse((o) => {
                    const m = this.runtime.world.has(o) ? this.runtime.world.getComponent(o as ThreeEntity, 'Model') : undefined;
                    const shown = m ? modelOf(m) : null;
                    if (shown) made.add(shown);
                });
                for (const o of made) o.userData.modelerFold = true;
                const copy = cloneSkinned(entity);
                for (const o of made) delete o.userData.modelerFold;
                const fold: Object3D[] = [];
                copy.traverse((o) => {
                    if (o.userData.modelerFold && isIdentity(o)) fold.push(o);
                    o.userData = {};
                });
                for (const o of fold) {
                    for (const child of [...o.children]) o.parent!.add(child);
                    o.removeFromParent();
                }
                doc.root.add(copy);
            } finally {
                this.runtime.world.remove(entity);
            }
        }

        for (const unityPath of pick.models ?? []) {
            const asset = [...opened.pkg.values()].find((a) => a.path === unityPath);
            if (!asset) continue;
            const path = unityProjectPath(asset.path);
            const { scene, clips } = await loadModelFile(this.files, path);
            if (extensionOf(path) === '.fbx') scene.scale.multiplyScalar(unityModelScale(asset.meta, asset.bytes));
            // (the file's root is kept, as it carries the scale)
            scene.name ||= stem(path);
            doc.root.add(scene);
            doc.clips.push(...clips);
        }
        return doc;
    }

    /** waits for the `Model` components under `entity` to load; returns why any failed */
    private async loaded(entity: ThreeEntity, ms = 60_000): Promise<string[]> {
        const models: object[] = [];
        entity.traverse((o) => {
            const m = this.runtime.world.has(o) ? this.runtime.world.getComponent(o as ThreeEntity, 'Model') : undefined;
            if (m) models.push(m);
        });
        const end = Date.now() + ms;
        while (models.some((m) => modelOf(m) === null && modelError(m) === null)) {
            if (Date.now() > end) return [`${entity.name}: its models took too long to load`];
            await sleep(10);
        }
        return models.flatMap((m) => (modelError(m) ? [`${entity.name}: ${modelError(m)}`] : []));
    }

    /** Forgets every file, and stops the runtime. */
    dispose(): void {
        this.runtime.dispose();
    }
}

/**
 * Puts what a loader read under `parent`: its objects themselves when it's only a group around
 * them (glTF's scene, FBX's root), or else the whole of it, named `name` if it has no name.
 */
function adopt(parent: Object3D, scene: Object3D, name: string): void {
    const plain = (scene as Group).isGroup && isIdentity(scene);
    if (plain && scene.children.length) {
        for (const child of [...scene.children]) parent.add(child);
    } else {
        if (!scene.name) scene.name = name;
        parent.add(scene);
    }
}

const IDENTITY = new Group().quaternion;
const ONE = new Group().scale;
/** whether an object leaves what's under it where it is */
const isIdentity = (o: Object3D) => o.position.lengthSq() === 0 && o.quaternion.equals(IDENTITY) && o.scale.equals(ONE);

/**
 * Moves `other`'s objects, clips and notes into `doc`: what Import does, to put several files
 * together in one model. `other` is left empty.
 *
 * @category Modeler
 */
export function mergeModel(doc: ModelDoc, other: ModelDoc): void {
    for (const child of [...other.root.children]) doc.root.add(child);
    doc.clips.push(...other.clips);
    doc.notes.push(...other.notes);
    other.clips = [];
    other.notes = [];
}
