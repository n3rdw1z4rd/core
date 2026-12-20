import { Signal } from '../signal';
import type { InputActionMap } from '../input/input-action-map';
import { onCleanup, unmount } from '../smoke-ui/cleanup';
import { Choices } from '../smoke-ui/components/Choices';
import { pickFiles as pickFileDialog } from '../smoke-ui/components/files';
import { Icon } from '../smoke-ui/components/Icon';
import { Menu, type MenuEntry } from '../smoke-ui/components/Menu';
import { alertBox, ask, busyBox, promptBox } from '../smoke-ui/components/Sheet';
import { injectStyle } from '../smoke-ui/components/style';
import { ensureTheme } from '../smoke-ui/components/theme';
import { toast } from '../smoke-ui/components/Toast';
import { Tree, type TreeNode } from '../smoke-ui/components/Tree';
import { ASSET_TYPES, assetKind } from '../engine/assets';
import { exportGame, physicsDimension, usesPhysics } from '../engine/export';
import { modelError, modelOf } from '../engine/media';
import type { PhysicsDimension } from '../engine/physics';
import { newProject } from '../engine/project';
import { importUnity, readUnityPackage, unityContents } from '../engine/unity';
import { chooseUnityImport } from './unity-import';
import type { ThreeEntity } from '../three/ecs';
import { FILE_DRAG_TYPE, FilesPanel } from './files-panel';
import { Inspector } from './inspector';
import { leftPanels } from './left-panels';
import { ScriptPanel } from './script-panel';
import { zip } from '../zip';
import { ENTITY_TEMPLATES, EditorSession } from './session';
import {
    browserProjects, browserStore, canOpenFolders, clearRecentProjects, directoryStore, ensureAccess, forgetProject, hasBrowserStorage,
    memoryStore, pickFolder, recentProjects, rememberProject, type ProjectStore, type RecentProject,
} from './store';
import { EDITOR_CSS } from './style';
import { bindPrefs, openSettings, type SettingsTab } from './settings';
import { Viewport, type GizmoMode } from './viewport';

/**
 * Options for {@link createEditor}.
 *
 * @category Editor
 */
export interface EditorOptions {
    /** the game's input; default: none (scripts see `ctx.input` as null) */
    input?: InputActionMap | null;
    /** open this project at start; default: the last project opened, or else the sample */
    project?: ProjectStore;
    /** shown at the left of the status bar and in Settings, e.g. the app's version */
    version?: string;
    /**
     * Where projects are kept: `'browser'` (default), in the browser's own storage, as the web
     * editor does; `'folders'`, in folders on disk, as the desktop app does.
     */
    storage?: 'browser' | 'folders';
    /**
     * The prebuilt player script (the editor app's `player.js`), for Export; without it, Export
     * is off. See `exportGame` in `./engine`.
     */
    player?: () => Promise<string>;
    /**
     * The prebuilt physics script for Export of a game with bodies or colliders: the editor app's
     * `physics.js` for 3D physics, `physics2d.js` for 2D. See `exportGame` in `./engine`.
     */
    physics?: (dimension: PhysicsDimension) => Promise<string>;
}

/**
 * A running editor, made by {@link createEditor}.
 *
 * @category Editor
 */
export interface Editor {
    readonly session: EditorSession;
    readonly viewport: Viewport;
    /** the script editor */
    readonly scripts: ScriptPanel;
    readonly root: HTMLElement;
    /** opens a project, remembering it in Recent */
    open(store: ProjectStore): Promise<void>;
    dispose(): void;
}

const isTyping = (t: EventTarget | null) =>
    t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
const mod = (e: KeyboardEvent) => e.ctrlKey || e.metaKey;

/**
 * Mounts the whole editor in `container`: the game running full size, with the toolbar, the
 * hierarchy and the inspector on top.
 *
 * @category Editor
 */
