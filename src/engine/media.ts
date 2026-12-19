import {
    AnimationMixer, Audio, AudioListener, Color, DoubleSide, FrontSide, Group, LoadingManager, Mesh, MeshStandardMaterial, Object3D,
    PositionalAudio, SRGBColorSpace, Texture, TextureLoader, type AnimationAction, type AnimationClip, type Material,
} from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { TGALoader } from 'three/examples/jsm/loaders/TGALoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { ThreeEntity } from '../three/ecs';
import { defineComponent, type FieldDef } from '../three/schema';
import { ASSET_TYPES, extensionOf, normalizePath, type Asset } from './assets';
import type { ComponentKind } from './kinds';
import type { Runtime } from './runtime';

/*
 * The built-in components that use assets: Model and Audio, and the textures Mesh uses. Each
 * asset is read once per runtime (a model's parsed glTF, a texture, an audio buffer) and shared by
 * every component that names it; replacing or removing an asset reloads the components that use it.
 */

/** an `asset` field that takes these file types */
export const assetField = (accept: readonly string[], label?: string): FieldDef => ({ type: 'asset', default: '', accept, ...(label ? { label } : {}) });

const dirOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);
const bufferOf = (bytes: Uint8Array): ArrayBuffer => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

/**
 * What a runtime made from its assets, by path. An entry is kept with the asset it was made from,
 * so a replaced asset makes a new one, whichever change listener runs first.
 */
class AssetCache<T> {
    private readonly items = new Map<string, { asset: Asset; value: T }>();
    constructor(private readonly runtime: Runtime, private readonly dispose?: (value: T) => void) {}

    get(path: string, make: (asset: Asset) => T): T | undefined {
        const asset = this.runtime.assets.get(path);
        const hit = this.items.get(path);
        if (hit && hit.asset === asset) return hit.value;
        if (hit) this.dispose?.(hit.value);
        this.items.delete(path);
        if (!asset) return undefined;
        const value = make(asset);
        this.items.set(path, { asset, value });
        return value;
    }

    clear(): void {
        if (this.dispose) for (const { value } of this.items.values()) this.dispose(value);
        this.items.clear();
    }
}

function cacheFor<T>(store: WeakMap<Runtime, AssetCache<T>>, runtime: Runtime, dispose?: (value: T) => void): AssetCache<T> {
    let cache = store.get(runtime);
    if (!cache) store.set(runtime, (cache = new AssetCache<T>(runtime, dispose)));
    return cache;
}

/* ── textures ──────────────────────────────────────────────────── */

const textureCaches = new WeakMap<Runtime, AssetCache<Texture>>();

/**
 * The texture of an image asset, loaded once per runtime, or null if there's no such asset.
 * Colour textures are sRGB.
 *
 * @category Engine
 */
export function textureAsset(runtime: Runtime, path: string): Texture | null {
    const key = normalizePath(path);
    if (!key) return null;
    return cacheFor(textureCaches, runtime, (t) => t.dispose()).get(key, (asset) => {
        const texture = typeof document === 'undefined' ? new Texture()
            : extensionOf(key) === '.tga' ? new TGALoader().load(asset.url)
            : new TextureLoader().load(asset.url);
        texture.colorSpace = SRGBColorSpace;
        texture.name = key;
        return texture;
    }) ?? null;
}

/* ── materials ─────────────────────────────────────────────────── */

/**
 * A material asset (`<name>.material.json`): how a model's surfaces look, as a three.js
 * `MeshStandardMaterial`. Textures are paths of the project's texture assets. Every field is
 * optional. A `Model` component's `material` replaces its model's own materials with one.
 *
 * With `slots`, the asset is several materials, one per material slot of a mesh, in order (each
 * a path of another material asset), for meshes made of parts that look different.
 *
 * @category Engine
 */
export interface MaterialDoc {
    format: 'n3rdw1z4rd.material';
    version: 1;
    name?: string;
    /** the base colour (`#rrggbb`), multiplied with `map` */
    color?: string;
    map?: string;
    normalMap?: string;
    /** the colour it glows with (`#rrggbb`), multiplied with `emissiveMap` */
    emissive?: string;
    emissiveMap?: string;
    emissiveIntensity?: number;
    metalness?: number;
    roughness?: number;
    /** 0 (clear) to 1; below 1 needs `transparent` */
    opacity?: number;
    transparent?: boolean;
    /** pixels whose alpha is below this aren't drawn (cut-outs, such as leaves) */
    alphaTest?: number;
    doubleSided?: boolean;
    slots?: string[];
}

