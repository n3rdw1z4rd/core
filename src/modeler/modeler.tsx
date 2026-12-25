import { MathUtils, Matrix4, Mesh, MeshStandardMaterial, type Bone, type Material, type Object3D } from 'three';
import { Signal } from '../signal';
import { unmount } from '../smoke-ui/cleanup';
import { Choices } from '../smoke-ui/components/Choices';
import { pickFiles } from '../smoke-ui/components/files';
import { Menu, type MenuEntry } from '../smoke-ui/components/Menu';
import { alertBox, ask, busyBox, confirmBox, promptBox, Sheet } from '../smoke-ui/components/Sheet';
import { ControlsPanel } from '../smoke-ui/components/ControlsPanel';
import { KeysPanel } from '../smoke-ui/components/KeysPanel';
import { Tabs } from '../smoke-ui/components/Tabs';
import { navigationSettings, type NavigationSettings } from '../input/navigation';
import { Input } from '../input/input';
import { InputManager } from '../input/input-manager';
import { Keymap } from '../input/keymap';
import { shortcut } from '../input/bindings';
import { injectStyle } from '../smoke-ui/components/style';
import { ensureTheme } from '../smoke-ui/components/theme';
import { toast } from '../smoke-ui/components/Toast';
import { Tree, type TreeNode } from '../smoke-ui/components/Tree';
import { ASSET_TYPES } from '../engine/assets';
import type { UnityAsset } from '../engine/unity';
import { exportGlb, exportGltf, exportObj, exportStl, fileNameOf, type ExportFiles, type ExportFormat } from './export';
import { mergeModel, ModelLibrary, type ModelerFile, type OpenedPackage, type UnityPick } from './library';
import { isModelFile, MODEL_FILES } from './load';
import { describeStats, emptyModel, materialsOf, modelStats, texturesOf, type ModelDoc } from './model';
import { buildPrimitive, PRIMITIVE_NAMES, type PrimitiveKind } from './primitives';
import { ArmatureEdit, restoreArmature, snapshotArmature, type ArmatureSnapshot } from './armature-edit';
import { armatureOf, bonesOf, isBone, captureRest, clearPose, isArmature, newArmature, poseOf, setPose, type BonePose, type PoseChannel } from './armature';
import { zip } from '../zip';
import { ThumbnailRenderer } from './thumbnails';
import { materialPanel } from './materials-panel';
import { saveFiles } from './save';
import { MODELER_CSS } from './style';
import { EditMode, type EditModeState } from './edit-mode';
import type { EditMesh, SelectMode } from './mesh';
import type { Axis, TransformKind } from './transform';

/** A mesh's mirror modifier, as Blender's: across which of its own axes, and how. */
interface MirrorSettings {
    axes: Axis[];
    /** in edit mode, vertices on the plane stay there, and none cross it */
    clip: boolean;
    /** joins the vertices on the plane with their mirrors, when applied */
    merge: boolean;
}
import { ModelViewport, type ModelViewState, type Shading, type ViewSide } from './viewport';
import { deferredLibraryStore, indexedDbLibraryStore, memoryLibraryStore, ModelerAssetLibrary, sha256, type LibraryAsset, type LibraryStore } from './asset-library';
import { librarySheet } from './library-sheet';
import { cubeProject, markSeams, packIslands, projectFromView, seamsFromIslands, smartProject, unwrap, type UVResult } from './uv';
import { UVView } from './uv-view';
import { UVEditor } from './uv-edit';

/** Options for {@link createModeler}. @category Modeler */
export interface ModelerOptions {
    /** shown at the left of the status bar and in the About box, e.g. the app's version */
    version?: string;
    /** where the Asset Library is kept; default: this browser's IndexedDB (memory if it has none) */
    libraryStore?: LibraryStore;
    /**
     * Shows a Unity package in a Package panel when one is opened, as before the Asset Library
     * (which then doesn't take packages from Open or a drop). Off by default; kept for now.
     */
    packagePanel?: boolean;
    /** makes pictures of the Asset Library's assets in the background, once it's opened (default true; needs WebGL) */
    thumbnails?: boolean;
}

/**
 * How files are opened: as a model of their own (in a tab of its own, unless the tab showing is
 * empty), or added to the model open. @category Modeler
 */
export type OpenMode = 'open' | 'add';

/** A model open in the modeler, in a tab of its own. @category Modeler */
export interface ModelTab {
    readonly id: number;
    /** the model; null for an empty tab */
    readonly doc: ModelDoc | null;
}

/** A running modeler, made by {@link createModeler}. @category Modeler */
export interface Modeler {
    readonly root: HTMLElement;
    readonly library: ModelLibrary;
    readonly viewport: ModelViewport;
    /** the keyboard shortcuts (Preferences → Keys changes them; kept for next time) */
    readonly keys: Keymap;
    /** the armature in pose mode, if any (Ctrl+Tab or Shift+Tab) */
    readonly pose: Signal<Object3D | null>;
    /** the armature in edit mode, if any (Tab on an armature) */
    readonly armatureEdit: Signal<ArmatureEdit | null>;
    /** the model showing (the tab picked's), if any */
    readonly model: Signal<ModelDoc | null>;
    /** the models open, a tab each; there's always one, which may be empty */
    readonly tabs: Signal<readonly ModelTab[]>;
    /** the tab showing */
    readonly activeTab: Signal<number>;
    /** Shows a tab's model, as it was left: its selection, edit mode, undo history and view. */
    switchTab(id: number): void;
    /** Closes a tab (asking first if its model was changed); resolves to whether it closed. */
    closeTab(id: number): Promise<boolean>;
    /** the objects selected; the last is the active one */
    readonly selection: Signal<Object3D[]>;
    /** the Unity package open in the Package panel, if any */
    readonly package: Signal<OpenedPackage | null>;
    /** edit mode: the mesh edited, its selection, and the undo history */
    readonly edit: EditMode;
    /** the UV view, and whether it shows (View → UV view) */
    readonly uv: { readonly view: UVView; readonly shown: Signal<boolean>; readonly editor: UVEditor };
    /** Opens files: model files (with the files they use); Unity packages go to the Asset Library. */
    openFiles(files: (File | ModelerFile)[], mode?: OpenMode): Promise<void>;
    /** the Asset Library: Unity packages and model files imported into it, kept between visits */
    readonly assets: ModelerAssetLibrary;
    /** Imports files into the Asset Library (asking about ones already in it), and shows it. */
    importAssets(files: (File | ModelerFile)[]): Promise<void>;
    /** Adds assets of the library to the model open (a new one if none), or opens them as the model. */
    useAssets(assets: LibraryAsset[], mode?: OpenMode): Promise<void>;
    /** Opens the Asset Library window. */
    showLibrary(): void;
    /** Opens prefabs and models of the open Unity package. */
    openFromPackage(pick: UnityPick, mode?: OpenMode): Promise<void>;
    /** Exports the model (or the selected objects); asks for options where the format has them. */
    exportAs(format: ExportFormat): Promise<void>;
    dispose(): void;
}

/** what Open… offers: models and the files they use */
const OPENABLE = [...MODEL_FILES, '.bin', '.mtl', ...ASSET_TYPES.texture];
/** what Import asset… offers: those, and Unity packages */
const IMPORTABLE = [...OPENABLE, '.unitypackage'];
const isPackage = (name: string) => name.toLowerCase().endsWith('.unitypackage');

/** where the controls settings are kept */
const CONTROLS_KEY = 'core-modeler-controls';
const loadControls = (): NavigationSettings => {
    try { return navigationSettings(JSON.parse(localStorage.getItem(CONTROLS_KEY) ?? 'null')); } catch { return navigationSettings(null); }
};

/** where changed keys are kept */
const KEYS_KEY = 'core-modeler-keys';
const loadKeys = (): unknown => {
    try { return JSON.parse(localStorage.getItem(KEYS_KEY) ?? '{}'); } catch { return {}; }
};/** Shade auto smooth's angle in degrees, as Blender's default */
const AUTO_SMOOTH = 30;
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const fmt = (x: number) => String(+x.toFixed(3));
const kindOf = (o: Object3D) =>
    (o as { isSkinnedMesh?: boolean }).isSkinnedMesh ? 'skinned mesh' : (o as Mesh).isMesh ? 'mesh' : (o as { isBone?: boolean }).isBone ? 'bone' : o.children.some((c) => (c as { isBone?: boolean }).isBone) ? 'armature' : o.children.length ? 'group' : 'empty';

/**
 * Mounts the modeler in `container`: the model in the view, the outliner on the left (and a
 * Unity package's contents under it), the properties of what's selected on the right.
 *
 * @category Modeler
 */
