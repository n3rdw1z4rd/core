/// <reference types="node" />
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * A build's `version.json`, as `buildManifest()` (in `@n3rdw1z4rd/core/vite`) writes it: which
 * build it is, when it was built, the desktop API level it needs, and every file in it.
 *
 * @category Desktop
 */
export interface BuildManifest {
    /** the build's id, e.g. "0.7.0-6ae4707": letters, digits, dots and dashes (it names a folder) */
    version: string,
    /** ISO time it was built: a build is newer if it was built later */
    builtAt: string,
    /** the desktop API level it needs (the app's `api` must be at least this); default 1 */
    needs?: number,
    /** every file but version.json itself, paths relative to the build, with `/` */
    files: { path: string, size: number, sha256: string }[],
}

/** A build to run: its folder and its manifest (without `files` if it has no version.json: a dev build). */
export interface PickedBuild {
    dir: string,
    info: Pick<BuildManifest, 'version' | 'builtAt'> & Partial<BuildManifest>,
}

/** The part of `fetch`'s response the updater uses. */
export interface FetchLike {
    (url: string, init: { signal: AbortSignal, cache?: 'no-store' }): Promise<{ ok: boolean, status: number, arrayBuffer(): Promise<ArrayBuffer> }>;
}

export interface UpdateOptions {
    /** where builds come from: https://host[:port][/path] (http only for localhost) */
    site: string,
    /** where downloaded builds are kept: one folder each, and current.json naming the one to run */
    store: string,
    /** the build running now */
    current: PickedBuild,
    /** the folder of the build that came with the app (never deleted) */
    bundledDir: string,
    /** this app's desktop API level */
    api: number,
    fetch: FetchLike,
    /** ms to wait for version.json; default 15000 (each file gets 60000) */
    timeout?: number,
    log?: (message: string) => void,
}

export type UpdateResult =
    | { status: 'updated', version: string }
    | { status: 'up-to-date' | 'not-newer' | 'needs-newer-app' | 'unavailable' | 'failed', reason: string };

const VERSION_ID = /^[\w.-]+$/;

// a host and port, then an optional path of plain segments: no query, fragment, empty segment
// or trailing slash (builds are fetched as `${site}/${file}`)
const SITE_PATH = String.raw`(:\d+)?(\/[\w.~%-]+)*`;
const HTTPS_SITE = new RegExp(String.raw`^https:\/\/[\w.-]+${SITE_PATH}$`);
const LOCAL_SITE = new RegExp(String.raw`^http:\/\/(localhost|127\.0\.0\.1)${SITE_PATH}$`);

/**
 * Whether `site` is one builds may come from: https, or http on localhost (for tests), with an
 * optional path, e.g. `https://example.github.io/my-app` for a build published to GitHub Pages.
 * No trailing slash: `createDesktopApp` strips it.
 */
export function isUpdateSite(site: string): boolean {
    return HTTPS_SITE.test(site) || LOCAL_SITE.test(site);
}

function readJson<T>(file: string): T | undefined {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')) as T; } catch { return undefined; }
}

/** A build folder's manifest, if the build is complete (version.json is written last). */
export function readBuild(dir: string): BuildManifest | undefined {
    const info = readJson<BuildManifest>(path.join(dir, 'version.json'));
    return info && typeof info.version === 'string' && info.version ? info : undefined;
}

/**
 * The build to run: the downloaded one `store/current.json` names, if it's complete, works with
 * this app's `api` and is no older than the bundled one (a rebuilt app brings a newer build);
 * otherwise the bundled one.
 */
export function pickBuild(options: { bundledDir: string, store: string, api: number, bundledOnly?: boolean }): PickedBuild {
    const bundled: PickedBuild = { dir: options.bundledDir, info: readBuild(options.bundledDir) ?? { version: 'dev', builtAt: '' } };

    if (options.bundledOnly) return bundled;

    const current = readJson<{ version?: string }>(path.join(options.store, 'current.json'));

    if (current && typeof current.version === 'string' && VERSION_ID.test(current.version)) {
        const dir = path.join(options.store, current.version);
        const info = readBuild(dir);

        if (info && (info.needs ?? 1) <= options.api && !(new Date(bundled.info.builtAt) > new Date(info.builtAt))) {
            return { dir, info };
        }
    }

    return bundled;
}

