import { Signal } from '../signal';
import { Sheet } from '../smoke-ui/components/Sheet';
import { injectStyle } from '../smoke-ui/components/style';
import { Tree, type TreeNode } from '../smoke-ui/components/Tree';
import type { LibraryAsset, ModelerAssetLibrary } from './asset-library';
import type { OpenMode } from './modeler';

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
const formatBytes = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : n < 1e9 ? `${(n / 1e6).toFixed(1)} MB` : `${(n / 1e9).toFixed(1)} GB`);
/** the most cards drawn at once: a pack's thousands wait for a folder to be picked */
const MAX_CARDS = 600;

/** What the Asset Library window does with what it can't do itself. */
export interface LibrarySheetActions {
    /** File → Import asset… */
    importAssets(): Promise<void>;
    /** adds the assets to the model open (a new one if none), or opens them as the model */
    use(assets: LibraryAsset[], mode: OpenMode): Promise<void>;
    /** asks, then forgets an import */
    removeImport(importId: string): Promise<void>;
}

/** The Asset Library window, made by {@link librarySheet}. */
export interface LibrarySheet {
    readonly open: Signal<boolean>;
    /** what's picked in its tree: `all`, an import (`i:<id>`) or a folder in one (`f:<id>:<path>`) */
    readonly folder: Signal<string | null>;
    /** the asset picked in the grid */
    readonly picked: Signal<string | null>;
    /** Opens it, on an import or folder if given. */
    show(folder?: string): void;
    /** Closes it for good. */
    dispose(): void;
}

/**
 * The Asset Library, in a large window: its imports and their folders on the left, the assets
 * of the one picked on the right as cards. Double-click a card to add it to the model.
 */
