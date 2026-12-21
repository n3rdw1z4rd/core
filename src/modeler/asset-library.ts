import { Signal } from '../signal';
import type { UnityContents } from '../engine/unity';
import type { ModelerFile } from './library';
import { isModelFile } from './load';

/** What an asset of the library is: a Unity prefab, or a model file. @category Modeler */
export type LibraryAssetKind = 'prefab' | 'model';

/**
 * One import into the Asset Library: a Unity package, or the files dropped or picked together
 * (models, and the textures, `.bin` and `.mtl` files they use). Its files are kept as they came.
 *
 * @category Modeler
 */
export interface LibraryImport {
    id: string;
    /** what it's called in the library: the package's file name, without `.unitypackage`, or the model's */
    name: string;
    kind: 'package' | 'files';
    /** the file names it was imported as (a package: one) */
    files: string[];
    /** ms since 1970 */
    added: number;
    /** its files' bytes, in all */
    size: number;
    /** SHA-256 of its contents (a package's file; for files, of their names and hashes), to find it again */
    hash: string;
}

/** One prefab or model in the Asset Library. @category Modeler */
export interface LibraryAsset {
    id: string;
    /** the import it's in */
    importId: string;
    name: string;
    kind: LibraryAssetKind;
    /** `prefab`, or the model file's extension without its dot: `fbx`, `glb`… */
    format: string;
    /** where it is in its import: its Unity path (`Assets/Pack/Prefabs/Crate.prefab`), or its file name */
    path: string;
    /** ms since 1970 */
    added: number;
    /** its file's size in bytes */
    size: number;
}

/**
 * Where the Asset Library is kept: IndexedDB in the browser and the desktop app
 * ({@link indexedDbLibraryStore}), or memory ({@link memoryLibraryStore}). A file's bytes are
 * kept apart from the lists, so the lists read quickly.
 *
 * @category Modeler
 */
export interface LibraryStore {
    /** whether it lasts beyond this visit */
    readonly lasting: boolean;
    imports(): Promise<LibraryImport[]>;
    assets(): Promise<LibraryAsset[]>;
    /** keeps an import, its assets and its files' bytes (by file name) */
    putImport(entry: LibraryImport, assets: LibraryAsset[], files: Map<string, Uint8Array>): Promise<void>;
    /** a file of an import, by its name */
    file(importId: string, name: string): Promise<Uint8Array | undefined>;
    /** forgets an import, with its assets and files */
    removeImport(id: string): Promise<void>;
    /** forgets some assets (their import's files stay, for the others), with their thumbnails */
    removeAssets(ids: string[]): Promise<void>;
    /** the thumbnails kept, by asset id */
    thumbs(): Promise<Map<string, Blob>>;
    /** keeps an asset's thumbnail */
    putThumb(assetId: string, image: Blob): Promise<void>;
}

/** The Asset Library kept in memory, for this visit only (and for tests). @category Modeler */
export function memoryLibraryStore(): LibraryStore {
    const imports = new Map<string, LibraryImport>();
    const assets = new Map<string, LibraryAsset[]>();
    const files = new Map<string, Uint8Array>();
    const thumbs = new Map<string, Blob>();
    return {
        lasting: false,
        imports: async () => [...imports.values()],
        assets: async () => [...assets.values()].flat(),
        putImport: async (entry, list, bytes) => {
            imports.set(entry.id, entry);
            assets.set(entry.id, list);
            for (const [name, b] of bytes) files.set(`${entry.id}/${name}`, b);
        },
        file: async (id, name) => files.get(`${id}/${name}`),
        removeImport: async (id) => {
            imports.delete(id);
            for (const a of assets.get(id) ?? []) thumbs.delete(a.id);
            assets.delete(id);
            for (const key of [...files.keys()]) if (key.startsWith(`${id}/`)) files.delete(key);
        },
        removeAssets: async (ids) => {
            const gone = new Set(ids);
            for (const [id, list] of assets) assets.set(id, list.filter((a) => !gone.has(a.id)));
            for (const id of ids) thumbs.delete(id);
        },
        thumbs: async () => new Map(thumbs),
        putThumb: async (id, image) => { thumbs.set(id, image); },
    };
}

const DB = 'n3rdw1z4rd-modeler-library';
const STORES = { imports: 'imports', assets: 'assets', files: 'files', thumbs: 'thumbs' } as const;