/**
 * Looks for a newer build on `site`. If there is one (built later than the one running, and not
 * needing a newer app), downloads all of it into a folder of its own, checks every file's size
 * and SHA-256, and only then makes it current (current.json), keeping the build that was running
 * and removing older ones. Anything wrong (offline, a bad file) and nothing changes.
 */
export async function downloadUpdate(options: UpdateOptions): Promise<UpdateResult> {
    const { site, store, current, api } = options;
    const log = options.log ?? (() => undefined);
    const fail = (status: Exclude<UpdateResult['status'], 'updated'>, reason: string): UpdateResult => {
        log(reason);
        return { status, reason };
    };

    if (!isUpdateSite(site)) return fail('unavailable', `not updating from "${site}": https only`);

    const get = async (file: string, ms: number): Promise<Buffer> => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), ms);

        try {
            // (version.json fresh, past any cache between here and the site)
            const url = `${site}/${file}${file === 'version.json' ? `?t=${Date.now()}` : ''}`;
            const response = await options.fetch(url, { signal: controller.signal, cache: 'no-store' });

            if (!response.ok) throw new Error(`${file}: ${response.status}`);

            return Buffer.from(await response.arrayBuffer());
        } finally {
            clearTimeout(timer);
        }
    };

    let remote: BuildManifest;

    try {
        remote = JSON.parse((await get('version.json', options.timeout ?? 15000)).toString('utf8'));
    } catch (e) {
        return fail('unavailable', `no update check: ${(e as Error).message}`);
    }

    if (!remote || typeof remote.version !== 'string' || !VERSION_ID.test(remote.version) || !Array.isArray(remote.files)) {
        return fail('failed', 'no update: the site\'s version.json is not a build manifest');
    }

    // (the same build only if its version and build time both match: two builds of one commit are two builds)
    if (remote.version === current.info.version && remote.builtAt === current.info.builtAt) {
        return fail('up-to-date', `up to date: ${remote.version}`);
    }
    if (current.info.builtAt && !(new Date(remote.builtAt) > new Date(current.info.builtAt))) {
        return fail('not-newer', `not updating: ${remote.version} is no newer than ${current.info.version}`);
    }
    if ((remote.needs ?? 1) > api) {
        return fail('needs-newer-app', `not updating to ${remote.version}: it needs a newer desktop app (${remote.needs}, this is ${api})`);
    }

    const dir = path.join(store, remote.version);
    const partial = `${dir}.partial`;

    try {
        fs.rmSync(partial, { recursive: true, force: true });

        for (const file of remote.files) {
            // (only files inside the build's own folder)
            const out = path.normalize(path.join(partial, String(file.path)));

            if (!out.startsWith(partial + path.sep) || typeof file.sha256 !== 'string' || path.basename(out) === 'version.json') {
                throw new Error(`bad file ${file.path}`);
            }

            const data = await get(file.path, 60000);

            if (data.length !== file.size || createHash('sha256').update(data).digest('hex') !== file.sha256) {
                throw new Error(`${file.path} doesn't match its checksum`);
            }

            fs.mkdirSync(path.dirname(out), { recursive: true });
            fs.writeFileSync(out, data);
        }

        // version.json last: a folder without it isn't a build
        fs.writeFileSync(path.join(partial, 'version.json'), JSON.stringify(remote));
        fs.rmSync(dir, { recursive: true, force: true });
        fs.renameSync(partial, dir);
        fs.writeFileSync(path.join(store, 'current.json'), JSON.stringify({ version: remote.version }));
    } catch (e) {
        fs.rmSync(partial, { recursive: true, force: true });
        return fail('failed', `update to ${remote.version} failed: ${(e as Error).message}`);
    }

    // keep this one and the one running
    const keep = new Set([remote.version, current.dir === options.bundledDir ? '' : path.basename(current.dir), 'current.json']);

    for (const name of fs.readdirSync(store)) {
        if (!keep.has(name)) fs.rmSync(path.join(store, name), { recursive: true, force: true });
    }

    log(`updated to ${remote.version}`);

    return { status: 'updated', version: remote.version };
}
