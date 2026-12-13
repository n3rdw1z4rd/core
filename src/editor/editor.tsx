import { Signal } from '../signal';
import type { InputActionMap } from '../input/input-action-map';
import { onCleanup, unmount } from '../smoke-ui/cleanup';
import { Choices } from '../smoke-ui/components/Choices';
import { Icon } from '../smoke-ui/components/Icon';
import { Menu, type MenuEntry } from '../smoke-ui/components/Menu';
import { alertBox, ask, promptBox } from '../smoke-ui/components/Sheet';
import { injectStyle } from '../smoke-ui/components/style';
import { ensureTheme } from '../smoke-ui/components/theme';
import { toast } from '../smoke-ui/components/Toast';
import { Tree, type TreeNode } from '../smoke-ui/components/Tree';
import { newProject } from '../engine/project';
import type { ThreeEntity } from '../three/ecs';
import { Inspector } from './inspector';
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
    /** reopen the last project without asking (the desktop app, where folder access is kept); default false */
    reopenLast?: boolean;
    /** the game's input; default: none (scripts see `ctx.input` as null) */
    input?: InputActionMap | null;
    /** open this project at start, e.g. a sample; default: the start screen */
    project?: ProjectStore;
    /** shown in the start screen, e.g. the app's version */
    version?: string;
}

/**
 * A running editor, made by {@link createEditor}.
 *
 * @category Editor
 */
