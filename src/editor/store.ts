import type { ProjectSource } from '../engine/project';

/**
 * Where a project is kept, for reading and writing: a folder on disk, a folder in the browser's
 * own storage, or memory.
 *
 * @category Editor
 */
export interface ProjectStore extends ProjectSource {
    /** what kind of place it is */
    readonly kind: 'folder' | 'browser' | 'memory';
    /** the folder's name, shown in the title and Recent */
    readonly name: string;
    /** writes a file, making folders on the way */
    write(path: string, text: string): Promise<void>;
    /** a file's bytes (an asset); rejects if there is none */
    readBytes(path: string): Promise<Uint8Array>;
    /** writes a file's bytes (an asset), making folders on the way */
    writeBytes(path: string, bytes: Uint8Array): Promise<void>;
    /** whether a file exists */
    exists(path: string): Promise<boolean>;
    /** deletes a file, if it's there (a file renamed or deleted in the project, at Save) */
    remove(path: string): Promise<void>;
    /** the folder handle, for a folder or browser store (kept in Recent) */
    readonly handle?: FileSystemDirectoryHandle;
}

const parts = (path: string) => path.split('/').filter((p) => p && p !== '.');

async function dirOf(root: FileSystemDirectoryHandle, path: string, create: boolean): Promise<[FileSystemDirectoryHandle, string]> {
    const segments = parts(path);
    const file = segments.pop();
    if (!file || segments.includes('..')) throw new Error(`${path}: not a file path in the project`);
    let dir = root;
    for (const s of segments) dir = await dir.getDirectoryHandle(s, { create });
    return [dir, file];
}

/**
 * A project in a folder: one picked with the File System Access API (on disk), or one in the
 * browser's origin-private storage. Both are `FileSystemDirectoryHandle`s.
 *
 * @category Editor
 */
export function directoryStore(handle: FileSystemDirectoryHandle, kind: 'folder' | 'browser' = 'folder'): ProjectStore {
    return {
        kind,
        name: handle.name,
        handle,
        async read(path) {
            const [dir, name] = await dirOf(handle, path, false);
            return (await (await dir.getFileHandle(name)).getFile()).text();
        },
        async write(path, text) {
            const [dir, name] = await dirOf(handle, path, true);
            const writable = await (await dir.getFileHandle(name, { create: true })).createWritable();
            await writable.write(text);
            await writable.close();
        },
        async readBytes(path) {
            const [dir, name] = await dirOf(handle, path, false);
            return new Uint8Array(await (await (await dir.getFileHandle(name)).getFile()).arrayBuffer());
        },
        async writeBytes(path, bytes) {
            const [dir, name] = await dirOf(handle, path, true);
            const writable = await (await dir.getFileHandle(name, { create: true })).createWritable();
            await writable.write(bytes as Uint8Array<ArrayBuffer>);
            await writable.close();
        },
        async exists(path) {
            try {
                const [dir, name] = await dirOf(handle, path, false);
                await dir.getFileHandle(name);
                return true;
            } catch {
                return false;
            }
        },
        async remove(path) {
            let dir: FileSystemDirectoryHandle, name: string;
            try {
                [dir, name] = await dirOf(handle, path, false);
            } catch {
                return; // its folder isn't there either
            }
            try {
                await dir.removeEntry(name);
            } catch (e) {
                if ((e as Error)?.name !== 'NotFoundError') throw e;
            }
        },
    };
}

/**
 * A project in memory: the demo's sample project, or one that hasn't been saved anywhere yet.
 *
 * @category Editor
 */
export function memoryStore(
    files: Record<string, string>,
    name = 'Untitled',
    bytes: Record<string, Uint8Array> = {},
): ProjectStore & { files: Record<string, string>; bytes: Record<string, Uint8Array> } {
    return {
        kind: 'memory',
        name,
        files,
        bytes,
        async read(path) {
            const text = files[path];
            if (text === undefined) throw new Error(`${path}: no such file`);
            return text;
        },
        async write(path, text) {
            files[path] = text;
        },
        async readBytes(path) {
            const data = bytes[path];
            if (data === undefined) throw new Error(`${path}: no such file`);
            return data;
        },
        async writeBytes(path, data) {
            bytes[path] = data;
        },
        async exists(path) {
            return path in files || path in bytes;
        },
        async remove(path) {
            delete files[path];
            delete bytes[path];
        },
    };
}

/* ── folders on disk ───────────────────────────────────────────── */

/** Whether this browser can open folders on disk (Chromium, and the desktop app). @category Editor */
export const canOpenFolders = (): boolean => typeof (globalThis as any).showDirectoryPicker === 'function';

/**
 * Asks for a folder on disk (the system's folder picker). Null if the picker was closed.
 *
 * @category Editor
 */
