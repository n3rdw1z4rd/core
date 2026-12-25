import { Signal } from '../signal';
import { Sheet } from '../smoke-ui/components/Sheet';
import { injectStyle } from '../smoke-ui/components/style';
import { Select } from '../smoke-ui/components/Menu';
import { Tree, type TreeNode } from '../smoke-ui/components/Tree';
import type { LibraryAsset, LibraryAssetKind, ModelerAssetLibrary } from './asset-library';
import { parseLibraryQuery } from './library-search';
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
    /** asks how, then saves the assets as files (several: a zip) */
    exportAssets(assets: LibraryAsset[]): Promise<void>;
    /** asks, then forgets the assets */
    removeAssets(assets: LibraryAsset[]): Promise<void>;
    /** asks, then forgets an import */
    removeImport(importId: string): Promise<void>;
}

/** How the Asset Library window shows its assets (kept between visits). @category Modeler */
export interface LibraryView {
    /** the search box's text, as {@link parseLibraryQuery} reads it */
    query: string;
    kind: 'all' | LibraryAssetKind;
    /** `all`, or an asset's `format` */
    format: string;
    sort: LibrarySort;
    /** rows rather than cards */
    compact: boolean;
}
/** The Asset Library window's orders. @category Modeler */
export type LibrarySort = 'name' | 'name-desc' | 'newest' | 'oldest' | 'largest' | 'smallest';

const VIEW_KEY = 'n3rdw1z4rd-modeler-library-view';
const DEFAULT_VIEW: LibraryView = { query: '', kind: 'all', format: 'all', sort: 'name', compact: false };
const SORTS: { value: LibrarySort; label: string }[] = [
    { value: 'name', label: 'Name, A to Z' }, { value: 'name-desc', label: 'Name, Z to A' },
    { value: 'newest', label: 'Newest first' }, { value: 'oldest', label: 'Oldest first' },
    { value: 'largest', label: 'Largest first' }, { value: 'smallest', label: 'Smallest first' },
];
const readView = (): LibraryView => {
    try {
        const v = JSON.parse(globalThis.localStorage?.getItem(VIEW_KEY) ?? 'null') as Partial<LibraryView> | null;
        // (the search isn't kept: an old one would hide what's there)
        return { ...DEFAULT_VIEW, ...(v && typeof v === 'object' ? v : {}), query: '' };
    } catch { return { ...DEFAULT_VIEW }; }
};
const byName = (a: LibraryAsset, b: LibraryAsset) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) || a.path.localeCompare(b.path);
const ORDER: Record<LibrarySort, (a: LibraryAsset, b: LibraryAsset) => number> = {
    'name': byName,
    'name-desc': (a, b) => byName(b, a),
    'newest': (a, b) => b.added - a.added || byName(a, b),
    'oldest': (a, b) => a.added - b.added || byName(a, b),
    'largest': (a, b) => b.size - a.size || byName(a, b),
    'smallest': (a, b) => a.size - b.size || byName(a, b),
};

/** The Asset Library window, made by {@link librarySheet}. */
export interface LibrarySheet {
    readonly open: Signal<boolean>;
    /** what's picked in its tree: `all`, an import (`i:<id>`) or a folder in one (`f:<id>:<path>`) */
    readonly folder: Signal<string | null>;
    /** the assets picked in the grid (Ctrl or ⌘ + click adds one, Shift + click a run) */
    readonly picked: Signal<string[]>;
    /** the search, filters, order and layout */
    readonly view: Signal<LibraryView>;
    /** Opens it, on an import or folder if given. */
    show(folder?: string): void;
    /** Closes it for good. */
    dispose(): void;
}

/**
 * The Asset Library, in a large window: its imports and their folders on the left, the assets
 * of the one picked on the right as cards (or rows, in the compact view), with a search, filters
 * and an order. Double-click a card to add it to the model; pick several to add, export or remove
 * them together.
 */