export function createEditor(container: HTMLElement, options: EditorOptions = {}): Editor {
    ensureTheme();
    injectStyle('n3rdw1z4rd-editor', EDITOR_CSS);

    const session = new EditorSession({ input: options.input ?? null });
    const stage = <div className="editor-stage" /> as HTMLElement;
    const root = <div className="editor" data-mode={session.mode}>{stage}</div> as HTMLElement;
    container.append(root);
    const viewport = new Viewport(stage, session);
    const inspector = new Inspector(session);
    viewport.onSelectAgain = () => inspector.open.set(true);
    const scripts = new ScriptPanel(session);
    const unbindPrefs = bindPrefs(viewport);
    const settings = (tab: SettingsTab = 'editor') => openSettings(session, viewport, tab, {
        version: options.version,
        clearRecent: guard(async () => {
            await clearRecentProjects();
            await refreshLists();
            say('Cleared the Recent list');
        }),
    });

    const message = new Signal<string>('');
    let messageTimer = 0;
    const say = (text: string) => {
        message.set(text);
        clearTimeout(messageTimer);
        messageTimer = window.setTimeout(() => message.set(''), 4000);
    };
    /** what the Loading box says */
    const progress = new Signal('');
    /** runs `work` behind a modal Loading box that says `text` */
    const loading = <T,>(text: string, work: () => Promise<T> | T): Promise<T> => {
        progress.set(text);
        say(text);
        return busyBox(progress, work);
    };
    const fail = (e: unknown) => {
        console.error(e);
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

    /* ── assets ────────────────────────────────────────────────── */

    /** asks for files; `accept` limits them to some extensions */
    const pickFiles = (accept: readonly string[] | undefined, multiple: boolean): Promise<File[]> =>
        pickFileDialog({ accept: accept ?? [...ASSET_TYPES.model, '.bin', ...ASSET_TYPES.texture, ...ASSET_TYPES.audio], multiple });

    /** imports files as assets, asking first before replacing ones of the same name; returns their paths */
    const importFiles = async (files: File[]): Promise<string[]> => {
        if (!session.project.get() || !files.length) return [];
        const have = new Set(session.assets());
        const clashes = files.filter((f) => have.has(session.assetPath(f.name)));
        let keep = files;
        if (clashes.length) {
            const names = clashes.map((f) => f.name).join(', ');
            const answer = await ask('Replace assets?', `The project already has ${names}. Replace ${clashes.length > 1 ? 'them' : 'it'}? Components that use ${clashes.length > 1 ? 'them' : 'it'} reload.`, [
                { label: 'Cancel', value: 'cancel' },
                ...(clashes.length < files.length ? [{ label: 'Skip those', value: 'skip' }] : []),
                { label: 'Replace', value: 'replace', primary: true },
            ]);
            if (answer === 'cancel' || !answer) return [];
            if (answer === 'skip') keep = files.filter((f) => !clashes.includes(f));
        }
        const paths: string[] = [];
        if (keep.length) await loading(`Loading ${keep.length === 1 ? keep[0].name : `${keep.length} files`}…`, async () => {
            for (const f of keep) paths.push(session.importAsset(f.name, new Uint8Array(await f.arrayBuffer())));
        });
        if (paths.length) say(paths.length === 1 ? `Imported ${keep[0].name}` : `Imported ${paths.length} assets`);
        return paths;
    };

    /** reads a .unitypackage, asks what to import from it, and imports that */
    const importUnityPackage = async (file: File) => {
        if (!session.project.get()) return;
        const pkg = await loading(`Loading ${file.name}…`, async () => readUnityPackage(new Uint8Array(await file.arrayBuffer())));
        const contents = unityContents(pkg);
        say('');
        if (!contents.prefabs.length && !contents.models.length) {
            await alertBox('Nothing to import', `${file.name} has no prefabs or models.`);
            return;
        }
        const choice = await chooseUnityImport(file.name, contents);
        if (!choice || session.project.get() === null) return;
        const result = await loading(`Importing from ${file.name}…`, () => importUnity(pkg, choice));
        const have = new Set(session.prefabs());
        const clashes = result.prefabs.filter((p) => have.has(p.name)).length + [...result.assets.keys()].filter((p) => session.assets().includes(p)).length;
        if (clashes) {
            const answer = await ask('Replace?', `${clashes} of the prefabs and files imported are already in the project. Replace them? Copies of prefabs already placed won't change.`, [
                { label: 'Cancel', value: 'cancel' },
                { label: 'Replace', value: 'replace', primary: true },
            ]);
            if (answer !== 'replace') return;
        }
        const { assets, prefabs } = await loading(`Importing from ${file.name}…`, () => session.addUnityImport(result));
        say(`Imported ${prefabs.length} prefab${prefabs.length === 1 ? '' : 's'} and ${assets.length} file${assets.length === 1 ? '' : 's'} from ${file.name}`);
        if (result.notes.length) {
            const shown = result.notes.slice(0, 12);
            await alertBox('Imported, with notes', [...shown, ...(result.notes.length > shown.length ? [`…and ${result.notes.length - shown.length} more`] : [])].join('\n'));
        }
        // the first prefab is placed, to see it; the rest are in Add → Prefab
        if (prefabs.length === 1 && session.mode.get() !== 'play') await loading(`Opening ${prefabs[0]}…`, () => modelsLoaded(placePrefab(prefabs[0])));
        else if (prefabs.length) toast(`Place them with Add → Prefab`, { ms: 4000 });
    };

    const targetPosition = (): [number, number, number] => {
        const t = viewport.view.target;
        return [Math.round(t.x * 2) / 2, Math.max(0, Math.round(t.y * 2) / 2), Math.round(t.z * 2) / 2];
    };

    const addModel = (path: string, at: [number, number, number] = targetPosition()) => {
        session.history.seal();
        const uuid = session.addModel(path, at);
        session.history.seal();
        session.selection.set(uuid);
        return uuid;
    };
    /** resolves once the models in this entity (and its children) have loaded or failed, or after a minute */
    const modelsLoaded = async (uuid: string | null | undefined) => {
        // (looked up each frame: the entity and its components can be made anew, or stop)
        const pending = () => {
            const entity = session.entity(uuid);
            let waiting = false;
            entity?.traverse((o) => {
                const m = (o.userData.components as Record<string, object> | undefined)?.Model;
                // (one that stopped, as when the project closes, won't load)
                if (m && session.runtime.isRunning(o as ThreeEntity, 'Model') && !modelOf(m) && !modelError(m)) waiting = true;
            });
            return waiting;
        };
        const end = Date.now() + 60_000;
        while (pending() && Date.now() < end) await new Promise((r) => requestAnimationFrame(r));
    };
    /** adds imported models to the scene, behind the Loading box until they show */
    const addImported = async (paths: string[]) => {
        const models = paths.filter((p) => assetKind(p) === 'model');
        if (!models.length || session.mode.get() === 'play') return;
        await loading(`Opening ${models.length === 1 ? models[0].slice(models[0].lastIndexOf('/') + 1) : `${models.length} models`}…`, async () => {
            for (const p of models) await modelsLoaded(addModel(p));
        });
    };

    const replaceAsset = async (path: string) => {
        const [file] = await pickFiles([path.slice(path.lastIndexOf('.'))], false);
        if (!file) return;
        await loading(`Loading ${file.name}…`, async () => session.importAsset(path.slice(path.lastIndexOf('/') + 1), new Uint8Array(await file.arrayBuffer())));
        say(`Replaced ${path.slice(path.lastIndexOf('/') + 1)}`);
    };

    const deleteAsset = async (path: string) => {
        const name = path.slice(path.lastIndexOf('/') + 1);
        const answer = await ask(`Delete ${name}?`, `Components that use it will show nothing. Save deletes its file.`, [
            { label: 'Cancel', value: 'cancel' },
            { label: 'Delete', value: 'delete', danger: true },
        ]);
        if (answer !== 'delete') return;
        session.deleteAsset(path);
        say(`Deleted ${name} from the project`);
    };

    const assetsMenu = (): MenuEntry[] => {
        const missing = new Set(session.missingAssets.get().map((m) => m.path));
        const list = session.assets();
        return [
            ...(list.length
                ? list.map((path): MenuEntry => ({
                    label: path.slice(path.lastIndexOf('/') + 1),
                    title: missing.has(path) ? "Couldn't be read when the project opened" : path,
                    shortcut: missing.has(path) ? '⚠' : assetKind(path) ?? undefined,
                    items: [
                        ...(assetKind(path) === 'model' ? [{ label: 'Add to scene', onSelect: guard(() => addModel(path)), disabled: session.mode.get() === 'play' } as MenuEntry] : []),
                        { label: 'Replace…', onSelect: guard(() => replaceAsset(path)) },
                        { label: 'Delete…', onSelect: guard(() => deleteAsset(path)) },
                    ],
                }))
                : [{ note: 'No assets' }]),
            'separator',
            { label: 'Import assets…', title: 'Models (.glb, .gltf and its files, .fbx), textures and audio. You can also drop files on the editor.', onSelect: guard(async () => importFiles(await pickFiles(undefined, true))) },
            { label: 'Import Unity package…', title: 'Prefabs and models from a .unitypackage, with their materials and textures. You can also drop it on the editor.', onSelect: guard(async () => { const [f] = await pickFiles(['.unitypackage'], false); if (f) await importUnityPackage(f); }) },
        ];
    };

    /* ── prefabs ───────────────────────────────────────────────── */

    const savePrefab = async (uuid: string) => {
        const e = session.entity(uuid);
        if (!e) return;
        let value = e.name || 'Prefab';
        for (;;) {
            const r = await promptBox('Save as prefab', {
                message: 'The entity and everything under it, to place copies with Add → Prefab, or spawn them from scripts (ctx.runtime.spawn).',
                fields: [{ name: 'name', label: 'Name', value, required: true }],
                ok: 'Save',
            });
            if (!r) return;
            value = String(r.name).trim();
            const bad = session.checkPrefabName(value);
            if (bad) {
                await alertBox("Can't use that name", bad);
                continue;
            }
            if (session.prefabs().includes(value)) {
                const answer = await ask(`Replace ${value}?`, `The project already has a prefab called ${value}. Copies already placed won't change.`, [
                    { label: 'Cancel', value: 'cancel' },
                    { label: 'Replace', value: 'replace', primary: true },
                ]);
                if (answer !== 'replace') continue;
            }
            break;
        }
        session.savePrefab(uuid, value);
        say(`Saved ${value} as a prefab: it's saved with the project`);
    };

    const placePrefab = (name: string, at: [number, number, number] = targetPosition()) => {
        session.history.seal();
        const uuid = session.placePrefab(name, at);
        session.history.seal();
        return uuid;
    };

    const prefabsMenu = (): MenuEntry[] => {
        const names = session.prefabs();
        return names.length
            ? names.map((name): MenuEntry => ({
                label: name,
                items: [
                    { label: 'Place in scene', onSelect: guard(() => placePrefab(name)), disabled: session.mode.get() === 'play' },
                    { label: 'Delete…', onSelect: guard(async () => {
                        const answer = await ask(`Delete ${name}?`, 'Copies already placed stay. Save deletes its file.', [
                            { label: 'Cancel', value: 'cancel' },
                            { label: 'Delete', value: 'delete', danger: true },
                        ]);
                        if (answer !== 'delete') return;
                        session.deletePrefab(name);
                        say(`Deleted the prefab ${name}`);
                    }) },
                ],
            }))
            : [{ note: 'No prefabs: use Save as prefab… in an entity\'s menu' }];
    };

    inspector.onSavePrefab = (uuid) => guard(() => savePrefab(uuid))();

    inspector.onImportAsset = async (accept) => (await importFiles(await pickFiles(accept, false)))[0] ?? null;

    // drop files anywhere on the editor to import them; a dropped model is also added to the scene
    // a prefab or model dragged from the file tree is placed where it's dropped
    const placeable = (path: string) => path.endsWith('.prefab.json') || assetKind(path) === 'model';
    root.addEventListener('dragover', (ev) => {
        if (!session.project.get() || !ev.dataTransfer) return;
        if (ev.dataTransfer.types.includes(FILE_DRAG_TYPE)) {
            if (session.mode.get() === 'play' || !ev.composedPath().includes(viewport.canvas)) return;
            ev.preventDefault();
            ev.dataTransfer.dropEffect = 'copy';
            return;
        }
        if (!ev.dataTransfer.types.includes('Files')) return;
        ev.preventDefault();
        ev.dataTransfer.dropEffect = 'copy';
    });
    root.addEventListener('drop', (ev) => {
        const path = ev.dataTransfer?.getData(FILE_DRAG_TYPE);
        if (path) {
            ev.preventDefault();
            if (session.mode.get() === 'play' || !placeable(path)) return;
            const p = viewport.dropPoint(ev.clientX, ev.clientY);
            const at: [number, number, number] = p ? [Math.round(p[0] * 2) / 2, Math.max(0, Math.round(p[1] * 2) / 2), Math.round(p[2] * 2) / 2] : targetPosition();
            guard(() => {
                if (path.endsWith('.prefab.json')) {
                    const name = path.slice(path.lastIndexOf('/') + 1, -'.prefab.json'.length);
                    placePrefab(name, at);
                    say(`Placed ${name}`);
                } else addModel(path, at);
            })();
            return;
        }
        const files = [...(ev.dataTransfer?.files ?? [])];
        if (!files.length || !session.project.get()) return;
        ev.preventDefault();
        guard(async () => {
            const packages = files.filter((f) => f.name.toLowerCase().endsWith('.unitypackage'));
            for (const f of packages) await importUnityPackage(f);
            await addImported(await importFiles(files.filter((f) => !packages.includes(f))));
        })();
    });

    /* ── projects ──────────────────────────────────────────────── */

    const open = async (store: ProjectStore) => {
        if (!(await confirmDiscard())) return;
        await session.open(store);
        if (store.kind !== 'memory') await rememberProject(store).catch(() => {});
        for (const err of session.scriptErrors.get()) toast(`${err.name}: ${err.message}`, { kind: 'error', ms: 0 });
        for (const m of session.missingAssets.get()) toast(`${m.path}: ${m.message}`, { kind: 'error', ms: 0 });
        say(`Opened ${session.project.get()?.doc.name}`);
    };

    const confirmDiscard = async () => {
        if (!session.dirty.get() || !session.project.get()) return true;
        const answer = await ask('Unsaved changes', `${session.project.get()?.doc.name} has changes that aren't saved.`, [
            { label: 'Cancel', value: 'cancel' },
            { label: 'Discard', value: 'discard', danger: true },
            { label: 'Save', value: 'save', primary: true },
        ]);
        if (answer === 'save') {
            await save();
            return !session.dirty.get();
        }
        return answer === 'discard';
    };

    const askName = async (title: string, value = 'My game', ok = 'Create') => {
        const r = await promptBox(title, { fields: [{ name: 'name', label: 'Name', value, required: true }], ok });
        return r ? String(r.name).trim() : "";
    };

    const folders = options.storage === 'folders';
    // whether this editor can keep projects at all (the sample works either way)
    const canStore = () => (folders ? canOpenFolders() : hasBrowserStorage());

    /**
     * A new, empty project folder: in browser storage, by name; on disk, a folder of that name
     * made inside one the user picks. Null if cancelled, or the name is taken.
     */
    const newProjectStore = async (title: string, value = 'My game'): Promise<ProjectStore | null> => {
        if (!folders) {
            const name = await askName(title, value);
            if (!name) return null;
            if ((await browserProjects()).includes(name)) {
                await alertBox('Name taken', `There's already a project called ${name}.`);
                return null;
            }
            return browserStore(name, true);
        }
        return newFolder(title, value);
    };

    /** A new folder of a name the user gives, inside a folder they pick; null if cancelled or taken. */
    const newFolder = async (title: string, value: string, ok = 'Create'): Promise<ProjectStore | null> => {
        const parent = await pickFolder();
        if (!parent?.handle) return null;
        const name = (await askName(title, value, ok)).replace(/[\\/:*?"<>|]+/g, '-').trim();
        if (!name) return null;
        let taken = true;
        try { await parent.handle.getDirectoryHandle(name); } catch { taken = false; }
        if (taken) {
            await alertBox('Name taken', `${parent.name} already has a folder called ${name}. Pick another name or place.`);
            return null;
        }
        return directoryStore(await parent.handle.getDirectoryHandle(name, { create: true }), 'folder');
    };

    /**
     * Exports the open project as a game that runs on its own: a static site (index.html,
     * player.js, game.js). The desktop app writes it to a new folder; the web editor downloads
     * it as a zip.
     */
    const exportProject = async () => {
        const p = session.project.get();
        if (!p || !options.player) return;
        const name = p.doc.name;
        const slug = name.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'game';
        const target = folders ? await newFolder('Export the game to a new folder', `${slug} (game)`, 'Export') : null;
        if (folders && !target) return;
        say('Exporting…');
        const projectFiles = await session.projectFiles();
        const physics = options.physics && usesPhysics(projectFiles) ? await options.physics(physicsDimension(projectFiles)) : undefined;
        const files = exportGame(projectFiles, { player: await options.player(), physics }, session.projectAssets());
        if (target) {
            for (const [path, text] of Object.entries(files)) await target.write(path, text);
            say(`Exported ${name} to ${target.name}: open its index.html, or put the folder on any web host`);
            return;
        }
        const url = URL.createObjectURL(new Blob([zip(files) as BlobPart], { type: 'application/zip' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = `${slug}.zip`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        say(`Exported ${name} as ${slug}.zip: unzip it and open index.html, or put it on any web host`);
    };

    const newProjectAction = async () => {
        if (!(await confirmDiscard())) return;
        const store = await newProjectStore('New project');
        if (!store) return;
        await session.create(store, store.name);
        await rememberProject(store, store.name).catch(() => {});
        say(`Made ${store.name}`);
    };

    const openProject = async () => {
        if (folders) {
            const store = await pickFolder();
            if (!store) return;
            if (!(await store.exists('project.json'))) {
                await alertBox('No project here', `${store.name} has no project.json. Pick a project's folder, or use New project to make one.`);
                return;
            }
            return open(store);
        }
        const names = await browserProjects();
        if (!names.length) {
            await alertBox('No projects yet', 'There are no projects in this browser yet. Use New project to make one.');
            return;
        }
        const r = await promptBox('Open project', {
            fields: [{ name: 'name', label: 'Project', type: 'select', value: names[0], options: names.map((n) => ({ value: n, label: n })) }],
            ok: 'Open',
        });
        if (r) await open(await browserStore(String(r.name)));
    };

    const openRecent = async (r: RecentProject) => {
        if (!(await ensureAccess(r.handle))) {
            toast(`No access to ${r.name}`, { kind: 'error' });
            return;
        }
        const store = directoryStore(r.handle, r.kind);
        if (!(await store.exists('project.json'))) {
            toast(`${r.name} no longer holds a project`, { kind: 'error' });
            await forgetProject(r.handle);
            return;
        }
        await open(store);
    };

    const sample = () => open(memoryStore(newProject('Sample'), 'Sample'));

    const save = async () => {
        const p = session.project.get();
        if (!p) return;
        if (session.mode.get() === 'play') session.stop();
        if (p.store.kind === 'memory') return saveTo();
        await session.save();
        say(`Saved ${p.doc.name}`);
    };

    const saveTo = async () => {
        const p = session.project.get();
        if (!p) return;
        if (session.mode.get() === 'play') session.stop();
        const store = await newProjectStore(folders ? 'Save to a new folder' : 'Save as', p.doc.name);
        if (!store) return;
        await session.saveTo(store, p.store.kind === 'memory' ? store.name : p.doc.name);
        rememberProject(store).catch(() => {});
        say(`Saved to ${store.name}`);
    };

    /* ── the toolbar ───────────────────────────────────────────── */

    const recentEntries = (recent: RecentProject[]): MenuEntry[] =>
        recent.length ? recent.map((r) => ({ label: r.name, onSelect: guard(() => openRecent(r)) })) : [{ note: 'No recent projects' }];
    let recentCache: RecentProject[] = [];
    // only this editor's kind of project: browser storage on the web, folders on the desktop
    const ownRecent = async () => (await recentProjects().catch(() => [])).filter((r) => r.kind === (folders ? 'folder' : 'browser'));
    const refreshLists = async () => {
        recentCache = await ownRecent();
    };

    /* ── script components ─────────────────────────────────────── */

    /** Asks for a new component's name and makes it; adds it to `uuid`'s entity if given. */
    const newComponent = async (uuid?: string) => {
        if (!session.project.get()) return;
        let value = 'MyComponent';
        for (;;) {
            const r = await promptBox('New component', {
                message: 'A script component. Its name is what scenes save it under: letters, digits and _.',
                fields: [{ name: 'name', label: 'Name', value, required: true }],
                ok: 'Create',
            });
            if (!r) return;
            value = String(r.name).trim();
            const bad = session.checkScriptName(value);
            if (!bad) break;
            await alertBox("Can't use that name", bad);
        }
        await session.newScript(value);
        if (uuid && session.entity(uuid)) session.addComponent(uuid, value);
        await scripts.open(value);
        say(`Made ${value}: it's saved with the project`);
    };

    const componentsMenu = (): MenuEntry[] => {
        const names = session.scripts();
        const errors = new Set(session.scriptErrors.get().map((e) => e.component));
        return [
            ...(names.length
                ? names.map((n) => ({ label: n, title: errors.has(n) ? "Doesn't compile" : session.runtime.kind(n)?.description, shortcut: errors.has(n) ? '⚠' : undefined, onSelect: guard(() => scripts.open(n)) }))
                : [{ note: 'No script components' }]),
            'separator',
            { label: 'New component…', onSelect: guard(() => newComponent()) },
        ];
    };

    inspector.onEditScript = (name) => guard(() => scripts.open(name))();
    inspector.onNewScript = (uuid) => guard(() => newComponent(uuid))();
    scripts.onSave = () => guard(save)();
    scripts.onDelete = (name) => say(`Deleted ${name} from the project`);

    const projectMenu = (): MenuEntry[] => {
        refreshLists();
        const playing = session.mode.get() === 'play';
        const has = !!session.project.get();
        return [
            { label: 'New project…', onSelect: guard(newProjectAction), disabled: !canStore() },
            { label: 'Open project…', onSelect: guard(openProject), disabled: !canStore() },
            { label: 'Recent', items: () => recentEntries(recentCache) },
            { label: 'Sample project', onSelect: guard(sample) },
            'separator',
            { label: 'Save', shortcut: 'Ctrl+S', onSelect: guard(save), disabled: !has || playing },
            { label: folders ? 'Save to…' : 'Save as…', onSelect: guard(saveTo), disabled: !has || playing || !canStore() },
            { label: 'Revert to saved', onSelect: guard(async () => (await confirmDiscard()) && session.revert()), disabled: !has || session.project.get()?.store.kind === 'memory' },
            'separator',
            { label: 'Components', items: componentsMenu, disabled: !has },
            { label: 'Assets', items: assetsMenu, disabled: !has },
            { label: 'Prefabs', items: prefabsMenu, disabled: !has },
            { label: 'Export game…', title: folders ? 'A folder that runs on its own: open its index.html, or put it on a web host' : 'A zip that runs on its own: unzip it and open index.html, or put it on a web host', onSelect: guard(exportProject), disabled: !has || !options.player || (folders && !canOpenFolders()) },
            { label: 'Project settings…', onSelect: () => settings('general'), disabled: !has },
            { label: 'Settings…', shortcut: 'Ctrl+,', onSelect: () => settings('editor') },
        ];
    };

    const addAt = (template: keyof typeof ENTITY_TEMPLATES) => {
        session.history.seal();
        session.addFromTemplate(template, targetPosition());
        session.history.seal();
    };
    const addMenu = (): MenuEntry[] => {
        const entry = (key: keyof typeof ENTITY_TEMPLATES): MenuEntry => ({ label: ENTITY_TEMPLATES[key].name, onSelect: guard(() => addAt(key)) });
        return [
            entry('empty'),
            'separator',
            entry('cube'), entry('sphere'), entry('cylinder'), entry('plane'),
            'separator',
            entry('pointLight'), entry('directionalLight'),
            'separator',
            entry('camera'),
            'separator',
            { label: 'Prefab', items: () => session.prefabs().length
                ? session.prefabs().map((n): MenuEntry => ({ label: n, onSelect: guard(() => placePrefab(n)) }))
                : [{ note: 'No prefabs yet' }] },
            { label: 'Model', items: () => [
                ...session.assets().filter((p) => assetKind(p) === 'model').map((p): MenuEntry => ({ label: p.slice(p.lastIndexOf('/') + 1), onSelect: guard(() => addModel(p)) })),
                ...(session.assets().some((p) => assetKind(p) === 'model') ? ['separator' as const] : []),
                { label: 'Import model…', onSelect: guard(async () => {
                    await addImported(await importFiles(await pickFiles([...ASSET_TYPES.model, '.bin', ...ASSET_TYPES.texture], true)));
                }) },
            ] },
        ];
    };

    const title = Signal.computed(() => {
        const p = session.project.get();
        return p ? `${p.doc.name}${session.dirty.get() ? ' •' : ''}` : 'No project';
    });
    const playLabel = Signal.computed(() => (session.mode.get() === 'play' ? 'Stop' : 'Play'));
    const playIcon = <span className="editor-play-icon" /> as HTMLElement;
    onCleanup(playIcon, session.mode.subscribe((m) => playIcon.replaceChildren(<Icon name={m === 'play' ? 'stop' : 'play'} />)));
    const togglePlay = guard(() => (session.mode.get() === 'play' ? session.stop() : session.play()));
    const notEditing = Signal.computed(() => session.mode.get() === 'play' || !session.project.get());
    const noUndo = Signal.computed(() => !session.history.canUndo.get());

    const toolbar = (
        <header className="editor-toolbar" role="toolbar" aria-label="Core Editor">
            <div className="editor-toolbar-group">
                <Menu label={title} items={projectMenu} title="Project" />
                <Menu label="Add" items={addMenu} title="Add an entity" />
                <button type="button" className="editor-icon-button" title={Signal.computed(() => (session.history.version.get(), `Undo ${session.history.undoLabel ?? ''} (Ctrl+Z)`))} disabled={noUndo} onClick={() => session.undo()}>↶</button>
                <button type="button" className="editor-icon-button" title="Redo (Ctrl+Shift+Z)" disabled={Signal.computed(() => !session.history.canRedo.get())} onClick={() => session.redo()}>↷</button>
            </div>
            <div className="editor-toolbar-group editor-toolbar-center">
                <button type="button" className="editor-play" title="Play / stop (Ctrl+Enter)" disabled={Signal.computed(() => !session.project.get())} onClick={togglePlay}>
                    {playIcon}<span>{playLabel}</span>
                </button>
            </div>
            <div className="editor-toolbar-group">
                <Choices<GizmoMode> signal={viewport.gizmoMode} options={[
                    { value: 'translate', label: 'Move', title: 'Move (W)' },
                    { value: 'rotate', label: 'Rotate', title: 'Rotate (E)' },
                    { value: 'scale', label: 'Scale', title: 'Scale (R)' },
                ]} />
                <button type="button" className="editor-icon-button" title="Look through the game's camera (C)" aria-pressed={Signal.computed(() => String(viewport.gameView.get()))}
                    onClick={() => viewport.gameView.set(!viewport.gameView.get())} disabled={notEditing}>
                    <Icon name="eye" />
                </button>
                <button type="button" className="editor-icon-button editor-settings-button" title="Settings (Ctrl+,)" onClick={() => settings('editor')}>⚙</button>
            </div>
        </header>
    );

    /* ── the hierarchy ─────────────────────────────────────────── */

    const nodes = new Signal<TreeNode[]>([]);
    const toNode = (e: ThreeEntity): TreeNode => {
        const kids = session.world.childrenOf(e);
        const comps = Object.keys(e.userData.components);
        return {
            id: e.uuid,
            label: e.name || '(unnamed)',
            info: comps.filter((c) => c !== 'Mesh').join(' · '),
            hidden: !e.visible,
            children: kids.map(toNode),
        };
    };
    let treeQueued = false;
    const rebuildTree = () => {
        if (treeQueued) return;
        treeQueued = true;
        requestAnimationFrame(() => {
            treeQueued = false;
            nodes.set(session.world.childrenOf().map(toNode));
        });
    };
    const hierarchyNav = (
        <nav className="editor-hierarchy" aria-label="Hierarchy">
            <Tree label="Scene" nodes={nodes} selected={session.selection} filter={true}
                onActivate={(id) => { inspector.open.set(true); viewport.focus(id); }}
                onRename={(id, name) => session.rename(id, name)}
                onToggleHidden={(id) => session.setVisible(id, !session.entity(id)?.visible)}
                onMove={(id, parent) => guard(() => session.reparent(id, parent))()} />
        </nav>
    ) as HTMLElement;

    /* ── the file tree, under the hierarchy ────────────────────── */

    let following: string | null = null;
    const files = new FilesPanel(session, {
        editScript: (name) => { void scripts.open(name); },
        // the script panel closes when its script goes from the list: reopen it under the new name
        renamingScript: async (from) => { following = scripts.script.get() === from ? from : null; if (following) await scripts.flush(); },
        renamedScript: (from, to) => { if (following === from) void scripts.open(to); following = null; },
        newComponent: () => { void newComponent(); },
        placePrefab: (name) => { placePrefab(name); say(`Placed ${name}`); },
        addModel: (path) => addModel(path),
        importAssets: () => guard(async () => importFiles(await pickFiles(undefined, true)))(),
        replaceAsset: (path) => guard(() => replaceAsset(path))(),
        say,
        guard,
    });
    const hierarchy = leftPanels(hierarchyNav, files.node);

    /* ── status line ───────────────────────────────────────────── */

    const errors = Signal.computed(() => {
        const n = session.scriptErrors.get().length;
        return n ? `${n} script${n > 1 ? 's' : ''} didn't compile` : '';
    });
    const modeText = Signal.computed(() => (session.mode.get() === 'play' ? 'Playing: edits are kept when you stop' : 'Editing'));
    const status = (
        <footer className="editor-status" role="status">
            {options.version ? <span className="editor-status-version" title="Core Editor version">{options.version}</span> : null}
            <span className="editor-status-mode">{modeText}</span>
            <span className="editor-status-error">{errors}</span>
            <span className="editor-status-message">{message}</span>
            <span className="editor-status-hint">Right-drag + WASD to fly · F to frame · Alt-drag to orbit</span>
        </footer>
    );

    /* ── start screen ──────────────────────────────────────────── */

    root.append(toolbar, hierarchy, inspector.node, scripts.node, status);
    refreshLists();

    /* ── wiring ────────────────────────────────────────────────── */

    // what the panels cover, for framing; from their layout size (the inspector slides in with a
    // transform, which offsetWidth ignores)
    const layout = () => {
        const panel = scripts.showing ? scripts.node : inspector.showing ? inspector.node : null;
        viewport.insets = {
            l: hierarchy.offsetLeft + hierarchy.offsetWidth,
            r: panel ? root.clientWidth - panel.offsetLeft : 0,
            t: (toolbar as HTMLElement).offsetTop + (toolbar as HTMLElement).offsetHeight,
            b: root.clientHeight - (status as HTMLElement).offsetTop,
        };
    };
    const offs = [
        session.treeVersion.subscribe(rebuildTree),
        session.project.subscribe(() => {
            rebuildTree();
            document.title = session.project.get() ? `${session.project.get()!.doc.name} · Core Editor` : 'Core Editor';
        }),
        session.dirty.subscribe(() => {
            const p = session.project.get();
            if (p) document.title = `${p.doc.name}${session.dirty.get() ? ' •' : ''} · Core Editor`;
        }),
        session.selection.subscribe((id) => {
            if (!id) return;
            // the inspector opens on this change: frame once it has its size
            requestAnimationFrame(() => {
                layout();
                viewport.focus(id);
            });
        }),
        scripts.script.subscribe(() => requestAnimationFrame(layout)),
        inspector.open.subscribe((open) => {
            requestAnimationFrame(() => {
                layout();
                const id = session.selection.get();
                if (open && id) viewport.focus(id);
            });
        }),
        session.mode.subscribe((m) => {
            if (m === 'play') viewport.gameView.set(false);
        }),
    ];

    const onKey = (e: KeyboardEvent) => {
        if (isTyping(e.target) || document.querySelector('.smoke-sheet-backdrop, dialog[open]')) return;
        const k = e.key.toLowerCase();
        const run = (fn: () => unknown) => {
            e.preventDefault();
            guard(fn)();
        };
        if (mod(e) && k === 's') return run(save);
        // the script editor's graph view has its own shortcuts (Delete, undo…)
        if ((e.target as Element | null)?.closest?.('.editor-script')) return;
        if (mod(e) && e.key === ',') return run(() => settings('editor'));
        if (mod(e) && k === 'z') return run(() => (e.shiftKey ? session.redo() : session.undo()));
        if (mod(e) && k === 'y') return run(() => session.redo());
        if (mod(e) && e.key === 'Enter') return run(togglePlay);
        if (mod(e) && k === 'd') return run(() => { const id = session.selection.get(); if (id) session.selection.set(session.duplicate(id)); });
        if (mod(e) || e.altKey || viewport.flying) return;
        const id = session.selection.get();
        if ((e.key === 'Delete' || e.key === 'Backspace') && id) return run(() => session.removeEntity(id));
        // Esc closes the inspector first, then deselects; I (or Enter) opens it again
        if (e.key === 'Escape' && id) return run(() => (inspector.showing ? inspector.open.set(false) : session.selection.set(null)));
        if ((k === 'i' || e.key === 'Enter') && id && !inspector.showing) return run(() => inspector.open.set(true));
        if (k === 'f' && id) return run(() => viewport.focus(id));
        if (k === 'w') return run(() => viewport.gizmoMode.set('translate'));
        if (k === 'e') return run(() => viewport.gizmoMode.set('rotate'));
        if (k === 'r') return run(() => viewport.gizmoMode.set('scale'));
        if (k === 'c' && session.mode.get() === 'edit') return run(() => viewport.gameView.set(!viewport.gameView.get()));
    };
    addEventListener('keydown', onKey);
    // the browser asks before leaving with unsaved changes; not for the sample (a project only in
    // memory), which is there to try things on and isn't kept anyway
    const beforeUnload = (e: BeforeUnloadEvent) => {
        if (session.dirty.get() && session.project.get()?.store.kind !== 'memory') e.preventDefault();
    };
    addEventListener('beforeunload', beforeUnload);

    // the frame loop: the viewport runs the game; the inspector shows live values
    let frame = 0;
    const tick = () => {
        frame = requestAnimationFrame(tick);
        layout();
        inspector.sync();
    };
    frame = requestAnimationFrame(tick);
    viewport.start();

    const editor: Editor = {
        session,
        viewport,
        scripts,
        root,
        open: (store) => open(store),
        dispose() {
            cancelAnimationFrame(frame);
            removeEventListener('keydown', onKey);
            removeEventListener('beforeunload', beforeUnload);
            unbindPrefs();
            for (const off of offs) off();
            scripts.dispose();
            files.dispose();
            viewport.dispose();
            session.runtime.dispose();
            unmount(root);
        },
    };

    // what opens first: the project given, else the last one opened, else the sample
    (async () => {
        if (options.project) return open(options.project);
        const [last] = await ownRecent();
        if (last) {
            try {
                if (await ensureAccess(last.handle)) {
                    const store = directoryStore(last.handle, last.kind);
                    if (await store.exists('project.json')) return await open(store);
                }
            } catch (e) {
                fail(e);
            }
        }
        await sample();
    })().catch(fail);

    return editor;
}
