// The editor's desktop app: Electron's main process. `npm run editor:desktop` bundles this into
// apps/editor/desktop/stage/ beside the web build; `-- --package` then makes installers.
import { createDesktopApp } from "@n3rdw1z4rd/core/electron";

createDesktopApp({
    title: "Editor",
    root: new URL("./app/", import.meta.url),
    host: "editor", // the page runs at app://editor (its settings and Recent list belong to that)
    profile: "app",
    window: { width: 1440, height: 900, minWidth: 900, minHeight: 600, backgroundColor: "#0b0d12" },
    // new builds come from the web editor on the docs site
    update: { site: "https://n3rdw1z4rd.github.io/core/editor", api: 1 },
});