export interface Editor {
    readonly session: EditorSession;
    readonly viewport: Viewport;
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
    const unbindPrefs = bindPrefs(viewport);
    const settings = (tab: SettingsTab = 'editor') => openSettings(session, viewport, tab, {
        version: options.version,
        clearRecent: guard(async () => {
            await clearRecentProjects();
            await refreshLists();
            await fillRecent();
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

    /* ── projects ──────────────────────────────────────────────── */

    const open = async (store: ProjectStore) => {
        if (!(await confirmDiscard())) return;
        await session.open(store);
        if (store.kind !== 'memory') rememberProject(store).catch(() => {});
        for (const err of session.scriptErrors.get()) toast(`${err.name}: ${err.message}`, { kind: 'error', ms: 0 });
        startScreen.hidden = true;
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

    const askName = async (title: string, value = 'My game') => {
        const r = await promptBox(title, { fields: [{ name: 'name', label: 'Name', value, required: true }], ok: 'Create' });
        return r ? String(r.name).trim() : "";
    };

    const newInFolder = async () => {
        const store = await pickFolder();
        if (!store) return;
        if (await store.exists('project.json')) {
            const go = await ask('Open this project?', `${store.name} already holds a project.`, [
                { label: 'Cancel', value: 'no' },
                { label: 'Open it', value: 'open', primary: true },
            ]);
            if (go === 'open') await open(store);
            return;
        }
        const name = await askName('New project', store.name);
        if (!name || !(await confirmDiscard())) return;
        await session.create(store, name);
        rememberProject(store, name).catch(() => {});
        startScreen.hidden = true;
    };

    const openFolder = async () => {
        const store = await pickFolder();
        if (!store) return;
        if (!(await store.exists('project.json'))) {
            await alertBox('No project here', `${store.name} has no project.json. Use New project to start one in it.`);
            return;
        }
        await open(store);
    };

    const newInBrowser = async () => {
        const name = await askName('New project in browser storage');
        if (!name) return;
        if ((await browserProjects()).includes(name)) {
            await alertBox('Name taken', `There's already a project called ${name} in browser storage.`);
            return;
        }
        if (!(await confirmDiscard())) return;
        const store = await browserStore(name, true);
        await session.create(store, name);
        rememberProject(store, name).catch(() => {});
        startScreen.hidden = true;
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
        let store: ProjectStore | null = null;
        if (canOpenFolders()) store = await pickFolder();
        else if (hasBrowserStorage()) {
            const name = await askName('Save to browser storage', p.doc.name);
            if (name) store = await browserStore(name, true);
        }
        if (!store) return;
        if (await store.exists('project.json')) {
            const go = await ask('Replace project?', `${store.name} already holds a project. Saving replaces its project.json and scenes.`, [
                { label: 'Cancel', value: 'no' },
                { label: 'Replace', value: 'yes', danger: true },
            ]);
            if (go !== 'yes') return;
        }
        await session.saveTo(store, p.store.kind === 'memory' ? store.name : p.doc.name);
        rememberProject(store).catch(() => {});
        say(`Saved to ${store.name}`);
    };

    /* ── the toolbar ───────────────────────────────────────────── */

    const recentEntries = (recent: RecentProject[]): MenuEntry[] =>
        recent.length ? recent.map((r) => ({ label: r.name, title: r.kind === 'browser' ? 'Browser storage' : 'Folder', onSelect: guard(() => openRecent(r)) })) : [{ note: 'No recent projects' }];
    let recentCache: RecentProject[] = [];
    let browserCache: string[] = [];
    const refreshLists = async () => {
        recentCache = await recentProjects().catch(() => []);
        browserCache = hasBrowserStorage() ? await browserProjects().catch(() => []) : [];
    };

    const projectMenu = (): MenuEntry[] => {
        refreshLists();
        const playing = session.mode.get() === 'play';
        const has = !!session.project.get();
        return [
            { label: 'New project in folder…', onSelect: guard(newInFolder), disabled: !canOpenFolders() },
            { label: 'Open folder…', onSelect: guard(openFolder), disabled: !canOpenFolders() },
            {
                label: 'Browser storage',
                disabled: !hasBrowserStorage(),
                items: () => [
                    { label: 'New project…', onSelect: guard(newInBrowser) },
                    'separator',
                    ...(browserCache.length
                        ? browserCache.map((name) => ({ label: name, onSelect: guard(async () => open(await browserStore(name))) }))
                        : [{ note: 'No projects' }]),
                ],
            },
            { label: 'Recent', items: () => recentEntries(recentCache) },
            { label: 'Sample project', onSelect: guard(sample) },
            'separator',
            { label: 'Save', shortcut: 'Ctrl+S', onSelect: guard(save), disabled: !has || playing },
            { label: 'Save to…', onSelect: guard(saveTo), disabled: !has || playing },
            { label: 'Revert to saved', onSelect: guard(async () => (await confirmDiscard()) && session.revert()), disabled: !has || session.project.get()?.store.kind === 'memory' },
            'separator',
            { label: 'Project settings…', onSelect: () => settings('general'), disabled: !has },
            { label: 'Settings…', shortcut: 'Ctrl+,', onSelect: () => settings('editor') },
        ];
    };

    const addAt = (template: keyof typeof ENTITY_TEMPLATES) => {
        const t = viewport.view.target;
        session.history.seal();
        session.addFromTemplate(template, [Math.round(t.x * 2) / 2, Math.max(0, Math.round(t.y * 2) / 2), Math.round(t.z * 2) / 2]);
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
        <header className="editor-toolbar" role="toolbar" aria-label="Editor">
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
    const hierarchy = (
        <nav className="editor-hierarchy" aria-label="Hierarchy">
            <Tree label="Scene" nodes={nodes} selected={session.selection} filter={true}
                onActivate={(id) => viewport.focus(id)}
                onRename={(id, name) => session.rename(id, name)}
                onToggleHidden={(id) => session.setVisible(id, !session.entity(id)?.visible)}
                onMove={(id, parent) => guard(() => session.reparent(id, parent))()} />
        </nav>
    ) as HTMLElement;

    /* ── status line ───────────────────────────────────────────── */

    const errors = Signal.computed(() => {
        const n = session.scriptErrors.get().length;
        return n ? `${n} script${n > 1 ? 's' : ''} didn't compile` : '';
    });
    const modeText = Signal.computed(() => (session.mode.get() === 'play' ? 'Playing: edits are kept when you stop' : 'Editing'));
    const status = (
        <footer className="editor-status" role="status">
            <span className="editor-status-mode">{modeText}</span>
            <span className="editor-status-error">{errors}</span>
            <span className="editor-status-message">{message}</span>
            <span className="editor-status-hint">Right-drag + WASD to fly · F to frame · Alt-drag to orbit</span>
        </footer>
    );

    /* ── start screen ──────────────────────────────────────────── */

    const recentList = <ul className="editor-recent" /> as HTMLElement;
    const fillRecent = async () => {
        const recent = await recentProjects().catch(() => []);
        for (const c of [...recentList.childNodes]) unmount(c);
        if (!recent.length) recentList.append(<li className="editor-note">No recent projects</li>);
        for (const r of recent) {
            recentList.append(
                <li>
                    <button type="button" onClick={guard(() => openRecent(r))}>
                        <strong>{r.name}</strong>
                        <span className="editor-note">{r.kind === 'browser' ? 'browser storage' : 'folder'} · {new Date(r.openedAt).toLocaleDateString()}</span>
                    </button>
                </li>,
            );
        }
    };
    const startScreen = (
        <div className="editor-start" role="dialog" aria-label="Start">
            <div className="editor-start-card">
                <h1>Editor{options.version ? <span className="editor-note"> {options.version}</span> : ""}</h1>
                <div className="editor-start-actions">
                    <button type="button" className="editor-primary" onClick={guard(sample)}>Try the sample</button>
                    {canOpenFolders() ? <button type="button" onClick={guard(newInFolder)}>New project in a folder…</button> : ""}
                    {canOpenFolders() ? <button type="button" onClick={guard(openFolder)}>Open a folder…</button> : ""}
                    {hasBrowserStorage() ? <button type="button" onClick={guard(newInBrowser)}>New project in browser storage…</button> : ""}
                </div>
                {canOpenFolders() ? "" : <p className="editor-note">This browser can't open folders, so projects are kept in its own storage. Chrome and Edge, and the desktop app, can open folders on disk.</p>}
                <h2>Recent</h2>
                {recentList}
            </div>
        </div>
    ) as HTMLElement;

    root.append(toolbar, hierarchy, inspector.node, status, startScreen);
    refreshLists();
    fillRecent();

    /* ── wiring ────────────────────────────────────────────────── */

    // what the panels cover, for framing; from their layout size (the inspector slides in with a
    // transform, which offsetWidth ignores)
    const layout = () => {
        const open = inspector.node.classList.contains('editor-inspector-open');
        viewport.insets = {
            l: hierarchy.offsetLeft + hierarchy.offsetWidth,
            r: open ? root.clientWidth - inspector.node.offsetLeft : 0,
            t: (toolbar as HTMLElement).offsetTop + (toolbar as HTMLElement).offsetHeight,
            b: root.clientHeight - (status as HTMLElement).offsetTop,
        };
    };
    const offs = [
        session.treeVersion.subscribe(rebuildTree),
        session.project.subscribe(() => {
            rebuildTree();
            document.title = session.project.get() ? `${session.project.get()!.doc.name} · Editor` : 'Editor';
        }),
        session.dirty.subscribe(() => {
            const p = session.project.get();
            if (p) document.title = `${p.doc.name}${session.dirty.get() ? ' •' : ''} · Editor`;
        }),
        session.selection.subscribe((id) => {
            if (!id) return;
            // the inspector opens on this change: frame once it has its size
            requestAnimationFrame(() => {
                layout();
                viewport.focus(id);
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
        if (mod(e) && e.key === ',') return run(() => settings('editor'));
        if (mod(e) && k === 'z') return run(() => (e.shiftKey ? session.redo() : session.undo()));
        if (mod(e) && k === 'y') return run(() => session.redo());
        if (mod(e) && e.key === 'Enter') return run(togglePlay);
        if (mod(e) && k === 'd') return run(() => { const id = session.selection.get(); if (id) session.selection.set(session.duplicate(id)); });
        if (mod(e) || e.altKey || viewport.flying) return;
        const id = session.selection.get();
        if ((e.key === 'Delete' || e.key === 'Backspace') && id) return run(() => session.removeEntity(id));
        if (e.key === 'Escape' && id) return run(() => session.selection.set(null));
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
        root,
        open: (store) => open(store),
        dispose() {
            cancelAnimationFrame(frame);
            removeEventListener('keydown', onKey);
            removeEventListener('beforeunload', beforeUnload);
            unbindPrefs();
            for (const off of offs) off();
            viewport.dispose();
            session.runtime.dispose();
            unmount(root);
        },
    };

    // what opens first
    (async () => {
        if (options.project) return open(options.project);
        if (options.reopenLast) {
            const [last] = await recentProjects().catch(() => []);
            if (last && (await ensureAccess(last.handle).catch(() => false))) {
                const store = directoryStore(last.handle, last.kind);
                if (await store.exists('project.json')) return open(store);
            }
        }
    })().catch(fail);

    return editor;
}
