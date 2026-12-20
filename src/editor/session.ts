import { MathUtils, Object3D } from 'three';
import { assetKind, normalizePath } from '../engine/assets';
import { defineBuiltins } from '../engine/builtins';
import type { RunMode } from '../engine/kinds';
import { applySettings, loadProject, newProject, newScene, parseProject, type ProjectDoc } from '../engine/project';
import { makePrefab, prefabCopy, prefabPath, type PrefabDoc } from '../engine/prefabs';
import { Runtime } from '../engine/runtime';
import { compileScript, SCRIPT_TEMPLATE, ScriptError } from '../engine/script';
import type { UnityImport } from '../engine/unity';
import type { InputActionMap } from '../input/input-action-map';
import { Signal } from '../signal';
import type { ThreeEntity } from '../three/ecs';
import { applyFieldValue, componentToJson, fieldToJson } from '../three/schema';
import type { EntityDoc, SceneDoc, Vec3 } from '../three/world';
import { History, type Command } from './history';
import type { ProjectStore } from './store';

/**
 * The project open in the editor.
 *
 * @category Editor
 */
export interface OpenProject {
    doc: ProjectDoc;
    store: ProjectStore;
    /** the scene being edited, its path in the project */
    scene: string;
}

/** A transform part an edit can change. @category Editor */
export type TransformKey = 'position' | 'rotation' | 'scale';

/**
 * What the "Add" menu makes.
 *
 * @category Editor
 */
export const ENTITY_TEMPLATES: Record<string, { name: string; components: Record<string, Record<string, unknown>> }> = {
    empty: { name: 'Empty', components: {} },
    cube: { name: 'Cube', components: { Mesh: { shape: 'box' } } },
    sphere: { name: 'Sphere', components: { Mesh: { shape: 'sphere' } } },
    cylinder: { name: 'Cylinder', components: { Mesh: { shape: 'cylinder' } } },
    plane: { name: 'Plane', components: { Mesh: { shape: 'plane', size: [4, 1, 4] } } },
    pointLight: { name: 'Point light', components: { Light: { kind: 'point', range: 10 } } },
    directionalLight: { name: 'Directional light', components: { Light: { kind: 'directional' } } },
    camera: { name: 'Camera', components: { Camera: { primary: false } } },
};

/**
 * Everything the editor knows apart from what's on screen: the project, its runtime, the
 * selection, the undo history, edit and play. Every change to the scene goes through a method
 * here, as an undoable command that finds its entity by uuid.
 *
 * Play mode: {@link EditorSession.play} takes a snapshot of the scene and starts recording the
 * history; {@link EditorSession.stop} puts the snapshot back, then replays the recording, so the
 * game goes back to where it started and the edits made while playing stay.
 *
 * @category Editor
 */
export class EditorSession {
    /** the runtime of the open project; replaced when another project opens */
    runtime: Runtime;
    readonly history = new History();
    readonly project = new Signal<OpenProject | null>(null);
    readonly selection = new Signal<string | null>(null);
    readonly mode = new Signal<RunMode>('edit');
    /** unsaved changes */
    readonly dirty = new Signal(false);
    /** scripts of the open project that didn't compile */
    readonly scriptErrors = new Signal<ScriptError[]>([]);
    /** assets the open project lists that couldn't be read when it opened */
    readonly missingAssets = new Signal<{ path: string; message: string }[]>([]);
    /** bumped when entities are added, removed, renamed, hidden or moved in the hierarchy */
    readonly treeVersion = new Signal(0);
    /** bumped when components are added, removed or edited (by the editor or the game) */
    readonly componentsVersion = new Signal(0);
    /** bumped when a component kind is defined, replaced or removed (a script edit) */
    readonly kindsVersion = new Signal(0);
    /** bumped when an asset is imported, replaced or deleted */
    readonly assetsVersion = new Signal(0);
    /** bumped when a prefab is saved or deleted */
    readonly prefabsVersion = new Signal(0);
    /** bumped when a project file is added, renamed or deleted (what the file tree shows) */
    readonly filesVersion = new Signal(0);

    /** script sources as last edited, which may not compile; saved with the project */
    private readonly drafts = new Map<string, string>();
    /** scripts changed since the last save: written by Save */
    private readonly scriptsChanged = new Set<string>();
    /** assets imported or replaced since the last save: written by Save */
    private readonly assetsChanged = new Set<string>();
    /** prefabs saved since the last save, by name: written by Save */
    private readonly prefabsChanged = new Set<string>();
    /** scenes other than the open one, as changed since the last save (by path): written by Save */
    private readonly sceneTexts = new Map<string, string>();
    /** scenes changed since the last save, the open one included once it was left or remade */
    private readonly scenesChanged = new Set<string>();
    /** files renamed away or deleted since the last save: removed from the store by Save */
    private readonly removed = new Set<string>();

    private snapshot: SceneDoc | null = null;
    /** the history's head when last saved or opened; dirty while it's another */
    private savedHead: Command | undefined = undefined;
    /** project settings changed since the last save */
    private settingsChanged = false;
    private unsubscribe: (() => void)[] = [];
    private readonly input: InputActionMap | null;

    constructor(options: { input?: InputActionMap | null } = {}) {
        this.input = options.input ?? null;
        this.runtime = this.makeRuntime();
        this.watch();
        this.history.version.subscribe(() => this.updateDirty());
        // the project's lists (scenes, components, prefabs, assets) live in its doc
        this.project.subscribe(() => this.filesVersion.set(this.filesVersion.get() + 1));
    }

    get world() {
        return this.runtime.world;
    }

    /* ── projects ──────────────────────────────────────────────── */

    /**
     * Opens a project: a new runtime, its scripts compiled, its start scene loaded, in edit mode.
     * Throws if `project.json` is missing or isn't a project; a script that doesn't compile only
     * shows in {@link EditorSession.scriptErrors}.
     */
    async open(store: ProjectStore, scene?: string): Promise<void> {
        const runtime = this.makeRuntime();
        let loaded;
        try {
            loaded = await loadProject(runtime, store, { scene });
        } catch (e) {
            runtime.dispose();
            throw e;
        }
        this.stopNow();
        this.runtime.dispose();
        this.runtime = runtime;
        this.watch();
        this.history.clear();
        this.markSaved();
        this.selection.set(null);
        this.scriptErrors.set(loaded.errors);
        this.drafts.clear();
        this.missingAssets.set(loaded.missing);
        this.project.set({ doc: loaded.doc, store, scene: loaded.scene });
        this.bumpTree();
        this.bumpComponents();
    }