export function librarySheet(library: ModelerAssetLibrary, actions: LibrarySheetActions, extras: {
    /** pictures of the assets, by id (object URLs), as they're made */
    thumbnails?: Signal<ReadonlyMap<string, string>>;
    /** what's being done in the background ("Making thumbnails: 3 of 40") */
    status?: Signal<string>;
} = {}): LibrarySheet {
    injectStyle('n3rdw1z4rd-modeler-library', LIBRARY_CSS);
    const open = new Signal(false);
    const folder = new Signal<string | null>('all');
    const picked = new Signal<string[]>([]);
    const view = new Signal<LibraryView>(readView());
    const nodes = new Signal<TreeNode[]>([]);
    const grid = <div className="modeler-library-grid" role="listbox" aria-label="Assets" aria-multiselectable="true" tabIndex={-1} /> as HTMLElement;
    const count = <span className="modeler-library-count" /> as HTMLElement;
    const picks = <span className="modeler-library-count modeler-library-picks" /> as HTMLElement;
    const background = <span className="modeler-library-count modeler-library-background" role="status" /> as HTMLElement;
    const thumbnails = extras.thumbnails ?? new Signal<ReadonlyMap<string, string>>(new Map());
    const note = <p className="modeler-library-note" /> as HTMLElement;
    const busy = new Signal(false);
    const run = (fn: () => Promise<void>) => async () => {
        if (busy.get()) return;
        busy.set(true);
        try { await fn(); } finally { busy.set(false); }
    };
    /** the picked assets, in the order shown */
    const pickedAssets = () => { const ids = new Set(picked.get()); return list.filter((a) => ids.has(a.id)); };
    const importOf = (id: string | null) => (id?.startsWith('i:') ? id.slice(2) : id?.startsWith('f:') ? id.slice(2, id.indexOf(':', 2)) : null);
    const setView = (change: Partial<LibraryView>) => {
        const next = { ...view.get(), ...change };
        view.set(next);
        try { globalThis.localStorage?.setItem(VIEW_KEY, JSON.stringify({ ...next, query: '' })); } catch { /* (private browsing: not kept) */ }
    };

    const button = (label: string, title: string, fn: () => Promise<void>, danger = false) => {
        const b = <button type="button" className={`modeler-button${danger ? ' modeler-danger' : ''}`} title={title}>{label}</button> as HTMLButtonElement;
        b.addEventListener('click', run(fn));
        return b;
    };
    const withPicked = (fn: (assets: LibraryAsset[]) => Promise<void>) => async () => { const a = pickedAssets(); if (a.length) await fn(a); };
    const importButton = button('Import…', 'Unity packages and model files, into the library (File → Import asset…)', () => actions.importAssets());
    const addButton = button('Add to model', 'Adds what\'s picked to the model open, or to a new one (double-click does too)', withPicked((a) => actions.use(a, 'add')));
    const openButton = button('Open as model', 'Opens what\'s picked as the model, in place of the one open', withPicked((a) => actions.use(a, 'open')));
    const exportButton = button('Export…', 'Saves what\'s picked as .glb, .gltf, .obj or .stl files (several: in a zip)', withPicked((a) => actions.exportAssets(a)));
    const removeButton = button('Remove…', 'Takes what\'s picked out of the library (Delete)', withPicked((a) => actions.removeAssets(a)), true);
    const removeImportButton = button('Remove import…', 'Takes the import picked on the left, and its assets, out of the library', async () => { const id = importOf(folder.get()); if (id) await actions.removeImport(id); }, true);

    // the search, filters, order and layout
    const search = <input className="modeler-library-search" type="search" placeholder="Search (crate, rock*, -lod)" aria-label="Search the assets" spellcheck={false} /> as HTMLInputElement;
    search.title = 'Words must all be found (in a name, a path or an import\'s name); * and ? are wildcards; -word leaves out; /…/ is a regular expression';
    search.addEventListener('input', () => setView({ query: search.value }));
    search.addEventListener('keydown', (e) => { if (e.key === 'Escape' && search.value) { e.preventDefault(); e.stopPropagation(); search.value = ''; setView({ query: '' }); } });
    const kind = new Signal<string>(view.get().kind);
    const format = new Signal<string>(view.get().format);
    const sort = new Signal<string>(view.get().sort);
    kind.subscribe((k) => { if (k !== view.get().kind) setView({ kind: k as LibraryView['kind'] }); });
    format.subscribe((f) => { if (f !== view.get().format) setView({ format: f }); });
    sort.subscribe((o) => { if (o !== view.get().sort) setView({ sort: o as LibrarySort }); });
    const formats = new Signal<{ value: string; label: string }[]>([{ value: 'all', label: 'All formats' }]);
    const compactButton = <button type="button" className="modeler-button" title="Rows rather than cards">Compact</button> as HTMLButtonElement;
    compactButton.addEventListener('click', () => setView({ compact: !view.get().compact }));
    const filters = (
        <div className="modeler-library-filters">
            {search}
            <Select label="Kind" signal={kind} options={[{ value: 'all', label: 'Prefabs and models' }, { value: 'prefab', label: 'Prefabs' }, { value: 'model', label: 'Models' }]} />
            <Select label="Format" signal={format} options={formats} />
            <Select label="Order" signal={sort} options={SORTS} />
            {compactButton}
        </div>
    ) as HTMLElement;

    /** the tree: All, then each import with its folders (a folder holding one folder shown as one row) */
    const buildTree = () => {
        const assets = library.assets.get();
        const byImport = new Map<string, LibraryAsset[]>();
        for (const a of assets) (byImport.get(a.importId) ?? byImport.set(a.importId, []).get(a.importId)!).push(a);
        const folderNodes = (importId: string, items: LibraryAsset[]): TreeNode[] => {
            type Dir = { name: string; path: string; dirs: Map<string, Dir>; count: number };
            const top: Dir = { name: '', path: '', dirs: new Map(), count: 0 };
            for (const a of items) {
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
                const items = byImport.get(i.id) ?? [];
                const children = folderNodes(i.id, items);
                return { id: `i:${i.id}`, label: i.name, info: String(items.length), ...(children.length && { children }) };
            }),
        ]);
        const present = [...new Set(assets.map((a) => a.format))].sort();
        formats.set([{ value: 'all', label: 'All formats' }, ...present.map((f) => ({ value: f, label: f === 'prefab' ? 'Prefab' : `.${f}` }))]);
        if (format.get() !== 'all' && !present.includes(format.get())) format.set('all');
    };

    /** the assets of what's picked in the tree, before the search and filters */
    const inFolder = (): LibraryAsset[] => {
        const f = folder.get() ?? 'all';
        const all = library.assets.get();
        if (f === 'all') return all;
        if (f.startsWith('i:')) return all.filter((a) => a.importId === f.slice(2));
        const id = importOf(f)!;
        const path = f.slice(3 + id.length);
        return all.filter((a) => a.importId === id && (a.path === path || a.path.startsWith(`${path}/`)));
    };
    /** what's shown, in order */
    let list: LibraryAsset[] = [];
    let queryError = '';

    const card = (a: LibraryAsset) => {
        const where = a.path.split('/').slice(0, -1).slice(-2).join('/');
        const compact = view.get().compact;
        const el = (
            <div className="modeler-library-card" role="option" tabIndex={0} aria-selected="false" data-id={a.id} title={`${a.path}\n${formatBytes(a.size)}\nDouble-click: add it to the model`}>
                <div className="modeler-library-thumb" aria-hidden="true"><span>{a.format.toUpperCase()}</span></div>
                <span className="modeler-library-name">{a.name}</span>
                <span className="modeler-library-info">{[a.kind, where].filter(Boolean).join(' · ')}</span>
                {compact ? <span className="modeler-library-size">{formatBytes(a.size)}</span> : []}
            </div>
        ) as HTMLElement;
        showThumb(el, thumbnails.get().get(a.id));
        el.addEventListener('click', (e) => pick(a.id, e));
        el.addEventListener('dblclick', run(() => actions.use([a], 'add')));
        el.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); const p = picked.get().includes(a.id) ? pickedAssets() : [a]; void run(() => actions.use(p, 'add'))(); }
            if (e.key === ' ') { e.preventDefault(); pick(a.id, e); }
        });
        return el;
    };

    /** a card's picture, once it's made (the format's name until then) */
    const showThumb = (el: HTMLElement, url: string | undefined) => {
        if (!url) return;
        const thumb = el.querySelector<HTMLElement>('.modeler-library-thumb')!;
        if (thumb.querySelector('img')?.getAttribute('src') === url) return;
        const img = <img src={url} alt="" draggable={false} decoding="async" /> as HTMLImageElement;
        thumb.replaceChildren(img, <span className="modeler-library-badge">{el.querySelector('.modeler-library-thumb span')?.textContent ?? ''}</span> as HTMLElement);
        thumb.classList.add('modeler-library-thumb-image');
    };
    const offThumbs = thumbnails.subscribe((map) => {
        for (const el of grid.querySelectorAll<HTMLElement>('.modeler-library-card')) showThumb(el, map.get(el.dataset.id!));
    });
    const offStatus = extras.status?.subscribe((text) => { background.textContent = text; background.hidden = !text; });

    /** a click on a card: picks it alone; Ctrl or ⌘ adds or takes it away; Shift picks the run from the last one */
    let anchor: string | null = null;
    const pick = (id: string, e: MouseEvent | KeyboardEvent) => {
        if (e.shiftKey && anchor) {
            const ids = list.map((a) => a.id);
            const [i, j] = [ids.indexOf(anchor), ids.indexOf(id)].sort((x, y) => x - y);
            if (i >= 0) {
                const run = ids.slice(i, j + 1);
                picked.set(e.ctrlKey || e.metaKey ? [...new Set([...picked.get(), ...run])] : run);
                return;
            }
        }
        anchor = id;
        if (e.ctrlKey || e.metaKey) picked.set(picked.get().includes(id) ? picked.get().filter((x) => x !== id) : [...picked.get(), id]);
        else picked.set([id]);
    };
    grid.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.code === 'KeyA') { e.preventDefault(); picked.set(list.slice(0, MAX_CARDS).map((a) => a.id)); }
        else if ((e.key === 'Delete' || e.key === 'Backspace') && picked.get().length) { e.preventDefault(); void run(withPicked((a) => actions.removeAssets(a)))(); }
    });

    /** the grid, for what's in the folder, searched, filtered and in order */
    const renderGrid = () => {
        const v = view.get();
        const parsed = parseLibraryQuery(v.query);
        queryError = 'error' in parsed ? parsed.error : '';
        const names = new Map(library.imports.get().map((i) => [i.id, i.name]));
        // (a regular expression that won't compile matches nothing, and says why)
        const match = 'match' in parsed ? parsed.match : () => false;
        list = inFolder()
            .filter((a) => (v.kind === 'all' || a.kind === v.kind) && (v.format === 'all' || a.format === v.format) && match([a.name, a.path, names.get(a.importId)]))
            .sort(ORDER[v.sort] ?? byName);
        const total = library.assets.get().length;
        const here = inFolder().length;
        const filtered = list.length !== here;
        count.textContent = folder.get() === 'all' && !filtered ? plural(total, 'asset')
            : filtered ? `${list.length.toLocaleString('en')} of ${plural(here, 'asset')} here` : `${plural(here, 'asset')} here, of ${total.toLocaleString('en')}`;
        grid.classList.toggle('modeler-library-compact', v.compact);
        compactButton.setAttribute('aria-pressed', String(v.compact));
        search.classList.toggle('modeler-library-search-bad', !!queryError);
        if (!total) {
            grid.replaceChildren(<p className="modeler-library-empty">{library.store.lasting
                ? 'Nothing in the library yet. Import… a Unity package (.unitypackage) or model files (.glb, .gltf, .fbx, .obj, with their textures): they stay here between visits.'
                : 'Nothing in the library yet. This browser won\'t keep it between visits (its storage is off), but imports work for now.'}</p> as HTMLElement);
        } else if (!list.length) {
            grid.replaceChildren(<p className="modeler-library-empty">{queryError ? `The search isn't a regular expression that works: ${queryError}` : 'Nothing here matches the search and filters.'}</p> as HTMLElement);
        } else {
            grid.replaceChildren(...list.slice(0, MAX_CARDS).map(card));
        }
        note.textContent = list.length > MAX_CARDS ? `Showing the first ${MAX_CARDS.toLocaleString('en')}: pick a folder on the left, or search, for the rest.` : '';
        note.hidden = list.length <= MAX_CARDS;
        // what's picked and no longer shown isn't picked
        const shownIds = new Set(list.map((a) => a.id));
        if (picked.get().some((id) => !shownIds.has(id))) picked.set(picked.get().filter((id) => shownIds.has(id)));
        else renderPicked();
    };
    /** the cards' picked look, the count of what's picked, and the buttons */
    const renderPicked = () => {
        const ids = new Set(picked.get());
        for (const el of grid.querySelectorAll<HTMLElement>('.modeler-library-card')) el.setAttribute('aria-selected', String(ids.has(el.dataset.id!)));
        const n = pickedAssets().length;
        const b = busy.get();
        addButton.disabled = openButton.disabled = exportButton.disabled = removeButton.disabled = !n || b;
        picks.textContent = n > 1 ? `· ${n.toLocaleString('en')} picked` : '';
        removeImportButton.disabled = !importOf(folder.get()) || b;
        importButton.disabled = b;
    };
    const rebuild = () => { buildTree(); renderGrid(); };
    const offs = [library.assets.subscribe(rebuild), library.imports.subscribe(rebuild)];
    folder.subscribe(() => { anchor = null; picked.set([]); renderGrid(); });
    view.subscribe(renderGrid);
    picked.subscribe(renderPicked);
    busy.subscribe(renderPicked);

    const sheet = (
        <Sheet title="Asset Library" open={open} width="76rem">
            <div className="modeler-library">
                <div className="modeler-library-bar">{importButton}{count}{picks}{background}<span className="modeler-library-actions">{addButton}{openButton}{exportButton}{removeButton}{removeImportButton}</span></div>
                <div className="modeler-library-body">
                    <nav className="modeler-library-tree" aria-label="Imports and folders">
                        <Tree label="Imports" nodes={nodes} selected={folder} filter={true} maxRows={4000} />
                    </nav>
                    <div className="modeler-library-main">{filters}<div className="modeler-library-scroll">{note}{grid}</div></div>
                </div>
            </div>
        </Sheet>
    ) as HTMLDialogElement;
    sheet.classList.add('modeler-library-sheet');

    return {
        open, folder, picked, view,
        show(at?: string) {
            if (at) folder.set(at);
            if (!folder.get()) folder.set('all');
            rebuild();
            open.set(true);
        },
        dispose() {
            open.set(false);
            for (const off of offs) off();
            offThumbs();
            offStatus?.();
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
.modeler-library-main { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; }
.modeler-library-filters { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 8px 10px; border-bottom: 1px solid var(--smoke-border); }
.modeler-library-search { flex: 1 1 14rem; min-width: 10rem; font: inherit; color: var(--smoke-fg); background: var(--smoke-bg-elevated); border: 1px solid var(--smoke-border); border-radius: var(--smoke-radius-sm); padding: 3px 6px; }
.modeler-library-search-bad { border-color: #d05050; }
.modeler-library-scroll { flex: 1 1 0; min-height: 0; overflow: auto; padding: 10px; }
.modeler-library-grid:focus { outline: none; }
.modeler-library-grid.modeler-library-compact { grid-template-columns: 1fr; gap: 2px; }
.modeler-library-compact .modeler-library-card { flex-direction: row; align-items: center; gap: 10px; padding: 3px 8px; }
.modeler-library-compact .modeler-library-thumb { aspect-ratio: auto; width: 4.5em; flex: 0 0 auto; margin: 0; padding: 2px 0; font-size: 0.75em; }
.modeler-library-compact .modeler-library-thumb-image { width: 2.2em; height: 2.2em; padding: 0; font-size: 1em; }
.modeler-library-compact .modeler-library-badge { display: none; }
.modeler-library-compact .modeler-library-name { flex: 1 1 40%; }
.modeler-library-compact .modeler-library-info { flex: 1 1 40%; }
.modeler-library-size { color: var(--smoke-fg-muted); font-size: 0.85em; flex: 0 0 auto; font-variant-numeric: tabular-nums; }
.modeler-library-note { margin: 0 0 8px; color: var(--smoke-fg-muted); }
.modeler-library-note[hidden] { display: none; }
.modeler-library-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(132px, 1fr)); gap: 10px; align-content: start; }
.modeler-library-card {
    display: flex; flex-direction: column; gap: 2px; padding: 6px; cursor: pointer; min-width: 0; user-select: none;
    border: 1px solid var(--smoke-border); border-radius: var(--smoke-radius-sm); background: var(--smoke-bg-elevated);
}
.modeler-library-card:hover { border-color: var(--smoke-fg-muted); }
.modeler-library-card[aria-selected="true"] { border-color: var(--smoke-accent); box-shadow: 0 0 0 1px var(--smoke-accent) inset; }
.modeler-library-thumb {
    aspect-ratio: 1; display: flex; align-items: center; justify-content: center; margin-bottom: 4px;
    background: var(--smoke-bg); border-radius: var(--smoke-radius-sm); color: var(--smoke-fg-muted); font-size: 0.85em; letter-spacing: 0.08em;
}
.modeler-library-thumb-image { position: relative; overflow: hidden; }
.modeler-library-thumb-image img { width: 100%; height: 100%; object-fit: contain; display: block; }
.modeler-library-badge { position: absolute; right: 4px; bottom: 3px; font-size: 0.7em; padding: 0 3px; border-radius: 2px; background: rgb(0 0 0 / 0.45); }
.modeler-library-background { margin-left: 4px; font-style: italic; }
.modeler-library-background[hidden] { display: none; }
.modeler-library-name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.modeler-library-info { color: var(--smoke-fg-muted); font-size: 0.85em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.modeler-library-empty { color: var(--smoke-fg-muted); grid-column: 1 / -1; max-width: 40rem; }
`;