export function librarySheet(library: ModelerAssetLibrary, actions: LibrarySheetActions): LibrarySheet {
    injectStyle('n3rdw1z4rd-modeler-library', LIBRARY_CSS);
    const open = new Signal(false);
    const folder = new Signal<string | null>('all');
    const picked = new Signal<string | null>(null);
    const nodes = new Signal<TreeNode[]>([]);
    const grid = <div className="modeler-library-grid" role="listbox" aria-label="Assets" /> as HTMLElement;
    const count = <span className="modeler-library-count" /> as HTMLElement;
    const note = <p className="modeler-library-note" /> as HTMLElement;
    const busy = new Signal(false);
    const run = (fn: () => Promise<void>) => async () => {
        if (busy.get()) return;
        busy.set(true);
        try { await fn(); } finally { busy.set(false); }
    };
    const pickedAsset = () => library.assets.get().find((a) => a.id === picked.get()) ?? null;
    const importOf = (id: string | null) => (id?.startsWith('i:') ? id.slice(2) : id?.startsWith('f:') ? id.slice(2, id.indexOf(':', 2)) : null);

    const importButton = <button type="button" className="modeler-button" title="Unity packages and model files, into the library (File → Import asset…)">Import…</button> as HTMLButtonElement;
    const addButton = <button type="button" className="modeler-button" title="Adds it to the model open, or to a new one (double-click does too)">Add to model</button> as HTMLButtonElement;
    const openButton = <button type="button" className="modeler-button" title="Opens it as the model, in place of the one open">Open as model</button> as HTMLButtonElement;
    const removeButton = <button type="button" className="modeler-button modeler-danger" title="Takes the import picked on the left, and its assets, out of the library">Remove import…</button> as HTMLButtonElement;
    importButton.addEventListener('click', run(() => actions.importAssets()));
    addButton.addEventListener('click', run(async () => { const a = pickedAsset(); if (a) await actions.use([a], 'add'); }));
    openButton.addEventListener('click', run(async () => { const a = pickedAsset(); if (a) await actions.use([a], 'open'); }));
    removeButton.addEventListener('click', run(async () => { const id = importOf(folder.get()); if (id) await actions.removeImport(id); }));

    /** the tree: All, then each import with its folders (a folder holding one folder shown as one row) */
    const buildTree = () => {
        const assets = library.assets.get();
        const byImport = new Map<string, LibraryAsset[]>();
        for (const a of assets) (byImport.get(a.importId) ?? byImport.set(a.importId, []).get(a.importId)!).push(a);
        const folderNodes = (importId: string, list: LibraryAsset[]): TreeNode[] => {
            type Dir = { name: string; path: string; dirs: Map<string, Dir>; count: number };
            const top: Dir = { name: '', path: '', dirs: new Map(), count: 0 };
            for (const a of list) {
                const parts = a.path.split('/').slice(0, -1);
                let at = top;
                at.count++;
                for (const p of parts) {
                    const path = at.path ? `${at.path}/${p}` : p;
                    let d = at.dirs.get(p);
                    if (!d) at.dirs.set(p, (d = { name: p, path, dirs: new Map(), count: 0 }));
                    at = d;
                    at.count++;
                }
            }
            const toNode = (d: Dir): TreeNode => {
                let at = d;
                let label = d.name;
                while (at.dirs.size === 1 && [...at.dirs.values()][0].count === at.count) {
                    at = [...at.dirs.values()][0];
                    label += `/${at.name}`;
                }
                const children = [...at.dirs.values()].sort((a, b) => a.name.localeCompare(b.name)).map(toNode);
                return { id: `f:${importId}:${at.path}`, label, info: String(at.count), ...(children.length && { children }) };
            };
            // the import's own row stands for its top: what's under a lone top folder is shown under it
            let at = top;
            while (at.dirs.size === 1 && [...at.dirs.values()][0].count === at.count) at = [...at.dirs.values()][0];
            return [...at.dirs.values()].sort((a, b) => a.name.localeCompare(b.name)).map(toNode);
        };
        nodes.set([
            { id: 'all', label: 'All assets', info: String(assets.length) },
            ...library.imports.get().map((i): TreeNode => {
                const list = byImport.get(i.id) ?? [];
                const children = folderNodes(i.id, list);
                return { id: `i:${i.id}`, label: i.name, info: String(list.length), ...(children.length && { children }) };
            }),
        ]);
    };

    /** the assets of what's picked in the tree */
    const shown = (): LibraryAsset[] => {
        const f = folder.get() ?? 'all';
        const all = library.assets.get();
        if (f === 'all') return all;
        if (f.startsWith('i:')) return all.filter((a) => a.importId === f.slice(2));
        const id = importOf(f)!;
        const path = f.slice(3 + id.length);
        return all.filter((a) => a.importId === id && (a.path === path || a.path.startsWith(`${path}/`)));
    };

    const card = (a: LibraryAsset) => {
        const where = a.path.split('/').slice(0, -1).slice(-2).join('/');
        const el = (
            <div className="modeler-library-card" role="option" tabIndex={0} aria-selected={String(picked.get() === a.id)} data-id={a.id} title={`${a.path}\n${formatBytes(a.size)}\nDouble-click: add it to the model`}>
                <div className="modeler-library-thumb" aria-hidden="true"><span>{a.format.toUpperCase()}</span></div>
                <span className="modeler-library-name">{a.name}</span>
                <span className="modeler-library-info">{[a.kind, where].filter(Boolean).join(' · ')}</span>
            </div>
        ) as HTMLElement;
        el.addEventListener('click', () => picked.set(a.id));
        el.addEventListener('dblclick', run(() => actions.use([a], 'add')));
        el.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); void run(() => actions.use([a], 'add'))(); }
            if (e.key === ' ') { e.preventDefault(); picked.set(a.id); }
        });
        return el;
    };

    const render = () => {
        const list = shown();
        const total = library.assets.get().length;
        count.textContent = folder.get() === 'all' ? plural(total, 'asset') : `${plural(list.length, 'asset')} here, of ${total.toLocaleString('en')}`;
        if (!total) {
            grid.replaceChildren(<p className="modeler-library-empty">{library.store.lasting
                ? 'Nothing in the library yet. Import… a Unity package (.unitypackage) or model files (.glb, .gltf, .fbx, .obj, with their textures): they stay here between visits.'
                : 'Nothing in the library yet. This browser won\'t keep it between visits (its storage is off), but imports work for now.'}</p> as HTMLElement);
        } else {
            grid.replaceChildren(...list.slice(0, MAX_CARDS).map(card));
        }
        note.textContent = list.length > MAX_CARDS ? `Showing the first ${MAX_CARDS.toLocaleString('en')}: pick a folder on the left for the rest.` : '';
        note.hidden = list.length <= MAX_CARDS;
        const a = pickedAsset();
        addButton.disabled = openButton.disabled = !a || busy.get();
        removeButton.disabled = !importOf(folder.get()) || busy.get();
        importButton.disabled = busy.get();
    };
    const rebuild = () => { buildTree(); render(); };
    const offs = [library.assets.subscribe(rebuild), library.imports.subscribe(rebuild)];
    folder.subscribe(() => { picked.set(null); render(); });
    picked.subscribe(() => {
        for (const el of grid.querySelectorAll<HTMLElement>('.modeler-library-card')) el.setAttribute('aria-selected', String(el.dataset.id === picked.get()));
        render();
    });
    busy.subscribe(render);

    const sheet = (
        <Sheet title="Asset Library" open={open} width="76rem">
            <div className="modeler-library">
                <div className="modeler-library-bar">{importButton}{count}<span className="modeler-library-actions">{addButton}{openButton}{removeButton}</span></div>
                <div className="modeler-library-body">
                    <nav className="modeler-library-tree" aria-label="Imports and folders">
                        <Tree label="Imports" nodes={nodes} selected={folder} filter={true} maxRows={4000} />
                    </nav>
                    <div className="modeler-library-main">{note}{grid}</div>
                </div>
            </div>
        </Sheet>
    ) as HTMLDialogElement;
    sheet.classList.add('modeler-library-sheet');

    return {
        open, folder, picked,
        show(at?: string) {
            if (at) folder.set(at);
            if (!folder.get()) folder.set('all');
            rebuild();
            open.set(true);
        },
        dispose() {
            open.set(false);
            for (const off of offs) off();
            sheet.remove();
        },
    };
}