export function createModeler(container: HTMLElement, options: ModelerOptions = {}): Modeler {
    ensureTheme();
    injectStyle('n3rdw1z4rd-modeler', MODELER_CSS);

    const library = new ModelLibrary();
    const model = new Signal<ModelDoc | null>(null);
    const selection = new Signal<Object3D[]>([]);
    const pkg = new Signal<OpenedPackage | null>(null);
    /** bumped when the model's objects change (shown or hidden, added) */
    const version = new Signal(0);
    /** the armature in pose mode, if any: clicks pick its bones, and G R S move them */
    const pose = new Signal<Object3D | null>(null);
    /** the armature in edit mode, if any (Tab on an armature): its joints are what's selected */
    const armatureEdit = new Signal<ArmatureEdit | null>(null);
    const bump = () => version.set(version.get() + 1);

    const stage = <div className="modeler-stage" /> as HTMLElement;
    const root = <div className="modeler">{stage}</div> as HTMLElement;
    container.append(root);
    /** how the views are moved: shared by the 3D and UV views, and kept for next time */
    const controls = new Signal<NavigationSettings>(loadControls());
    const offControls = controls.subscribe((c) => { try { localStorage.setItem(CONTROLS_KEY, JSON.stringify(c)); } catch { /* storage blocked: not kept */ } });
    const viewport = new ModelViewport(stage, controls);
    pose.subscribe((armature) => { viewport.posing = armature; });
    armatureEdit.subscribe((edit) => { viewport.armatureEdit = edit; });
    const editMode = new EditMode(viewport);
    const editing = () => editMode.mesh.get();

    const message = new Signal('');
    let messageTimer = 0;
    const say = (text: string, ms = 4000) => {
        message.set(text);
        clearTimeout(messageTimer);
        if (ms) messageTimer = window.setTimeout(() => message.set(''), ms);
    };
    const fail = (e: unknown) => {
        console.error(e);
        say(e instanceof Error ? e.message : String(e), 10_000);
        toast(e instanceof Error ? e.message : String(e), { kind: 'error' });
    };
    const guard = (fn: () => unknown) => () => {
        try {
            const r = fn();
            if (r instanceof Promise) r.catch(fail);
        } catch (e) {
            fail(e);
        }
    };

    /* ── the model ─────────────────────────────────────────────── */

    /* ── tabs: the models open ──────────────────────────────────── */

    /** a model open, with what's put aside while another tab shows */
    interface Tab extends ModelTab {
        doc: ModelDoc | null;
        selection: Object3D[];
        edit: EditModeState | null;
        view: ModelViewState | null;
    }
    let nextTab = 1;
    const blankTab = (doc: ModelDoc | null = null): Tab => ({ id: nextTab++, doc, selection: [], edit: null, view: null });
    const tabs = new Signal<readonly Tab[]>([blankTab()]);
    const activeTab = new Signal<number>(tabs.get()[0].id);
    const currentTab = () => tabs.get().find((t) => t.id === activeTab.get())!;
    const historyOf = (t: Tab) => (t.id === activeTab.get() ? editMode.history : t.edit?.history);
    /** whether a tab's model was changed (has something to undo) */
    const changedTab = (t: Tab) => !!historyOf(t)?.canUndo.get();
    /** an empty tab: no model, or a new one nothing was done to, to put a model opened in */
    const isBlank = (t: Tab) => !t.doc || (!t.doc.root.children.length && !changedTab(t));
    const forgetMirrors = (doc: ModelDoc | null) => doc?.root.traverse((o) => { mirrors.delete(o as Mesh); });
    let showing = 0;
    /** shows a tab's model as it was left */
    const showTab = (tab: Tab) => {
        const doc = tab.doc;
        leaveArmatureEdit(true);
        pose.set(null);
        if (doc) captureRest(doc.root);
        model.set(doc);
        viewport.setModel(doc);
        if (tab.edit) editMode.resume(tab.edit);
        tab.edit = null;
        doc?.root.traverse((o) => { const m = mirrors.get(o as Mesh); if (m) viewport.setMirror(o as Mesh, m.axes); });
        const kept = new Set<Object3D>();
        doc?.root.traverse((o) => { kept.add(o); });
        selection.set(tab.selection.filter((o) => kept.has(o)));
        bump();
        tabs.set([...tabs.get()]);
        const view = tab.view;
        const token = ++showing;
        requestAnimationFrame(() => {
            if (token !== showing) return;
            layout();
            if (view) viewport.setViewState(view);
            else viewport.frame(undefined, false);
        });
    };
    /** puts the tab showing aside, as it is */
    const stashTab = () => {
        const tab = currentTab();
        tab.selection = selection.get();
        tab.edit = editMode.suspend();
        tab.view = viewport.viewState();
    };
    const switchTab = (id: number) => {
        if (id === activeTab.get() || !tabs.get().some((t) => t.id === id)) return;
        stashTab();
        activeTab.set(id);
        showTab(currentTab());
    };
    /** opens a model in a tab of its own (the one showing, if it's empty) */
    const openTab = (doc: ModelDoc) => {
        if (isBlank(currentTab())) return setModel(doc);
        stashTab();
        const tab = blankTab(doc);
        tabs.set([...tabs.get(), tab]);
        activeTab.set(tab.id);
        showTab(tab);
    };
    const closeTab = async (id: number): Promise<boolean> => {
        const tab = tabs.get().find((t) => t.id === id);
        if (!tab) return false;
        if (tab.doc && changedTab(tab) && !(await confirmBox('Close the model', `Close ${tab.doc.name}? Its changes go with it, unless it was exported.`, 'Close', 'Cancel', true))) return false;
        const list = tabs.get();
        const at = list.indexOf(tab);
        forgetMirrors(tab.doc);
        if (tab.id !== activeTab.get()) {
            tabs.set(list.filter((t) => t !== tab));
            return true;
        }
        editMode.reset();
        const rest = list.filter((t) => t !== tab);
        const next = rest[Math.min(at, rest.length - 1)] ?? blankTab();
        tabs.set(rest.length ? rest : [next]);
        activeTab.set(next.id);
        showTab(next);
        say(tab.doc ? `Closed ${tab.doc.name}` : '');
        return true;
    };
    /** puts a model in the tab showing, in place of its own */
    const setModel = (doc: ModelDoc | null) => {
        const tab = currentTab();
        editMode.reset();
        forgetMirrors(tab.doc);
        tab.doc = doc;
        tab.selection = [];
        tab.view = null;
        showTab(tab);
    };
    const objectById = (id: string | null) => (id ? model.get()?.root.getObjectByProperty('uuid', id) ?? null : null);

    /** shows a model just opened, or adds it to the one open */
    const take = (doc: ModelDoc, mode: OpenMode) => {
        const current = model.get();
        if (mode === 'add' && current) {
            const added = [...doc.root.children];
            mergeModel(current, doc);
            captureRest(current.root);
            selection.set(added);
            bump();
            say(`Added ${doc.name} to ${current.name}`);
        } else {
            openTab(doc);
            say(`Opened ${doc.name}`);
        }
        const notes = model.get()?.notes ?? [];
        if (doc.notes.length || (mode === 'open' && notes.length)) toast(`${plural(notes.length, 'note')} on the import: see Notes`, { ms: 4000 });
    };

    /* ── opening ───────────────────────────────────────────────── */

    /** what the Loading box says, kept in step with the status line */
    const progress = new Signal('');
    const step = (text: string) => {
        progress.set(text);
        say(text, 0);
    };
    /** runs `work` behind a modal Loading box that says `text` (and what `step()` says after) */
    const loading = <T,>(text: string, work: () => Promise<T>): Promise<T> => {
        step(text);
        return busyBox(progress, work);
    };

    let batch = 0;
    const openFiles = async (files: (File | ModelerFile)[], mode: OpenMode = 'open') => {
        if (!files.length) return;
        // packages go to the Asset Library (unless the Package panel is on)
        if (!options.packagePanel && files.some((f) => isPackage(f.name))) {
            const rest = files.filter((f) => !isPackage(f.name));
            if (rest.length) await openFiles(rest, mode);
            return importAssets(files.filter((f) => isPackage(f.name)));
        }
        // (says why nothing opened, once the Loading box has gone)
        const nothing = await loading(`Loading ${files.length === 1 ? files[0].name : plural(files.length, 'file')}…`, () => readAndOpen(files, mode));
        if (nothing) await alertBox('Nothing to open', nothing);
    };
    /** opens or adds what `files` hold; returns why nothing opened, if nothing did */
    const readAndOpen = async (files: (File | ModelerFile)[], mode: OpenMode): Promise<string | null> => {
        let nothing: string | null = null;
        const read = await Promise.all(files.map(async (f): Promise<ModelerFile> => (f instanceof Blob ? { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) } : f)));
        const packages = read.filter((f) => f.name.toLowerCase().endsWith('.unitypackage'));
        const rest = read.filter((f) => !packages.includes(f));
        if (packages.length) {
            const file = packages[0];
            step(`Loading ${file.name}…`);
            const opened = await library.readPackage(file);
            pkg.set(opened);
            const { prefabs, models } = opened.contents;
            say(`${file.name}: ${plural(prefabs.length, 'prefab')} and ${plural(models.length, 'model')}. Double-click one to open it`);
            if (!prefabs.length && !models.length) nothing = `${file.name} has no prefabs or models.`;
            // one thing in it: open it at once
            else if (!rest.length && prefabs.length + models.length === 1) await openFromPackage(prefabs.length ? { prefabs: [prefabs[0].path] } : { models: [models[0].path] }, mode);
        }
        if (!rest.length) return nothing;
        // each drop in a folder of its own, so files of the same name don't clash
        const paths = library.addFiles(rest, `files/${++batch}`);
        const found = library.models(paths);
        if (!found.length) return packages.length ? nothing : `Open ${MODEL_FILES.join(', ')} or .unitypackage files (with the textures, .bin and .mtl files they use).`;
        step(`Opening ${found.length === 1 ? found[0].replace(/^.*\//, '') : plural(found.length, 'model')}…`);
        const docs = [];
        for (const path of found) docs.push(await library.openFile(path));
        const [first, ...others] = docs;
        for (const d of others) mergeModel(first, d);
        if (others.length) first.name = fileNameOf(first.name);
        take(first, mode);
        return nothing;
    };

    const openFromPackage = async (pick: UnityPick, mode: OpenMode = 'open') => {
        const opened = pkg.get();
        if (!opened) return;
        const n = (pick.prefabs?.length ?? 0) + (pick.models?.length ?? 0);
        if (!n) return;
        const name = n === 1 ? [...(pick.prefabs ?? []), ...(pick.models ?? [])][0].replace(/^.*\//, '') : plural(n, 'item');
        take(await loading(`Opening ${name}…`, () => library.openUnity(opened, pick)), mode);
    };

    /** asks for files to open */
    const openAction = (mode: OpenMode) => guard(async () => {
        const files = await pickFiles({ accept: options.packagePanel ? IMPORTABLE : OPENABLE, multiple: true });
        if (files.length) await openFiles(files, mode);
    });

    /* ── the Asset Library ─────────────────────────────────────── */

    const assets = new ModelerAssetLibrary(options.libraryStore ?? deferredLibraryStore(indexedDbLibraryStore().then((s) => s ?? memoryLibraryStore())));
    void assets.refresh().catch(fail);
    /** packages read this visit, by import: reading one again takes seconds */
    const readPackages = new Map<string, Promise<OpenedPackage>>();
    /** imports of files put into the model library this visit */
    const loadedImports = new Set<string>();
    const readImportPackage = (importId: string) => {
        let p = readPackages.get(importId);
        if (!p) {
            p = assets.filesOf(importId).then(([file]) => library.readPackage(file));
            p.catch(() => readPackages.delete(importId));
            readPackages.set(importId, p);
        }
        return p;
    };
    /** what to do with an import like one in the library already; null: skip it */
    const askDuplicate = async (name: string, hash: string): Promise<{ name: string; replace?: string } | null> => {
        const dup = assets.findDuplicate(name, hash);
        if (!dup) return { name };
        const answer = dup.kind === 'same'
            ? await ask('Already in the library', `${name} is in the Asset Library already, as “${dup.existing.name}”: the same files.`, [
                { label: 'Keep both', value: 'both' },
                { label: 'Skip', value: 'skip', primary: true },
            ])
            : await ask('One of that name', `The Asset Library has “${dup.existing.name}” already, with other contents. Replace it, keep both, or skip this one?`, [
                { label: 'Skip', value: 'skip' },
                { label: 'Keep both', value: 'both' },
                { label: 'Replace', value: 'replace', primary: true, danger: true },
            ]);
        if (answer === 'replace') return { name: dup.existing.name, replace: dup.existing.id };
        if (answer === 'both') return { name: assets.freeName(name) };
        return null;
    };
    let persisted = false;
    const importAssets = async (input: (File | ModelerFile)[]) => {
        if (!input.length) return;
        const files = await Promise.all(input.map(async (f): Promise<ModelerFile> => (f instanceof Blob ? { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) } : f)));
        // ask the browser to keep the library when the disk fills (a packs' worth is big)
        if (!persisted) { persisted = true; void (navigator.storage as { persist?: () => Promise<boolean> } | undefined)?.persist?.().catch(() => {}); }
        const packages = files.filter((f) => isPackage(f.name));
        const rest = files.filter((f) => !isPackage(f.name));
        if (rest.length && !rest.some((f) => isModelFile(f.name))) {
            if (!packages.length) return alertBox('Nothing to import', `Import .unitypackage files, or ${MODEL_FILES.join(', ')} files (with the textures, .bin and .mtl files they use).`);
            rest.length = 0;
        }
        const added: string[] = [];
        let assetCount = 0;
        for (const file of packages) {
            const name = file.name.replace(/\.unitypackage$/i, '');
            const hash = await loading(`Reading ${file.name}…`, () => sha256(file.bytes));
            const choice = await askDuplicate(name, hash);
            if (!choice) continue;
            const entry = await loading(`Importing ${file.name}…`, async () => {
                const opened = await library.readPackage(file);
                step(`Saving ${file.name} into the Asset Library…`);
                if (choice.replace) { await assets.remove(choice.replace); readPackages.delete(choice.replace); }
                const e = await assets.addPackage(file, opened.contents, { name: choice.name, hash });
                readPackages.set(e.id, Promise.resolve(opened));
                assetCount += opened.contents.prefabs.length + opened.contents.models.length;
                return e;
            });
            added.push(entry.id);
        }
        if (rest.length) {
            const name = ModelerAssetLibrary.filesName(rest);
            const hash = await ModelerAssetLibrary.filesHash(rest);
            const choice = await askDuplicate(name, hash);
            if (choice) {
                const entry = await loading('Saving into the Asset Library…', async () => {
                    if (choice.replace) { await assets.remove(choice.replace); loadedImports.delete(choice.replace); }
                    return assets.addFiles(rest, { name: choice.name, hash });
                });
                assetCount += rest.filter((f) => isModelFile(f.name)).length;
                added.push(entry.id);
            }
        }
        say('');
        if (!added.length) return;
        if (!assets.store.lasting) toast('This browser won\'t keep the Asset Library between visits: its storage is off', { kind: 'error', ms: 6000 });
        say(`Imported ${plural(assetCount, 'asset')} into the Asset Library`);
        librarySheetView.show(`i:${added[added.length - 1]}`);
    };
    const importAction = guard(async () => {
        const files = await pickFiles({ accept: IMPORTABLE, multiple: true });
        if (files.length) await importAssets(files);
    });
    /** one use of the model library at a time: the thumbnails' and the user's take turns */
    let turn: Promise<unknown> = Promise.resolve();
    const exclusive = <T,>(fn: () => Promise<T>): Promise<T> => {
        const r = turn.then(fn);
        turn = r.catch(() => undefined);
        return r;
    };
    /** assets of the library as models: one for the assets of each import, or (`each`) one each */
    const loadAssets = (list: LibraryAsset[], each = false) => exclusive(() => loadAssetsNow(list, each));
    const loadAssetsNow = async (list: LibraryAsset[], each = false): Promise<ModelDoc[]> => {
        const byImport = new Map<string, LibraryAsset[]>();
        for (const a of list) (byImport.get(a.importId) ?? byImport.set(a.importId, []).get(a.importId)!).push(a);
        const docs: ModelDoc[] = [];
        for (const [importId, items] of byImport) {
            const entry = assets.imports.get().find((i) => i.id === importId);
            if (!entry) continue;
            if (entry.kind === 'package') {
                const opened = await readImportPackage(importId);
                const of = (group: LibraryAsset[]) => library.openUnity(opened, {
                    prefabs: group.filter((a) => a.kind === 'prefab').map((a) => a.path),
                    models: group.filter((a) => a.kind === 'model').map((a) => a.path),
                });
                if (each) for (const a of items) docs.push(await of([a]));
                else docs.push(await of(items));
            } else {
                const folder = `library/${importId}`;
                if (!loadedImports.has(importId)) {
                    library.addFiles(await assets.filesOf(importId), folder);
                    loadedImports.add(importId);
                }
                for (const a of items) docs.push(await library.openFile(`${folder}/${a.path}`));
            }
        }
        return docs;
    };
    /** adds assets to the model open (a new one if none), or opens them as the model */
    const useAssets = async (list: LibraryAsset[], mode: OpenMode = 'add') => {
        if (!list.length) return;
        const label = list.length === 1 ? list[0].name : plural(list.length, 'asset');
        const doc = await loading(`Opening ${label}…`, async () => {
            const docs = await loadAssets(list);
            const [first, ...others] = docs;
            if (!first) throw new Error('Those assets are no longer in the library');
            for (const d of others) mergeModel(first, d);
            if (docs.length > 1 || list.length > 1) first.name = list.length === 1 ? list[0].name : first.name;
            return first;
        });
        librarySheetView.open.set(false);
        take(doc, mode === 'add' && model.get() ? 'add' : 'open');
    };
    const removeImport = async (importId: string) => {
        const entry = assets.imports.get().find((i) => i.id === importId);
        if (!entry) return;
        const n = assets.assets.get().filter((a) => a.importId === importId).length;
        if (!(await confirmBox('Remove import', `Take “${entry.name}” and its ${plural(n, 'asset')} out of the Asset Library? Models opened from it stay as they are.`, 'Remove', 'Cancel', true))) return;
        await assets.remove(importId);
        readPackages.delete(importId);
        loadedImports.delete(importId);
        librarySheetView.folder.set('all');
        say(`Removed ${entry.name} from the Asset Library`);
    };
    /** asks how, then saves assets as files: one asset's, or several in a zip, a folder each */
    const exportAssets = async (list: LibraryAsset[]) => {
        if (!list.length) return;
        const label = list.length === 1 ? list[0].name : plural(list.length, 'asset');
        const r = await promptBox(`Export ${label}`, {
            message: list.length > 1 ? 'Each asset as a model of its own, all in one .zip, a folder each.' : undefined,
            fields: [
                { name: 'format', label: 'Format', type: 'select', value: 'glb', options: [
                    { value: 'glb', label: 'glTF binary (.glb)' },
                    { value: 'gltf', label: 'glTF (.gltf, with its .bin and textures)' },
                    { value: 'obj', label: 'OBJ (.obj, with its .mtl and textures)' },
                    { value: 'stl', label: 'STL, for 3D printing (millimetres, Z up, binary)' },
                ] },
            ],
            ok: 'Export',
        });
        if (!r) return;
        const format = r.format as ExportFormat;
        const files = await loading(`Exporting ${label}…`, async () => {
            const docs = await loadAssets(list, true);
            const out: ExportFiles = {};
            const used = new Set<string>();
            for (const [i, doc] of docs.entries()) {
                const name = fileNameOf(list[i]?.name ?? doc.name);
                step(`Exporting ${name} (${i + 1} of ${docs.length})…`);
                const one: ExportFiles = format === 'glb' ? { [`${name}.glb`]: await exportGlb(doc) }
                    : format === 'gltf' ? await exportGltf(doc)
                    : format === 'obj' ? await exportObj(doc)
                    : await exportStl(doc, { binary: true, up: 'z', scale: 1000 });
                if (docs.length === 1) return one;
                // a folder each; the same name twice (a prefab and its model): "Crate (2)"
                let dir = name;
                for (let n = 2; used.has(dir.toLowerCase()); n++) dir = `${name} (${n})`;
                used.add(dir.toLowerCase());
                for (const [file, bytes] of Object.entries(one)) out[`${dir}/${file}`] = bytes;
            }
            return out;
        });
        const names = Object.keys(files);
        const saved = names.length === 1 || list.length === 1
            ? await saveFiles(files, `${fileNameOf(list[0].name)}.zip`)
            : await saveFiles({ 'Assets.zip': zip(files) });
        say(saved ? `Exported ${label}` : '');
    };
    /** asks, then forgets assets (an import left with none goes too) */
    const removeAssets = async (list: LibraryAsset[]) => {
        if (!list.length) return;
        const label = list.length === 1 ? `“${list[0].name}”` : plural(list.length, 'asset');
        if (!(await confirmBox('Remove from the library', `Take ${label} out of the Asset Library? Models opened from ${list.length === 1 ? 'it' : 'them'} stay as they are. An import left with nothing in it goes too.`, 'Remove', 'Cancel', true))) return;
        const emptied = await assets.removeAssets(list.map((a) => a.id));
        for (const id of emptied) { readPackages.delete(id); loadedImports.delete(id); }
        if (emptied.includes(librarySheetView.folder.get()?.replace(/^[if]:([^:]+).*$/, '$1') ?? '')) librarySheetView.folder.set('all');
        say(`Removed ${label} from the Asset Library`);
    };
    /* ── the Asset Library's thumbnails ─────────────────────────── */

    /** pictures of the assets, by id, as object URLs */
    const thumbUrls = new Signal<ReadonlyMap<string, string>>(new Map());
    const libraryStatus = new Signal('');
    const thumbFailed = new Set<string>();
    const thumbRenderer = new ThumbnailRenderer();
    let thumbsRead: Promise<void> | null = null;
    let thumbing = false;
    let disposed = false;
    const setThumbs = (change: (m: Map<string, string>) => void) => { const m = new Map(thumbUrls.get()); change(m); thumbUrls.set(m); };
    /** the pictures kept from earlier visits */
    const readThumbs = () => (thumbsRead ??= assets.store.thumbs().then((kept) => setThumbs((m) => {
        for (const [id, blob] of kept) if (!m.has(id)) m.set(id, URL.createObjectURL(blob));
    })).catch(() => undefined));
    /** makes the pictures that are missing, one at a time, giving way to anything the user does */
    const makeThumbs = async () => {
        if (thumbing || options.thumbnails === false) return;
        thumbing = true;
        try {
            await readThumbs();
            let made = 0;
            for (;;) {
                if (disposed) return;
                const todo = assets.assets.get().filter((a) => !thumbUrls.get().has(a.id) && !thumbFailed.has(a.id));
                if (!todo.length) break;
                libraryStatus.set(`Making thumbnails: ${made.toLocaleString('en')} of ${(made + todo.length).toLocaleString('en')}`);
                const a = todo[0];
                try {
                    const blob = await exclusive(async () => {
                        const [doc] = await loadAssetsNow([a], true);
                        if (!doc) throw new Error('no longer in the library');
                        return thumbRenderer.render(doc);
                    });
                    // (it may have been removed meanwhile)
                    if (disposed || !assets.assets.get().some((x) => x.id === a.id)) continue;
                    await assets.store.putThumb(a.id, blob);
                    setThumbs((m) => m.set(a.id, URL.createObjectURL(blob)));
                    made++;
                } catch {
                    thumbFailed.add(a.id); // shown by its format's name; tried again next visit
                }
                await new Promise((r) => setTimeout(r, 0));
            }
        } finally {
            thumbing = false;
            libraryStatus.set('');
            thumbRenderer.release();
        }
    };
    // pictures of assets taken out of the library are let go
    const offThumbAssets = assets.assets.subscribe((list) => {
        const ids = new Set(list.map((a) => a.id));
        if (![...thumbUrls.get().keys()].some((id) => !ids.has(id))) return;
        setThumbs((m) => { for (const [id, url] of m) if (!ids.has(id)) { URL.revokeObjectURL(url); m.delete(id); } });
    });

    const librarySheetView = librarySheet(assets, {
        importAssets: async () => { const files = await pickFiles({ accept: IMPORTABLE, multiple: true }); if (files.length) await importAssets(files); },
        use: (list, mode) => useAssets(list, mode).catch(fail),
        exportAssets: (list) => exportAssets(list).catch(fail),
        removeAssets: (list) => removeAssets(list).catch(fail),
        removeImport: (id) => removeImport(id).catch(fail),
    }, { thumbnails: thumbUrls, status: libraryStatus });
    const offLibraryOpen = librarySheetView.open.subscribe((shown) => { if (shown) void makeThumbs(); });
    const showLibrary = () => librarySheetView.show();

    /* ── exporting ─────────────────────────────────────────────── */

    const exportAs = async (format: ExportFormat) => {
        const doc = model.get();
        if (!doc) return;
        const selected = selection.get();
        const only = { name: 'selected', label: `Only the ${plural(selected.length, 'selected object')}`, type: 'checkbox' as const, value: false };
        let objects: Object3D[] | undefined;
        let files: ExportFiles;
        if (format === 'stl') {
            const r = await promptBox('Export STL', {
                message: 'For 3D printing: the meshes\' triangles, with no colours or materials. Skinned meshes as they are posed now.',
                fields: [
                    { name: 'units', label: 'Size', type: 'select', value: 'mm', options: [
                        { value: 'mm', label: 'Millimetres (×1000), as slicers read it' },
                        { value: 'as-is', label: 'As it is (×1)' },
                        { value: 'height', label: 'Scaled to a height' },
                    ] },
                    { name: 'height', label: 'Height, when scaled to one', type: 'number', value: 100, min: 0.001, step: 1 },
                    { name: 'up', label: 'Up', type: 'select', value: 'z', options: [{ value: 'z', label: 'Z up (slicers, CAD)' }, { value: 'y', label: 'Y up (as in the modeler)' }] },
                    { name: 'binary', label: 'Binary (smaller; untick for ASCII text)', type: 'checkbox', value: true },
                    { name: 'perMesh', label: 'A file for each mesh', type: 'checkbox', value: false },
                    ...(selected.length ? [only] : []),
                ],
                ok: 'Export',
            });
            if (!r) return;
            objects = r.selected ? selected : undefined;
            files = await withModifiers(() => exportStl(doc, {
                objects, binary: r.binary === true, up: r.up === 'y' ? 'y' : 'z', perMesh: r.perMesh === true,
                scale: r.units === 'as-is' ? 1 : 1000, height: r.units === 'height' ? Number(r.height) || undefined : undefined,
            }));
        } else {
            if (selected.length) {
                const r = await promptBox(`Export ${format === 'glb' ? 'glTF binary (.glb)' : format === 'gltf' ? 'glTF (.gltf)' : 'OBJ'}`, { fields: [only], ok: 'Export' });
                if (!r) return;
                if (r.selected) objects = selected;
            }
            say('Exporting…', 0);
            const name = fileNameOf(doc.name);
            files = await withModifiers(async () => format === 'glb' ? { [`${name}.glb`]: await exportGlb(doc, { objects }) }
                : format === 'gltf' ? await exportGltf(doc, { objects })
                : await exportObj(doc, { objects }));
        }
        const saved = await saveFiles(files, `${fileNameOf(doc.name)}.zip`);
        say(saved ? `Exported ${Object.keys(files).length === 1 ? Object.keys(files)[0] : plural(Object.keys(files).length, 'file')}` : '');
    };

    /* ── selecting and showing ─────────────────────────────────── */

    const objects = () => {
        const out: Object3D[] = [];
        model.get()?.root.traverse((o) => { if (o !== model.get()!.root) out.push(o); });
        return out;
    };
    /** the objects A picks from: in pose mode the posed armature's bones, else everything but bones */
    const selectable = () => { const posed = pose.get(); return posed ? bonesOf(posed) : objects().filter((o) => !isBone(o)); };
    const selectAll = () => selection.set(selectable());
    const invert = () => {
        const now = new Set(selection.get());
        selection.set(selectable().filter((o) => !now.has(o)));
    };
    const hide = (list: Object3D[], visible: boolean) => {
        for (const o of list) o.visible = visible;
        bump();
    };
    const hideSelected = () => { hide(selection.get(), false); selection.set([]); };
    const revealAll = () => { const hidden = objects().filter((o) => !o.visible); hide(hidden, true); selection.set(hidden); };
    const hideOthers = () => {
        const keep = new Set<Object3D>();
        for (const o of selection.get()) { o.traverseAncestors((a) => keep.add(a)); o.traverse((d) => keep.add(d)); }
        hide(objects().filter((o) => !keep.has(o) && o.visible), false);
    };

    /* ── edit mode ─────────────────────────────────────────────── */

    const isMesh = (o: Object3D | undefined): o is Mesh => !!o && (o as Mesh).isMesh === true;
    /** Tab: edits the active mesh, or goes back to object mode */
    const toggleEdit = () => {
        if (editing()) return editMode.toggle(null);
        if (armatureEdit.get()) return leaveArmatureEdit();
        const posed = pose.get();
        if (posed) { togglePose(); return enterArmatureEdit(posed); }
        const sel = selection.get();
        const o = sel[sel.length - 1];
        if (o && armatureOf(o)) return enterArmatureEdit(armatureOf(o)!);
        if (!isMesh(o)) return say(o ? `${o.name || 'This'} is not a mesh: select a mesh to edit it` : 'Select a mesh to edit it (Tab)');
        if (!isShown(o)) return say(`${o.name || 'This mesh'} is hidden`);
        selection.set([o]);
        editMode.toggle(o);
    };
    const isShown = (o: Object3D) => { for (let at: Object3D | null = o; at; at = at.parent) if (!at.visible) return false; return true; };
    const editAll = () => editMode.change('Select all', (e) => e.selectAll());
    const editNone = () => editMode.change('Select none', (e) => e.clearSelection());
    const editInvert = () => editMode.change('Invert selection', (e) => e.invertSelection());
    const editLinked = () => editMode.change('Select linked', (e) => e.selectLinked());
    const transform = (kind: TransformKind) => { const why = editMode.transform(kind); if (why) say(why); };

    /* ── objects: adding, transforming, duplicating, deleting ──── */

    /** the material new shapes get (one, shared, as Blender's default) */
    /** the material shapes added to a model share (each model its own, so changing it changes only that model's) */
    const shapeMaterials = new WeakMap<ModelDoc, Material>();
    const newMaterial = () => {
        const doc = model.get();
        if (!doc) return freshMaterial();
        let m = shapeMaterials.get(doc);
        if (!m) shapeMaterials.set(doc, (m = freshMaterial()));
        return m;
    };
    /** a new material, with a name none of the model's has: Material, then Material.001 */
    const freshMaterial = () => {
        const taken = new Set(modelMaterials().map((m) => m.name));
        let name = 'Material';
        for (let i = 1; taken.has(name); i++) name = `Material.${String(i).padStart(3, '0')}`;
        return new MeshStandardMaterial({ name, color: 0xa0a0a0, roughness: 0.5 });
    };
    const modelMaterials = () => {
        const out = new Set<Material>();
        model.get()?.root.traverse((o) => { if ((o as Mesh).isMesh) for (const m of materialsOf(o as Mesh)) out.add(m); });
        return [...out];
    };
    const materials = materialPanel({
        editMode,
        materials: modelMaterials,
        newMaterial: freshMaterial,
        changed: (rebuild) => { if (rebuild) bump(); },
        say,
        fail,
    });
    /** a name no object of the model has: Cube, then Cube.001, as Blender's */
    const uniqueName = (base: string) => {
        const taken = new Set(objects().map((o) => o.name));
        if (!taken.has(base)) return base;
        for (let i = 1; ; i++) {
            const name = `${base}.${String(i).padStart(3, '0')}`;
            if (!taken.has(name)) return name;
        }
    };
    const topLevel = (list: Object3D[]) => list.filter((o) => !list.some((p) => p !== o && isUnder(o, p)));
    const isUnder = (o: Object3D, p: Object3D) => { for (let a = o.parent; a; a = a.parent) if (a === p) return true; return false; };
    /** Shift+A: a shape at the origin; in edit mode, into the mesh */
    const addPrimitive = (kind: PrimitiveKind) => {
        const name = PRIMITIVE_NAMES[kind];
        const part = buildPrimitive(kind);
        const mesh = editing();
        if (mesh) {
            mesh.updateWorldMatrix(true, false);
            const why = editMode.addInto(part, new Matrix4().copy(mesh.matrixWorld).invert(), `Add ${name}`);
            return say(why ?? `Added a ${name.toLowerCase()} to ${mesh.name || 'the mesh'}`);
        }
        if (!model.get()) setModel(emptyModel('Untitled'));
        const doc = model.get()!;
        const geometry = part.toGeometry();
        const object = new Mesh(geometry, newMaterial());
        object.name = uniqueName(name);
        editMode.adopt(object, part);
        const before = selection.get();
        editMode.history.push({
            label: `Add ${name}`,
            apply: () => { doc.root.add(object); selection.set([object]); bump(); },
            revert: () => { doc.root.remove(object); selection.set(before.filter((o) => o.parent)); bump(); },
        });
        say(`Added ${object.name}`);
    };
    /* ── armatures and pose mode ────────────────────────────────── */

    /** the armature to pose: the active object's, or that of a skinned mesh's bones */
    const armatureToPose = (): Object3D | null => {
        const o = selection.get().at(-1);
        const own = armatureOf(o);
        if (own) return own;
        const bones = (o as { skeleton?: { bones: Object3D[] } } | undefined)?.skeleton?.bones;
        return bones?.length ? armatureOf(bones[0]) : null;
    };
    /** Ctrl+Tab: poses the armature (moving its bones moves the meshes they skin), or goes back to object mode */
    const togglePose = () => {
        const posed = pose.get();
        if (posed) {
            pose.set(null);
            selection.set([posed]);
            return say('Object mode');
        }
        if (editing()) return say('Tab to object mode first, to pose an armature');
        const edited = armatureEdit.get()?.armature;
        if (edited) leaveArmatureEdit();
        const armature = edited ?? armatureToPose();
        if (!armature) return say(`Select an armature (or a mesh it moves) to pose it (${keys.label('mode.pose')})`);
        captureRest(armature);
        pose.set(armature);
        selection.set(selection.get().filter((o) => isBone(o) && armatureOf(o) === armature));
        say(`Posing ${armature.name || 'the armature'}: click bones, then ${keys.label('object.rotate')} to turn them; ${keys.label('pose.clear_rotation')} clears`);
    };
    /** Alt+G, Alt+R, Alt+S: puts the selected bones' location, rotation or scale back to their rest pose */
    const clearSelectedPose = (channel: PoseChannel) => {
        const bones = selection.get().filter(isBone);
        if (!bones.length) return say('Select bones to clear (in pose mode)');
        const before = new Map(bones.map((b): [Bone, BonePose] => [b, poseOf(b)]));
        if (!clearPose(bones, channel)) return say('Already at rest');
        const after = new Map(bones.map((b): [Bone, BonePose] => [b, poseOf(b)]));
        const label = `Clear ${channel}`;
        editMode.history.push({
            label,
            apply: () => { for (const [b, p] of after) setPose(b, p); bump(); },
            revert: () => { for (const [b, p] of before) setPose(b, p); bump(); },
        });
        bump();
    };
    /** Add → Armature: one bone, a metre tall, at the origin */
    const addArmature = () => {
        if (editing()) return say('Tab to object mode to add an armature');
        if (!model.get()) setModel(emptyModel('Untitled'));
        const doc = model.get()!;
        const armature = newArmature(uniqueName('Armature'));
        const before = selection.get();
        editMode.history.push({
            label: 'Add armature',
            apply: () => { doc.root.add(armature); selection.set([armature]); bump(); },
            revert: () => { pose.set(null); doc.root.remove(armature); selection.set(before.filter((o) => o.parent)); bump(); },
        });
        say(`Added ${armature.name}: ${keys.label('mode.pose')} poses it`);
    };

    /** Tab on an armature: edits its rest pose, as joints (the meshes it skins stay still) */
    function enterArmatureEdit(armature: Object3D) {
        const doc = model.get();
        if (!doc) return;
        const edit = new ArmatureEdit(armature, doc.root);
        selection.set([armature]);
        armatureEdit.set(edit);
        bump();
        say(`Editing ${armature.name || 'the armature'}: click joints, G R S move them, E extrudes a bone from a tip, X deletes; Tab when done`);
    }
    /** back to object mode: the bones as they stand become the rest pose, and the pose goes back on */
    function leaveArmatureEdit(quiet = false) {
        const edit = armatureEdit.get();
        if (!edit) return;
        if (viewport.modalActive) viewport.endModal(false);
        edit.finish();
        armatureEdit.set(null);
        bump();
        if (!quiet) say('Object mode');
    }
    /** an undo step for a change to the armature being edited: `run` says why it can't, or null */
    const armatureStep = (label: string, run: (edit: ArmatureEdit) => string | null) => {
        const edit = armatureEdit.get();
        const doc = model.get();
        if (!edit || !doc) return;
        const before = snapshotArmature(edit.armature, doc.root);
        const why = run(edit);
        if (why) { restoreArmature(before); return say(why); }
        pushArmature(label, before, snapshotArmature(edit.armature, doc.root));
    };
    const pushArmature = (label: string, before: ArmatureSnapshot, after: ArmatureSnapshot) => {
        editMode.history.push({
            label,
            apply: () => { restoreArmature(after); bump(); },
            revert: () => { restoreArmature(before); bump(); },
        });
    };
    /** G, R, S (and the move after E) on the selected joints; `start` was taken before any change the move belongs with */
    const transformJoints = (kind: TransformKind, label: string, start?: ArmatureSnapshot) => {
        const edit = armatureEdit.get();
        const doc = model.get();
        if (!edit || !doc) return;
        const before = start ?? snapshotArmature(edit.armature, doc.root);
        const from = snapshotArmature(edit.armature, doc.root);
        const keysMoving = edit.joints().filter((j) => edit.selection.has(j.key));
        if (!keysMoving.length) return say('Select joints to move: click a joint or a bone');
        const why = editMode.transformPoints(kind, keysMoving.map((j) => j.position), {
            label,
            move: (points) => edit.place(from, new Map(points.map((p, i) => [keysMoving[i].key, p]))),
            done: (applied) => {
                if (!applied) { restoreArmature(before); bump(); return; }
                pushArmature(label, before, snapshotArmature(edit.armature, doc.root));
                bump();
            },
        });
        if (why) say(why);
    };
    const extrudeBones = () => {
        const edit = armatureEdit.get();
        const doc = model.get();
        if (!edit || !doc) return;
        const before = snapshotArmature(edit.armature, doc.root);
        if (!edit.extrude().length) return say('Select the tip of a bone to extrude from');
        bump();
        transformJoints('move', 'Extrude', before);
    };
    const selectJoints = (keys: string[] | null, add: boolean) => {
        const edit = armatureEdit.get();
        if (!edit) return;
        if (!add) edit.selection.clear();
        for (const k of keys ?? []) {
            if (add && keys!.every((x) => edit.selection.has(x))) edit.selection.delete(k);
            else edit.selection.add(k);
        }
        bump();
    };
    const allJoints = (how: 'all' | 'none' | 'invert') => {
        const edit = armatureEdit.get();
        if (!edit) return;
        const every = edit.joints().map((j) => j.key);
        const was = new Set(edit.selection);
        edit.selection.clear();
        if (how === 'all') every.forEach((k) => edit.selection.add(k));
        if (how === 'invert') every.filter((k) => !was.has(k)).forEach((k) => edit.selection.add(k));
        bump();
    };

    /** G, R, S in object mode */
    const transformObjects = (kind: TransformKind) => {
        const why = editMode.transformObjects(kind, selection.get(), { done: bump });
        if (why) say(why);
    };
    /** X or Delete in object mode: the selected objects (with what's under them) */
    const deleteObjects = () => {
        const doc = model.get();
        const list = topLevel(selection.get());
        if (!doc || !list.length) return say('Select objects to delete');
        if (list.some(isBone)) return say('Bones can\'t be deleted on their own yet: delete their armature with the meshes it moves');
        // a skinned mesh left behind would lose its bones
        const going = new Set<Object3D>();
        for (const o of list) o.traverse((d) => going.add(d));
        const stranded: string[] = [];
        doc.root.traverse((o) => {
            const skinned = o as { isSkinnedMesh?: boolean; skeleton?: { bones: Object3D[] } } & Object3D;
            if (skinned.isSkinnedMesh && !going.has(o) && skinned.skeleton?.bones.some((b) => going.has(b))) stranded.push(o.name || 'a skinned mesh');
        });
        if (stranded.length) return say(`${stranded.slice(0, 3).join(', ')} ${stranded.length === 1 ? 'uses' : 'use'} bones of what's selected: delete ${stranded.length === 1 ? 'it' : 'them'} too`);
        const places = list.map((o) => ({ o, parent: o.parent!, index: o.parent!.children.indexOf(o) }));
        editMode.history.push({
            label: list.length === 1 ? `Delete ${list[0].name || 'object'}` : `Delete ${list.length} objects`,
            apply: () => { for (const p of places) p.parent.remove(p.o); selection.set([]); bump(); },
            revert: () => {
                for (const p of [...places].sort((a, b) => a.index - b.index)) {
                    p.parent.add(p.o);
                    p.parent.children.splice(p.parent.children.indexOf(p.o), 1);
                    p.parent.children.splice(Math.min(p.index, p.parent.children.length), 0, p.o);
                }
                selection.set(list);
                bump();
            },
        });
        say(`Deleted ${list.length === 1 ? list[0].name || 'the object' : plural(list.length, 'object')}`);
    };
    /** Shift+D in object mode: copies of the selected objects (their own meshes), then moves them */
    const duplicateObjects = () => {
        const list = topLevel(selection.get());
        if (!list.length) return say('Select objects to duplicate');
        let rigged = false;
        for (const o of list) o.traverse((d) => { if (isBone(d) || (d as { isSkinnedMesh?: boolean }).isSkinnedMesh) rigged = true; });
        if (rigged) return say('Duplicating armatures and skinned meshes comes with rigging (milestone 5)');
        const before = selection.get();
        const copies = list.map((o) => {
            const c = o.clone(true);
            // each mesh a geometry of its own, and its edit mesh (quads and all) copied with it
            const from: Mesh[] = [];
            o.traverse((d) => { if ((d as Mesh).isMesh) from.push(d as Mesh); });
            let k = 0;
            c.traverse((d) => {
                if (!(d as Mesh).isMesh) return;
                const mesh = d as Mesh;
                const original = from[k++];
                const known = editMode.knownEditMesh(original);
                mesh.geometry = mesh.geometry.clone();
                if (known) editMode.adopt(mesh, known.clone());
                const mirror = mirrors.get(original);
                if (mirror) putMirror(mesh, { ...mirror, axes: [...mirror.axes] });
            });
            c.name = uniqueName(o.name || 'Object');
            return { c, parent: o.parent! };
        });
        const add = () => { for (const { c, parent } of copies) if (c.parent !== parent) parent.add(c); selection.set(copies.map((x) => x.c)); bump(); };
        const remove = () => { for (const { c, parent } of copies) parent.remove(c); selection.set(before); bump(); };
        add();
        const why = editMode.transformObjects('move', copies.map((x) => x.c), { label: 'Duplicate', before: remove, after: add, done: bump });
        if (why) { remove(); say(why); }
    };
    const newModel = () => openTab(emptyModel('Untitled'));

    /* ── the mirror modifier ───────────────────────────────────── */

    /** each mesh's mirror modifier: shown mirrored as you edit, applied on export */
    const mirrors = new Map<Mesh, MirrorSettings>();
    const AXIS_INDEX = { x: 0, y: 1, z: 2 } as const;
    editMode.clipAxes = (mesh) => {
        const m = mirrors.get(mesh);
        return m?.clip ? m.axes.map((a) => AXIS_INDEX[a]) : [];
    };
    const putMirror = (mesh: Mesh, settings: MirrorSettings | null) => {
        if (settings) mirrors.set(mesh, settings);
        else mirrors.delete(mesh);
        viewport.setMirror(mesh, settings?.axes ?? []);
        bump();
    };
    /** changes a mesh's mirror (null: removes it), one undo step */
    const setMirror = (mesh: Mesh, settings: MirrorSettings | null, label: string) => {
        const before = mirrors.get(mesh) ?? null;
        editMode.history.push({ label, apply: () => putMirror(mesh, settings), revert: () => putMirror(mesh, before) });
    };
    /** the meshes a modifier command is for: the one edited, else the selected meshes */
    const modifierTargets = (): Mesh[] => {
        const m = editing();
        return m ? [m] : selection.get().filter(isMesh);
    };
    const addMirror = () => {
        const targets = modifierTargets().filter((m) => !mirrors.has(m));
        if (!targets.length) return say(modifierTargets().length ? 'It has a mirror already' : 'Select a mesh to mirror');
        const rigged = targets.find((m) => editMode.editMeshOf(m).vertexLayout.length);
        if (rigged) return say(`${rigged.name || 'That mesh'} has skin weights or shape keys: mirroring those comes with rigging`);
        const befores = targets.map((m) => mirrors.get(m) ?? null);
        editMode.history.push({
            label: 'Add mirror',
            apply: () => { for (const m of targets) putMirror(m, { axes: ['x'], clip: false, merge: true }); },
            revert: () => targets.forEach((m, i) => putMirror(m, befores[i])),
        });
        say(`Mirrored ${targets.length === 1 ? targets[0].name || 'the mesh' : plural(targets.length, 'mesh', 'meshes')} across X`);
    };
    /** bakes the mirror into the mesh, one undo step */
    const applyMirror = () => {
        if (editing()) return say('Tab to object mode to apply a modifier');
        const targets = modifierTargets().filter((m) => mirrors.has(m));
        if (!targets.length) return say('Select a mesh with a mirror');
        const was = targets.map((m) => mirrors.get(m)!);
        editMode.modifyMeshes(targets, 'Apply mirror', (e) => {
            const m = targets.find((t) => editMode.editMeshOf(t) === e)!;
            for (const a of mirrors.get(m)!.axes) e.mirror(AXIS_INDEX[a], mirrors.get(m)!.merge);
            return true;
        }, {
            apply: () => { for (const m of targets) putMirror(m, null); },
            revert: () => targets.forEach((m, i) => putMirror(m, was[i])),
        });
        say(`Applied the mirror to ${targets.length === 1 ? targets[0].name || 'the mesh' : plural(targets.length, 'mesh', 'meshes')}`);
    };
    const removeMirror = () => {
        const targets = modifierTargets().filter((m) => mirrors.has(m));
        if (!targets.length) return say('Select a mesh with a mirror');
        const was = targets.map((m) => mirrors.get(m)!);
        editMode.history.push({
            label: 'Remove mirror',
            apply: () => { for (const m of targets) putMirror(m, null); },
            revert: () => targets.forEach((m, i) => putMirror(m, was[i])),
        });
    };
    /** runs `work` (an export) with the mirrors applied to the meshes, as they look */
    const withModifiers = async <T,>(work: () => Promise<T> | T): Promise<T> => {
        const doc = model.get();
        const swapped: { mesh: Mesh; geometry: Mesh['geometry'] }[] = [];
        try {
            for (const [mesh, m] of mirrors) {
                if (!doc || !isUnder(mesh, doc.root)) continue;
                const applied = editMode.editMeshOf(mesh).clone();
                for (const a of m.axes) applied.mirror(AXIS_INDEX[a], m.merge);
                swapped.push({ mesh, geometry: mesh.geometry });
                mesh.geometry = applied.toGeometry();
            }
            return await work();
        } finally {
            for (const { mesh, geometry } of swapped) {
                mesh.geometry.dispose();
                mesh.geometry = geometry;
            }
        }
    };
    const extrude = () => { const why = editMode.extrude(); if (why) say(why); };
    const inset = () => { const why = editMode.inset(); if (why) say(why); };
    const bevel = () => { const why = editMode.bevel(); if (why) say(why); };
    const loopCut = () => { const why = editMode.loopCut(); if (why) say(why); };
    const fill = () => {
        let result: number | string = '';
        editMode.modify('Fill', (e) => typeof (result = e.fill()) === 'number');
        say(typeof result === 'string' ? result : 'Filled (Ctrl+Z undoes)');
    };
    const what = (mode: SelectMode, n: number) => plural(n, mode === 'vertex' ? 'vertex' : mode, mode === 'vertex' ? 'vertices' : undefined);
    const deleteSelected = (mode: SelectMode = editMode.selectMode.get()) => {
        const edit = editMode.edit;
        if (!edit) return;
        const n = edit.selected(mode).size;
        if (!n) return say(`No ${mode === 'vertex' ? 'vertices' : `${mode}s`} selected`);
        editMode.modify(`Delete ${what(mode, n)}`, (e) => e.deleteSelected(mode) > 0);
        say(`Deleted ${what(mode, n)} (Ctrl+Z undoes)`);
    };
    const mergeAtCenter = () => {
        let n = 0;
        if (!editMode.modify('Merge at center', (e) => (n = e.mergeAtCenter()) > 0)) return say('Select two vertices or more to merge');
        say(`Merged ${plural(n + 1, 'vertex', 'vertices')} into one`);
    };
    const mergeByDistance = () => {
        let n = 0;
        editMode.modify('Merge by distance', (e) => (n = e.mergeByDistance(0.0001)) > 0);
        say(n ? `Merged away ${plural(n, 'vertex', 'vertices')} (closer than 0.1 mm)` : 'No selected vertices closer than 0.1 mm');
    };
    const trisToQuads = () => {
        let n = 0;
        editMode.modify('Tris to quads', (e) => (n = e.trisToQuads()) > 0);
        say(n ? `Joined ${plural(n * 2, 'triangle')} into ${plural(n, 'quad')}` : 'No selected triangles to join: select faces, flat pairs across an edge that is not a seam');
    };
    /** the meshes a normals tool changes in object mode: those in the selection */
    const selectedMeshes = (): Mesh[] => {
        const out = new Set<Mesh>();
        for (const o of selection.get()) o.traverse((d) => { if (isMesh(d)) out.add(d); });
        return [...out];
    };
    type NormalsTool = 'smooth' | 'auto' | 'flat' | 'outside' | 'flip';
    const NORMALS_LABEL: Record<NormalsTool, string> = {
        smooth: 'Shade smooth', auto: 'Shade auto smooth', flat: 'Shade flat', outside: 'Recalculate outside', flip: 'Flip normals',
    };
    const normals = (tool: NormalsTool) => {
        const label = NORMALS_LABEL[tool];
        let turned = 0;
        let faces = 0;
        const apply = (e: EditMesh, all: boolean): boolean => {
            const chosen = all ? range(e.faceCount) : [...e.selectedFaces];
            if (!chosen.length) return false;
            faces += chosen.length;
            if (tool === 'smooth') e.shadeSmooth(chosen);
            else if (tool === 'auto') e.shadeSmooth(chosen, AUTO_SMOOTH);
            else if (tool === 'flat') e.shadeFlat(chosen);
            else {
                const n = tool === 'flip' ? e.flipFaces(chosen) : e.recalculateOutside(chosen);
                turned += n;
                return n > 0;
            }
            return true;
        };
        if (editing()) {
            const mesh = editMode.mesh.get();
            if (!mesh || !editMode.edit?.selectedFaces.size) return say(`${label}: select faces first (they need all their vertices selected)`);
            const ok = editMode.modify(label, (e) => apply(e, false));
            if (tool === 'outside' && !ok) return say('The selected faces already face outward');
            return say(tool === 'outside' || tool === 'flip' ? `${label}: turned ${plural(turned, 'face')} over` : `${label}: ${plural(faces, 'face')}`);
        }
        const meshes = selectedMeshes();
        if (!meshes.length) return say(`${label}: select a mesh first`);
        const n = editMode.modifyMeshes(meshes, label, (e) => apply(e, true));
        if (!n) return say(tool === 'outside' ? 'Those meshes already face outward' : `${label}: nothing to change`);
        say(tool === 'outside' || tool === 'flip' ? `${label}: turned ${plural(turned, 'face')} over, in ${plural(n, 'mesh', 'meshes')}` : `${label}: ${plural(n, 'mesh', 'meshes')}`);
    };
    editMode.onEnter = (mesh) => { if (selection.get().at(-1) !== mesh) selection.set([mesh]); };
    viewport.onEditPick = (element, add) => editMode.click(element, add);
    viewport.onBoxSelect = (rect, how) => {
        const edit = armatureEdit.get();
        if (!edit) return editMode.box(rect, how);
        const inside = viewport.jointsInRect(rect);
        if (how === 'set') edit.selection.clear();
        for (const k of inside) { if (how === 'subtract') edit.selection.delete(k); else edit.selection.add(k); }
        bump();
    };
    viewport.onJointPick = selectJoints;
    const undo = () => { const c = editMode.history.undoLabel; editMode.undo(); if (c) say(`Undid ${c}`); };
    const redo = () => { const c = editMode.history.redoLabel; editMode.redo(); if (c) say(`Redid ${c}`); };

    /* ── the toolbar ───────────────────────────────────────────── */

    const noModel = Signal.computed(() => !model.get());
    /** a command's keys, for its menu item (they can be changed in Preferences → Keys) */
    const L = (id: string) => keys.label(id);
    const fileMenu = (): MenuEntry[] => [
        { label: 'New', title: 'An empty model, to add shapes to (Shift+A)', onSelect: newModel },
        { label: 'Open…', shortcut: L('file.open'), onSelect: openAction('open') },
        { label: 'Import asset…', title: 'Unity packages and model files, into the Asset Library: kept there between visits', onSelect: importAction },
        { label: 'Asset Library…', title: 'What was imported: add it to the model, or open it', onSelect: showLibrary },
        'separator',
        { label: 'Export', disabled: !model.get(), items: [
            { label: 'glTF binary (.glb)', title: 'One file, with meshes, materials, textures, skins and animations', onSelect: guard(() => exportAs('glb')) },
            { label: 'glTF (.gltf + .bin + textures)', onSelect: guard(() => exportAs('gltf')) },
            { label: 'OBJ (.obj + .mtl + textures)', onSelect: guard(() => exportAs('obj')) },
            { label: 'STL (3D printing)…', onSelect: guard(() => exportAs('stl')) },
        ] },
        'separator',
        { label: 'Close model', title: 'Closes its tab', onSelect: () => void closeTab(activeTab.get()).catch(fail), disabled: !model.get() },
        ...(options.packagePanel ? [{ label: 'Close package', onSelect: () => pkg.set(null), disabled: !pkg.get() } as MenuEntry] : []),
        'separator',
        { label: 'About…', onSelect: guard(() => alertBox('Core Modeler', `A small model editor, from @n3rdw1z4rd/core.${options.version ? `\n\n${options.version}` : ''}`)) },
    ];
    /* ── UVs ───────────────────────────────────────────────────── */

    const showUV = new Signal(false);
    const uvView = new UVView(() => showUV.set(false), controls);
    const preferencesOpen = new Signal(false);
    const preferencesTab = new Signal('controls');
    // (the Keys tab is filled in once the keys exist, below)
    const keysPage = <div /> as HTMLElement;
    const preferences = (
        <Sheet title="Preferences" open={preferencesOpen} width="34rem">
            <Tabs selected={preferencesTab} pages={[
                { id: 'controls', label: 'Controls', content: <ControlsPanel settings={controls} detected={viewport.navigation.scrollDevice} look="W A S D to fly, Q E down and up" /> },
                { id: 'keys', label: 'Keys', content: keysPage },
            ]} />
        </Sheet>
    ) as HTMLDialogElement;
    preferences.classList.add('modeler-preferences');
    uvView.element.hidden = true;
    const uvEditor = new UVEditor(uvView, { editMode, say });
    /** the base colour texture of the material the selected faces (or the first) draw with */
    const uvTexture = (mesh: Mesh, edit: EditMesh) => {
        const slots = [mesh.material].flat() as Material[];
        const first = edit.selectedFaces.values().next().value;
        const slot = first !== undefined ? Math.max(0, edit.faceMaterial[first]) : 0;
        return (slots[slot] as MeshStandardMaterial | undefined)?.map ?? slots.map((m) => (m as MeshStandardMaterial).map).find((t) => t) ?? null;
    };
    const drawUV = () => {
        if (!showUV.get()) return;
        const mesh = editing();
        const edit = editMode.edit;
        uvView.show(mesh && edit ? { edit, name: mesh.name, texture: uvTexture(mesh, edit) } : null);
    };
    const uvSay = (label: string, r: UVResult) => {
        const closed = r.closed ? `; ${plural(r.closed, 'island')} had nothing to cut ${r.closed > 1 ? 'them' : 'it'} open along, so ${r.closed > 1 ? 'they were' : 'it was'} projected: mark seams to unwrap ${r.closed > 1 ? 'them' : 'it'}` : '';
        say(`${label}: ${plural(r.faces, 'face')}, ${plural(r.islands, 'island')}${closed}`, r.closed ? 8000 : 4000);
    };
    /** runs a UV tool on the edit mesh, one undo step; shows the UV view, which is where to see it */
    const uvTool = (label: string, fn: (e: EditMesh) => UVResult | string) => {
        if (!editing()) return say(`${label}: Tab into a mesh first`);
        let result: UVResult | string = '';
        editMode.modify(label, (e) => { result = fn(e); return typeof result !== 'string'; });
        if (typeof result === 'string') return say(result);
        uvSay(label, result);
        showUV.set(true);
    };
    const fromView = (e: EditMesh) => {
        const mesh = editing()!;
        const camera = viewport.view.camera as { aspect?: number; left?: number; right?: number; top?: number; bottom?: number } & typeof viewport.view.camera;
        camera.updateMatrixWorld();
        mesh.updateMatrixWorld();
        const toClip = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(mesh.matrixWorld);
        const aspect = camera.aspect ?? ((camera.right! - camera.left!) / (camera.top! - camera.bottom!) || 1);
        return projectFromView(e, toClip, aspect);
    };
    const seams = (on: boolean | 'islands') => {
        if (!editing()) return;
        let n = 0;
        const label = on === 'islands' ? 'Seams from islands' : on ? 'Mark seam' : 'Clear seam';
        editMode.modify(label, (e) => { n = on === 'islands' ? seamsFromIslands(e) : markSeams(e, on); return n > 0; });
        if (n) return say(`${label}: ${plural(n, 'edge')}`);
        say(on === 'islands' ? 'Seams from islands: select faces whose UV islands meet' : editMode.edit?.selectedEdges.size ? `${label}: those edges ${on ? 'are seams already' : 'aren\'t seams'}` : `${label}: select edges first`);
    };
    const uvMenu = (): MenuEntry[] => {
        const off = !editing();
        return [
            { label: 'Unwrap', title: 'Flattens the selected faces, cut along seams, keeping their angles', onSelect: guard(() => uvTool('Unwrap', (e) => unwrap(e))), disabled: off },
            { label: 'Smart UV project', title: 'Projects faces along the ways they face, each set that touches an island', onSelect: guard(() => uvTool('Smart UV project', (e) => smartProject(e))), disabled: off },
            { label: 'Cube projection', title: 'Projects each face along the side of a cube it faces most', onSelect: guard(() => uvTool('Cube projection', (e) => cubeProject(e))), disabled: off },
            { label: 'Project from view', title: 'The faces as the view sees them, fitted to the square', onSelect: guard(() => uvTool('Project from view', fromView)), disabled: off },
            'separator',
            { label: 'Pack islands', title: 'Fits the selected faces\' islands into the square, turned to take least room', onSelect: guard(() => uvTool('Pack islands', (e) => packIslands(e))), disabled: off },
            'separator',
            { label: 'Mark seam', title: 'Unwrap cuts the mesh open along the selected edges', onSelect: guard(() => seams(true)), disabled: off },
            { label: 'Clear seam', onSelect: guard(() => seams(false)), disabled: off },
            { label: 'Seams from islands', title: 'Marks seams where the selected faces\' UV islands meet', onSelect: guard(() => seams('islands')), disabled: off },
            'separator',
            { note: 'In the UV view: click, Shift+click or drag to select; G R S move, rotate, scale' },
            { label: 'Select all UVs', shortcut: L('uv.select_all'), onSelect: () => uvEditor.selectAll(), disabled: off || !showUV.get() },
            { label: 'Select linked UVs', shortcut: L('uv.select_linked'), title: `The whole islands of what is selected (${L('uv.select_island')}: the island under the pointer)`, onSelect: () => uvEditor.selectLinked(), disabled: off || !showUV.get() },
            { label: 'Pin', shortcut: L('uv.pin'), title: 'Unwrap keeps pinned UVs where they are', onSelect: () => uvEditor.pin(true), disabled: off || !showUV.get() },
            { label: 'Unpin', shortcut: L('uv.unpin'), onSelect: () => uvEditor.pin(false), disabled: off || !showUV.get() },
            'separator',
            { label: showUV.get() ? 'Hide the UV view' : 'Show the UV view', title: 'The edited mesh\'s UVs over its texture, beside the 3D view', onSelect: () => showUV.set(!showUV.get()) },
        ];
    };

    const meshMenu = (): MenuEntry[] => {
        const off = !editing();
        return [
            { label: 'Move', shortcut: L('edit.move'), onSelect: () => transform('move'), disabled: off },
            { label: 'Rotate', shortcut: L('edit.rotate'), onSelect: () => transform('rotate'), disabled: off },
            { label: 'Scale', shortcut: L('edit.scale'), onSelect: () => transform('scale'), disabled: off },
            'separator',
            { label: 'Extrude', shortcut: L('edit.extrude'), title: 'The selected faces (along their normal), or else the selected edges', onSelect: extrude, disabled: off },
            { label: 'Inset faces', shortcut: L('edit.inset'), title: 'A rim inside the selected faces', onSelect: inset, disabled: off },
            { label: 'Bevel edges', shortcut: L('edit.bevel'), title: 'A strip of face along each selected edge', onSelect: bevel, disabled: off },
            { label: 'Loop cut', shortcut: L('edit.loop_cut'), title: 'Cuts a ring of quads: point at an edge across it', onSelect: loopCut, disabled: off },
            { label: 'Fill', shortcut: L('edit.fill'), title: 'A face across selected open edges round a hole, or through 3 or 4 vertices', onSelect: fill, disabled: off },
            'separator',
            { label: 'Delete vertices', shortcut: L('edit.delete') && `${L('edit.delete')} in vertex mode`, onSelect: () => deleteSelected('vertex'), disabled: off },
            { label: 'Delete edges', shortcut: L('edit.delete') && `${L('edit.delete')} in edge mode`, onSelect: () => deleteSelected('edge'), disabled: off },
            { label: 'Delete faces', shortcut: L('edit.delete') && `${L('edit.delete')} in face mode`, onSelect: () => deleteSelected('face'), disabled: off },
            'separator',
            { label: 'Merge at center', shortcut: L('edit.merge'), onSelect: mergeAtCenter, disabled: off },
            { label: 'Merge by distance', title: 'Joins selected vertices closer than 0.1 mm', onSelect: mergeByDistance, disabled: off },
            { label: 'Tris to quads', shortcut: L('edit.tris_to_quads'), title: 'Joins pairs of selected triangles into quads', onSelect: trisToQuads, disabled: off },
            'separator',
            { label: 'Normals', title: 'In edit mode, the selected faces; in object mode, the selected meshes', disabled: off && !selection.get().length, items: [
                { label: 'Shade smooth', onSelect: guard(() => normals('smooth')) },
                { label: 'Shade auto smooth (30°)', title: 'Smooth, but edges bent more than 30° stay sharp', onSelect: guard(() => normals('auto')) },
                { label: 'Shade flat', onSelect: guard(() => normals('flat')) },
                'separator',
                { label: 'Recalculate outside', shortcut: L('edit.normals_outside'), title: 'Turns faces so each part faces outward', onSelect: guard(() => normals('outside')) },
                { label: 'Flip', title: 'Turns the faces over', onSelect: guard(() => normals('flip')) },
            ] },
        ];
    };
    const addMenu = (): MenuEntry[] => armatureEdit.get() ? [
        { note: `Into ${armatureEdit.get()!.armature.name || 'the armature'}` },
        { label: 'Bone', shortcut: L('armature.add'), title: 'A bone a metre tall, at the armature\'s origin', onSelect: () => armatureStep('Add bone', (e) => { e.addBone(); return null; }) },
    ] : [
        { label: 'From Asset Library…', title: editing() ? 'Tab to object mode to add from the Asset Library' : 'Prefabs and models imported into the library', onSelect: showLibrary, disabled: !!editing() },
        'separator',
        ...(editing() ? [{ note: `Into ${editing()!.name || 'the mesh'}, at the origin` } as MenuEntry] : [{ note: 'A new object, at the origin' } as MenuEntry]),
        ...(Object.keys(PRIMITIVE_NAMES) as PrimitiveKind[]).map((k): MenuEntry => ({
            label: k === 'uv-sphere' ? 'UV sphere' : k === 'ico-sphere' ? 'Ico sphere' : PRIMITIVE_NAMES[k], onSelect: guard(() => addPrimitive(k)),
        })),
        'separator',
        { label: 'Armature', title: editing() ? 'Tab to object mode to add an armature' : 'One bone, a metre tall, to pose', onSelect: guard(addArmature), disabled: !!editing() },
    ];
    const objectMenu = (): MenuEntry[] => {
        const off = !!editing() || !selection.get().length;
        const edit = armatureEdit.get();
        if (edit) {
            const none = !edit.selection.size;
            return [
                { note: `Editing ${edit.armature.name || 'the armature'}` },
                { label: 'Move joints', shortcut: L('armature.move'), onSelect: () => transformJoints('move', 'Move joints'), disabled: none },
                { label: 'Rotate joints', shortcut: L('armature.rotate'), onSelect: () => transformJoints('rotate', 'Rotate joints'), disabled: none },
                { label: 'Scale joints', shortcut: L('armature.scale'), onSelect: () => transformJoints('scale', 'Scale joints'), disabled: none },
                'separator',
                { label: 'Extrude a bone', shortcut: L('armature.extrude'), title: 'A new bone from each selected tip', onSelect: extrudeBones, disabled: none },
                { label: 'Add a bone', shortcut: L('armature.add'), onSelect: () => armatureStep('Add bone', (e) => { e.addBone(); return null; }) },
                { label: 'Delete bones', shortcut: L('armature.delete'), title: 'Their weights go to the bone above them', onSelect: () => armatureStep('Delete bones', (e) => e.deleteSelected()), disabled: !edit.selectedBones().length },
            ];
        }
        if (pose.get()) {
            const none = !selection.get().length;
            return [
                { note: `Posing ${pose.get()!.name || 'the armature'}` },
                { label: 'Move bones', shortcut: L('object.move'), onSelect: () => transformObjects('move'), disabled: none },
                { label: 'Rotate bones', shortcut: L('object.rotate'), onSelect: () => transformObjects('rotate'), disabled: none },
                { label: 'Scale bones', shortcut: L('object.scale'), onSelect: () => transformObjects('scale'), disabled: none },
                'separator',
                { label: 'Clear location', shortcut: L('pose.clear_location'), onSelect: () => clearSelectedPose('location'), disabled: none },
                { label: 'Clear rotation', shortcut: L('pose.clear_rotation'), onSelect: () => clearSelectedPose('rotation'), disabled: none },
                { label: 'Clear scale', shortcut: L('pose.clear_scale'), onSelect: () => clearSelectedPose('scale'), disabled: none },
            ];
        }
        return [
            { label: 'Move', shortcut: L('object.move'), onSelect: () => transformObjects('move'), disabled: off },
            { label: 'Rotate', shortcut: L('object.rotate'), onSelect: () => transformObjects('rotate'), disabled: off },
            { label: 'Scale', shortcut: L('object.scale'), onSelect: () => transformObjects('scale'), disabled: off },
            'separator',
            { label: 'Duplicate', shortcut: L('object.duplicate'), title: 'Copies with meshes of their own, then moves them', onSelect: guard(duplicateObjects), disabled: off },
            { label: 'Delete', shortcut: L('object.delete'), onSelect: guard(deleteObjects), disabled: off },
            'separator',
            { label: 'Mirror modifier', disabled: !modifierTargets().length, items: () => {
                const has = modifierTargets().some((m) => mirrors.has(m));
                return [
                    { label: 'Add mirror', title: 'Mirrors the mesh across its X axis as you edit it (change the axes in the properties)', onSelect: guard(addMirror), disabled: modifierTargets().every((m) => mirrors.has(m)) },
                    { label: 'Apply mirror', title: 'Makes the mirrored half real', onSelect: guard(applyMirror), disabled: !has || !!editing() },
                    { label: 'Remove mirror', onSelect: guard(removeMirror), disabled: !has },
                ];
            } },
        ];
    };
    const editMenu = (): MenuEntry[] => [
        { label: editMode.history.undoLabel ? `Undo ${editMode.history.undoLabel}` : 'Undo', shortcut: L('undo'), onSelect: undo, disabled: !editMode.history.canUndo.get() },
        { label: editMode.history.redoLabel ? `Redo ${editMode.history.redoLabel}` : 'Redo', shortcut: L('redo'), onSelect: redo, disabled: !editMode.history.canRedo.get() },
        'separator',
        { label: editing() || armatureEdit.get() ? 'Object mode' : 'Edit mode', shortcut: L('mode.toggle'), onSelect: toggleEdit, disabled: !model.get() },
        { label: pose.get() ? 'Leave pose mode' : 'Pose mode', shortcut: L('mode.pose'), title: 'Pose an armature: its bones move the meshes they skin', onSelect: togglePose, disabled: !pose.get() && !armatureToPose() },
        { label: viewport.xray.get() ? 'X-ray off' : 'X-ray', shortcut: L('view.xray'), title: 'In edit mode: see and select through the mesh', onSelect: () => viewport.xray.set(!viewport.xray.get()) },
        'separator',
        { label: 'Preferences…', shortcut: L('preferences'), title: 'How the view moves with a mouse or a trackpad, and the keys', onSelect: () => preferencesOpen.set(true) },
    ];
    const side = (label: string, s: ViewSide): MenuEntry => ({ label, shortcut: L(`view.${s}`), onSelect: () => viewport.viewFrom(s) });
    const viewMenu = (): MenuEntry[] => [
        { label: 'Frame selected', shortcut: L('view.frame_selected'), onSelect: () => frameSelected() },
        { label: 'Frame all', shortcut: L('view.frame_all'), onSelect: () => viewport.frame() },
        'separator',
        side('Front', 'front'), side('Back', 'back'),
        side('Right', 'right'), side('Left', 'left'),
        side('Top', 'top'), side('Bottom', 'bottom'),
        { label: viewport.view.projection === 'perspective' ? 'Orthographic' : 'Perspective', shortcut: L('view.projection'), onSelect: () => viewport.toggleProjection() },
        'separator',
        { label: viewport.showGrid.get() ? 'Hide the grid' : 'Show the grid', onSelect: () => viewport.showGrid.set(!viewport.showGrid.get()) },
        { label: viewport.showNormals.get() ? 'Hide face normals' : 'Show face normals', title: 'In edit mode: a line from each face, the way it faces', onSelect: () => viewport.showNormals.set(!viewport.showNormals.get()) },
        { label: showUV.get() ? 'Hide the UV view' : 'Show the UV view', title: 'The edited mesh\'s UVs over its texture, beside the 3D view', onSelect: () => showUV.set(!showUV.get()) },
    ];
    const selectMenu = (): MenuEntry[] => editing() ? [
        { label: 'All', shortcut: L('edit.select_all'), onSelect: editAll },
        { label: 'None', shortcut: L('edit.select_none'), onSelect: editNone },
        { label: 'Invert', shortcut: L('edit.select_invert'), onSelect: editInvert },
        { label: 'Linked', shortcut: L('edit.select_linked'), title: 'Everything connected to what is selected', onSelect: editLinked },
        'separator',
        ...(['vertex', 'edge', 'face'] as SelectMode[]).map((m, i): MenuEntry => ({
            label: `${editMode.selectMode.get() === m ? '● ' : ''}${m === 'vertex' ? 'Vertices' : m === 'edge' ? 'Edges' : 'Faces'}`, shortcut: L(`edit.${m}`), onSelect: () => editMode.setSelectMode(m),
        })),
    ] : [
        { label: 'All', shortcut: L('object.select_all'), onSelect: selectAll, disabled: !model.get() },
        { label: 'None', shortcut: L('object.select_none'), onSelect: () => selection.set([]) },
        { label: 'Invert', shortcut: L('object.select_invert'), onSelect: invert, disabled: !model.get() },
        'separator',
        { label: 'Hide selected', shortcut: L('object.hide'), onSelect: hideSelected, disabled: !selection.get().length },
        { label: 'Hide the others', shortcut: L('object.hide_others'), onSelect: hideOthers, disabled: !selection.get().length },
        { label: 'Show all', shortcut: L('object.reveal'), onSelect: revealAll, disabled: !model.get() },
    ];
    // the tabs, in the toolbar: the models open (just the app's name while the only tab is empty)
    const tabStrip = <div className="modeler-tabs" role="tablist" aria-label="Models open" /> as HTMLElement;
    const renderTabs = () => {
        const list = tabs.get();
        if (list.length === 1 && !list[0].doc) {
            tabStrip.replaceChildren(<span className="modeler-title">Core Modeler</span> as HTMLElement);
            return;
        }
        tabStrip.replaceChildren(...list.map((t) => {
            const name = t.doc?.name ?? 'Empty';
            const on = t.id === activeTab.get();
            const close = <button type="button" className="modeler-tab-close" aria-label={`Close ${name}`} title="Close (middle-click the tab does too)">×</button> as HTMLButtonElement;
            close.addEventListener('click', (e) => { e.stopPropagation(); void closeTab(t.id).catch(fail); });
            const tab = (
                <div className={`modeler-tab${on ? ' modeler-tab-on' : ''}`} role="tab" aria-selected={String(on)} tabIndex={on ? 0 : -1} data-tab={String(t.id)} title={name}>
                    <span className="modeler-tab-name">{name}{changedTab(t) ? ' •' : ''}</span>{close}
                </div>
            ) as HTMLElement;
            tab.addEventListener('click', () => switchTab(t.id));
            tab.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
            tab.addEventListener('auxclick', (e) => { if (e.button === 1) { e.preventDefault(); void closeTab(t.id).catch(fail); } });
            tab.addEventListener('keydown', (e) => {
                const i = list.indexOf(t);
                const to = e.key === 'ArrowRight' ? list[i + 1] : e.key === 'ArrowLeft' ? list[i - 1] : null;
                if (!to) return;
                e.preventDefault();
                switchTab(to.id);
                tabStrip.querySelector<HTMLElement>(`[data-tab="${to.id}"]`)?.focus();
            });
            if (on) requestAnimationFrame(() => tab.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
            return tab;
        }));
    };
    // the toolbar's mode buttons, in step with edit mode (a click goes through it, for undo)
    type Mode = 'object' | 'edit' | 'pose';
    const modeChoice = new Signal<Mode>('object');
    const modeNow = (): Mode => (editing() || armatureEdit.get() ? 'edit' : pose.get() ? 'pose' : 'object');
    const selectModeChoice = new Signal<SelectMode>('vertex');
    const frameSelected = () => (editing() ? viewport.frameElements() : viewport.frame(selection.get()));

    const toolbar = (
        <header className="modeler-toolbar" role="toolbar" aria-label="Core Modeler">
            <div className="modeler-toolbar-group">
                <Menu label="File" items={fileMenu} />
                <Menu label="Edit" items={editMenu} />
                <Menu label="Add" items={addMenu} />
                <Menu label="Object" items={objectMenu} />
                <Menu label="Mesh" items={meshMenu} />
                <Menu label="UV" items={uvMenu} />
                <Menu label="View" items={viewMenu} />
                <Menu label="Select" items={selectMenu} />
                {tabStrip}
            </div>
            <div className="modeler-toolbar-group">
                <span style={{ display: Signal.computed(() => (editMode.mesh.get() ? 'contents' : 'none')) }}>
                    <Choices<SelectMode> signal={selectModeChoice} options={[
                        { value: 'vertex', label: 'Vertex', title: 'Select vertices (1)' },
                        { value: 'edge', label: 'Edge', title: 'Select edges (2)' },
                        { value: 'face', label: 'Face', title: 'Select faces (3)' },
                    ]} />
                </span>
                <Choices<Mode> signal={modeChoice} options={[
                    { value: 'object', label: 'Object', title: 'Object mode: select objects (Tab)' },
                    { value: 'edit', label: 'Edit', title: 'Edit mode: select the vertices, edges and faces of a mesh, or the bones of an armature (Tab)' },
                    { value: 'pose', label: 'Pose', title: 'Pose mode: turn and move the bones of an armature (Shift+Tab)' },
                ]} />
                <Choices<Shading> signal={viewport.shading} options={[
                    { value: 'material', label: 'Material', title: 'With its materials, lit (Z cycles)' },
                    { value: 'solid', label: 'Solid', title: 'One grey material, to see the shape (Z cycles)' },
                    { value: 'wireframe', label: 'Wire', title: 'Wireframe (Z cycles)' },
                ]} />
                <button type="button" className="modeler-button" disabled={noModel} onClick={guard(() => exportAs('glb'))} title="Export the model as one .glb file">Export .glb</button>
            </div>
        </header>
    ) as HTMLElement;

    /* ── the outliner ──────────────────────────────────────────── */

    const nodes = new Signal<TreeNode[]>([]);
    const active = new Signal<string | null>(null);
    const toNode = (o: Object3D): TreeNode => {
        const kind = kindOf(o);
        const tris = (o as Mesh).isMesh ? modelStats(o).triangles : 0;
        return {
            id: o.uuid,
            label: o.name || `(${kind})`,
            // short, so the name has the room: a mesh by its triangles, the rest by what they are
            info: tris ? `${tris.toLocaleString('en')} ▵` : kind,
            hidden: !o.visible,
            ...(o.children.length ? { children: o.children.map(toNode) } : {}),
        };
    };
    const outliner = (
        <nav className="modeler-outliner" aria-label="Outliner">
            <Tree label="Model" nodes={nodes} selected={active} filter={true}
                onActivate={(id) => { const o = objectById(id); if (o) viewport.frame([o]); }}
                onRename={(id, name) => { const o = objectById(id); if (o) { o.name = name; bump(); } }}
                onToggleHidden={(id) => { const o = objectById(id); if (o) hide([o], !o.visible); }} />
        </nav>
    ) as HTMLElement;
    // the tree's selection is the active object; picking one there selects it alone
    let syncing = false;
    const offActive = active.subscribe((id) => {
        if (syncing) return;
        const o = objectById(id);
        selection.set(o ? [o] : []);
    });

    /* ── a Unity package's contents ────────────────────────────── */

    const packageNodes = new Signal<TreeNode[]>([]);
    const packagePick = new Signal<string | null>(null);
    const packageKind = new Map<string, 'prefab' | 'model'>();
    const toPackageTree = (opened: OpenedPackage): TreeNode[] => {
        packageKind.clear();
        const top: TreeNode[] = [];
        const folders = new Map<string, TreeNode>();
        const folder = (path: string): TreeNode[] => {
            if (!path) return top;
            const hit = folders.get(path);
            if (hit) return hit.children!;
            const node: TreeNode = { id: `folder:${path}`, label: path.replace(/^.*\//, ''), children: [] };
            folders.set(path, node);
            folder(path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '').push(node);
            return node.children!;
        };
        const add = (a: UnityAsset, kind: 'prefab' | 'model') => {
            packageKind.set(a.path, kind);
            const rel = a.path.replace(/^Assets\//, '');
            const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
            folder(dir).push({ id: a.path, label: rel.replace(/^.*\//, '').replace(/\.prefab$/i, ''), info: kind });
        };
        for (const a of opened.contents.prefabs) add(a, 'prefab');
        for (const a of opened.contents.models) add(a, 'model');
        // a folder that holds only one folder is shown as one row (Assets/Pack/…)
        const squash = (list: TreeNode[]): TreeNode[] => list.map((n) => {
            let node = n;
            while (node.children?.length === 1 && node.children[0].children) {
                const only = node.children[0];
                node = { ...only, label: `${node.label}/${only.label}` };
            }
            return node.children ? { ...node, info: plural(count(node), 'item'), children: squash(node.children) } : node;
        });
        const count = (n: TreeNode): number => (n.children ? n.children.reduce((s, c) => s + count(c), 0) : 1);
        return squash(top);
    };
    const pickOf = (path: string | null): UnityPick | null => {
        const kind = path ? packageKind.get(path) : undefined;
        return kind === 'prefab' ? { prefabs: [path!] } : kind === 'model' ? { models: [path!] } : null;
    };
    const openPicked = (mode: OpenMode) => guard(async () => {
        const p = pickOf(packagePick.get());
        if (p) await openFromPackage(p, mode);
    });
    const noPick = Signal.computed(() => !pickOf(packagePick.get()));
    const packageName = Signal.computed(() => pkg.get()?.name ?? '');
    // its title folds it, keeping the package (File → Close package closes it)
    const packageFolded = new Signal(false);
    const packagePane = (
        <section className="modeler-pane modeler-package" aria-label="Package" data-folded={packageFolded}>
            <header className="modeler-pane-title">
                <button type="button" className="modeler-pane-fold" aria-expanded={Signal.computed(() => String(!packageFolded.get()))}
                    title={Signal.computed(() => (packageFolded.get() ? 'Show the package' : 'Fold the package away (File → Close package closes it)'))}
                    onClick={() => { packageFolded.set(!packageFolded.get()); requestAnimationFrame(layout); }}>
                    <span className="modeler-pane-caret" aria-hidden="true">{Signal.computed(() => (packageFolded.get() ? '▸' : '▾'))}</span>
                    <span>Package</span>
                    <span className="modeler-pane-sub" title={packageName}>{packageName}</span>
                </button>
            </header>
            <div className="modeler-pane-body">
                <Tree label="Package" nodes={packageNodes} selected={packagePick} filter={true} maxRows={2000}
                    onActivate={(id) => { packagePick.set(id); openPicked('open')(); }} />
            </div>
            <footer className="modeler-pane-foot">
                <button type="button" className="modeler-button" disabled={noPick} onClick={openPicked('open')} title="Open it as the model (double-click does too)">Open</button>
                <button type="button" className="modeler-button" disabled={Signal.computed(() => noPick.get() || !model.get())} onClick={openPicked('add')} title="Add it to the model open">Add to model</button>
            </footer>
        </section>
    ) as HTMLElement;
    const left = (
        <aside className="modeler-left">
            <section className="modeler-pane modeler-outline" aria-label="Outliner">
                <header className="modeler-pane-title"><span>Outliner</span></header>
                <div className="modeler-pane-body">{outliner}</div>
            </section>
            {options.packagePanel ? packagePane : []}
        </aside>
    ) as HTMLElement;

    /* ── properties ────────────────────────────────────────────── */

    const props = <aside className="modeler-props" aria-label="Properties" /> as HTMLElement;
    const section = (heading: string, ...body: (Node | string)[]) => (
        <section className="modeler-section"><h3>{heading}</h3>{body}</section>
    ) as HTMLElement;
    const row = (label: string, value: Node | string) => <div className="modeler-row"><span>{label}</span><span>{value}</span></div> as HTMLElement;
    const materialRow = (m: Material) => {
        const s = m as MeshStandardMaterial;
        const swatch = <span className="modeler-swatch" style={{ background: s.color ? `#${s.color.getHexString()}` : 'transparent' }} /> as HTMLElement;
        const textures = texturesOf(m).map(([k, t]) => `${k}${t.name ? `: ${t.name.replace(/^.*\//, '')}` : ''}`);
        return (
            <div className="modeler-material">
                <div className="modeler-material-head">{swatch}<span>{m.name || '(unnamed)'}</span><span className="modeler-muted">{m.type.replace(/Material$/, '')}</span></div>
                {textures.length ? <div className="modeler-muted modeler-small">{textures.join(' · ')}</div> : ''}
            </div>
        ) as HTMLElement;
    };
    /** a mesh's modifiers in the properties: the mirror's axes, clipping and merging */
    const modifierSection = (mesh: Mesh) => {
        const m = mirrors.get(mesh);
        if (!m) {
            return section('Modifiers', <button type="button" className="modeler-button" title="Mirrors the mesh across its X axis as you edit it" onClick={guard(addMirror)}>Add mirror</button> as HTMLElement);
        }
        const change = (next: MirrorSettings, label: string) => setMirror(mesh, next, label);
        const axisButton = (a: Axis) => {
            const on = m.axes.includes(a);
            return <button type="button" className="modeler-button" aria-pressed={String(on)} title={`Mirror across ${a.toUpperCase()}`}
                onClick={() => {
                    const axes = (['x', 'y', 'z'] as Axis[]).filter((x) => (x === a ? !on : m.axes.includes(x)));
                    if (!axes.length) return say('A mirror needs an axis: remove it instead');
                    change({ ...m, axes }, `Mirror ${a.toUpperCase()} ${on ? 'off' : 'on'}`);
                }}>{a.toUpperCase()}</button> as HTMLElement;
        };
        const check = (key: 'clip' | 'merge', label: string, title: string) => {
            const input = <input type="checkbox" /> as HTMLInputElement;
            input.checked = m[key];
            input.addEventListener('change', () => change({ ...m, [key]: input.checked }, `${label} ${input.checked ? 'on' : 'off'}`));
            return <label className="modeler-check" title={title}>{input}<span>{label}</span></label> as HTMLElement;
        };
        return section('Modifiers',
            <div className="modeler-modifier">
                <div className="modeler-modifier-head"><span>Mirror</span><span className="modeler-axes">{axisButton('x')}{axisButton('y')}{axisButton('z')}</span></div>
                {check('clip', 'Clipping', 'In edit mode, vertices on the mirror plane stay on it, and none cross it')}
                {check('merge', 'Merge', 'Joins the vertices on the mirror plane with their mirror, when applied or exported')}
                <div className="modeler-modifier-actions">
                    <button type="button" className="modeler-button" title="Makes the mirrored half real" disabled={!!editing()} onClick={guard(applyMirror)}>Apply</button>
                    <button type="button" className="modeler-button" onClick={guard(removeMirror)}>Remove</button>
                </div>
            </div> as HTMLElement);
    };
    const renderProps = () => {
        const doc = model.get();
        if (!doc) {
            props.replaceChildren();
            props.hidden = true;
            return;
        }
        props.hidden = false;
        const sel = selection.get();
        const activeObject = sel[sel.length - 1];
        const parts: HTMLElement[] = [];
        const edit = editMode.edit;
        if (edit) {
            const c = edit.counts();
            const of = (n: number, all: number) => `${n.toLocaleString('en')} of ${all.toLocaleString('en')} selected`;
            parts.push(section('Edit mesh',
                row('Mesh', editing()!.name || '(unnamed)'),
                row('Vertices', of(edit.selectedVerts.size, c.vertices)),
                row('Edges', of(edit.selectedEdges.size, c.edges)),
                row('Faces', of(edit.selectedFaces.size, c.faces)),
                <p className="modeler-muted modeler-small">{[
                    c.boundaryEdges ? `${plural(c.boundaryEdges, 'open edge')}` : 'closed',
                    c.nonManifoldEdges ? plural(c.nonManifoldEdges, 'non-manifold edge') : '',
                    c.degenerate ? plural(c.degenerate, 'degenerate triangle') : '',
                ].filter(Boolean).join(' · ')}</p> as HTMLElement));
        }
        if (activeObject) {
            const o = activeObject;
            const deg = (r: number) => fmt(MathUtils.radToDeg(r));
            parts.push(section(sel.length > 1 ? `Object (${plural(sel.length, 'selected')})` : 'Object',
                row('Name', o.name || '(unnamed)'),
                row('Kind', kindOf(o)),
                row('Position', o.position.toArray().map(fmt).join(', ')),
                row('Rotation', [o.rotation.x, o.rotation.y, o.rotation.z].map(deg).join('°, ') + '°'),
                row('Scale', o.scale.toArray().map(fmt).join(', ')),
                <p className="modeler-muted modeler-small">{describeStats(modelStats(o))}</p> as HTMLElement));
        }
        if (isMesh(activeObject)) parts.push(materials.section(activeObject), modifierSection(activeObject));
        parts.push(section('Model', row('Name', doc.name), <p className="modeler-muted modeler-small">{describeStats(modelStats(doc.root, true))}</p> as HTMLElement));

        const mats = new Set<Material>();
        (activeObject ? sel : [doc.root]).forEach((s) => s.traverse((o) => { if ((o as Mesh).isMesh) for (const m of materialsOf(o as Mesh)) mats.add(m); }));
        if (mats.size && !isMesh(activeObject)) parts.push(section(activeObject ? 'Materials (selected)' : 'Materials', ...[...mats].map(materialRow)));

        if (doc.clips.length) {
            const playing = viewport.playing.get();
            parts.push(section('Animation', ...doc.clips.map((clip) => {
                const on = playing === clip;
                return (
                    <div className="modeler-clip">
                        <button type="button" className="modeler-button" aria-pressed={String(on)} title={on ? 'Stop (Space)' : 'Play (Space plays the first)'}
                            onClick={() => { viewport.play(on ? null : clip); }}>{on ? '■' : '▶'}</button>
                        <span>{clip.name || '(unnamed)'}</span>
                        <span className="modeler-muted">{fmt(clip.duration)} s</span>
                    </div>
                ) as HTMLElement;
            })));
        }
        if (doc.notes.length) parts.push(section(`Notes (${doc.notes.length})`, <ul className="modeler-notes">{doc.notes.map((n) => <li>{n}</li>)}</ul> as HTMLElement));
        props.replaceChildren(...parts);
    };

    /* ── status line, and the empty view ───────────────────────── */

    const status = (
        <footer className="modeler-status" role="status">
            {options.version ? <span className="modeler-status-version" title="Core Modeler version">{options.version}</span> : []}
            <span className="modeler-status-message">{message}</span>
            <span className="modeler-status-hint">{Signal.computed(() => (armatureEdit.get()
                ? 'click joints or bones (Shift adds) · drag a box · G R S move/rotate/scale · E extrudes a bone · Shift+A adds one · X deletes · A all · Tab object mode'
                : pose.get()
                ? 'click bones (Shift adds) · G R S move/rotate/scale them · Alt+G Alt+R Alt+S clear · A all bones · Shift+Tab object mode'
                : editMode.mesh.get()
                ? 'G R S move/rotate/scale · E extrude · I inset · Ctrl+B bevel · Ctrl+R loop cut · F fill · X delete · M merge · Shift+N normals out · click/drag selects · 1 2 3 vertex/edge/face · Alt+Z X-ray · Tab object mode'
                : 'Shift+A adds · G R S move/rotate/scale · Shift+D duplicates · X deletes · middle-drag orbits (Shift pans, wheel zooms) · Numpad . frames · Tab edits'))}</span>
        </footer>
    ) as HTMLElement;
    const empty = (
        <div className="modeler-empty">
            <p>{options.packagePanel ? 'Drop a model here (.glb, .gltf, .fbx, .obj, with the textures it uses) or a Unity package (.unitypackage)'
                : 'Drop a model here (.glb, .gltf, .fbx, .obj, with the textures it uses) to open it, or a Unity package (.unitypackage) to import it into the Asset Library'}</p>
            <div className="modeler-empty-actions">
                <button type="button" className="modeler-button" onClick={openAction('open')} title="A model file, into the view (Ctrl+O)">Open…</button>
                <button type="button" className="modeler-button" onClick={showLibrary} title="What was imported: Unity packages and model files">Asset Library…</button>
            </div>
        </div>
    ) as HTMLElement;
    root.append(toolbar, left, uvView.element, props, empty, status);

    /* ── wiring ────────────────────────────────────────────────── */

    const layout = () => {
        const r = root.getBoundingClientRect();
        let l = left.hidden ? 0 : left.getBoundingClientRect().right - r.left;
        if (showUV.get()) {
            // the UV view takes the left half of what's between the panels
            const right = props.hidden ? r.width : props.getBoundingClientRect().left - r.left;
            const width = Math.max(160, Math.floor((right - l - 24) / 2));
            Object.assign(uvView.element.style, { left: `${l + 8}px`, width: `${width}px` });
            l = uvView.element.getBoundingClientRect().right - r.left;
        }
        viewport.insets = {
            l,
            r: props.hidden ? 0 : r.right - props.getBoundingClientRect().left,
            t: toolbar.getBoundingClientRect().bottom - r.top,
            b: r.bottom - status.getBoundingClientRect().top,
        };
    };
    let queued = false;
    const refresh = () => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => {
            queued = false;
            const doc = model.get();
            nodes.set(doc ? doc.root.children.map(toNode) : []);
            empty.hidden = !!doc;
            renderProps();
            document.title = doc ? `${doc.name} · Core Modeler` : 'Core Modeler';
            layout();
        });
    };
    let toolText = '';
    let offHistory = () => {};
    const offs = [
        showUV.subscribe((on) => { uvView.element.hidden = !on; layout(); drawUV(); }),
        editMode.changed.subscribe(drawUV),
        editMode.mesh.subscribe(drawUV),
        editMode.selectMode.subscribe(drawUV),
        editMode.historyChanged.subscribe(() => { offHistory(); offHistory = editMode.history.version.subscribe(drawUV); }),
        () => offHistory(),
        version.subscribe(refresh),
        model.subscribe(refresh),
        tabs.subscribe(renderTabs),
        activeTab.subscribe(renderTabs),
        editMode.historyChanged.subscribe(renderTabs),
        viewport.playing.subscribe(refresh),
        selection.subscribe((list) => {
            // picking another object (in the outliner) leaves edit mode
            if (editing() && list.at(-1) !== editing()) editMode.toggle(null);
            // and picking what isn't a bone of the posed armature leaves pose mode
            const posed = pose.get();
            if (posed && list.some((o) => !isBone(o) || armatureOf(o) !== posed)) pose.set(null);
            // and picking anything but the armature being edited leaves armature edit mode
            const editingArmature = armatureEdit.get()?.armature;
            if (editingArmature && list.some((o) => o !== editingArmature)) leaveArmatureEdit();
            viewport.select(list);
            syncing = true;
            active.set(list.length ? list[list.length - 1].uuid : null);
            syncing = false;
            refresh();
        }),
        pkg.subscribe((opened) => {
            packagePane.hidden = !opened;
            if (opened) packageFolded.set(false);
            packagePick.set(null);
            packageNodes.set(opened ? toPackageTree(opened) : []);
            requestAnimationFrame(layout);
        }),
        offActive,
        editMode.changed.subscribe(refresh),
        editMode.written.subscribe(bump),
        editMode.status.subscribe((text) => {
            // a running tool's text, until it ends (unless something else was said since)
            if (text) say((toolText = text), 0);
            else if (message.get() === toolText) say('');
        }),
        editMode.mesh.subscribe((m) => {
            modeChoice.set(modeNow());
            root.classList.toggle('modeler-editing', !!m);
        }),
        pose.subscribe(() => modeChoice.set(modeNow())),
        armatureEdit.subscribe(() => modeChoice.set(modeNow())),
        editMode.selectMode.subscribe((m) => selectModeChoice.set(m)),
        modeChoice.subscribe((m) => {
            const now = modeNow();
            if (m === now) return;
            if (now === 'edit') toggleEdit();
            else if (now === 'pose') togglePose();
            if (m === 'edit') toggleEdit();
            else if (m === 'pose' && modeNow() !== 'pose') togglePose();
            // couldn't: the buttons go back
            queueMicrotask(() => modeChoice.set(modeNow()));
        }),
        selectModeChoice.subscribe((m) => { if (m !== editMode.selectMode.get()) editMode.setSelectMode(m); }),
    ];
    viewport.onPick = (o, add) => {
        // a click on a mesh picks its object: the mesh itself
        if (!o) { if (!add) selection.set([]); return; }
        const now = selection.get();
        if (!add) selection.set([o]);
        else if (now[now.length - 1] === o) selection.set(now.filter((x) => x !== o));
        else selection.set([...now.filter((x) => x !== o), o]);
    };

    // dropping files: open them, or add them to the model open
    const onDragOver = (e: DragEvent) => {
        if (!e.dataTransfer?.types.includes('Files')) return;
        e.preventDefault();
        root.classList.add('modeler-dropping');
    };
    const onDragLeave = (e: DragEvent) => { if (e.target === root || !root.contains(e.relatedTarget as Node)) root.classList.remove('modeler-dropping'); };
    const onDrop = (e: DragEvent) => {
        root.classList.remove('modeler-dropping');
        const files = [...(e.dataTransfer?.files ?? [])];
        if (!files.length) return;
        e.preventDefault();
        guard(async () => {
            const models = files.some((f) => (MODEL_FILES as readonly string[]).some((x) => f.name.toLowerCase().endsWith(x)));
            let mode: OpenMode = 'open';
            if (model.get() && models) {
                const answer = await ask('Open or add?', `Open ${files.length === 1 ? files[0].name : plural(files.length, 'file')} as a model of its own, or add ${files.length === 1 ? 'it' : 'them'} to ${model.get()!.name}?`, [
                    { label: 'Cancel', value: 'cancel' },
                    { label: 'Add to this model', value: 'add' },
                    { label: 'Open', value: 'open', primary: true },
                ]);
                if (answer === 'cancel' || !answer) return;
                mode = answer as OpenMode;
            }
            await openFiles(files, mode);
        })();
    };
    root.addEventListener('dragover', onDragOver);
    root.addEventListener('dragleave', onDragLeave);
    root.addEventListener('drop', onDrop);

    // Blender's keys, where they mean something here
    const cycle: Shading[] = ['material', 'solid', 'wireframe'];
    // ---- keys: commands on contexts of an InputManager, by mode; Preferences → Keys changes them ----
    const keyManager = new InputManager({ input: new Input(root), updateOnInput: true, defaults: false, preventContextMenu: false });
    /** a dialog, flying or a running tool has the keys */
    const blocked = () => !!document.querySelector('.smoke-sheet-backdrop, dialog[open]') || viewport.flying || viewport.modalActive || uvEditor.busy;
    /** the focus is in the view, not a panel: Tab and Space are the view's, not the page's */
    const inView = () => !document.activeElement || document.activeElement === document.body || document.activeElement === viewport.canvas;
    const anywhere = keyManager.main;
    anywhere.when = () => !blocked();
    const viewKeys = keyManager.addContext('view', { when: () => !blocked() && inView() });
    const objectKeys = keyManager.addContext('object', { when: () => !blocked() && !editing() });
    const editKeys = keyManager.addContext('edit', { when: () => !blocked() && !!editing() });
    // (pose mode's keys go before object mode's: A picks bones)
    const poseKeys = keyManager.addContext('pose', { priority: 1, when: () => !blocked() && !!pose.get() });
    const armatureKeys = keyManager.addContext('armature', { priority: 1, when: () => !blocked() && !!armatureEdit.get() });
    // (over the UV view, its keys go first; the others go on to the modeler: Tab, U, undo…)
    const uvKeys = keyManager.addContext('uv', { priority: 10, when: () => !blocked() && uvView.hovered && !!uvView.shown && !!editMode.edit });
    const keys = new Keymap(keyManager, loadKeys());
    const offKeys = keys.changed.subscribe(() => { try { localStorage.setItem(KEYS_KEY, JSON.stringify(keys.toJSON())); } catch { /* storage blocked: not kept */ } });
    /** runs a command; text it gives back goes to the status bar */
    const command = (fn: () => unknown) => () => guard(() => { const r = fn(); if (typeof r === 'string') say(r); return r; })();
    const K = shortcut;
    const mod = { mod: true }, shift = { shift: true }, alt = { alt: true };
    const GENERAL = 'General', OBJECT = 'Object mode', POSE = 'Pose mode', ARMATURE = 'Armature edit mode', EDIT = 'Edit mode', UV = 'UV view';
    const add = (context: typeof anywhere, id: string, label: string, bindings: ReturnType<typeof K>[], fn: () => unknown, group: string, repeat = false) =>
        keys.add(context, id, label, bindings, command(fn), { group, repeat });

    add(anywhere, 'file.open', 'Open…', [K('KeyO', mod)], openAction('open'), GENERAL);
    add(anywhere, 'preferences', 'Preferences…', [K('Comma', mod)], () => preferencesOpen.set(true), GENERAL);
    add(anywhere, 'undo', 'Undo', [K('KeyZ', mod)], undo, GENERAL, true);
    add(anywhere, 'redo', 'Redo', [K('KeyZ', { mod: true, shift: true }), K('KeyY', mod)], redo, GENERAL, true);
    add(viewKeys, 'mode.toggle', 'Edit mode or object mode', [K('Tab')], toggleEdit, GENERAL);
    // (a browser keeps Ctrl+Tab for its own tabs: Shift+Tab works there, Ctrl+Tab in the desktop app)
    add(viewKeys, 'mode.pose', 'Pose mode or object mode', [K('Tab', mod), K('Tab', shift)], togglePose, GENERAL);
    add(anywhere, 'add.menu', 'Add a shape…', [K('KeyA', shift)], () => openAddMenu(), GENERAL);
    add(anywhere, 'view.xray', 'X-ray', [K('KeyZ', alt)], () => viewport.xray.set(!viewport.xray.get()), GENERAL);
    add(anywhere, 'view.front', 'Front view', [K('Numpad1')], () => viewport.viewFrom('front'), GENERAL);
    add(anywhere, 'view.back', 'Back view', [K('Numpad1', mod)], () => viewport.viewFrom('back'), GENERAL);
    add(anywhere, 'view.right', 'Right view', [K('Numpad3')], () => viewport.viewFrom('right'), GENERAL);
    add(anywhere, 'view.left', 'Left view', [K('Numpad3', mod)], () => viewport.viewFrom('left'), GENERAL);
    add(anywhere, 'view.top', 'Top view', [K('Numpad7')], () => viewport.viewFrom('top'), GENERAL);
    add(anywhere, 'view.bottom', 'Bottom view', [K('Numpad7', mod)], () => viewport.viewFrom('bottom'), GENERAL);
    add(anywhere, 'view.projection', 'Perspective or orthographic', [K('Numpad5')], () => viewport.toggleProjection(), GENERAL);
    add(anywhere, 'view.frame_selected', 'Frame selected', [K('NumpadDecimal')], frameSelected, GENERAL);
    add(anywhere, 'view.frame_all', 'Frame all', [K('Home')], () => viewport.frame(), GENERAL);

    add(objectKeys, 'object.move', 'Move', [K('KeyG')], () => transformObjects('move'), OBJECT);
    add(objectKeys, 'object.rotate', 'Rotate', [K('KeyR')], () => transformObjects('rotate'), OBJECT);
    add(objectKeys, 'object.scale', 'Scale', [K('KeyS')], () => transformObjects('scale'), OBJECT);
    add(objectKeys, 'object.duplicate', 'Duplicate', [K('KeyD', shift)], duplicateObjects, OBJECT);
    add(objectKeys, 'object.delete', 'Delete', [K('KeyX'), K('Delete')], deleteObjects, OBJECT);
    add(objectKeys, 'object.select_all', 'Select all', [K('KeyA')], selectAll, OBJECT);
    add(objectKeys, 'object.select_none', 'Select none', [K('KeyA', alt), K('Escape')], () => selection.set([]), OBJECT);
    add(objectKeys, 'object.select_invert', 'Invert the selection', [K('KeyI', mod)], invert, OBJECT);
    add(objectKeys, 'object.frame_selected', 'Frame selected', [K('KeyF')], frameSelected, OBJECT);
    add(objectKeys, 'object.hide', 'Hide selected', [K('KeyH')], hideSelected, OBJECT);
    add(objectKeys, 'object.hide_others', 'Hide the others', [K('KeyH', shift)], hideOthers, OBJECT);
    add(objectKeys, 'object.reveal', 'Show all', [K('KeyH', alt)], revealAll, OBJECT);
    add(objectKeys, 'object.shading', 'Next shading', [K('KeyZ')], () => viewport.shading.set(cycle[(cycle.indexOf(viewport.shading.get()) + 1) % cycle.length]), OBJECT);
    add(viewKeys, 'object.play', 'Play or stop the animation', [K('Space')], () => {
        const clip = model.get()?.clips[0];
        if (!editing() && clip) viewport.play(viewport.playing.get() ? null : clip);
    }, OBJECT);

    add(armatureKeys, 'armature.move', 'Move joints', [K('KeyG')], () => transformJoints('move', 'Move joints'), ARMATURE);
    add(armatureKeys, 'armature.rotate', 'Rotate joints', [K('KeyR')], () => transformJoints('rotate', 'Rotate joints'), ARMATURE);
    add(armatureKeys, 'armature.scale', 'Scale joints', [K('KeyS')], () => transformJoints('scale', 'Scale joints'), ARMATURE);
    add(armatureKeys, 'armature.extrude', 'Extrude a bone', [K('KeyE')], extrudeBones, ARMATURE);
    add(armatureKeys, 'armature.add', 'Add a bone', [K('KeyA', shift)], () => armatureStep('Add bone', (e) => { e.addBone(); return null; }), ARMATURE);
    add(armatureKeys, 'armature.delete', 'Delete bones', [K('KeyX'), K('Delete')], () => armatureStep('Delete bones', (e) => e.deleteSelected()), ARMATURE);
    add(armatureKeys, 'armature.select_all', 'Select all joints', [K('KeyA')], () => allJoints('all'), ARMATURE);
    add(armatureKeys, 'armature.select_none', 'Select no joints', [K('KeyA', alt)], () => allJoints('none'), ARMATURE);
    add(armatureKeys, 'armature.select_invert', 'Invert the joint selection', [K('KeyI', mod)], () => allJoints('invert'), ARMATURE);

    add(poseKeys, 'pose.select_all', 'Select all bones', [K('KeyA')], selectAll, POSE);
    add(poseKeys, 'pose.select_none', 'Select no bones', [K('KeyA', alt), K('Escape')], () => selection.set([]), POSE);
    add(poseKeys, 'pose.select_invert', 'Invert the bone selection', [K('KeyI', mod)], invert, POSE);
    add(poseKeys, 'pose.clear_location', 'Clear location', [K('KeyG', alt)], () => clearSelectedPose('location'), POSE);
    add(poseKeys, 'pose.clear_rotation', 'Clear rotation', [K('KeyR', alt)], () => clearSelectedPose('rotation'), POSE);
    add(poseKeys, 'pose.clear_scale', 'Clear scale', [K('KeyS', alt)], () => clearSelectedPose('scale'), POSE);

    add(editKeys, 'edit.move', 'Move', [K('KeyG')], () => transform('move'), EDIT);
    add(editKeys, 'edit.rotate', 'Rotate', [K('KeyR')], () => transform('rotate'), EDIT);
    add(editKeys, 'edit.scale', 'Scale', [K('KeyS')], () => transform('scale'), EDIT);
    add(editKeys, 'edit.extrude', 'Extrude', [K('KeyE')], extrude, EDIT);
    add(editKeys, 'edit.inset', 'Inset faces', [K('KeyI')], inset, EDIT);
    add(editKeys, 'edit.bevel', 'Bevel edges', [K('KeyB', mod)], bevel, EDIT);
    add(editKeys, 'edit.loop_cut', 'Loop cut', [K('KeyR', mod)], loopCut, EDIT);
    add(editKeys, 'edit.fill', 'Fill', [K('KeyF')], fill, EDIT);
    add(editKeys, 'edit.merge', 'Merge at center', [K('KeyM')], mergeAtCenter, EDIT);
    add(editKeys, 'edit.tris_to_quads', 'Tris to quads', [K('KeyJ', alt)], trisToQuads, EDIT);
    add(editKeys, 'edit.delete', 'Delete (vertices, edges or faces, by the select mode)', [K('KeyX'), K('Delete')], () => deleteSelected(), EDIT);
    add(editKeys, 'edit.vertex', 'Select vertices', [K('Digit1')], () => editMode.setSelectMode('vertex'), EDIT);
    add(editKeys, 'edit.edge', 'Select edges', [K('Digit2')], () => editMode.setSelectMode('edge'), EDIT);
    add(editKeys, 'edit.face', 'Select faces', [K('Digit3')], () => editMode.setSelectMode('face'), EDIT);
    add(editKeys, 'edit.select_all', 'Select all', [K('KeyA')], editAll, EDIT);
    add(editKeys, 'edit.select_none', 'Select none', [K('KeyA', alt)], editNone, EDIT);
    add(editKeys, 'edit.select_invert', 'Invert the selection', [K('KeyI', mod)], editInvert, EDIT);
    add(editKeys, 'edit.select_linked', 'Select linked', [K('KeyL', mod)], editLinked, EDIT);
    add(editKeys, 'edit.normals_outside', 'Recalculate normals outside', [K('KeyN', shift)], () => normals('outside'), EDIT);
    add(editKeys, 'edit.uv_menu', 'UV menu', [K('KeyU')], () => openMenu('UV'), EDIT);

    add(uvKeys, 'uv.move', 'Move UVs', [K('KeyG')], () => uvEditor.transform('move'), UV);
    add(uvKeys, 'uv.rotate', 'Rotate UVs', [K('KeyR')], () => uvEditor.transform('rotate'), UV);
    add(uvKeys, 'uv.scale', 'Scale UVs', [K('KeyS')], () => uvEditor.transform('scale'), UV);
    add(uvKeys, 'uv.select_all', 'Select all UVs', [K('KeyA')], () => uvEditor.selectAll(), UV);
    add(uvKeys, 'uv.select_none', 'Select no UVs', [K('KeyA', alt)], () => uvEditor.selectNone(), UV);
    add(uvKeys, 'uv.select_invert', 'Invert the UV selection', [K('KeyI', mod)], () => uvEditor.invert(), UV);
    add(uvKeys, 'uv.select_island', 'Select the island under the pointer', [K('KeyL')], () => uvEditor.selectLinked(uvView.pointer), UV);
    add(uvKeys, 'uv.select_linked', 'Select linked UVs', [K('KeyL', mod)], () => uvEditor.selectLinked(), UV);
    add(uvKeys, 'uv.pin', 'Pin', [K('KeyP')], () => uvEditor.pin(true), UV);
    add(uvKeys, 'uv.unpin', 'Unpin', [K('KeyP', alt)], () => uvEditor.pin(false), UV);
    add(uvKeys, 'uv.frame', 'Show the whole square', [K('Home')], () => uvView.frame(), UV);

    keysPage.append(<KeysPanel keymap={keys} />);

    // a menu command clicked with the mouse gives the keys back to the view (Tab, G…), not to the
    // menu's button; chosen with the keyboard, the focus stays in the menus
    const onMenuClick = (e: MouseEvent) => {
        if (!e.detail || !(e.target as Element).closest('.smoke-menu-item:not([aria-haspopup])')) return;
        setTimeout(() => { if (document.activeElement?.matches('.smoke-menu-button')) (document.activeElement as HTMLElement).blur(); });
    };
    root.addEventListener('click', onMenuClick);
    /** Shift+A: opens the Add menu, its first shape ready for the arrow keys */
    const openAddMenu = () => openMenu('Add');
    const openMenu = (name: string) => {
        const button = [...root.querySelectorAll<HTMLButtonElement>('.smoke-menu-button')].find((b) => b.textContent?.startsWith(name));
        if (!button) return;
        if (button.getAttribute('aria-expanded') !== 'true') button.click();
        requestAnimationFrame(() => button.parentElement?.querySelector<HTMLElement>('.smoke-menu-item:not(:disabled)')?.focus());
    };
    const onResize = () => requestAnimationFrame(layout);
    addEventListener('resize', onResize);

    refresh();
    viewport.start();

    return {
        root,
        library,
        viewport,
        keys,
        pose,
        armatureEdit,
        tabs: tabs as unknown as Signal<readonly ModelTab[]>,
        activeTab,
        switchTab,
        closeTab,
        model,
        selection,
        package: pkg,
        edit: editMode,
        uv: { view: uvView, shown: showUV, editor: uvEditor },
        openFiles,
        assets,
        importAssets,
        useAssets,
        showLibrary,
        openFromPackage,
        exportAs,
        dispose() {
            keys.dispose();
            offKeys();
            keyManager.dispose();
            removeEventListener('resize', onResize);
            root.removeEventListener('dragover', onDragOver);
            root.removeEventListener('dragleave', onDragLeave);
            root.removeEventListener('drop', onDrop);
            root.removeEventListener('click', onMenuClick);
            for (const off of offs) off();
            viewport.dispose();
            uvView.dispose();
            librarySheetView.dispose();
            disposed = true;
            offThumbAssets();
            offLibraryOpen();
            offControls();
            preferencesOpen.set(false);
            preferences.remove();
            for (const url of thumbUrls.get().values()) URL.revokeObjectURL(url);
            thumbRenderer.release();
            library.dispose();
            unmount(root);
        },
    };
}