/** The format marker of material assets. @category Engine */
export const MATERIAL_FORMAT = 'n3rdw1z4rd.material';

/** A material asset's file contents. @category Engine */
export function materialDoc(fields: Omit<MaterialDoc, 'format' | 'version'>): MaterialDoc {
    return { format: MATERIAL_FORMAT, version: 1, ...fields };
}

/** a made material, the asset it was made from, and what it used (each still current if the getter gives the same) */
interface MadeMaterial {
    asset: Asset;
    value: Material | Material[] | null;
    uses: [() => unknown, unknown][];
}
const materialCaches = new WeakMap<Runtime, Map<string, MadeMaterial>>();

function parseMaterialDoc(bytes: Uint8Array, path: string): MaterialDoc | null {
    try {
        const doc = JSON.parse(new TextDecoder().decode(bytes)) as MaterialDoc;
        if (doc?.format !== MATERIAL_FORMAT) throw new Error('not a material asset');
        return doc;
    } catch (error) {
        console.warn(`Material "${path}": ${error instanceof Error ? error.message : error}`);
        return null;
    }
}

function makeMaterial(runtime: Runtime, doc: MaterialDoc, uses: MadeMaterial['uses']): MeshStandardMaterial {
    const texture = (p?: string) => {
        if (!p) return null;
        const get = () => textureAsset(runtime, p);
        const t = get();
        uses.push([get, t]);
        return t;
    };
    const m = new MeshStandardMaterial({
        color: new Color(doc.color ?? '#ffffff'),
        map: texture(doc.map),
        normalMap: texture(doc.normalMap),
        emissive: new Color(doc.emissive ?? '#000000'),
        emissiveMap: texture(doc.emissiveMap),
        emissiveIntensity: doc.emissiveIntensity ?? 1,
        metalness: doc.metalness ?? 0,
        roughness: doc.roughness ?? 1,
        opacity: doc.opacity ?? 1,
        transparent: !!doc.transparent,
        alphaTest: doc.alphaTest ?? 0,
        side: doc.doubleSided ? DoubleSide : FrontSide,
    });
    // a normal map is data, not colour
    if (m.normalMap) m.normalMap.colorSpace = '';
    m.name = doc.name ?? '';
    return m;
}

/**
 * The material of a material asset (see {@link MaterialDoc}), made once per runtime: an array for
 * one with `slots`. Null if there's no such asset or it can't be read. It's made again when the
 * asset, or a texture, changes.
 *
 * @category Engine
 */
export function materialAsset(runtime: Runtime, path: string): Material | Material[] | null {
    const key = normalizePath(path);
    if (!key) return null;
    let cache = materialCaches.get(runtime);
    if (!cache) materialCaches.set(runtime, (cache = new Map()));
    const asset = runtime.assets.get(key);
    const hit = cache.get(key);
    // still current: made from this asset, with the textures (and slot materials) there are now
    if (hit && hit.asset === asset && hit.uses.every(([get, was]) => get() === was)) return hit.value;
    if (hit?.value && !Array.isArray(hit.value)) hit.value.dispose();
    cache.delete(key);
    if (!asset) return null;
    const uses: MadeMaterial['uses'] = [];
    const doc = parseMaterialDoc(asset.bytes, key);
    let value: Material | Material[] | null = null;
    if (doc?.slots) {
        value = doc.slots.map((slot) => {
            const get = () => materialAsset(runtime, slot);
            const one = get();
            uses.push([get, one]);
            return one && !Array.isArray(one) ? one : new MeshStandardMaterial();
        });
    } else if (doc) {
        value = makeMaterial(runtime, doc, uses);
    }
    cache.set(key, { asset, value, uses });
    return value;
}

/* ── Model ─────────────────────────────────────────────────────── */

/**
 * The fields of a built-in `Model` component.
 *
 * @category Engine
 */
export interface ModelComponent {
    /** a `.glb`, `.gltf` or `.fbx` asset */
    model: string;
    /**
     * one mesh of the model to show, by name, where it sits in the model's own space (not where
     * the model file places it); `''` shows the whole model
     */
    part: string;
    /** a material asset to show the model with, instead of its own materials; `''` keeps them */
    material: string;
    /** the animation clip to play, by name; `''` plays none */
    animation: string;
    /** the animation's speed (1: as made) */
    speed: number;
    castShadow: boolean;
    receiveShadow: boolean;
}

interface ModelState {
    root: Object3D | null;
    /** the names of the model's meshes */
    parts: string[];
    clips: AnimationClip[];
    mixer: AnimationMixer | null;
    action: AnimationAction | null;
    error: string | null;
}

