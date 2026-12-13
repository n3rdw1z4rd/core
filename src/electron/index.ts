/// <reference types="node" />
/**
 * The Electron main process for a web build as a desktop app: the build served over its own
 * `app://` origin (so workers, fetch and localStorage behave as on the web), one window, one copy
 * of the app at a time, links kept out of it, localStorage written to disk before quitting, and
 * optionally updating itself from the site the web build is on.
 *
 * ```js
 * // electron/main.mjs (package.json: "main": "electron/main.mjs")
 * import { createDesktopApp } from '@n3rdw1z4rd/core/electron';
 *
 * createDesktopApp({
 *     title: 'My Game',
 *     root: new URL('../dist/', import.meta.url),
 *     update: { site: 'https://my-game.example.com' },
 * });
 * ```
 *
 * The page gets `Desktop` as `window.desktop` (see `desktop` in the main entry point). The
 * packaged app needs `@n3rdw1z4rd/core` at run time: list it in `dependencies`. Node-only: not
 * exported from the package root.
 *
 * @packageDocumentation
 * @module @n3rdw1z4rd/core/electron
 */
import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, session, shell, type MenuItemConstructorOptions } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { downloadUpdate, isUpdateSite, pickBuild, type PickedBuild } from './updater';

export * from './updater';

/** @category Desktop */
export interface DesktopAppOptions {
    /** the window's title, and the name on log lines */
    title: string,
    /** the bundled web build: a folder with index.html (a path, or a file: URL) */
    root: string | URL,
    /**
     * the host of the page's origin, `app://<host>`. The page's localStorage belongs to its
     * origin: changing this later loses what's saved. Default `'app'`.
     */
    host?: string,
    /**
     * `'game'` (default): full-screen the first time, then as it was left; sound without a click
     * first; full speed when the window is behind another one. `'app'`: windowed, and Chromium's
     * usual throttling in the background.
     */
    profile?: 'game' | 'app',
    window?: {
        width?: number,
        height?: number,
        minWidth?: number,
        minHeight?: number,
        /** shown before the page draws; default '#000000' */
        backgroundColor?: string,
        /** relative to `root`; default 'icon-512.png' (if it's there) */
        icon?: string,
        /** `'remember'`: as it was left (F11, or `desktop.toggleFullscreen()`), `first` the first time. Default: `'game'` remembers (full-screen first), `'app'` doesn't */
        fullscreen?: boolean | { remember: true, first: boolean },
    },
    /** the window's menu; default none */
    menu?: MenuItemConstructorOptions[] | null,
    /** links out of the app: `'browser'` (default) opens https links in the user's browser, `'deny'` opens nothing */
    links?: 'browser' | 'deny',
    /**
     * What's asked when the page wants to stay (its `beforeunload` handler calls
     * `preventDefault()`, e.g. for unsaved changes) and the window is closed or the app quit.
     * Electron shows no dialog of its own, it just stays, so the app can't be closed; this asks,
     * with Leave and Stay buttons. `false` keeps Electron's way. Default: "Leave without saving?"
     */
    confirmLeave?: false | { title?: string, message?: string, detail?: string, leave?: string, stay?: string },
    /** draw WebGL in software (SwiftShader) where Chromium finds no usable graphics card, rather than not at all. Default true */
    softwareWebGL?: boolean,
    /** the site the page is told about (`desktop.site`); default `update.site` */
    site?: string,
    /**
     * Updating itself from `site`: at start-up it runs the newest complete build it has (one it
     * downloaded, or the bundled one), then looks for a newer one, downloads and checks it, and
     * reloads into it. `--no-update` turns that off for one run, `--bundled` runs the bundled build.
     * Needs `version.json` in each build: see `buildManifest()` in `@n3rdw1z4rd/core/vite`.
     */
    update?: false | {
        /** https://host[:port][/path] the builds come from, e.g. a GitHub Pages project site */
        site: string,
        /** this app's desktop API level: a build that needs more waits for a rebuilt app. Default 1 */
        api?: number,
        /** folder in the app's user data for downloaded builds; default 'builds' */
        folder?: string,
        /** check as soon as the window opens; default true (`desktop.update()` checks any time) */
        onStart?: boolean,
    },
    /** environment variable that overrides the site (update and `desktop.site`) for testing, e.g. 'MY_GAME_SITE' */
    siteEnv?: string,
    /** environment variable that, set to 1, starts windowed (as `--windowed` does) */
    windowedEnv?: string,
    /** the preload script; default core's (which gives the page `Desktop`) */
    preload?: string,
}

/** What {@link createDesktopApp} returns. */
export interface DesktopApp {
    /** resolves with the window once it's open */
    readonly ready: Promise<BrowserWindow>,
    /** the window, once it's open */
    readonly window: BrowserWindow | undefined,
    /** the build running now */
    readonly build: PickedBuild,
    /** look for a newer build now; got one: switch to it and reload. Resolves true if it did */
    checkForUpdate(): Promise<boolean>,
    /** to the console and to desktop.log in the app's user data folder */
    log(message: string): void,
}

