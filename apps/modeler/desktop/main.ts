// The modeler's desktop app: Electron's main process. `npm run modeler:desktop` bundles this into
// apps/modeler/desktop/stage/ beside the web build; `-- --package` then makes installers.
import path from "node:path";
import { app } from "electron";
import { createDesktopApp } from "@n3rdw1z4rd/core/electron";

// its own data (downloaded builds, window size), apart from the editor's
app.setPath("userData", path.join(app.getPath("appData"), "Core Modeler"));

createDesktopApp({
    title: "Core Modeler",
    root: new URL("./app/", import.meta.url),
    host: "modeler", // the page runs at app://modeler
    profile: "app",
    window: { width: 1440, height: 900, minWidth: 900, minHeight: 600, backgroundColor: "#2a2d34" },
    // new builds come from the web modeler on the docs site
    update: { site: "https://n3rdw1z4rd.github.io/core/modeler", api: 1 },
});
