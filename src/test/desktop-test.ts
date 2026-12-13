/// <reference types="node" />
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { assert, type TestSuite } from './assert';
import { downloadUpdate, isUpdateSite, pickBuild, readBuild, type BuildManifest, type FetchLike, type PickedBuild } from '../electron/updater';
import { buildId, buildManifest } from '../vite';
import { desktop } from '../desktop';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'core-desktop-'));
const sha = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');

/** a build folder (with version.json unless `complete` is false) */
function writeBuild(dir: string, version: string, builtAt: string, files: Record<string, string>, extra: Partial<BuildManifest> = {}, complete = true): BuildManifest {
    fs.mkdirSync(dir, { recursive: true });
    for (const [name, text] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
        fs.writeFileSync(path.join(dir, name), text);
    }
    const manifest: BuildManifest = { version, builtAt, files: Object.entries(files).map(([p, t]) => ({ path: p, size: Buffer.byteLength(t), sha256: sha(t) })), ...extra };
    if (complete) fs.writeFileSync(path.join(dir, 'version.json'), JSON.stringify(manifest));
    return manifest;
}

/** a site serving `files` (path -> body); every request is recorded */
function site(files: Record<string, string>): { fetch: FetchLike, requests: string[] } {
    const requests: string[] = [];
    const fetch: FetchLike = async (url) => {
        const file = new URL(url).pathname.slice(1);
        requests.push(file);
        const body = files[file];
        return { ok: body !== undefined, status: body === undefined ? 404 : 200, arrayBuffer: async () => { const b = Buffer.from(body ?? ''); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer; } };
    };
    return { fetch, requests };
}

const SITE = 'https://example.com';

function fixture() {
    const root = tmp();
    const bundledDir = path.join(root, 'dist');
    const store = path.join(root, 'builds');
    fs.mkdirSync(store);
    writeBuild(bundledDir, '1.0.0-aaaaaaa', '2026-01-01T00:00:00.000Z', { 'index.html': 'v1' });
    const current: PickedBuild = pickBuild({ bundledDir, store, api: 1 });
    return { root, bundledDir, store, current };
}

/** what a site holds for a build: its files and version.json */
function remoteBuild(version: string, builtAt: string, files: Record<string, string>, extra: Partial<BuildManifest> = {}): Record<string, string> {
    const manifest: BuildManifest = { version, builtAt, files: Object.entries(files).map(([p, t]) => ({ path: p, size: Buffer.byteLength(t), sha256: sha(t) })), ...extra };
    return { ...files, 'version.json': JSON.stringify(manifest) };
}