/**
 * The Asset Library kept in this browser's IndexedDB (in the desktop app, in Core Modeler's data
 * folder): imports and assets in lists of their own, files' bytes in another, keyed by
 * `<import id>/<file name>`. Resolves to null where IndexedDB can't be opened.
 *
 * @category Modeler
 */
export async function indexedDbLibraryStore(): Promise<LibraryStore | null> {
    if (typeof indexedDB === 'undefined') return null;
    let db: IDBDatabase;
    try {
        db = await new Promise<IDBDatabase>((resolve, reject) => {
            // version 2 added the thumbnails
            const req = indexedDB.open(DB, 2);
            req.onupgradeneeded = () => {
                const d = req.result;
                const has = (name: string) => d.objectStoreNames.contains(name);
                if (!has(STORES.imports)) d.createObjectStore(STORES.imports, { keyPath: 'id' });
                if (!has(STORES.assets)) d.createObjectStore(STORES.assets, { keyPath: 'id' }).createIndex('importId', 'importId');
                if (!has(STORES.files)) d.createObjectStore(STORES.files);
                if (!has(STORES.thumbs)) d.createObjectStore(STORES.thumbs);
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
    } catch {
        return null;
    }
    const done = (tx: IDBTransaction) => new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error ?? new Error('the library could not be written'));
    });
    const read = <T,>(store: string, fn: (s: IDBObjectStore) => IDBRequest) => new Promise<T>((resolve, reject) => {
        const req = fn(db.transaction(store, 'readonly').objectStore(store));
        req.onsuccess = () => resolve(req.result as T);
        req.onerror = () => reject(req.error);
    });
    return {
        lasting: true,
        imports: () => read<LibraryImport[]>(STORES.imports, (s) => s.getAll()),
        assets: () => read<LibraryAsset[]>(STORES.assets, (s) => s.getAll()),
        putImport: async (entry, list, bytes) => {
            // one transaction: all of it is kept, or none
            const tx = db.transaction([STORES.imports, STORES.assets, STORES.files], 'readwrite');
            tx.objectStore(STORES.imports).put(entry);
            for (const a of list) tx.objectStore(STORES.assets).put(a);
            for (const [name, b] of bytes) tx.objectStore(STORES.files).put(b, `${entry.id}/${name}`);
            await done(tx);
        },
        file: (id, name) => read<Uint8Array | undefined>(STORES.files, (s) => s.get(`${id}/${name}`)),
        removeImport: async (id) => {
            const ids = await read<string[]>(STORES.assets, (s) => s.index('importId').getAllKeys(id));
            const tx = db.transaction([STORES.imports, STORES.assets, STORES.files, STORES.thumbs], 'readwrite');
            tx.objectStore(STORES.imports).delete(id);
            for (const a of ids) { tx.objectStore(STORES.assets).delete(a); tx.objectStore(STORES.thumbs).delete(a); }
            // (its files: every key from "<id>/" up to "<id>0", the next character after "/")
            tx.objectStore(STORES.files).delete(IDBKeyRange.bound(`${id}/`, `${id}0`, false, true));
            await done(tx);
        },
        removeAssets: async (ids) => {
            const tx = db.transaction([STORES.assets, STORES.thumbs], 'readwrite');
            for (const id of ids) { tx.objectStore(STORES.assets).delete(id); tx.objectStore(STORES.thumbs).delete(id); }
            await done(tx);
        },
        thumbs: async () => {
            // (keys and values in one transaction, so they line up)
            const tx = db.transaction(STORES.thumbs, 'readonly');
            const keys = tx.objectStore(STORES.thumbs).getAllKeys();
            const values = tx.objectStore(STORES.thumbs).getAll();
            await done(tx);
            return new Map((keys.result as string[]).map((k, i) => [k, (values.result as Blob[])[i]]));
        },
        putThumb: async (id, image) => {
            const tx = db.transaction(STORES.thumbs, 'readwrite');
            tx.objectStore(STORES.thumbs).put(image, id);
            await done(tx);
        },
    };
}

/** Is an import already in the library? The same contents, or another of the same name. @category Modeler */
export type LibraryDuplicate = { kind: 'same' | 'name'; existing: LibraryImport };

