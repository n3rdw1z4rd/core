# Desktop apps

`@n3rdw1z4rd/core/electron` is an Electron main process that turns a web build into a desktop app:

- the build is served over its own `app://` origin, so workers, `fetch` and localStorage behave as on the web
- one window, and one copy of the app at a time
- links open in the browser, not the window
- localStorage is written to disk before quitting
- F11 for full screen
- optionally, it updates itself from the site the web build is on

```js
// electron/main.mjs (package.json: "main": "electron/main.mjs")
import { createDesktopApp } from "@n3rdw1z4rd/core/electron";

createDesktopApp({
    title: "My Game",
    root: new URL("../dist/", import.meta.url),   // the Vite build
    host: "my-game",                              // the page runs at app://my-game (its localStorage belongs to that)
    profile: "game",                              // or "app": windowed, with normal background throttling
    update: { site: "https://my-game.example.com", api: 1 },
});
```

## In the page

The page gets `desktop`, typed, and `undefined` in a browser:

```ts
import { desktop } from "@n3rdw1z4rd/core";

if (desktop) {
    quitButton.onclick = () => desktop.quit();
    const { build } = await desktop.version();
}
```

## Unsaved changes

A page that wants to stay, because its `beforeunload` handler calls `preventDefault()` (unsaved changes, say), gets a dialog when the window is closed or the app quit: **Leave without saving?**, with Leave and Stay. Electron itself shows nothing: it just stays, so the app couldn't be closed. Change the words with `confirmLeave: { message, detail, leave, stay }`, or pass `confirmLeave: false` for Electron's own way.

## Updating

With `update` set, the app runs the newest complete build it has (one it downloaded, or the bundled one), then checks the site's `version.json`. If the site has a newer build that this app's `api` level can run, it downloads every file, checks each one's size and SHA-256, switches to it and reloads. If anything is wrong it carries on with what it has; see `desktop.log` in the app's user data folder.

The site is `https://host`, with an optional port and path: `https://you.github.io/my-app` works for a build published to GitHub Pages. Only HTTPS is accepted, apart from `http://localhost` for testing.

Each build needs its `version.json`, from the [`buildManifest()` Vite plugin](/tooling/vite#buildmanifest-and-buildid):

```ts
// vite.config.ts
import { buildId, buildManifest } from "@n3rdw1z4rd/core/vite";

export default defineConfig({
    base: "./",
    define: { __BUILD_ID__: JSON.stringify(buildId()) },
    plugins: [buildManifest({ needs: 1 })],
});
```

Command-line switches: `--no-update` skips the check, `--bundled` runs the bundled build, and `--windowed` starts windowed.

## Packaging

With electron-builder:

- The packaged main process imports core at run time, so list `@n3rdw1z4rd/core` in `dependencies`, not `devDependencies`.
- On Linux, `"afterPack": "node_modules/@n3rdw1z4rd/core/dist/electron/after-pack.cjs"` wraps the executable to start with `--no-sandbox`, which it needs when Steam launches it.