export const desktopTests: TestSuite = {
    'desktop updater: which sites builds may come from'() {
        assert.ok(isUpdateSite('https://example.com'));
        assert.ok(isUpdateSite('https://example.com:8443'));
        assert.ok(isUpdateSite('http://localhost:3000'));
        assert.ok(isUpdateSite('http://127.0.0.1'));
        assert.ok(!isUpdateSite('http://example.com'));
        assert.ok(isUpdateSite('https://example.github.io/core/editor'));
        assert.ok(isUpdateSite('https://example.com:8443/a/b-c_d.e'));
        assert.ok(isUpdateSite('http://localhost:3000/builds'));
        assert.ok(!isUpdateSite('https://example.com/path/'));
        assert.ok(!isUpdateSite('https://example.com//path'));
        assert.ok(!isUpdateSite('https://example.com/path?x=1'));
        assert.ok(!isUpdateSite('https://example.com/path#x'));
        assert.ok(!isUpdateSite('http://example.com/path'));
        assert.ok(!isUpdateSite('http://localhost.example.com'));
        assert.ok(!isUpdateSite(''));
    },

    async 'desktop updater: a site with a path (a GitHub Pages project site)'() {
        const { bundledDir, store, current } = fixture();
        const files = remoteBuild('1.1.0-bbbbbbb', '2026-02-01T00:00:00.000Z', { 'index.html': 'v2', 'assets/app.js': 'x' });
        const s = site(Object.fromEntries(Object.entries(files).map(([k, v]) => [`core/editor/${k}`, v])));
        const result = await downloadUpdate({ site: 'https://example.github.io/core/editor', store, current, bundledDir, api: 1, fetch: s.fetch });
        assert.deepEqual(result, { status: 'updated', version: '1.1.0-bbbbbbb' });
        assert.deepEqual(s.requests, ['core/editor/version.json', 'core/editor/index.html', 'core/editor/assets/app.js']);
    },

    'desktop updater: pickBuild runs the newest complete, compatible build'() {
        const { bundledDir, store } = fixture();
        assert.equal(pickBuild({ bundledDir, store, api: 1 }).dir, bundledDir);

        // a downloaded build, newer: run it
        const v2 = path.join(store, '1.1.0-bbbbbbb');
        writeBuild(v2, '1.1.0-bbbbbbb', '2026-02-01T00:00:00.000Z', { 'index.html': 'v2' });
        fs.writeFileSync(path.join(store, 'current.json'), JSON.stringify({ version: '1.1.0-bbbbbbb' }));
        assert.equal(pickBuild({ bundledDir, store, api: 1 }).dir, v2);
        assert.equal(pickBuild({ bundledDir, store, api: 1, bundledOnly: true }).dir, bundledDir);

        // needing a newer app: not run
        writeBuild(v2, '1.1.0-bbbbbbb', '2026-02-01T00:00:00.000Z', { 'index.html': 'v2' }, { needs: 2 });
        assert.equal(pickBuild({ bundledDir, store, api: 1 }).dir, bundledDir);
        assert.equal(pickBuild({ bundledDir, store, api: 2 }).dir, v2);

        // incomplete (no version.json), or older than a rebuilt app's own: not run
        fs.rmSync(path.join(v2, 'version.json'));
        assert.equal(pickBuild({ bundledDir, store, api: 2 }).dir, bundledDir);
        writeBuild(v2, '1.1.0-bbbbbbb', '2025-12-01T00:00:00.000Z', { 'index.html': 'v2' });
        assert.equal(pickBuild({ bundledDir, store, api: 1 }).dir, bundledDir);

        // current.json naming a path, not a version: ignored
        fs.writeFileSync(path.join(store, 'current.json'), JSON.stringify({ version: '../../etc' }));
        assert.equal(pickBuild({ bundledDir, store, api: 1 }).dir, bundledDir);

        // a dev build (no version.json at all)
        const dev = path.join(tmp(), 'dist');
        fs.mkdirSync(dev);
        assert.deepEqual(pickBuild({ bundledDir: dev, store, api: 1 }).info, { version: 'dev', builtAt: '' });
    },

    async 'desktop updater: downloads, checks and switches to a newer build, keeping the one running'() {
        const { bundledDir, store, current } = fixture();
        const s = site(remoteBuild('1.1.0-bbbbbbb', '2026-02-01T00:00:00.000Z', { 'index.html': 'v2', 'assets/app.js': 'console.log(2)' }));
        const result = await downloadUpdate({ site: SITE, store, current, bundledDir, api: 1, fetch: s.fetch });

        assert.deepEqual(result, { status: 'updated', version: '1.1.0-bbbbbbb' });
        assert.deepEqual(s.requests, ['version.json', 'index.html', 'assets/app.js']);
        assert.equal(fs.readFileSync(path.join(store, '1.1.0-bbbbbbb', 'assets', 'app.js'), 'utf8'), 'console.log(2)');
        assert.equal(readBuild(path.join(store, '1.1.0-bbbbbbb'))!.version, '1.1.0-bbbbbbb');
        const picked = pickBuild({ bundledDir, store, api: 1 });
        assert.equal(picked.dir, path.join(store, '1.1.0-bbbbbbb'));

        // the same build again: up to date, nothing fetched but version.json
        const again = site(remoteBuild('1.1.0-bbbbbbb', '2026-02-01T00:00:00.000Z', { 'index.html': 'v2', 'assets/app.js': 'console.log(2)' }));
        assert.equal((await downloadUpdate({ site: SITE, store, current: picked, bundledDir, api: 1, fetch: again.fetch })).status, 'up-to-date');
        assert.deepEqual(again.requests, ['version.json']);

        // a third: the running one (v2) is kept, anything older goes
        writeBuild(path.join(store, '0.9.0-old'), '0.9.0-old', '2025-01-01T00:00:00.000Z', { 'index.html': 'old' });
        const v3 = site(remoteBuild('1.2.0-ccccccc', '2026-03-01T00:00:00.000Z', { 'index.html': 'v3' }));
        assert.equal((await downloadUpdate({ site: SITE, store, current: picked, bundledDir, api: 1, fetch: v3.fetch })).status, 'updated');
        assert.deepEqual(fs.readdirSync(store).sort(), ['1.1.0-bbbbbbb', '1.2.0-ccccccc', 'current.json']);
    },

    async 'desktop updater: older builds, newer-app builds and bad sites change nothing'() {
        const { bundledDir, store, current } = fixture();
        const run = (files: Record<string, string>, api = 1, at = SITE) => downloadUpdate({ site: at, store, current, bundledDir, api, fetch: site(files).fetch });

        assert.equal((await run(remoteBuild('0.9.0-zzzzzzz', '2025-06-01T00:00:00.000Z', { 'index.html': 'old' }))).status, 'not-newer');
        assert.equal((await run(remoteBuild('1.1.0-bbbbbbb', '2026-02-01T00:00:00.000Z', { 'index.html': 'v2' }, { needs: 2 }))).status, 'needs-newer-app');
        assert.equal((await run({})).status, 'unavailable');
        assert.equal((await run({ 'version.json': '{"nope": true}' })).status, 'failed');
        assert.equal((await run(remoteBuild('1.1.0-bbbbbbb', '2026-02-01T00:00:00.000Z', { 'index.html': 'v2' }), 1, 'http://example.com')).status, 'unavailable');
        assert.deepEqual(fs.readdirSync(store), []);
    },

    async 'desktop updater: a bad file, a missing file or a path out of the build aborts it whole'() {
        const { bundledDir, store, current } = fixture();
        const run = (files: Record<string, string>) => downloadUpdate({ site: SITE, store, current, bundledDir, api: 1, fetch: site(files).fetch });

        // a file that doesn't match its checksum
        const tampered = remoteBuild('1.1.0-bbbbbbb', '2026-02-01T00:00:00.000Z', { 'index.html': 'v2', 'app.js': 'good' });
        tampered['app.js'] = 'evil';
        assert.equal((await run(tampered)).status, 'failed');

        // a file the site doesn't have
        const missing = remoteBuild('1.1.0-bbbbbbb', '2026-02-01T00:00:00.000Z', { 'index.html': 'v2', 'app.js': 'x' });
        delete missing['app.js'];
        assert.equal((await run(missing)).status, 'failed');

        // a path outside the build's folder
        const escape = remoteBuild('1.1.0-bbbbbbb', '2026-02-01T00:00:00.000Z', { 'index.html': 'v2' });
        const m = JSON.parse(escape['version.json']) as BuildManifest;
        m.files.push({ path: '../../evil.txt', size: 4, sha256: sha('evil') });
        escape['version.json'] = JSON.stringify(m);
        escape['../../evil.txt'] = 'evil';
        assert.equal((await run(escape)).status, 'failed');

        // a version that isn't a folder name
        assert.equal((await run(remoteBuild('../1.1', '2026-02-01T00:00:00.000Z', { 'index.html': 'v2' }))).status, 'failed');

        // nothing left behind, nothing switched to
        assert.deepEqual(fs.readdirSync(store), []);
        assert.equal(pickBuild({ bundledDir, store, api: 1 }).dir, bundledDir);
        assert.ok(!fs.existsSync(path.join(path.dirname(store), 'evil.txt')));
    },

    'buildManifest: lists every file with its size and hash; buildId'() {
        const root = tmp();
        fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ version: '2.3.4' }));
        const out = path.join(root, 'dist');
        fs.mkdirSync(path.join(out, 'assets'), { recursive: true });
        fs.writeFileSync(path.join(out, 'index.html'), '<html>');
        fs.writeFileSync(path.join(out, 'assets', 'a.js'), 'a');

        const id = buildId(root);
        assert.ok(/^2\.3\.4-[\w.-]+$/.test(id));

        const plugin = buildManifest({ needs: 3 });
        plugin.configResolved({ root, build: { outDir: 'dist' } });
        plugin.closeBundle();

        const manifest = readBuild(out)!;
        assert.equal(manifest.version, id);
        assert.equal(manifest.needs, 3);
        assert.ok(!Number.isNaN(new Date(manifest.builtAt).getTime()));
        assert.deepEqual(manifest.files, [
            { path: 'assets/a.js', size: 1, sha256: sha('a') },
            { path: 'index.html', size: 6, sha256: sha('<html>') },
        ]);

        // a second run doesn't list the manifest itself; a failed build is left alone
        plugin.closeBundle();
        assert.equal(readBuild(out)!.files.length, 2);
        fs.rmSync(path.join(out, 'version.json'));
        plugin.closeBundle(new Error('build failed'));
        assert.ok(!fs.existsSync(path.join(out, 'version.json')));

        assert.equal(buildManifest({ version: 'fixed-1' }).name, 'n3rdw1z4rd:build-manifest');
    },

    'desktop: undefined outside the desktop app'() {
        assert.equal(desktop, undefined);
    },
};