const isFile = (file: string): boolean => { try { return fs.statSync(file).isFile(); } catch { return false; } };

const toPath = (p: string | URL): string => p instanceof URL ? fileURLToPath(p) : path.resolve(p);

/** this module's own folder, in the ESM build (dist/electron/) and the CJS one (dist/) alike */
function defaultPreload(): string {
    const here = typeof __dirname === 'string' ? __dirname : path.dirname(fileURLToPath(import.meta.url));
    const beside = path.join(here, 'preload.cjs');

    return fs.existsSync(beside) ? beside : path.join(here, 'electron', 'preload.cjs');
}

/**
 * Starts the desktop app. Call it once, straight away at start-up (it registers the `app://`
 * scheme, which Electron only allows before the app is ready).
 *
 * @category Desktop
 */
export function createDesktopApp(options: DesktopAppOptions): DesktopApp {
    const title = options.title;
    const bundledDir = toPath(options.root).replace(/[\\/]+$/, '');
    const host = options.host ?? 'app';
    const origin = `app://${host}`;
    const game = (options.profile ?? 'game') === 'game';
    const argv = process.argv;

    const siteOverride = options.siteEnv ? (process.env[options.siteEnv] ?? '') : '';
    const update = options.update || undefined;
    const site = (siteOverride || update?.site || options.site || '').replace(/\/+$/, '');
    const api = update?.api ?? 1;
    const noUpdate = !update || argv.includes('--no-update');
    // (with updating off altogether, only the bundled build: any downloaded ones are from when it was on)
    const bundledOnly = !update || argv.includes('--bundled');
    const forceWindowed = argv.includes('--windowed') || (!!options.windowedEnv && process.env[options.windowedEnv] === '1');

    const store = () => path.join(app.getPath('userData'), update?.folder ?? 'builds');
    const windowFile = () => path.join(app.getPath('userData'), 'window.json');

    const log = (message: string) => {
        console.log(`[${title}] ${message}`);
        try {
            fs.mkdirSync(app.getPath('userData'), { recursive: true });
            fs.appendFileSync(path.join(app.getPath('userData'), 'desktop.log'), `${new Date().toISOString()} ${message}\n`);
        } catch { /* not kept */ }
    };

    protocol.registerSchemesAsPrivileged([
        { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
    ]);

    // sound from the start (no click first)
    if (game) app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
    // no graphics card Chromium will use (old drivers, some Linux setups, virtual machines): draw in software, slowly,
    // rather than not at all. Chromium doesn't by itself any more, because software WebGL is risky on untrusted sites;
    // this window only ever loads the app's own pages (app://), and links out never open in it
    if (options.softwareWebGL ?? true) app.commandLine.appendSwitch('enable-unsafe-swiftshader');

    // one copy at a time: launching it again brings the open one forward
    if (!app.requestSingleInstanceLock()) app.quit();

    let build = pickBuild({ bundledDir, store: store(), api, bundledOnly });
    let win: BrowserWindow | undefined;
    /** what to tell the page after an update's reloaded it (once) */
    let note: string | null = null;
    let needsNewerApp = false;

    // -------------------------------------------------------------------------------------------- full screen

    const fullscreen = options.window?.fullscreen ?? (game ? { remember: true as const, first: true } : false);
    const remembering = typeof fullscreen === 'object' && !forceWindowed;
    const startFullscreen = (): boolean => {
        if (forceWindowed) return false;
        if (typeof fullscreen === 'boolean') return fullscreen;
        try { return JSON.parse(fs.readFileSync(windowFile(), 'utf8')).fullscreen ?? fullscreen.first; } catch { return fullscreen.first; }
    };
    const rememberFullscreen = (on: boolean) => {
        if (!remembering) return;
        try { fs.writeFileSync(windowFile(), JSON.stringify({ fullscreen: on })); } catch { /* not kept */ }
    };

    // -------------------------------------------------------------------------------------------- updating

    let checking: Promise<boolean> | undefined;

    const checkForUpdate = (): Promise<boolean> => {
        if (noUpdate || bundledOnly) return Promise.resolve(false);
        if (!site) { log('not updating: no site'); return Promise.resolve(false); }

        checking ??= (async () => {
            try {
                fs.mkdirSync(store(), { recursive: true });
                const result = await downloadUpdate({
                    site, store: store(), current: build, bundledDir, api, log,
                    fetch: (url, init) => net.fetch(url, init),
                });

                if (result.status === 'needs-newer-app') needsNewerApp = true;
                if (result.status !== 'updated') return false;

                build = pickBuild({ bundledDir, store: store(), api });
                note = `Updated to ${result.version}`;
                win?.webContents.reloadIgnoringCache();

                return true;
            } finally {
                checking = undefined;
            }
        })();

        return checking;
    };

    // -------------------------------------------------------------------------------------------- the window

    let resolveReady!: (w: BrowserWindow) => void;
    const ready = new Promise<BrowserWindow>((resolve) => { resolveReady = resolve; });

    function createWindow(): BrowserWindow {
        const iconFile = path.join(bundledDir, options.window?.icon ?? 'icon-512.png');

        const w = new BrowserWindow({
            width: options.window?.width ?? 1280,
            height: options.window?.height ?? 800,
            minWidth: options.window?.minWidth,
            minHeight: options.window?.minHeight,
            fullscreen: startFullscreen(),
            backgroundColor: options.window?.backgroundColor ?? '#000000',
            title,
            icon: fs.existsSync(iconFile) ? iconFile : undefined,
            autoHideMenuBar: !options.menu,
            webPreferences: {
                preload: options.preload ?? defaultPreload(),
                backgroundThrottling: !game,
                contextIsolation: true,
                sandbox: true,
            },
        });

        w.setMenu(options.menu ? Menu.buildFromTemplate(options.menu) : null);

        // (however it's changed: F11, the page, or the window manager)
        w.on('enter-full-screen', () => rememberFullscreen(true));
        w.on('leave-full-screen', () => rememberFullscreen(false));

        w.webContents.on('before-input-event', (e, input) => {
            if (input.type === 'keyDown' && input.key === 'F11') {
                w.setFullScreen(!w.isFullScreen());
                e.preventDefault();
            }
        });

        // links out open in the user's browser (or nowhere), never in here
        w.webContents.setWindowOpenHandler(({ url }) => {
            if ((options.links ?? 'browser') === 'browser' && /^https:\/\//.test(url)) void shell.openExternal(url);
            return { action: 'deny' };
        });
        w.webContents.on('will-navigate', (e, url) => {
            if (!url.startsWith(`${origin}/`)) e.preventDefault();
        });

        // the page wants to stay (unsaved changes): ask, as a browser would, instead of quietly
        // refusing to close or quit. preventDefault() here means "leave anyway"
        if (options.confirmLeave !== false) {
            const ask = options.confirmLeave ?? {};
            w.webContents.on('will-prevent-unload', (e) => {
                const choice = dialog.showMessageBoxSync(w, {
                    type: 'question',
                    title: ask.title ?? title,
                    message: ask.message ?? 'Leave without saving?',
                    detail: ask.detail ?? 'Changes you made may not be saved.',
                    buttons: [ask.leave ?? 'Leave', ask.stay ?? 'Stay'],
                    defaultId: 1,
                    cancelId: 1,
                });
                if (choice === 0) e.preventDefault();
            });
        }

        void w.loadURL(`${origin}/index.html`);

        return w;
    }

    app.on('second-instance', () => {
        if (!win) return;
        if (win.isMinimized()) win.restore();
        win.focus();
    });

    void app.whenReady().then(() => {
        log(`running ${build.info.version} (${build.dir === bundledDir ? 'bundled' : 'downloaded'})`);

        // app://<host>/<path> is <the build running>/<path>; nothing outside it
        protocol.handle('app', (request) => {
            const url = new URL(request.url);
            if (url.host !== host) return new Response('not found', { status: 404 });

            const file = path.normalize(path.join(build.dir, decodeURIComponent(url.pathname)));
            if (!file.startsWith(build.dir + path.sep) || !isFile(file)) return new Response('not found', { status: 404 });

            return net.fetch(pathToFileURL(file).toString());
        });

        ipcMain.on('desktop:quit', () => app.quit());
        ipcMain.on('desktop:fullscreen', () => win?.setFullScreen(!win.isFullScreen()));
        // (asked synchronously: a page works out its server's address as it loads)
        ipcMain.on('desktop:site', (e) => { e.returnValue = isUpdateSite(site) ? site : ''; });
        ipcMain.handle('desktop:version', () => ({ build: build.info.version, builtAt: build.info.builtAt, app: app.getVersion(), api, needsNewerApp }));
        ipcMain.handle('desktop:update-note', () => { const n = note; note = null; return n; });
        ipcMain.handle('desktop:update', () => checkForUpdate());

        win = createWindow();
        resolveReady(win);

        if (update && (update.onStart ?? true)) void checkForUpdate();
    });

    app.on('window-all-closed', () => app.quit());

    // localStorage is written to disk lazily: quit straight after a change and (on Windows) it could be gone next time.
    // So write it out before quitting, however the app's closed, and every few seconds, for when it's killed outright
    const flush = () => { try { session.defaultSession.flushStorageData(); } catch { /* nothing to write */ } };
    let flushed = false;

    app.on('before-quit', (e) => {
        if (flushed) return;

        e.preventDefault();
        flushed = true;
        flush();
        // (the write is handed to another thread: give it a moment)
        setTimeout(() => app.quit(), 300);
    });

    void app.whenReady().then(() => setInterval(flush, 5000));

    return {
        ready,
        get window() { return win; },
        get build() { return build; },
        checkForUpdate,
        log,
    };
}
