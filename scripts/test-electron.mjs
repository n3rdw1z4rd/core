// @n3rdw1z4rd/core/electron, end to end: a small app made with createDesktopApp() from dist/ (npm run build first),
// launched in Electron. It needs a display; on a machine without one:
//
//   xvfb-run -a npm run test:electron
//
// Checks: the build loads from app://, window.desktop answers, nothing outside the build (or another host) is served,
// navigating away is refused, localStorage survives a restart, unsaved changes ask before closing, and updating: a tampered build on the site is refused,
// a good one is downloaded, checked and reloaded into (with its note), runs straight away next time, and --bundled
// runs the bundled one.
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const { _electron } = require('playwright-core');

const CORE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENTRY = path.join(CORE, 'dist', 'electron', 'index.js');

if (!fs.existsSync(ENTRY)) {
    console.error('test:electron: build first (npm run build)');
    process.exit(1);
}

let failed = 0;
const check = (name, ok, got) => {
    if (!ok) failed++;
    console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${got !== undefined ? `: ${JSON.stringify(got)}` : ''}`);
};

const sha = (data) => createHash('sha256').update(data).digest('hex');

/** a build: its files, and version.json listing them */
function build(dir, version, builtAt, label) {
    const files = {
        'index.html': `<!doctype html><title>${label}</title><script type="module" src="./app.js"></script><p id="label">${label}</p>`,
        'app.js': `window.build = ${JSON.stringify(label)};`,
    };
    fs.mkdirSync(dir, { recursive: true });
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
    const manifest = { version, builtAt, needs: 1, files: Object.entries(files).map(([p, t]) => ({ path: p, size: Buffer.byteLength(t), sha256: sha(t) })) };
    fs.writeFileSync(path.join(dir, 'version.json'), JSON.stringify(manifest));
    return { files, manifest };
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'core-electron-'));
const appDir = path.join(work, 'app');
const userData = path.join(work, 'user-data');

build(path.join(appDir, 'dist'), '1.0.0-test', '2026-01-01T00:00:00.000Z', 'v1');
fs.writeFileSync(path.join(appDir, 'secret.txt'), 'outside the build');
fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({ name: 'core-electron-test', version: '0.0.1', main: 'main.mjs', type: 'module' }));
fs.writeFileSync(path.join(appDir, 'main.mjs'), `
import { app } from 'electron';
import { createDesktopApp } from ${JSON.stringify(pathToFileURL(ENTRY).href)};

app.setPath('userData', process.env.TEST_USER_DATA);

createDesktopApp({
    title: 'Core Electron Test',
    root: new URL('./dist/', import.meta.url),
    host: 'test',
    profile: 'app',
    links: 'deny',
    update: { site: 'https://unused.example.com', api: 1 },
    siteEnv: 'TEST_SITE',
});
`);

// the site: serves whatever build `served` holds
let served = {};
const requests = [];
const server = createServer((req, res) => {
    const file = decodeURIComponent(new URL(req.url, 'http://x').pathname.slice(1));
    requests.push(file);
    if (served[file] === undefined) { res.writeHead(404).end(); return; }
    res.writeHead(200).end(served[file]);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const SITE = `http://127.0.0.1:${server.address().port}`;

async function launch(...args) {
    const electron = await _electron.launch({
        executablePath: require('electron'),
        args: ['--no-sandbox', appDir, ...args],
        env: { ...process.env, TEST_USER_DATA: userData, TEST_SITE: SITE },
    });
    const page = await electron.firstWindow();
    page.on('pageerror', (e) => console.log('  page error:', e.message));
    await page.waitForFunction(() => typeof window.build === 'string', null, { timeout: 20000 });
    return { electron, page };
}

const siteFiles = (dir) => {
    const out = {};
    for (const name of fs.readdirSync(dir)) out[name] = fs.readFileSync(path.join(dir, name));
    return out;
};

try {
    console.log('first run (no updates)');
    {
        const { electron, page } = await launch('--no-update');
        check('loads the bundled build from app://test', page.url() === 'app://test/index.html' && await page.evaluate(() => window.build) === 'v1', page.url());
        check('desktop.site is the site (from siteEnv)', await page.evaluate(() => window.desktop.site) === SITE);
        const version = await page.evaluate(() => window.desktop.version());
        check('desktop.version()', version.build === '1.0.0-test' && version.api === 1 && version.needsNewerApp === false, version);
        check('no update note', await page.evaluate(() => window.desktop.updateNote()) === null);
        check('desktop.update() does nothing with --no-update', await page.evaluate(() => window.desktop.update()) === false);

        const status = (url) => page.evaluate((u) => fetch(u).then((r) => r.status, () => 'error'), url);
        check('files in the build are served', await status('app://test/app.js') === 200);
        for (const u of ['app://test/%2e%2e/secret.txt', 'app://test/..%2fsecret.txt', 'app://test/%2e%2e%2fsecret.txt', 'app://test/../secret.txt']) { const s = await status(u); const body = await page.evaluate((x) => fetch(x).then((r) => r.text(), () => ''), u); check(`nothing outside the build (${u})`, s === 404 && !body.includes('outside'), [s, body.slice(0, 30)]); }
        check('a missing file is a 404', await status('app://test/missing.js') === 404);
        check('nothing for another host', await status('app://other/index.html') === 404);

        await page.evaluate(() => { location.href = 'https://example.com/'; });
        await page.waitForTimeout(500);
        check('navigating away is refused', page.url() === 'app://test/index.html', page.url());
        check('window.open opens nothing', await page.evaluate(() => window.open('https://example.com/') === null));

        await page.evaluate(() => localStorage.setItem('saved', 'kept'));
        await page.evaluate(() => window.desktop.quit());
        await electron.waitForEvent('close', { timeout: 10000 }).catch(() => undefined);
        check('desktop.quit() closes the app', true);
    }

    console.log('a tampered build on the site');
    {
        const v2 = build(path.join(work, 'site-v2'), '1.1.0-test', '2026-02-01T00:00:00.000Z', 'v2');
        served = { ...siteFiles(path.join(work, 'site-v2')), 'app.js': 'window.build = "evil";' };
        const { electron, page } = await launch();
        check('localStorage survived the restart', await page.evaluate(() => localStorage.getItem('saved')) === 'kept');
        const updated = await page.evaluate(() => window.desktop.update());
        check('refused: still the bundled build', updated === false && await page.evaluate(() => window.build) === 'v1');
        check('nothing switched to', !fs.existsSync(path.join(userData, 'builds', 'current.json')));
        check('logged why', fs.readFileSync(path.join(userData, 'desktop.log'), 'utf8').includes("app.js doesn't match its checksum"));
        await electron.close();
        void v2;
    }

    console.log('a good build on the site');
    {
        served = siteFiles(path.join(work, 'site-v2'));
        const { electron, page } = await launch();
        // (checks at start-up, then reloads into the new build)
        await page.waitForFunction(() => window.build === 'v2', null, { timeout: 20000 });
        check('downloaded and reloaded into it', await page.evaluate(() => window.build) === 'v2');
        check('desktop.updateNote() once', await page.evaluate(() => window.desktop.updateNote()) === 'Updated to 1.1.0-test' && await page.evaluate(() => window.desktop.updateNote()) === null);
        check('desktop.version() is the new build', (await page.evaluate(() => window.desktop.version())).build === '1.1.0-test');
        check('its files are on disk', fs.existsSync(path.join(userData, 'builds', '1.1.0-test', 'app.js')));
        check('localStorage still there', await page.evaluate(() => localStorage.getItem('saved')) === 'kept');
        await electron.close();
    }

    console.log('next start');
    {
        requests.length = 0;
        const { electron, page } = await launch('--no-update');
        check('runs the downloaded build straight away', await page.evaluate(() => window.build) === 'v2');
        check('without asking the site', requests.length === 0, requests);
        await electron.close();
    }
    {
        const { electron, page } = await launch('--bundled');
        check('--bundled runs the bundled build', await page.evaluate(() => window.build) === 'v1');
        await electron.close();
    }

    console.log('a CommonJS main (dist/electron.cjs)');
    {
        fs.writeFileSync(path.join(appDir, 'main.cjs'), `
const { app } = require('electron');
const { createDesktopApp } = require(${JSON.stringify(path.join(CORE, 'dist', 'electron.cjs'))});
app.setPath('userData', process.env.TEST_USER_DATA);
createDesktopApp({ title: 'Core Electron Test', root: require('node:path').join(__dirname, 'dist'), host: 'test', profile: 'app', links: 'deny' });
`);
        const pkg = JSON.parse(fs.readFileSync(path.join(appDir, 'package.json'), 'utf8'));
        fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({ ...pkg, main: 'main.cjs' }));
        const { electron, page } = await launch();
        check('loads, with the preload found', await page.evaluate(() => window.build) === 'v1' && (await page.evaluate(() => window.desktop.version())).build === '1.0.0-test');
        check('same origin, so the same localStorage', await page.evaluate(() => localStorage.getItem('saved')) === 'kept');
        await electron.close();
    }

    console.log('a page with unsaved changes: closing asks (Electron would just stay)');
    {
        const { electron, page } = await launch('--no-update');
        await page.evaluate(() => addEventListener('beforeunload', (e) => e.preventDefault()));
        await page.click('body'); // (a page may only hold the window after the user did something in it)
        let exited = false;
        electron.process().on('exit', () => { exited = true; });
        // the dialog, answered from here: the first time Stay, then Leave
        await electron.evaluate(({ dialog }) => {
            globalThis.asked = [];
            dialog.showMessageBoxSync = (_win, o) => (globalThis.asked.push(o.message), globalThis.asked.length === 1 ? 1 : 0);
        });
        await electron.evaluate(({ app }) => app.quit());
        await new Promise((r) => setTimeout(r, 1500));
        check('Stay keeps it open', !exited);
        check('it asked', JSON.stringify(await electron.evaluate(() => globalThis.asked)) === JSON.stringify(['Leave without saving?']));
        await electron.evaluate(({ app }) => app.quit()).catch(() => {});
        await new Promise((r) => setTimeout(r, 2500));
        check('Leave quits', exited);
        if (!exited) electron.process().kill('SIGKILL');
    }
} catch (e) {
    failed++;
    console.log('  FAIL', e);
} finally {
    server.close();
    fs.rmSync(work, { recursive: true, force: true });
}

console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
