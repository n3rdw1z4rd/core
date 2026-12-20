import { Color, Fog, MathUtils, Scene } from 'three';
import type { ActionMapJSON } from '../input/action-map';
import { key } from '../input/bindings';
import { SCENE_FORMAT, SCENE_VERSION, type SceneDoc } from '../three/world';
import type { AssetLibrary } from './assets';
import type { Runtime } from './runtime';
import { defaultPhysics, physicsOf, type PhysicsSettings } from './physics';
import { parsePrefab } from './prefabs';
import { ScriptError } from './script';

/** @category Engine */
export const PROJECT_FORMAT = 'n3rdw1z4rd.project';
/** @category Engine */
export const PROJECT_VERSION = 1;

/**
 * A project's settings, saved in `project.json`.
 *
 * @category Engine
 */
export interface ProjectSettings {
    /** the scene's background colour */
    background: string;
    /** linear fog; null for none */
    fog: { color: string; near: number; far: number } | null;
    /** the highest device pixel ratio the player renders at; default 2 */
    maxPixelRatio?: number;
    /** shadows on or off */
    shadows: boolean;
    /** the game's input actions (an `ActionMap` as JSON) */
    input: ActionMapJSON;
    /** gravity and the rest of physics (see `RigidBody`) */
    physics: PhysicsSettings;
}

/**
 * One component a project defines, and the file its source is in.
 *
 * @category Engine
 */
export interface ProjectComponent {
    /** the component type's name: what scenes save components under */
    name: string;
    /** path in the project, e.g. `components/Spin.js` */
    file: string;
}

/**
 * `project.json`: what a project is made of. Every path is relative to the project folder,
 * with `/`.
 *
 * ```
 * project.json
 * scenes/main.scene.json    a SceneDoc
 * components/Spin.js        a script component
 * ```
 *
 * @category Engine
 */
export interface ProjectDoc {
    format: typeof PROJECT_FORMAT;
    version: number;
    name: string;
    /** the scene the game starts in */
    startScene: string;
    scenes: string[];
    components: ProjectComponent[];
    /** the models, textures and audio it uses, by path, e.g. `assets/robot.glb` (see {@link AssetLibrary}) */
    assets: string[];
    /** its prefabs, by path, e.g. `prefabs/Tree.prefab.json` */
    prefabs: string[];
    settings: ProjectSettings;
}

/**
 * Where a project's files come from: a folder, a web server, browser storage, memory.
 *
 * @category Engine
 */
export interface ProjectSource {
    /** a file's text; rejects if there is none */
    read(path: string): Promise<string>;
    /** a file's bytes, for assets; rejects if there is none. A source without it can't load assets. */
    readBytes?(path: string): Promise<Uint8Array>;
}

/**
 * A project served over HTTP, from `base` (a URL ending in `/`, or a folder relative to the
 * page). The player of an exported game reads its project this way.
 *
 * @category Engine
 */
export function fetchSource(base: string | URL): ProjectSource {
    const root = new URL(String(base).replace(/\/?$/, '/'), globalThis.location?.href);
    return {
        async read(path) {
            const res = await fetch(new URL(path, root));
            if (!res.ok) throw new Error(`${path}: ${res.status} ${res.statusText}`);
            return res.text();
        },
        async readBytes(path) {
            const res = await fetch(new URL(path, root));
            if (!res.ok) throw new Error(`${path}: ${res.status} ${res.statusText}`);
            return new Uint8Array(await res.arrayBuffer());
        },
    };
}

/**
 * A project held in memory, as file texts by path, and assets' bytes by path: tests, examples,
 * an exported game, a project that hasn't been saved anywhere yet.
 *
 * @category Engine
 */
export function memorySource(files: Record<string, string>, bytes: Record<string, Uint8Array> = {}): ProjectSource {
    return {
        async read(path) {
            const text = files[path];
            if (text === undefined) throw new Error(`${path}: no such file`);
            return text;
        },
        async readBytes(path) {
            const data = bytes[path];
            if (data === undefined) throw new Error(`${path}: no such file`);
            return data;
        },
    };
}