    /** Writes a new project's files into `store` (which should be empty), then opens it. */
    async create(store: ProjectStore, name = store.name): Promise<void> {
        for (const [path, text] of Object.entries(newProject(name))) await store.write(path, text);
        await this.open(store);
    }

    /**
     * Saves the open project to its store: `project.json` and the scene being edited. Refused in
     * play mode (stop first), and for a project only in memory (save it somewhere with
     * {@link EditorSession.saveTo}).
     */
    async save(): Promise<void> {
        const p = this.project.get();
        if (!p) throw new Error('no project is open');
        if (this.mode.get() === 'play') throw new Error('stop playing before saving');
        if (p.store.kind === 'memory') throw new Error('this project is only in memory: save it to a folder');
        for (const c of p.doc.components) {
            if (this.scriptsChanged.has(c.name)) await p.store.write(c.file, await this.scriptSource(c.name));
        }
        for (const path of p.doc.assets) {
            const asset = this.assetsChanged.has(path) ? this.runtime.assets.get(path) : undefined;
            if (asset) await p.store.writeBytes(path, asset.bytes);
        }
        for (const name of this.prefabsChanged) {
            const prefab = this.runtime.prefabs.get(name);
            if (prefab) await p.store.write(prefabPath(name), JSON.stringify(prefab, null, 4));
        }
        for (const [path, text] of this.sceneTexts) {
            if (path !== p.scene && p.doc.scenes.includes(path)) await p.store.write(path, text);
        }
        await p.store.write('project.json', JSON.stringify(p.doc, null, 4));
        await p.store.write(p.scene, JSON.stringify(this.world.serialize(), null, 4));
        // files renamed away or deleted go, unless something took their place since
        const kept = new Set(this.filePaths());
        for (const path of this.removed) if (!kept.has(path)) await p.store.remove(path);
        this.markSaved();
    }

    /**
     * Saves the open project into another store (a new folder): every scene, script and asset is copied,
     * the edited scene as it is now. The project then lives there.
     */
    async saveTo(store: ProjectStore, name = store.name): Promise<void> {
        const p = this.project.get();
        if (!p) throw new Error('no project is open');
        if (this.mode.get() === 'play') throw new Error('stop playing before saving');
        const doc: ProjectDoc = { ...p.doc, name };
        for (const scene of doc.scenes) {
            if (scene !== p.scene) await store.write(scene, this.sceneTexts.get(scene) ?? await p.store.read(scene));
        }
        for (const c of doc.components) await store.write(c.file, await this.scriptSource(c.name));
        for (const path of doc.assets) {
            const asset = this.runtime.assets.get(path);
            if (asset) await store.writeBytes(path, asset.bytes);
        }
        for (const prefab of this.runtime.prefabs.values()) await store.write(prefabPath(prefab.name), JSON.stringify(prefab, null, 4));
        await store.write(p.scene, JSON.stringify(this.world.serialize(), null, 4));
        await store.write('project.json', JSON.stringify(doc, null, 4));
        this.project.set({ doc, store, scene: p.scene });
        this.markSaved();
    }

    /**
     * Every file of the open project as it is now, unsaved changes included: `project.json`,
     * each scene (the one being edited as it is), each script's source. What Export packs.
     */
    async projectFiles(): Promise<Record<string, string>> {
        const p = this.project.get();
        if (!p) throw new Error('no project is open');
        const files: Record<string, string> = {};
        // in play mode, the scene as it was when play began
        const scene = this.mode.get() === 'play' && this.snapshot ? this.snapshot : this.world.serialize();
        for (const path of p.doc.scenes) files[path] = path === p.scene ? JSON.stringify(scene) : this.sceneTexts.get(path) ?? await p.store.read(path);
        if (!(p.scene in files)) files[p.scene] = JSON.stringify(scene);
        for (const c of p.doc.components) files[c.file] = await this.scriptSource(c.name);
        for (const prefab of this.runtime.prefabs.values()) files[prefabPath(prefab.name)] = JSON.stringify(prefab);
        files['project.json'] = JSON.stringify(p.doc);
        return files;
    }

    /** The open project's assets' bytes, by path, as they are now. What Export packs with the files. */
    projectAssets(): Record<string, Uint8Array> {
        const out: Record<string, Uint8Array> = {};
        for (const path of this.project.get()?.doc.assets ?? []) {
            const asset = this.runtime.assets.get(path);
            if (asset) out[path] = asset.bytes;
        }
        return out;
    }

    /** Reloads the project from its store, dropping unsaved changes. */
    async revert(): Promise<void> {
        const p = this.project.get();
        if (p) await this.open(p.store, p.scene);
    }

    /** Changes project settings (not undoable: they're saved with Save). */
    updateProject(change: (doc: ProjectDoc) => ProjectDoc): void {
        const p = this.project.get();
        if (!p) return;
        const doc = parseProject(JSON.stringify(change(p.doc)));
        this.project.set({ ...p, doc });
        applySettings(this.runtime, doc.settings);
        this.settingsChanged = true;
        this.updateDirty();
    }

    private markSaved(): void {
        // a later quick edit mustn't merge into the saved one, or Undo couldn't get back to it
        this.history.seal();
        this.savedHead = this.history.head;
        this.settingsChanged = false;
        this.scriptsChanged.clear();
        this.assetsChanged.clear();
        this.prefabsChanged.clear();
        this.sceneTexts.clear();
        this.scenesChanged.clear();
        this.removed.clear();
        this.updateDirty();
    }

    private updateDirty(): void {
        this.dirty.set(this.settingsChanged || this.scriptsChanged.size > 0 || this.assetsChanged.size > 0 || this.prefabsChanged.size > 0
            || this.scenesChanged.size > 0 || this.removed.size > 0 || this.history.head !== this.savedHead);
    }

    /* ── prefabs ───────────────────────────────────────────────── */

    /** The project's prefabs, by name, sorted. */
    prefabs(): string[] {
        return [...this.runtime.prefabs.keys()].sort((a, b) => a.localeCompare(b));
    }