const models = new WeakMap<object, ModelState>();
/** what a model file gives: its scene and its animation clips */
interface LoadedModel {
    scene: Object3D;
    animations: AnimationClip[];
}

const gltfCaches = new WeakMap<Runtime, AssetCache<Promise<LoadedModel>>>();

const isModel = (path: string) => ASSET_TYPES.model.some((e) => path.endsWith(e));

function loadGltf(runtime: Runtime, path: string): Promise<LoadedModel> {
    let cache = gltfCaches.get(runtime);
    if (!cache) {
        gltfCaches.set(runtime, (cache = new AssetCache(runtime)));
        // a .gltf's .bin and textures (or an .fbx's textures) are assets too: when another file
        // changes, parse again
        const made = cache;
        runtime.assets.onChange((p) => { if (!isModel(p)) made.clear(); });
    }
    return cache.get(path, (asset) => {
        // the model's own files are found relative to it, among the project's assets
        const manager = new LoadingManager();
        manager.setURLModifier((url) => {
            if (!url.startsWith('asset:/')) return url;
            const target = normalizePath(decodeURIComponent(url.slice('asset:/'.length)));
            return runtime.assets.url(target) ?? url;
        });
        manager.addHandler(/\.tga$/i, new TGALoader(manager));
        const base = `asset:/${dirOf(asset.path)}`;
        if (extensionOf(asset.path) === '.fbx') {
            // (FBXLoader parses at once; its clips are on the group it returns)
            return Promise.resolve().then(() => {
                const scene = new FBXLoader(manager).parse(bufferOf(asset.bytes), base);
                return { scene, animations: scene.animations };
            });
        }
        return new GLTFLoader(manager).parseAsync(bufferOf(asset.bytes), base);
    }) ?? Promise.reject(new Error(`no asset "${path}"`));
}

/** the names of a model's meshes, each once, in the order they're found */
function meshNames(scene: Object3D): string[] {
    const names = new Set<string>();
    scene.traverse((o) => { if ((o as Mesh).isMesh && o.name) names.add(o.name); });
    return [...names];
}

function findMesh(scene: Object3D, name: string): Mesh | null {
    let found: Mesh | null = null;
    scene.traverse((o) => { if (!found && (o as Mesh).isMesh && o.name === name) found = o as Mesh; });
    return found;
}

/** a Model's material asset, in place of the model's own materials (on its own copy of the meshes) */
function applyMaterial(runtime: Runtime, root: Object3D, m: ModelComponent): void {
    const path = normalizePath(String(m.material ?? ''));
    if (!path) return;
    const material = materialAsset(runtime, path);
    if (!material) return;
    root.traverse((o) => {
        const mesh = o as Mesh;
        if (!mesh.isMesh) return;
        const slots = Array.isArray(mesh.material) ? mesh.material.length : 1;
        const list = Array.isArray(material) ? material : [material];
        const pick = (i: number) => list[Math.min(i, list.length - 1)];
        mesh.material = slots > 1 ? Array.from({ length: slots }, (_, i) => pick(i)) : pick(0);
    });
}

function applyShadows(root: Object3D, m: ModelComponent): void {
    root.traverse((o) => {
        if ((o as Mesh).isMesh) {
            o.castShadow = m.castShadow;
            o.receiveShadow = m.receiveShadow;
        }
    });
}

function playClip(state: ModelState, m: ModelComponent): void {
    state.action?.stop();
    state.action = null;
    const clip = m.animation ? state.clips.find((c) => c.name === m.animation) : undefined;
    if (clip && state.mixer) state.action = state.mixer.clipAction(clip).play();
}

/**
 * The scene a `Model` component made, once its model has loaded; null before, or if it failed.
 *
 * @category Engine
 */
export function modelOf(component: object): Object3D | null {
    return models.get(component)?.root ?? null;
}

/**
 * The names of a running `Model` component's animation clips, once its model has loaded.
 *
 * @category Engine
 */
export function modelAnimations(component: object): string[] {
    return models.get(component)?.clips.map((c) => c.name) ?? [];
}

/**
 * The names of the meshes in a running `Model` component's model (what its `part` can be), once
 * its model has loaded.
 *
 * @category Engine
 */
export function modelParts(component: object): string[] {
    return models.get(component)?.parts ?? [];
}

/** Why a `Model` component shows nothing, if it failed to load. @category Engine */
export function modelError(component: object): string | null {
    return models.get(component)?.error ?? null;
}