/** Settings for a new project. @category Engine */
export function defaultSettings(): ProjectSettings {
    return { background: '#1d2330', fog: null, maxPixelRatio: 2, shadows: true, input: {}, physics: defaultPhysics() };
}

/**
 * Checks `project.json`'s format and version and fills in settings it doesn't have.
 *
 * @category Engine
 */
export function parseProject(text: string): ProjectDoc {
    const doc = JSON.parse(text) as ProjectDoc;
    if (doc?.format !== PROJECT_FORMAT) throw new Error('not a project: project.json has no "format": "n3rdw1z4rd.project"');
    if (doc.version > PROJECT_VERSION) throw new Error(`project version ${doc.version} is newer than this engine supports (${PROJECT_VERSION})`);
    return {
        ...doc,
        scenes: doc.scenes ?? [],
        components: doc.components ?? [],
        assets: doc.assets ?? [],
        prefabs: doc.prefabs ?? [],
        settings: { ...defaultSettings(), ...doc.settings, physics: { ...defaultPhysics(), ...doc.settings?.physics } },
    };
}

/**
 * Applies a project's settings to a runtime: the background, fog, input actions and physics. (Shadows and
 * the pixel ratio are the renderer's: see `createPlayer`.)
 *
 * @category Engine
 */
export function applySettings(runtime: Runtime, settings: ProjectSettings): void {
    const root = runtime.world.root;
    if (root instanceof Scene) {
        root.background = new Color(settings.background);
        root.fog = settings.fog ? new Fog(settings.fog.color, settings.fog.near, settings.fog.far) : null;
    }
    runtime.input?.actions.load(settings.input ?? {});
    physicsOf(runtime)?.configure(settings.physics);
}

/**
 * A project loaded into a runtime.
 *
 * @category Engine
 */
export interface LoadedProject {
    doc: ProjectDoc;
    source: ProjectSource;
    /** the scene that was loaded */
    scene: string;
    /** scripts that didn't compile; their components stay in the scene, but don't run */
    errors: ScriptError[];
    /** listed assets and prefabs that couldn't be read, with why; components that use them show nothing */
    missing: { path: string; message: string }[];
}

/**
 * Loads a project into a runtime: reads `project.json`, reads its assets into
 * {@link Runtime.assets}, compiles and defines every component it lists, applies its settings,
 * and loads its start scene (or `options.scene`). A script that doesn't compile doesn't stop the
 * rest: it's listed in `errors`; neither does an asset that can't be read (`missing`).
 *
 * @category Engine
 */
export async function loadProject(runtime: Runtime, source: ProjectSource, options: { scene?: string } = {}): Promise<LoadedProject> {
    const doc = parseProject(await source.read('project.json'));
    const errors: ScriptError[] = [];
    const missing: LoadedProject['missing'] = [];
    runtime.assets.clear();
    runtime.prefabs.clear();

    await Promise.all(doc.assets.map(async (path) => {
        try {
            if (!source.readBytes) throw new Error('this project source cannot read assets');
            runtime.assets.set(path, await source.readBytes(path));
        } catch (error) {
            missing.push({ path, message: error instanceof Error ? error.message : String(error) });
        }
    }));

    await Promise.all(doc.prefabs.map(async (path) => {
        try {
            const prefab = parsePrefab(await source.read(path));
            runtime.prefabs.set(prefab.name, prefab);
        } catch (error) {
            missing.push({ path, message: error instanceof Error ? error.message : String(error) });
        }
    }));

    await Promise.all(doc.components.map(async (c) => {
        try {
            await runtime.defineScript(c.name, await source.read(c.file));
        } catch (error) {
            errors.push(error instanceof ScriptError ? error : new ScriptError(c.name, error instanceof Error ? error.message : String(error), { cause: error }));
        }
    }));

    applySettings(runtime, doc.settings);
    const scene = options.scene ?? doc.startScene;
    await loadScene(runtime, source, scene);
    return { doc, source, scene, errors, missing };
}