    /** Why `name` can't be a prefab's name (it's a file name), or null if it can. */
    checkPrefabName(name: string): string | null {
        if (!name.trim()) return 'A prefab needs a name.';
        if (/[\\/:*?"<>|\x00-\x1f]/.test(name)) return 'A prefab\'s name is a file name: no \\ / : * ? " < > |.';
        return null;
    }

    /**
     * Saves an entity and everything under it as a prefab called `name`, or replaces the prefab of
     * that name. Copies already placed don't change. Not undoable. Saved with Save.
     */
    savePrefab(uuid: string, name: string): PrefabDoc {
        const p = this.project.get();
        if (!p) throw new Error('no project is open');
        const bad = this.checkPrefabName(name);
        if (bad) throw new Error(bad);
        return this.addPrefab(makePrefab(this.world, this.need(uuid), name));
    }

    /**
     * Adds a prefab to the project, or replaces the prefab of its name. Copies already placed
     * don't change. Not undoable. Saved with Save.
     */
    addPrefab(prefab: PrefabDoc): PrefabDoc {
        const p = this.project.get();
        if (!p) throw new Error('no project is open');
        const name = prefab.name;
        const bad = this.checkPrefabName(name);
        if (bad) throw new Error(bad);
        const path = prefabPath(name);
        if (!p.doc.prefabs.includes(path)) {
            this.project.set({ ...p, doc: { ...p.doc, prefabs: [...p.doc.prefabs, path] } });
            this.settingsChanged = true; // project.json lists it
        }
        this.runtime.prefabs.set(name, prefab);
        this.prefabsChanged.add(name);
        this.updateDirty();
        this.prefabsVersion.set(this.prefabsVersion.get() + 1);
        return prefab;
    }

    /** Takes a prefab out of the project; copies placed stay. Save deletes its file. Not undoable. */
    deletePrefab(name: string): void {
        const p = this.project.get();
        if (!p || !this.runtime.prefabs.has(name)) return;
        const path = prefabPath(name);
        this.project.set({ ...p, doc: { ...p.doc, prefabs: p.doc.prefabs.filter((x) => x !== path) } });
        this.runtime.prefabs.delete(name);
        this.prefabsChanged.delete(name);
        this.removed.add(path);
        this.settingsChanged = true;
        this.updateDirty();
        this.prefabsVersion.set(this.prefabsVersion.get() + 1);
    }

    /** Places a copy of a prefab at `position` (one undoable edit), selects it, and returns its uuid. */
    placePrefab(name: string, position: Vec3 = [0, 0, 0]): string {
        const prefab = this.runtime.prefabs.get(name);
        if (!prefab) throw new Error(`no prefab called ${name}`);
        const copies = this.withNewIds(prefabCopy(prefab, { position }));
        this.addEntities(copies, null, `Add ${name}`);
        return copies[0].uuid;
    }

    /** Entity docs with fresh uuids, their parents and the `entity` fields inside the set remapped. */
    private withNewIds(docs: EntityDoc[]): EntityDoc[] {
        const ids = new Map(docs.map((d) => [d.uuid, MathUtils.generateUUID()]));
        return docs.map((d) => {
            const copy: EntityDoc = structuredClone(d);
            copy.uuid = ids.get(d.uuid)!;
            copy.parent = d.parent !== null && ids.has(d.parent) ? ids.get(d.parent)! : null;
            for (const [name, data] of Object.entries(copy.components)) {
                const fields = this.world.registry.get(name)?.schema.fields ?? {};
                for (const [key, def] of Object.entries(fields)) {
                    if (def.type === 'entity' && typeof data[key] === 'string' && ids.has(data[key] as string)) data[key] = ids.get(data[key] as string);
                }
            }
            return copy;
        });
    }

    /* ── assets ────────────────────────────────────────────────── */

    /** The project's assets, by path (`assets/robot.glb`), sorted. */
    assets(): string[] {
        return [...(this.project.get()?.doc.assets ?? [])].sort((a, b) => a.localeCompare(b));
    }

    /** Where a file called `fileName` goes when it's imported: `assets/<name>`. */
    assetPath(fileName: string): string {
        const name = fileName.split(/[\\/]/).pop()!.replace(/[\x00-\x1f:*?"<>|]+/g, '-').trim();
        return `assets/${name || 'asset'}`;
    }

    /**
     * Imports a file into the project as an asset (`assets/<name>`), or replaces the asset of that
     * name: components that use it reload. Returns its path. Not undoable. Saved with Save.
     */
    importAsset(fileName: string, bytes: Uint8Array): string {
        return this.putAsset(this.assetPath(fileName), bytes);
    }

    /**
     * Adds what was imported from a Unity package (see `importUnity`): its files as assets, and
     * its prefabs (one with a name that can't be a file name is renamed). Replaces assets and
     * prefabs of the same paths and names. Not undoable. Saved with Save.
     */
    addUnityImport(result: UnityImport): { assets: string[]; prefabs: string[] } {
        const assets = [...result.assets].map(([path, bytes]) => this.putAsset(path, bytes));
        const prefabs = result.prefabs.map((prefab) => {
            const name = prefab.name.replace(/[\\/:*?"<>|\x00-\x1f]+/g, '-').trim() || 'Prefab';
            return this.addPrefab({ ...prefab, name }).name;
        });
        return { assets, prefabs };
    }

    /**
     * Puts a file in the project's assets at `path` (under `assets/`, in folders if it says so),
     * or replaces the asset there. Returns its path. Not undoable. Saved with Save.
     */
    putAsset(path: string, bytes: Uint8Array): string {
        const p = this.project.get();
        if (!p) throw new Error('no project is open');
        path = normalizePath(path);
        if (!path.startsWith('assets/')) throw new Error(`an asset's path starts with assets/: ${path}`);
        if (!p.doc.assets.includes(path)) {
            this.project.set({ ...p, doc: { ...p.doc, assets: [...p.doc.assets, path] } });
            this.settingsChanged = true; // project.json lists it
        }
        this.missingAssets.set(this.missingAssets.get().filter((m) => m.path !== path));
        this.runtime.assets.set(path, bytes);
        this.assetsChanged.add(path);
        this.updateDirty();
        this.assetsVersion.set(this.assetsVersion.get() + 1);
        return path;
    }

    /**
     * Takes an asset out of the project: components that use it show nothing. Save deletes its
     * file. Not undoable.
     */
    deleteAsset(path: string): void {
        const p = this.project.get();
        if (!p || !p.doc.assets.includes(path)) return;
        this.project.set({ ...p, doc: { ...p.doc, assets: p.doc.assets.filter((a) => a !== path) } });
        this.runtime.assets.delete(path);
        this.assetsChanged.delete(path);
        this.missingAssets.set(this.missingAssets.get().filter((m) => m.path !== path));
        this.removed.add(path);
        this.settingsChanged = true;
        this.updateDirty();
        this.assetsVersion.set(this.assetsVersion.get() + 1);
    }

    /* ── script components ─────────────────────────────────────── */

    /** The project's script components, by name, in the order the project lists them. */
    scripts(): string[] {
        return this.project.get()?.doc.components.map((c) => c.name) ?? [];
    }

    /**
     * A script's source as last edited: the draft if it was edited (it may not compile), else the
     * running version, else the file in the project (a script that didn't compile at load).
     */
    async scriptSource(name: string): Promise<string> {
        const draft = this.drafts.get(name);
        if (draft !== undefined) return draft;
        const source = this.runtime.kind(name)?.source;
        if (source !== undefined) return source;
        const p = this.project.get();
        const file = p?.doc.components.find((c) => c.name === name)?.file;
        if (!p || !file) throw new Error(`no script component called ${name}`);
        return p.store.read(file);
    }

    /** Why `name` can't be a new component's name, or null if it can. */
    checkScriptName(name: string): string | null {
        if (!/^[A-Za-z_$][\w$]*$/.test(name)) return 'A name is letters, digits and _, not starting with a digit (it\'s what scenes save the component under).';
        if (this.runtime.kind(name) || this.scripts().includes(name)) return `There's already a component called ${name}.`;
        return null;
    }

    /**
     * Makes a new script component in the project, from `source` (default: a starter that turns
     * its entity), and defines it. Not undoable: delete it to take it back. Saved with Save.
     */
    async newScript(name: string, source = SCRIPT_TEMPLATE): Promise<void> {
        const p = this.project.get();
        if (!p) throw new Error('no project is open');
        const bad = this.checkScriptName(name);
        if (bad) throw new Error(bad);
        const kind = await compileScript(this.runtime, name, source); // throws if it doesn't compile
        const doc: ProjectDoc = { ...p.doc, components: [...p.doc.components, { name, file: `components/${name}.js` }] };
        this.project.set({ ...p, doc });
        this.drafts.set(name, source);
        this.runtime.define(kind);
        this.scriptsChanged.add(name);
        this.settingsChanged = true; // project.json lists it
        this.updateDirty();
    }

    /**
     * Changes a script's source and, if it compiles, redefines it: its components are rebuilt
     * with the new fields, keeping their values, and start again. If it doesn't compile, the
     * previous version keeps running and the error is returned (and listed in
     * {@link EditorSession.scriptErrors}); the source is kept as a draft either way.
     */
    async editScript(name: string, source: string): Promise<ScriptError | null> {
        if (!this.scripts().includes(name)) throw new Error(`no script component called ${name}`);
        this.drafts.set(name, source);
        this.scriptsChanged.add(name);
        this.updateDirty();
        let error: ScriptError | null = null;
        try {
            await this.runtime.defineScript(name, source);
        } catch (e) {
            error = e instanceof ScriptError ? e : new ScriptError(name, e instanceof Error ? e.message : String(e), { cause: e });
        }
        // a newer edit may have landed while this one compiled: the latest one wins
        if (this.drafts.get(name) !== source) return error;
        this.scriptErrors.set([...this.scriptErrors.get().filter((x) => x.component !== name), ...(error ? [error] : [])]);
        return error;
    }

    /**
     * Takes a script component out of the project: it stops, and is no longer listed or saved.
     * Components of it on entities stay, as saved, but don't run (remove them, or make the script
     * again). Save deletes its file. Not undoable.
     */
    deleteScript(name: string): void {
        const p = this.project.get();
        if (!p || !this.scripts().includes(name)) return;
        const file = p.doc.components.find((c) => c.name === name)!.file;
        this.project.set({ ...p, doc: { ...p.doc, components: p.doc.components.filter((c) => c.name !== name) } });
        this.removed.add(file);
        this.runtime.undefine(name);
        this.drafts.delete(name);
        this.scriptsChanged.delete(name);
        this.scriptErrors.set(this.scriptErrors.get().filter((x) => x.component !== name));
        this.settingsChanged = true;
        this.updateDirty();
    }

    /* ── scenes and files ─────────────────────────────────────── */

    /** The project's scenes, by path, in the order it lists them. */
    scenes(): string[] {
        return [...(this.project.get()?.doc.scenes ?? [])];
    }

    /**
     * Every file of the open project, by path: `project.json`, its scenes, script components,
     * prefabs and assets (what the file tree shows), sorted.
     */
    filePaths(): string[] {
        const p = this.project.get();
        if (!p) return [];
        const doc = p.doc;
        return [...doc.scenes, ...doc.components.map((c) => c.file), ...doc.prefabs, ...doc.assets].sort((a, b) => a.localeCompare(b));
    }

    /** Why `name` can't be a scene's (a file name), or null if it can. */
    checkSceneName(name: string): string | null {
        if (!name.trim()) return 'A scene needs a name.';
        if (/[\\/:*?"<>|\x00-\x1f]/.test(name)) return 'A scene\'s name is a file name: no \\ / : * ? " < > |.';
        if (this.scenes().includes(scenePath(name))) return `There's already a scene called ${name}.`;
        return null;
    }

    /**
     * Opens another of the project's scenes for editing. The one being left keeps its unsaved
     * changes (Save writes every scene changed), but Undo starts afresh. Refused while playing.
     */
    private sceneAsks = 0;

    async openScene(path: string): Promise<void> {
        const p = this.project.get();
        if (!p) throw new Error('no project is open');
        if (this.mode.get() === 'play') throw new Error('stop playing before opening another scene');
        if (!p.doc.scenes.includes(path)) throw new Error(`no scene ${path} in the project`);
        // the last scene asked for wins, if one is asked for while another is being read
        const ask = ++this.sceneAsks;
        if (path === p.scene) return;
        const text = this.sceneTexts.get(path) ?? await p.store.read(path);
        if (ask !== this.sceneAsks || this.project.get()?.store !== p.store) return;
        const doc = JSON.parse(text) as SceneDoc;
        // the scene being left: kept as it is, if it changed
        if (this.history.head !== this.savedHead || this.scenesChanged.has(p.scene)) {
            this.sceneTexts.set(p.scene, JSON.stringify(this.world.serialize(), null, 4));
            this.scenesChanged.add(p.scene);
        }
        this.world.load(doc);
        this.history.clear();
        this.savedHead = this.history.head;
        this.selection.set(null);
        this.project.set({ ...this.project.get()!, scene: path });
        this.bumpTree();
        this.bumpComponents();
        this.updateDirty();
    }

    /** Makes a new scene (a camera and lights) called `name`, and opens it. Saved with Save. */
    async newScene(name: string): Promise<string> {
        const p = this.project.get();
        if (!p) throw new Error('no project is open');
        const bad = this.checkSceneName(name);
        if (bad) throw new Error(bad);
        const path = scenePath(name);
        this.sceneTexts.set(path, JSON.stringify(newScene(), null, 4));
        this.scenesChanged.add(path);
        this.removed.delete(path);
        this.project.set({ ...p, doc: { ...p.doc, scenes: [...p.doc.scenes, path] } });
        this.settingsChanged = true;
        await this.openScene(path);
        return path;
    }

    /** Makes a scene the one the game starts in. Saved with Save. */
    setStartScene(path: string): void {
        if (!this.scenes().includes(path)) throw new Error(`no scene ${path} in the project`);
        this.updateProject((doc) => ({ ...doc, startScene: path }));
    }

    /** Renames a scene (its file); the start scene follows. Saved with Save. Returns its new path. */
    async renameScene(path: string, name: string): Promise<string> {
        const p = this.project.get();
        if (!p) throw new Error('no project is open');
        if (!p.doc.scenes.includes(path)) throw new Error(`no scene ${path} in the project`);
        const to = scenePath(name);
        if (to === path) return path;
        const bad = this.checkSceneName(name);
        if (bad) throw new Error(bad);
        if (path !== p.scene) this.sceneTexts.set(to, this.sceneTexts.get(path) ?? await p.store.read(path));
        this.sceneTexts.delete(path);
        this.scenesChanged.delete(path);
        this.scenesChanged.add(to);
        this.removed.add(path);
        this.removed.delete(to);
        const doc = { ...p.doc, scenes: p.doc.scenes.map((s) => (s === path ? to : s)), startScene: p.doc.startScene === path ? to : p.doc.startScene };
        this.project.set({ ...p, doc, scene: p.scene === path ? to : p.scene });
        this.settingsChanged = true;
        this.updateDirty();
        return to;
    }

    /**
     * Takes a scene out of the project (not the open one, nor the last). If it was the start
     * scene, the first one left starts. Save deletes its file. Not undoable.
     */
    deleteScene(path: string): void {
        const p = this.project.get();
        if (!p || !p.doc.scenes.includes(path)) return;
        if (path === p.scene) throw new Error('open another scene before deleting this one');
        const scenes = p.doc.scenes.filter((s) => s !== path);
        this.sceneTexts.delete(path);
        this.scenesChanged.delete(path);
        this.removed.add(path);
        this.project.set({ ...p, doc: { ...p.doc, scenes, startScene: p.doc.startScene === path ? scenes[0] : p.doc.startScene } });
        this.settingsChanged = true;
        this.updateDirty();
    }

    /**
     * Renames a script component: its file, and the component on every entity of every scene
     * and prefab. Scripts that name it in their code aren't changed: they're returned, to be
     * changed by hand. Undo starts afresh. Saved with Save. Refused while playing.
     */
    async renameScript(name: string, to: string): Promise<{ mentions: string[] }> {
        const p = this.project.get();
        if (!p) throw new Error('no project is open');
        if (this.mode.get() === 'play') throw new Error('stop playing before renaming');
        const entry = p.doc.components.find((c) => c.name === name);
        if (!entry) throw new Error(`no script component called ${name}`);
        if (to === name) return { mentions: [] };
        const bad = this.checkScriptName(to);
        if (bad) throw new Error(bad);
        const source = await this.scriptSource(name);
        const file = `components/${to}.js`;
        const doc: ProjectDoc = { ...p.doc, components: p.doc.components.map((c) => (c.name === name ? { name: to, file } : c)) };
        this.project.set({ ...p, doc });
        // the new kind first, so the entities' components find it; then the old one goes
        let error: ScriptError | null = null;
        try {
            this.runtime.define(await compileScript(this.runtime, to, source));
        } catch (e) {
            error = e instanceof ScriptError ? e : new ScriptError(to, e instanceof Error ? e.message : String(e), { cause: e });
        }
        await this.rewriteScenes((json) => renameComponent(json, name, to));
        for (const prefab of this.runtime.prefabs.values()) {
            if (renameComponent(prefab, name, to)) this.prefabsChanged.add(prefab.name);
        }
        this.runtime.undefine(name);
        this.drafts.delete(name);
        this.drafts.set(to, source);
        this.scriptsChanged.delete(name);
        this.scriptsChanged.add(to);
        this.removed.add(entry.file);
        this.removed.delete(file);
        this.scriptErrors.set([...this.scriptErrors.get().filter((x) => x.component !== name), ...(error ? [error] : [])]);
        this.settingsChanged = true;
        this.updateDirty();
        this.bumpComponents();
        return { mentions: await this.scriptsMentioning(name, [to]) };
    }

    /**
     * Renames a prefab: its file and name. Copies placed don't change. Scripts that spawn it by
     * name aren't changed: they're returned, to be changed by hand. Saved with Save.
     */
    async renamePrefab(name: string, to: string): Promise<{ mentions: string[] }> {
        const p = this.project.get();
        const prefab = this.runtime.prefabs.get(name);
        if (!p || !prefab) throw new Error(`no prefab called ${name}`);
        to = to.trim();
        if (to === name) return { mentions: [] };
        const bad = this.checkPrefabName(to);
        if (bad) throw new Error(bad);
        if (this.runtime.prefabs.has(to)) throw new Error(`There's already a prefab called ${to}.`);
        const from = prefabPath(name);
        const path = prefabPath(to);
        this.runtime.prefabs.delete(name);
        this.runtime.prefabs.set(to, { ...prefab, name: to });
        this.prefabsChanged.delete(name);
        this.prefabsChanged.add(to);
        this.removed.add(from);
        this.removed.delete(path);
        this.project.set({ ...p, doc: { ...p.doc, prefabs: p.doc.prefabs.map((x) => (x === from ? path : x)) } });
        this.settingsChanged = true;
        this.updateDirty();
        this.prefabsVersion.set(this.prefabsVersion.get() + 1);
        return { mentions: await this.scriptsMentioning(name) };
    }

    /**
     * Renames an asset (in its folder): its file, and every use of its path in the project's
     * scenes, prefabs and material assets. Undo starts afresh if the open scene used it. Saved
     * with Save. Refused while playing. Returns its new path.
     */
    async renameAsset(path: string, fileName: string): Promise<string> {
        const p = this.project.get();
        if (!p) throw new Error('no project is open');
        if (this.mode.get() === 'play') throw new Error('stop playing before renaming');
        if (!p.doc.assets.includes(path)) throw new Error(`no asset ${path} in the project`);
        const name = fileName.trim();
        if (!name || /[\\/:*?"<>|\x00-\x1f]/.test(name)) throw new Error('A file name can\'t be empty or have \\ / : * ? " < > | in it.');
        const to = path.slice(0, path.lastIndexOf('/') + 1) + name;
        if (to === path) return path;
        if (p.doc.assets.includes(to)) throw new Error(`There's already a file called ${name} there.`);
        if (assetKind(to) !== assetKind(path)) throw new Error(`${name} isn't the same kind of file: keep its extension (${path.slice(path.lastIndexOf('.'))}).`);
        const asset = this.runtime.assets.get(path);
        if (!asset) throw new Error(`${path} couldn't be read when the project opened, so it can't be renamed`);
        this.putAsset(to, asset.bytes);
        // its uses: scenes, prefabs, then materials (their own files are assets)
        await this.rewriteScenes((json) => replaceString(json, path, to));
        for (const prefab of this.runtime.prefabs.values()) {
            if (replaceString(prefab, path, to)) this.prefabsChanged.add(prefab.name);
        }
        for (const m of this.project.get()!.doc.assets.filter((a) => a.endsWith('.material.json') && a !== path)) {
            const bytes = this.runtime.assets.get(m)?.bytes;
            if (!bytes) continue;
            let json: unknown;
            try {
                json = JSON.parse(new TextDecoder().decode(bytes));
            } catch {
                continue;
            }
            if (replaceString(json, path, to)) this.putAsset(m, new TextEncoder().encode(JSON.stringify(json, null, 4)));
        }
        this.deleteAsset(path);
        return to;
    }

    /**
     * Where a file is used, for a warning before it's deleted: the scenes and prefabs with
     * entities that use an asset or a component, the materials that use a texture, and the
     * scripts that name a component or prefab. A scene is "used" if it's the start scene.
     */
    async usesOf(path: string): Promise<string[]> {
        const p = this.project.get();
        if (!p) return [];
        const out: string[] = [];
        const doc = p.doc;
        const component = doc.components.find((c) => c.file === path)?.name;
        const prefab = doc.prefabs.includes(path) ? [...this.runtime.prefabs.values()].find((x) => prefabPath(x.name) === path)?.name : undefined;
        if (doc.scenes.includes(path)) {
            if (doc.startScene === path) out.push('the game starts in it');
            return out;
        }
        const uses = (json: unknown) => (component ? usesComponent(json, component) : prefab ? 0 : countString(json, path));
        if (!prefab) {
            for (const scene of doc.scenes) {
                const json = scene === p.scene ? this.world.serialize() : JSON.parse(this.sceneTexts.get(scene) ?? await p.store.read(scene));
                const n = uses(json);
                if (n) out.push(`${sceneName(scene)} (${n} ${n > 1 ? 'entities' : 'entity'})`);
            }
            for (const x of this.runtime.prefabs.values()) {
                const n = uses(x);
                if (n) out.push(`the prefab ${x.name}`);
            }
            if (!component) {
                for (const m of doc.assets.filter((a) => a.endsWith('.material.json') && a !== path)) {
                    const bytes = this.runtime.assets.get(m)?.bytes;
                    try {
                        if (bytes && countString(JSON.parse(new TextDecoder().decode(bytes)), path)) out.push(`the material ${m.slice(m.lastIndexOf('/') + 1)}`);
                    } catch { /* not JSON */ }
                }
            }
        }
        const named = component ?? prefab;
        if (named) for (const s of await this.scriptsMentioning(named, component ? [component] : [])) out.push(`the script ${s}`);
        return out;
    }

    /** The scripts whose code has `name` in it as a word (a component's or prefab's name), but for `except`. */
    private async scriptsMentioning(name: string, except: string[] = []): Promise<string[]> {
        const word = new RegExp(`(^|[^\\w$])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\w$])`);
        const out: string[] = [];
        for (const s of this.scripts()) {
            if (except.includes(s)) continue;
            if (word.test(await this.scriptSource(s))) out.push(s);
        }
        return out;
    }

    /**
     * Changes every scene: the open one (reloaded, with Undo started afresh, if it changed) and
     * the others, kept to be written by Save. `change` returns whether it changed one.
     */
    private async rewriteScenes(change: (json: SceneDoc) => boolean | number): Promise<void> {
        const p = this.project.get()!;
        for (const scene of p.doc.scenes) {
            if (scene === p.scene) {
                const json = this.world.serialize();
                if (!change(json)) continue;
                this.world.load(json);
                this.history.clear();
                this.savedHead = this.history.head;
                this.scenesChanged.add(scene);
                this.bumpTree();
                continue;
            }
            const json = JSON.parse(this.sceneTexts.get(scene) ?? await p.store.read(scene)) as SceneDoc;
            if (!change(json)) continue;
            this.sceneTexts.set(scene, JSON.stringify(json, null, 4));
            this.scenesChanged.add(scene);
        }
    }

    /* ── edit and play ─────────────────────────────────────────── */

    /** Starts play mode: `play` components start, after a snapshot of the scene is taken. */
    play(): void {
        if (this.mode.get() === 'play' || !this.project.get()) return;
        this.snapshot = this.world.serialize();
        this.history.startRecording();
        this.runtime.setMode('play');
        this.mode.set('play');
    }

    /**
     * Stops play mode: the scene goes back to the snapshot, then the edits made while playing are
     * made again (an edit to an entity the game removed is skipped).
     */
    stop(): void {
        if (this.mode.get() !== 'play') return;
        const steps = this.stopNow();
        let failed = 0;
        for (const s of steps) {
            try {
                s.undo ? s.command.revert() : s.command.apply();
            } catch {
                failed++;
            }
        }
        if (failed) console.warn(`[editor] ${failed} edit(s) made while playing couldn't be made again`);
        const sel = this.selection.get();
        if (sel && !this.world.get(sel)) this.selection.set(null);
        this.bumpTree();
        this.bumpComponents();
    }

    private stopNow() {
        if (this.mode.get() !== 'play') return [];
        this.runtime.setMode('edit');
        const steps = this.history.stopRecording();
        if (this.snapshot) this.world.load(this.snapshot);
        this.snapshot = null;
        this.mode.set('edit');
        return steps;
    }

    /* ── reading ───────────────────────────────────────────────── */

    /** The entity with this uuid, if it's in the scene. */
    entity(uuid: string | null | undefined): ThreeEntity | undefined {
        return uuid ? this.world.get(uuid) : undefined;
    }

    /** The selected entity. */
    selected(): ThreeEntity | undefined {
        return this.entity(this.selection.get());
    }

    /* ── edits ─────────────────────────────────────────────────── */

    /** Runs an edit as an undoable command. */
    edit(command: Command): void {
        this.history.push(command);
    }

    undo(): void {
        this.history.undo();
    }

    redo(): void {
        this.history.redo();
    }

    /** Sets one field of a component, from JSON or a live value (a colour string, `[x, y, z]`...). */
    setField(uuid: string, component: string, field: string, value: unknown): void {
        const entity = this.need(uuid);
        const type = this.runtime.typeOf(component) ?? this.world.registry.get(component);
        const def = type?.schema.fields[field];
        if (!def) throw new Error(`no field "${field}" on ${component}`);
        const before = fieldToJson(def, entity.userData.components[component]?.[field]);
        const set = (v: unknown) => {
            const e = this.need(uuid);
            const c = e.userData.components[component];
            if (!c) throw new Error(`${e.name || uuid} has no ${component}`);
            applyFieldValue(c, field, def, v);
            this.world.changed(e, component, field);
        };
        const key = `${uuid} ${component} ${field}`;
        const command: Command & { key: string; after: unknown } = {
            label: `Edit ${component}.${field}`,
            key,
            after: fieldToJson(def, value),
            apply() { set(this.after); },
            revert() { set(before); },
            merge(next) {
                const n = next as typeof command;
                if (n.key !== key) return false;
                this.after = n.after;
                return true;
            },
        };
        this.edit(command);
    }

    /** Sets an entity's position, rotation (radians) or scale. */
    setTransform(uuid: string, key: TransformKey, value: Vec3): void {
        const e = this.need(uuid);
        const before: Vec3 = key === 'rotation' ? [e.rotation.x, e.rotation.y, e.rotation.z] : (e[key].toArray() as Vec3);
        const set = (v: Vec3) => {
            const target = this.need(uuid);
            if (key === 'rotation') target.rotation.set(v[0], v[1], v[2]);
            else target[key].set(v[0], v[1], v[2]);
            this.world.changed(target);
        };
        const k = `${uuid} ${key}`;
        const command: Command & { k: string; after: Vec3 } = {
            label: `${key === 'position' ? 'Move' : key === 'rotation' ? 'Rotate' : 'Scale'} ${e.name || 'entity'}`,
            k,
            after: [...value] as Vec3,
            apply() { set(this.after); },
            revert() { set(before); },
            merge(next) {
                const n = next as typeof command;
                if (n.k !== k) return false;
                this.after = n.after;
                return true;
            },
        };
        this.edit(command);
    }

    rename(uuid: string, name: string): void {
        const before = this.need(uuid).name;
        const set = (n: string) => {
            const e = this.need(uuid);
            e.name = n;
            this.world.changed(e);
        };
        this.edit({ label: `Rename to ${name}`, apply: () => set(name), revert: () => set(before) });
    }

    setVisible(uuid: string, visible: boolean): void {
        const set = (v: boolean) => {
            const e = this.need(uuid);
            e.visible = v;
            this.world.changed(e);
        };
        this.edit({ label: visible ? 'Show' : 'Hide', apply: () => set(visible), revert: () => set(!visible) });
    }

    /**
     * Adds entities from saved docs (keeping their uuids), under `parent` (default: the top
     * level), and selects the first.
     */
    addEntities(docs: EntityDoc[], parent: string | null = null, label = 'Add'): void {
        const roots = docs.filter((d) => !docs.some((o) => o.uuid === d.parent));
        this.edit({
            label,
            apply: () => {
                this.world.instantiate(docs, { parent: parent ? this.need(parent) : this.world.root });
                this.selection.set(roots[0]?.uuid ?? null);
                this.bumpTree();
            },
            revert: () => {
                for (const r of roots) {
                    const e = this.world.get(r.uuid);
                    if (e) this.world.remove(e);
                }
                if (roots.some((r) => r.uuid === this.selection.get())) this.selection.set(null);
                this.bumpTree();
            },
        });
    }

    /** Adds an entity made from a template ({@link ENTITY_TEMPLATES}) at `position`. */
    addFromTemplate(template: keyof typeof ENTITY_TEMPLATES, position: Vec3 = [0, 0, 0]): string {
        const t = ENTITY_TEMPLATES[template];
        const uuid = MathUtils.generateUUID();
        this.addEntities([{
            uuid, name: t.name, parent: null, position, rotation: [0, 0, 0], scale: [1, 1, 1],
            components: structuredClone(t.components),
        }], null, `Add ${t.name}`);
        return uuid;
    }

    /** Adds an entity with a `Model` component showing a model asset, at `position`; named after the file. */
    addModel(path: string, position: Vec3 = [0, 0, 0]): string {
        const uuid = MathUtils.generateUUID();
        const name = path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '') || 'Model';
        this.addEntities([{
            uuid, name, parent: null, position, rotation: [0, 0, 0], scale: [1, 1, 1],
            components: { Model: { model: path } },
        }], null, `Add ${name}`);
        return uuid;
    }

    /** Removes an entity and everything under it. */
    removeEntity(uuid: string): void {
        const e = this.need(uuid);
        const docs = this.world.serializeEntities([e]);
        const parent = this.world.parentOf(e)?.uuid ?? null;
        const index = (e.parent ?? this.world.root).children.indexOf(e);
        this.edit({
            label: `Delete ${e.name || 'entity'}`,
            apply: () => {
                const target = this.world.get(uuid);
                if (target) this.world.remove(target);
                if (this.selection.get() === uuid) this.selection.set(null);
                this.bumpTree();
            },
            revert: () => {
                const under: Object3D = parent ? this.need(parent) : this.world.root;
                const [made] = this.world.instantiate(docs, { parent: under });
                moveTo(under, made, index);
                this.bumpTree();
            },
        });
    }

    /** Copies an entity (and what's under it) next to it, with new uuids, and selects the copy. */
    duplicate(uuid: string): string {
        const e = this.need(uuid);
        const copies = this.withNewIds(this.world.serializeEntities([e]));
        if (copies[0]) copies[0].name = `${e.name || 'Entity'} copy`;
        this.addEntities(copies, this.world.parentOf(e)?.uuid ?? null, `Duplicate ${e.name || 'entity'}`);
        return copies[0].uuid;
    }

    /** Moves an entity under another (null: the top level), keeping where it is in the world. */
    reparent(uuid: string, parent: string | null): void {
        const e = this.need(uuid);
        const before = this.world.parentOf(e)?.uuid ?? null;
        if (before === parent) return;
        const index = (e.parent ?? this.world.root).children.indexOf(e);
        const set = (p: string | null, at?: number) => {
            const target = this.need(uuid);
            const under: Object3D = p ? this.need(p) : this.world.root;
            this.world.reparent(target, under);
            if (at !== undefined) moveTo(under, target, at);
            this.bumpTree();
        };
        this.edit({ label: `Move ${e.name || 'entity'} in the hierarchy`, apply: () => set(parent), revert: () => set(before, index) });
    }

    /** Adds a component (its defaults, then `data`). */
    addComponent(uuid: string, name: string, data?: Record<string, unknown>): void {
        const had = this.need(uuid).userData.components[name];
        const previous = had === undefined ? undefined : this.componentJson(name, had);
        this.edit({
            label: `Add ${name}`,
            apply: () => {
                this.world.addComponent(this.need(uuid), name, data);
                this.bumpComponents();
            },
            revert: () => {
                const e = this.need(uuid);
                if (previous) this.world.addComponent(e, name, previous);
                else this.world.removeComponent(e, name);
                this.bumpComponents();
            },
        });
    }

    removeComponent(uuid: string, name: string): void {
        const component = this.need(uuid).userData.components[name];
        if (component === undefined) return;
        const saved = this.componentJson(name, component);
        this.edit({
            label: `Remove ${name}`,
            apply: () => {
                this.world.removeComponent(this.need(uuid), name);
                this.bumpComponents();
            },
            revert: () => {
                const e = this.need(uuid);
                // a component whose type isn't defined (a script that doesn't compile) goes back as
                // saved; it's kept and saved, but the world's index misses it until the scene reloads
                if (this.world.registry.get(name)) this.world.addComponent(e, name, saved);
                else e.userData.components[name] = saved;
                this.bumpComponents();
            },
        });
    }

    /* ── internals ─────────────────────────────────────────────── */

    private componentJson(name: string, component: object): Record<string, unknown> {
        const type = this.world.registry.get(name);
        return type ? componentToJson(type, component as Record<string, any>) : structuredClone(component as Record<string, unknown>);
    }

    private need(uuid: string): ThreeEntity {
        const e = this.world.get(uuid);
        if (!e) throw new Error(`no entity ${uuid} in the scene`);
        return e;
    }

    private makeRuntime(): Runtime {
        const runtime = new Runtime({ input: this.input });
        defineBuiltins(runtime);
        return runtime;
    }

    private watch(): void {
        for (const off of this.unsubscribe) off();
        const w = this.world;
        const tree = () => this.bumpTree();
        const comps = () => this.bumpComponents();
        this.unsubscribe = [
            w.on('entityAdded', tree),
            w.on('entityRemoved', tree),
            w.on('reparented', tree),
            w.on('componentAdded', comps),
            w.on('componentRemoved', comps),
            w.on('changed', (_e, component) => (component === undefined ? this.bumpTree() : this.bumpComponents())),
            this.runtime.on('kind', () => this.kindsVersion.set(this.kindsVersion.get() + 1)),
        ];
    }

    private bumpTree(): void {
        this.treeVersion.set(this.treeVersion.get() + 1);
    }

    private bumpComponents(): void {
        this.componentsVersion.set(this.componentsVersion.get() + 1);
    }
}

/** Where a scene called `name` is kept. @category Editor */
export function scenePath(name: string): string {
    return `scenes/${name.trim()}.scene.json`;
}

/** A scene's name, from its path. @category Editor */
export function sceneName(path: string): string {
    return path.slice(path.lastIndexOf('/') + 1).replace(/\.scene\.json$/, '');
}

/** Renames a component on every entity of a scene or prefab; whether it changed any. */
function renameComponent(doc: { entities: EntityDoc[] }, from: string, to: string): boolean {
    let changed = false;
    for (const e of doc.entities) {
        if (!(from in e.components)) continue;
        // keep its place among the entity's components
        e.components = Object.fromEntries(Object.entries(e.components).map(([k, v]) => [k === from ? to : k, v]));
        changed = true;
    }
    return changed;
}

/** How many entities of a scene or prefab have a component. */
function usesComponent(doc: unknown, name: string): number {
    return ((doc as { entities?: EntityDoc[] }).entities ?? []).filter((e) => name in (e.components ?? {})).length;
}

/** Replaces every string `from` in a JSON value (in place) with `to`; whether it did. */
function replaceString(json: unknown, from: string, to: string): boolean {
    let changed = false;
    const visit = (v: unknown): unknown => {
        if (v === from) {
            changed = true;
            return to;
        }
        if (Array.isArray(v)) for (let i = 0; i < v.length; i++) v[i] = visit(v[i]);
        else if (v && typeof v === 'object') for (const k of Object.keys(v)) (v as Record<string, unknown>)[k] = visit((v as Record<string, unknown>)[k]);
        return v;
    };
    visit(json);
    return changed;
}

/** In a scene or prefab, how many entities have the string `s` somewhere in their components; elsewhere, whether it's there at all (0 or 1). */
function countString(json: unknown, s: string): number {
    const has = (v: unknown): boolean => v === s || (Array.isArray(v) ? v.some(has) : !!v && typeof v === 'object' && Object.values(v).some(has));
    const entities = (json as { entities?: EntityDoc[] })?.entities;
    if (Array.isArray(entities)) return entities.filter((e) => has(e.components)).length;
    return has(json) ? 1 : 0;
}

/** Puts `child` at `index` among `parent`'s children. */
function moveTo(parent: Object3D, child: Object3D, index: number): void {
    const list = parent.children;
    const at = list.indexOf(child);
    if (at < 0 || index < 0 || index >= list.length || at === index) return;
    list.splice(at, 1);
    list.splice(index, 0, child);
}