export async function pickFolder(): Promise<ProjectStore | null> {
    try {
        const handle: FileSystemDirectoryHandle = await (globalThis as any).showDirectoryPicker({ mode: 'readwrite', id: 'n3rdw1z4rd-project' });
        return directoryStore(handle, 'folder');
    } catch (e) {
        if ((e as Error)?.name === 'AbortError') return null;
        throw e;
    }
}

/**
 * Makes sure the page may still read and write a folder it opened before. The desktop app is
 * granted this at once; a browser may ask the user, which needs a click (call this from one).
 *
 * @category Editor
 */
export async function ensureAccess(handle: FileSystemDirectoryHandle): Promise<boolean> {
    const h = handle as any;
    if (typeof h.queryPermission !== 'function') return true; // browser storage: always ours
    if ((await h.queryPermission({ mode: 'readwrite' })) === 'granted') return true;
    try {
        return (await h.requestPermission({ mode: 'readwrite' })) === 'granted';
    } catch {
        return false;
    }
}

/* ── browser storage ───────────────────────────────────────────── */

const BROWSER_ROOT = 'n3rdw1z4rd-projects';

async function browserRoot(): Promise<FileSystemDirectoryHandle> {
    const root = await navigator.storage.getDirectory();
    return root.getDirectoryHandle(BROWSER_ROOT, { create: true });
}

/** Whether this browser has its own project storage (OPFS). @category Editor */
export const hasBrowserStorage = (): boolean => typeof navigator !== 'undefined' && typeof navigator.storage?.getDirectory === 'function';

/**
 * The projects kept in the browser's storage, by name.
 *
 * @category Editor
 */
export async function browserProjects(): Promise<string[]> {
    const names: string[] = [];
    for await (const [name, entry] of (await browserRoot() as any).entries()) {
        if (entry.kind === 'directory') names.push(name);
    }
    return names.sort((a, b) => a.localeCompare(b));
}

/**
 * A project folder in the browser's storage; made if `create` (default false).
 *
 * @category Editor
 */
export async function browserStore(name: string, create = false): Promise<ProjectStore> {
    const clean = name.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'Untitled';
    return directoryStore(await (await browserRoot()).getDirectoryHandle(clean, { create }), 'browser');
}

/* ── recent projects ───────────────────────────────────────────── */

/**
 * A project opened before, kept so it can be opened again from Recent.
 *
 * @category Editor
 */
export interface RecentProject {
    name: string;
    kind: 'folder' | 'browser';
    handle: FileSystemDirectoryHandle;
    openedAt: number;
}

const DB = 'n3rdw1z4rd-editor';
const MAX_RECENT = 10;

function openDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(DB, 1);
        req.onupgradeneeded = () => req.result.createObjectStore('kv');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

async function kv<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction('kv', mode);
        const req = fn(tx.objectStore('kv'));
        tx.oncomplete = () => { db.close(); resolve(req ? req.result : undefined); };
        tx.onerror = () => { db.close(); reject(tx.error); };
    });
}

/** The recent projects, newest first. Empty where IndexedDB isn't available. @category Editor */
export async function recentProjects(): Promise<RecentProject[]> {
    if (typeof indexedDB === 'undefined') return [];
    try {
        return ((await kv<RecentProject[]>('readonly', (s) => s.get('recent'))) ?? []).filter((r) => r?.handle);
    } catch {
        return [];
    }
}

/** Puts a store at the top of Recent (memory stores aren't kept). @category Editor */
export async function rememberProject(store: ProjectStore, name = store.name): Promise<void> {
    if (!store.handle || store.kind === 'memory' || typeof indexedDB === 'undefined') return;
    const list = await recentProjects();
    const others: RecentProject[] = [];
    for (const r of list) if (!(await r.handle.isSameEntry(store.handle))) others.push(r);
    const entry: RecentProject = { name, kind: store.kind, handle: store.handle, openedAt: Date.now() };
    await kv('readwrite', (s) => { s.put([entry, ...others].slice(0, MAX_RECENT), 'recent'); });
}

/** Takes a project off Recent. @category Editor */
export async function forgetProject(handle: FileSystemDirectoryHandle): Promise<void> {
    const list = await recentProjects();
    const kept: RecentProject[] = [];
    for (const r of list) if (!(await r.handle.isSameEntry(handle))) kept.push(r);
    await kv('readwrite', (s) => { s.put(kept, 'recent'); });
}

/** Empties the Recent list. @category Editor */
export async function clearRecentProjects(): Promise<void> {
    if (typeof indexedDB === 'undefined') return;
    await kv('readwrite', (s) => { s.put([], 'recent'); });
}