/**
 * Loads one of a project's scenes into the runtime's world, replacing what's there.
 *
 * @category Engine
 */
export async function loadScene(runtime: Runtime, source: ProjectSource, path: string): Promise<void> {
    const doc = JSON.parse(await source.read(path)) as SceneDoc;
    runtime.world.load(doc);
}

/**
 * A new, empty scene: a camera looking at the origin, a sun and a sky light.
 *
 * @category Engine
 */
export function newScene(): SceneDoc {
    return {
        format: SCENE_FORMAT,
        version: SCENE_VERSION,
        entities: [
            entity('Camera', [0, 2.5, 6], { Camera: { projection: 'perspective', fov: 50, size: 10, near: 0.1, far: 500, primary: true } }, [-0.38, 0, 0]),
            entity('Sun', [3, 6, 4], { Light: { kind: 'directional', color: '#ffffff', groundColor: '#444444', intensity: 2.5, range: 0, angle: 30, castShadow: true } }, [-0.9, 0.6, 0]),
            entity('Sky light', [0, 0, 0], { Light: { kind: 'hemisphere', color: '#bcd4ff', groundColor: '#3a3226', intensity: 1, range: 0, angle: 30, castShadow: false } }),
        ],
    };
}

/* ── a new project ─────────────────────────────────────────────── */

const SPIN = `// Turns the entity around one axis, while you edit too (untick "Animate" to stop that).
export const description = 'Turns the entity around an axis.';

export const fields = {
    speed: { type: 'number', default: 1, step: 0.1 },
    axis: { type: 'enum', options: ['x', 'y', 'z'], default: 'y' },
};

export function update(entity, self, ctx) {
    const turn = self.speed * ctx.dt;
    if (self.axis === 'x') entity.rotation.x += turn;
    if (self.axis === 'y') entity.rotation.y += turn;
    if (self.axis === 'z') entity.rotation.z += turn;
}
`;

const entity = (name: string, position: [number, number, number], components: Record<string, Record<string, unknown>>, rotation: [number, number, number] = [0, 0, 0]) =>
    ({ uuid: MathUtils.generateUUID(), name, parent: null, position, rotation, scale: [1, 1, 1] as [number, number, number], components });

/**
 * The files of a new project: a scene with a camera, a light, a floor and a cube that spins (a
 * script component), ready to save or load (`memorySource(newProject('My game'))`).
 *
 * @category Engine
 */
export function newProject(name: string): Record<string, string> {
    const project: ProjectDoc = {
        format: PROJECT_FORMAT,
        version: PROJECT_VERSION,
        name,
        startScene: 'scenes/main.scene.json',
        scenes: ['scenes/main.scene.json'],
        components: [{ name: 'Spin', file: 'components/Spin.js' }],
        assets: [],
        prefabs: [],
        settings: {
            ...defaultSettings(),
            input: {
                left: { deadzone: 0.2, bindings: [key('KeyA'), key('ArrowLeft')] },
                right: { deadzone: 0.2, bindings: [key('KeyD'), key('ArrowRight')] },
                jump: { deadzone: 0.2, bindings: [key('Space')] },
            },
        },
    };
    const scene: SceneDoc = {
        format: SCENE_FORMAT,
        version: SCENE_VERSION,
        entities: [
            ...newScene().entities,
            entity('Floor', [0, 0, 0], { Mesh: { shape: 'plane', size: [12, 1, 12], color: '#3b4252', roughness: 0.9, metalness: 0, castShadow: false, receiveShadow: true } }),
            entity('Cube', [0, 0.75, 0], {
                Mesh: { shape: 'box', size: [1, 1, 1], color: '#ff4477', roughness: 0.4, metalness: 0.1, castShadow: true, receiveShadow: true },
                Spin: { speed: 1, axis: 'y' },
            }),
        ],
    };
    return {
        'project.json': JSON.stringify(project, null, 4),
        'scenes/main.scene.json': JSON.stringify(scene, null, 4),
        'components/Spin.js': SPIN,
    };
}
