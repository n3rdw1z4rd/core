/**
 * A project's assets while it runs: models, textures and audio, by their path in the project
 * (`assets/robot.glb`). Each has its bytes and a `blob:` URL, so three's loaders read it like
 * any URL, and nothing is fetched again.
 *
 * @module
 */

/** File types by kind, as extensions. @category Engine */
export const ASSET_TYPES = {
    model: ['.glb', '.gltf', '.fbx'],
    texture: ['.png', '.jpg', '.jpeg', '.webp', '.tga'],
    audio: ['.mp3', '.ogg', '.wav', '.m4a'],
    /** a material for models (see `MaterialDoc`) */
    material: ['.material.json'],
} as const;

/** @category Engine */
export type AssetKind = keyof typeof ASSET_TYPES;

const MIME: Record<string, string> = {
    '.glb': 'model/gltf-binary',
    '.gltf': 'model/gltf+json',
    '.bin': 'application/octet-stream',
    '.fbx': 'application/octet-stream',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.tga': 'image/x-tga',
    '.mp3': 'audio/mpeg',
    '.ogg': 'audio/ogg',
    '.wav': 'audio/wav',
    '.m4a': 'audio/mp4',
    '.json': 'application/json',
};

/** A path's extension, lower case with its dot (`.glb`), or `''`. @category Engine */
export function extensionOf(path: string): string {
    const m = /\.[^./]+$/.exec(path);
    return m ? m[0].toLowerCase() : '';
}

/** The kind of asset a path is, by its extension, or null (a `.bin`, say). @category Engine */
export function assetKind(path: string): AssetKind | null {
    const lower = path.toLowerCase();
    for (const [kind, exts] of Object.entries(ASSET_TYPES)) if ((exts as readonly string[]).some((e) => lower.endsWith(e))) return kind as AssetKind;
    return null;
}

/**
 * A path made plain: `/` between parts, no `.` parts, `..` applied, no leading `/`.
 *
 * @category Engine
 */
export function normalizePath(path: string): string {
    const out: string[] = [];
    for (const part of path.replace(/\\/g, '/').split('/')) {
        if (!part || part === '.') continue;
        if (part === '..') out.pop();
        else out.push(part);
    }
    return out.join('/');
}

/** @category Engine */
export interface Asset {
    readonly path: string;
    readonly bytes: Uint8Array;
    /** a `blob:` URL of the bytes (in environments without `URL.createObjectURL`, a `data:` URL) */
    readonly url: string;
}

const toUrl = (bytes: Uint8Array, path: string): string => {
    const type = MIME[extensionOf(path)] ?? 'application/octet-stream';
    if (typeof URL.createObjectURL === 'function' && typeof Blob === 'function') {
        return URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
    }
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return `data:${type};base64,${btoa(s)}`;
};

/**
 * The assets a runtime has ({@link Runtime.assets}). `loadProject` fills it from the project's
 * asset list; the editor adds, replaces and removes assets as you import them.
 *
 * @category Engine
 */
export class AssetLibrary {
    private readonly items = new Map<string, Asset>();
    private readonly listeners = new Set<(path: string) => void>();

    /** Adds an asset, or replaces the one at that path. */
    set(path: string, bytes: Uint8Array): Asset {
        const key = normalizePath(path);
        this.revoke(key);
        const asset: Asset = { path: key, bytes, url: toUrl(bytes, key) };
        this.items.set(key, asset);
        this.emit(key);
        return asset;
    }

    /** The asset at a path, if there is one. */
    get(path: string): Asset | undefined {
        return this.items.get(normalizePath(path));
    }

    /** The asset's URL, if there is one. */
    url(path: string): string | undefined {
        return this.get(path)?.url;
    }

    has(path: string): boolean {
        return this.items.has(normalizePath(path));
    }

    /** Every asset's path, sorted; only those of one kind if `kind` is given. */
    paths(kind?: AssetKind): string[] {
        const all = [...this.items.keys()].sort((a, b) => a.localeCompare(b));
        return kind ? all.filter((p) => assetKind(p) === kind) : all;
    }

    delete(path: string): void {
        const key = normalizePath(path);
        if (!this.items.has(key)) return;
        this.revoke(key);
        this.items.delete(key);
        this.emit(key);
    }

    /** Removes every asset. */
    clear(): void {
        for (const key of [...this.items.keys()]) this.delete(key);
    }

    /** Calls `listener` with an asset's path when it's added, replaced or removed; returns an unsubscribe. */
    onChange(listener: (path: string) => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    private revoke(key: string): void {
        const old = this.items.get(key);
        if (old?.url.startsWith('blob:')) URL.revokeObjectURL(old.url);
    }

    private emit(key: string): void {
        for (const l of [...this.listeners]) l(key);
    }
}
