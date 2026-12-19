// The editor's desktop app: Electron's main process. `npm run editor:desktop` bundles this into
// apps/editor/desktop/stage/ beside the web build; `-- --package` then makes installers.
import path from "node:path";
import { app } from "electron";
import { createDesktopApp } from "@n3rdw1z4rd/core/electron";

// The app was called "Editor" before it was "Core Editor": keep its data (downloaded builds, window
// size, Recent list, settings) in the folder it has always used, not a new one named after the app.
app.setPath("userData", path.join(app.getPath("appData"), "Editor"));

createDesktopApp({
    title: "Core Editor",
    root: new URL("./app/", import.meta.url),
    host: "editor", // the page runs at app://editor (its settings and Recent list belong to that)
    profile: "app",
    window: { width: 1440, height: 900, minWidth: 900, minHeight: 600, backgroundColor: "#0b0d12" },
    // new builds come from the web editor on the docs site
    update: { site: "https://n3rdw1z4rd.github.io/core/editor", api: 1 },
});