const stem = (path: string) => path.replace(/^.*\//, '').replace(/\.[^.]+$/, '');
const newId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

/** The SHA-256 of some bytes, as hex. @category Modeler */
export async function sha256(bytes: Uint8Array): Promise<string> {
    // `crypto.subtle` is only there in secure contexts (https or localhost): a page served over
    // plain http from another machine works it out here instead
    const subtle = globalThis.crypto?.subtle;
    const digest = subtle ? new Uint8Array(await subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)) : sha256Js(bytes);
    return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** SHA-256 in plain JS (FIPS 180-4), for when `crypto.subtle` isn't there */
export function sha256Js(bytes: Uint8Array): Uint8Array {
    const n = bytes.length;
    const total = Math.ceil((n + 9) / 64) * 64;
    const m = new Uint8Array(total);
    m.set(bytes);
    m[n] = 0x80;
    const view = new DataView(m.buffer);
    view.setUint32(total - 8, Math.floor(n / 0x20000000));
    view.setUint32(total - 4, (n * 8) >>> 0);
    const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const w = new Uint32Array(64);
    const rot = (x: number, r: number) => (x >>> r) | (x << (32 - r));
    for (let off = 0; off < total; off += 64) {
        for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
        for (let i = 16; i < 64; i++) {
            const a = w[i - 15], b = w[i - 2];
            w[i] = w[i - 16] + (rot(a, 7) ^ rot(a, 18) ^ (a >>> 3)) + w[i - 7] + (rot(b, 17) ^ rot(b, 19) ^ (b >>> 10));
        }
        let [a, b, c, d, e, f, g, hh] = h;
        for (let i = 0; i < 64; i++) {
            const t1 = (hh + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
            const t2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
            hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
        }
        h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
    }
    const out = new Uint8Array(32);
    const ov = new DataView(out.buffer);
    for (let i = 0; i < 8; i++) ov.setUint32(i * 4, h[i]);
    return out;
}

/**
 * The modeler's Asset Library: Unity packages and model files imported into it (File → Import
 * asset…), kept between visits, and the prefabs and models in them, to add to a model or open.
 * `imports` and `assets` are the lists as they stand, newest first.
 *
 * @category Modeler
 */
export class ModelerAssetLibrary {
    readonly imports = new Signal<LibraryImport[]>([]);
    readonly assets = new Signal<LibraryAsset[]>([]);

    constructor(readonly store: LibraryStore, private readonly now: () => number = Date.now) {}

    /** Reads the lists again from the store. */
    async refresh(): Promise<void> {
        this.imports.set((await this.store.imports()).sort((a, b) => b.added - a.added));
        this.assets.set((await this.store.assets()).sort((a, b) => b.added - a.added || a.path.localeCompare(b.path)));
    }

    /** An import already in the library like this one: the same contents, else the same name. */
    findDuplicate(name: string, hash: string): LibraryDuplicate | null {
        const list = this.imports.get();
        const same = list.find((i) => i.hash === hash);
        if (same) return { kind: 'same', existing: same };
        const named = list.find((i) => i.name.toLowerCase() === name.toLowerCase());
        return named ? { kind: 'name', existing: named } : null;
    }

    /** A name no import has yet: "Pack", then "Pack (2)", as Keep both names a copy. */
    freeName(name: string): string {
        const taken = new Set(this.imports.get().map((i) => i.name.toLowerCase()));
        if (!taken.has(name.toLowerCase())) return name;
        for (let n = 2; ; n++) if (!taken.has(`${name} (${n})`.toLowerCase())) return `${name} (${n})`;
    }

    /**
     * Keeps a Unity package (read already, `contents`) and its prefabs and models. `name` is what
     * it's called in the library (default: the file's name, less `.unitypackage`).
     */
    async addPackage(file: ModelerFile, contents: UnityContents, options: { name?: string; hash?: string } = {}): Promise<LibraryImport> {
        const id = newId();
        const added = this.now();
        const entry: LibraryImport = {
            id, name: options.name ?? stem(file.name), kind: 'package', files: [file.name], added,
            size: file.bytes.length, hash: options.hash ?? (await sha256(file.bytes)),
        };
        const assets: LibraryAsset[] = [
            ...contents.prefabs.map((a) => ({ a, kind: 'prefab' as const })),
            ...contents.models.map((a) => ({ a, kind: 'model' as const })),
        ].map(({ a, kind }) => ({
            id: newId(), importId: id, name: stem(a.path), kind, format: kind === 'prefab' ? 'prefab' : (/\.([^.]+)$/.exec(a.path)?.[1] ?? '').toLowerCase(),
            path: a.path, added, size: a.bytes?.length ?? 0,
        }));
        await this.store.putImport(entry, assets, new Map([[file.name, file.bytes]]));
        await this.refresh();
        return entry;
    }

    /**
     * Keeps files imported together: their models are its assets; the other files (textures,
     * `.bin`, `.mtl`) are kept for them. `name` defaults to the model's, or "N models".
     */
    async addFiles(files: ModelerFile[], options: { name?: string; hash?: string } = {}): Promise<LibraryImport> {
        const models = files.filter((f) => isModelFile(f.name));
        const id = newId();
        const added = this.now();
        const entry: LibraryImport = {
            id, name: options.name ?? ModelerAssetLibrary.filesName(files), kind: 'files', files: files.map((f) => f.name), added,
            size: files.reduce((n, f) => n + f.bytes.length, 0), hash: options.hash ?? (await ModelerAssetLibrary.filesHash(files)),
        };
        const assets: LibraryAsset[] = models.map((f) => ({
            id: newId(), importId: id, name: stem(f.name), kind: 'model', format: (/\.([^.]+)$/.exec(f.name)?.[1] ?? '').toLowerCase(),
            path: f.name, added, size: f.bytes.length,
        }));
        await this.store.putImport(entry, assets, new Map(files.map((f) => [f.name, f.bytes])));
        await this.refresh();
        return entry;
    }

    /** what files imported together are called: their model's name, or "N models" */
    static filesName(files: ModelerFile[]): string {
        const models = files.filter((f) => isModelFile(f.name));
        return models.length === 1 ? stem(models[0].name) : `${models.length} models`;
    }

    /** files imported together, as one hash: of their names and contents */
    static async filesHash(files: ModelerFile[]): Promise<string> {
        const parts = await Promise.all([...files].sort((a, b) => a.name.localeCompare(b.name)).map(async (f) => `${f.name}:${await sha256(f.bytes)}`));
        return sha256(new TextEncoder().encode(parts.join('\n')));
    }

    /** The files of an import, as they came. */
    async filesOf(importId: string): Promise<ModelerFile[]> {
        const entry = this.imports.get().find((i) => i.id === importId);
        if (!entry) throw new Error('That import is no longer in the library');
        return Promise.all(entry.files.map(async (name) => {
            const bytes = await this.store.file(importId, name);
            if (!bytes) throw new Error(`${name} is missing from the library`);
            return { name, bytes };
        }));
    }

    /** Forgets an import: its files, and its assets. */
    async remove(importId: string): Promise<void> {
        await this.store.removeImport(importId);
        await this.refresh();
    }

    /**
     * Forgets some assets. An import left with none goes too, with its files; resolves to the ids
     * of the imports that went.
     */
    async removeAssets(ids: string[]): Promise<string[]> {
        const gone = new Set(ids);
        const left = new Map<string, number>();
        for (const a of this.assets.get()) left.set(a.importId, (left.get(a.importId) ?? 0) + (gone.has(a.id) ? 0 : 1));
        const emptied = [...left].filter(([, n]) => n === 0).map(([id]) => id);
        await this.store.removeAssets(this.assets.get().filter((a) => gone.has(a.id) && !emptied.includes(a.importId)).map((a) => a.id));
        for (const id of emptied) await this.store.removeImport(id);
        await this.refresh();
        return emptied;
    }
}

/**
 * A store that's ready at once and waits, on each call, for the one `made` resolves to (IndexedDB
 * takes a moment to open). It counts as lasting until that says otherwise.
 *
 * @category Modeler
 */
export function deferredLibraryStore(made: Promise<LibraryStore>): LibraryStore {
    let real: LibraryStore | null = null;
    void made.then((s) => { real = s; });
    return {
        get lasting() { return real?.lasting ?? true; },
        imports: async () => (await made).imports(),
        assets: async () => (await made).assets(),
        putImport: async (entry, assets, files) => (await made).putImport(entry, assets, files),
        file: async (id, name) => (await made).file(id, name),
        removeImport: async (id) => (await made).removeImport(id),
        removeAssets: async (ids) => (await made).removeAssets(ids),
        thumbs: async () => (await made).thumbs(),
        putThumb: async (id, image) => (await made).putThumb(id, image),
    };
}