function modelKind(runtime: Runtime): ComponentKind<ModelComponent> {
    const type = defineComponent('Model', {
        model: assetField(ASSET_TYPES.model),
        part: { type: 'string', default: '' },
        material: assetField(ASSET_TYPES.material),
        animation: { type: 'string', default: '' },
        speed: { type: 'number', default: 1, step: 0.1 },
        castShadow: { type: 'boolean', default: true },
        receiveShadow: { type: 'boolean', default: true },
    }, null) as any;

    const running = new Map<object, ThreeEntity>();

    const build = (entity: ThreeEntity, m: ModelComponent) => {
        const state: ModelState = { root: null, parts: [], clips: [], mixer: null, action: null, error: null };
        models.set(m, state);
        running.set(m, entity);
        const path = normalizePath(m.model ?? '');
        if (!path) return;
        loadGltf(runtime, path).then((gltf) => {
            if (models.get(m) !== state) return; // stopped, or reloaded, while it loaded
            state.parts = meshNames(gltf.scene);
            const part = String(m.part ?? '');
            let root: Object3D;
            if (part) {
                // one mesh, in its own space (its geometry and materials are the cached file's, shared)
                const source = findMesh(gltf.scene, part);
                if (!source) {
                    state.error = `the model has no mesh "${part}"`;
                    console.warn(`Model "${path}": ${state.error}`);
                    return;
                }
                root = new Group();
                const mesh = new Mesh(source.geometry, source.material);
                mesh.name = part;
                root.add(mesh);
            } else {
                root = cloneSkinned(gltf.scene);
                state.clips = gltf.animations;
                if (gltf.animations.length) state.mixer = new AnimationMixer(root);
            }
            root.name = 'Model';
            applyMaterial(runtime, root, m);
            applyShadows(root, m);
            state.root = root;
            playClip(state, m);
            entity.add(root);
        }, (error) => {
            if (models.get(m) !== state) return;
            state.error = error instanceof Error ? error.message : String(error);
            console.warn(`Model "${path}": ${state.error}`);
        });
    };
    const remove = (m: ModelComponent) => {
        const state = models.get(m);
        if (!state) return;
        state.mixer?.stopAllAction();
        state.root?.removeFromParent(); // the geometry and materials are the cached glTF's, shared
        models.delete(m);
        running.delete(m);
    };

    runtime.assets.onChange((path) => {
        for (const [m, entity] of [...running]) {
            const c = m as ModelComponent;
            const own = normalizePath(c.model ?? '');
            if (own === path || (own && !isModel(path))) {
                remove(c);
                build(entity, c);
            }
        }
    });

    return {
        type,
        origin: 'builtin',
        description: 'A model (.glb, .gltf or .fbx), optionally playing one of its animations.',
        start: build,
        update(_entity, m, ctx) {
            models.get(m)?.mixer?.update(ctx.dt * (Number(m.speed) || 0));
        },
        changed(entity, m, _ctx, field) {
            const state = models.get(m);
            if (!state) return;
            if (field === undefined || field === 'model' || field === 'part' || field === 'material') {
                remove(m);
                build(entity, m);
            } else if (field === 'animation') {
                playClip(state, m);
            } else if (state.root) {
                applyShadows(state.root, m);
            }
        },
        stop: (_entity, m) => remove(m),
    };
}

/* ── Audio ─────────────────────────────────────────────────────── */

/**
 * The fields of a built-in `Audio` component. It plays in play mode only; while you edit it's
 * silent.
 *
 * @category Engine
 */
export interface AudioComponent {
    /** an `.mp3`, `.ogg`, `.wav` or `.m4a` asset */
    clip: string;
    volume: number;
    loop: boolean;
    /** start playing when play starts (else a script plays it: `audioOf(component).play()`) */
    autoplay: boolean;
    /** heard from the entity's position, quieter further away */
    positional: boolean;
    /** with `positional`: the distance it starts getting quieter at */
    distance: number;
}

const sounds = new WeakMap<object, Audio | PositionalAudio>();
const listeners = new WeakMap<Runtime, AudioListener>();
const bufferCaches = new WeakMap<Runtime, AssetCache<Promise<AudioBuffer>>>();

const canPlayAudio = () => typeof AudioContext === 'function';

/**
 * The runtime's audio listener: what every `Audio` component is heard through. It follows the
 * game's camera (`activeCamera`), and is made the first time a sound starts.
 *
 * @category Engine
 */