const LIBRARY_CSS = `
.modeler-library-sheet .smoke-sheet-body { padding: 0; }
.modeler-library { display: flex; flex-direction: column; height: min(78vh, 52rem); }
.modeler-library-bar { display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--smoke-border); }
.modeler-library-count { color: var(--smoke-fg-muted); }
.modeler-library-actions { margin-left: auto; display: flex; gap: 6px; }
.modeler-danger:hover:not(:disabled) { border-color: #d05050; color: #ff8080; }
.modeler-library-body { flex: 1 1 0; min-height: 0; display: flex; }
.modeler-library-tree { flex: 0 0 30%; min-width: 0; overflow: auto; border-right: 1px solid var(--smoke-border); padding: 6px; display: flex; flex-direction: column; }
.modeler-library-main { flex: 1 1 0; min-width: 0; overflow: auto; padding: 10px; }
.modeler-library-note { margin: 0 0 8px; color: var(--smoke-fg-muted); }
.modeler-library-note[hidden] { display: none; }
.modeler-library-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(132px, 1fr)); gap: 10px; align-content: start; }
.modeler-library-card {
    display: flex; flex-direction: column; gap: 2px; padding: 6px; cursor: pointer; min-width: 0;
    border: 1px solid var(--smoke-border); border-radius: var(--smoke-radius-sm); background: var(--smoke-bg-elevated);
}
.modeler-library-card:hover { border-color: var(--smoke-fg-muted); }
.modeler-library-card[aria-selected="true"] { border-color: var(--smoke-accent); box-shadow: 0 0 0 1px var(--smoke-accent) inset; }
.modeler-library-thumb {
    aspect-ratio: 1; display: flex; align-items: center; justify-content: center; margin-bottom: 4px;
    background: var(--smoke-bg); border-radius: var(--smoke-radius-sm); color: var(--smoke-fg-muted); font-size: 0.85em; letter-spacing: 0.08em;
}
.modeler-library-name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.modeler-library-info { color: var(--smoke-fg-muted); font-size: 0.85em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.modeler-library-empty { color: var(--smoke-fg-muted); grid-column: 1 / -1; max-width: 40rem; }
`;
