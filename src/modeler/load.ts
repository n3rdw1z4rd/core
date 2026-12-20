import { Group, LoadingManager, type AnimationClip, type Object3D } from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { TGALoader } from 'three/examples/jsm/loaders/TGALoader.js';
import { extensionOf, normalizePath, type AssetLibrary } from '../engine/assets';

/** The model files the modeler opens, by extension. @category Modeler */
export const MODEL_FILES = ['.glb', '.gltf', '.fbx', '.obj'] as const;

/** Whether a path is a model file the modeler opens. @category Modeler */
export const isModelFile = (path: string): boolean => (MODEL_FILES as readonly string[]).includes(extensionOf(path));

/** A model file as three.js read it: its objects, and its animation clips. @category Modeler */
export interface LoadedModel {
    scene: Object3D;
    clips: AnimationClip[];
}

const bufferOf = (bytes: Uint8Array): ArrayBuffer => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
const dirOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '');
const baseName = (path: string) => path.replace(/\\/g, '/').replace(/^.*\//, '').toLowerCase();

/**
 * Finds the file a model refers to: by its path relative to the model, or else, as exporters often
 * write absolute paths from the machine the model was made on (`C:\Art\Textures\Atlas.png`), by
 * its file name anywhere in the library. Null if there's none.
 *
 * @category Modeler
 */
export function findReferenced(files: AssetLibrary, from: string, ref: string): string | null {
    const relative = normalizePath(dirOf(from) + ref.replace(/\\/g, '/'));
    if (files.has(relative)) return relative;
    const name = baseName(ref);
    if (!name) return null;
    const near = files.paths().filter((p) => baseName(p) === name);
    if (!near.length) return null;
    // the one closest to the model: the longest shared folder
    const shared = (p: string) => { let i = 0; while (i < p.length && p[i] === from[i]) i++; return i; };
    return near.sort((a, b) => shared(b) - shared(a))[0];
}

/** a loading manager that finds a model's own files (textures, a .gltf's .bin) among the library's */
function managerFor(files: AssetLibrary, path: string): LoadingManager {
    const manager = new LoadingManager();
    manager.setURLModifier((url) => {
        if (!url.startsWith('asset:/')) return url;
        const ref = decodeURIComponent(url.slice('asset:/'.length));
        const found = findReferenced(files, path, ref.slice(dirOf(path).length));
        return (found && files.url(found)) ?? url;
    });
    manager.addHandler(/\.tga$/i, new TGALoader(manager));
    return manager;
}

/**
 * Reads a model file of the library (`.glb`, `.gltf`, `.fbx` or `.obj`) with three's own loaders.
 * The files it refers to (a `.gltf`'s `.bin`, an `.obj`'s `.mtl`, textures) are looked for in the
 * library too, see {@link findReferenced}.
 *
 * @category Modeler
 */
export async function loadModelFile(files: AssetLibrary, path: string): Promise<LoadedModel> {
    const asset = files.get(path);
    if (!asset) throw new Error(`no file "${path}"`);
    const manager = managerFor(files, path);
    const base = `asset:/${dirOf(path)}`;
    const ext = extensionOf(path);
    if (ext === '.fbx') {
        const scene = new FBXLoader(manager).parse(bufferOf(asset.bytes), base);
        return { scene, clips: scene.animations };
    }
    if (ext === '.obj') {
        const text = new TextDecoder().decode(asset.bytes);
        const loader = new OBJLoader(manager);
        const lib = /^mtllib\s+(.+?)\s*$/m.exec(text)?.[1];
        const mtl = lib ? findReferenced(files, path, lib) : null;
        if (mtl) {
            const materials = new MTLLoader(manager).setResourcePath(`asset:/${dirOf(mtl)}`)
                .parse(new TextDecoder().decode(files.get(mtl)!.bytes), `asset:/${dirOf(mtl)}`);
            materials.preload();
            loader.setMaterials(materials);
        }
        const scene = loader.parse(text);
        return { scene, clips: [] };
    }
    if (ext === '.glb' || ext === '.gltf') {
        const gltf = await new GLTFLoader(manager).parseAsync(ext === '.gltf' ? new TextDecoder().decode(asset.bytes) : bufferOf(asset.bytes), base);
        return { scene: gltf.scene ?? new Group(), clips: gltf.animations };
    }
    throw new Error(`can't open ${ext || 'files without an extension'}: open .glb, .gltf, .fbx or .obj`);
}