export function audioListener(runtime: Runtime): AudioListener | null {
    if (!canPlayAudio()) return null;
    let listener = listeners.get(runtime);
    if (!listener) {
        listener = new AudioListener();
        listener.name = 'AudioListener';
        listeners.set(runtime, listener);
        // browsers start audio suspended until the page is used: resume on the first input
        const context = listener.context;
        const resume = () => {
            if (context.state === 'suspended') void context.resume();
            if (context.state === 'running') for (const t of ['pointerdown', 'keydown', 'touchstart']) removeEventListener(t, resume, true);
        };
        for (const t of ['pointerdown', 'keydown', 'touchstart']) addEventListener(t, resume, true);
    }
    return listener;
}

function loadBuffer(runtime: Runtime, listener: AudioListener, path: string): Promise<AudioBuffer> {
    return cacheFor(bufferCaches, runtime).get(path, (asset) => listener.context.decodeAudioData(bufferOf(asset.bytes)))
        ?? Promise.reject(new Error(`no asset "${path}"`));
}

/**
 * The three.js sound a running `Audio` component made (`Audio`, or `PositionalAudio`), to play or
 * stop it; also a child of the entity named `Audio`, for scripts: `entity.getObjectByName('Audio')`.
 * Null in edit mode, and where there's no Web Audio.
 *
 * @category Engine
 */
export function audioOf(component: object): Audio | PositionalAudio | null {
    return sounds.get(component) ?? null;
}

function audioKind(runtime: Runtime, cameraOf: (runtime: Runtime) => Object3D | null): ComponentKind<AudioComponent> {
    const type = defineComponent('Audio', {
        clip: assetField(ASSET_TYPES.audio),
        volume: { type: 'number', default: 1, min: 0, max: 2, step: 0.05 },
        loop: { type: 'boolean', default: false },
        autoplay: { type: 'boolean', default: true },
        positional: { type: 'boolean', default: false },
        distance: { type: 'number', default: 5, min: 0.01, step: 0.5, showIf: (a: AudioComponent) => a.positional },
    }, null) as any;

    const running = new Map<object, ThreeEntity>();
    const sync = (sound: Audio | PositionalAudio, a: AudioComponent) => {
        sound.setVolume(Number(a.volume) || 0);
        sound.setLoop(!!a.loop);
        if (sound instanceof PositionalAudio) sound.setRefDistance(Number(a.distance) || 1);
    };
    const build = (entity: ThreeEntity, a: AudioComponent) => {
        running.set(a, entity);
        const listener = runtime.mode === 'play' ? audioListener(runtime) : null;
        const path = normalizePath(a.clip ?? '');
        if (!listener || !path) return;
        const sound = a.positional ? new PositionalAudio(listener) : new Audio(listener);
        sound.name = 'Audio';
        sync(sound, a);
        sounds.set(a, sound);
        entity.add(sound);
        loadBuffer(runtime, listener, path).then((buffer) => {
            if (sounds.get(a) !== sound) return;
            sound.setBuffer(buffer);
            if (a.autoplay) sound.play();
        }, (error) => console.warn(`Audio "${path}": ${error instanceof Error ? error.message : String(error)}`));
    };
    const remove = (a: AudioComponent) => {
        const sound = sounds.get(a);
        if (sound) {
            if (sound.isPlaying) sound.stop();
            sound.disconnect?.();
            sound.removeFromParent();
        }
        sounds.delete(a);
        running.delete(a);
    };

    runtime.assets.onChange((path) => {
        for (const [a, entity] of [...running]) {
            const c = a as AudioComponent;
            if (normalizePath(c.clip ?? '') !== path) continue;
            remove(c);
            build(entity, c);
        }
    });

    // the listener rides on the game's camera
    runtime.addSystem({
        animate: false,
        update() {
            const listener = listeners.get(runtime);
            if (!listener) return;
            const camera = cameraOf(runtime);
            if (camera && listener.parent !== camera) camera.add(listener);
        },
    });

    return {
        type,
        origin: 'builtin',
        description: 'A sound, played in play mode: on start, or from a script.',
        start: build,
        changed(entity, a, _ctx, field) {
            const sound = sounds.get(a);
            if (field === undefined || field === 'clip' || field === 'positional' || !sound) {
                remove(a);
                build(entity, a);
            } else {
                sync(sound, a);
            }
        },
        stop: (_entity, a) => remove(a),
    };
}

/** The asset components, for `defineBuiltins`. @internal */
export function mediaKinds(runtime: Runtime, cameraOf: (runtime: Runtime) => Object3D | null): ComponentKind[] {
    return [modelKind(runtime), audioKind(runtime, cameraOf)] as ComponentKind[];
}
