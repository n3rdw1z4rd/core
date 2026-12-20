import { createEditor } from "@n3rdw1z4rd/core/editor";
// the script editor's graph view
import "@n3rdw1z4rd/core/css/node-graph.css";
import { InputActionMap, desktop } from "@n3rdw1z4rd/core";

declare const __EDITOR_BUILD__: string;

// The editor app. The same build runs on the web (the docs site's /core/editor/) and in the
// desktop app, which updates itself from there. Both open the last project at start (or the
// sample). On the web, projects live in the browser's storage; in the desktop
// app, in folders on disk.
const editor = createEditor(document.getElementById("app")!, {
    input: new InputActionMap(),
    storage: desktop ? "folders" : "browser",
    version: __EDITOR_BUILD__ + (desktop ? " · desktop" : ""),
    // exported games run player.js, built next to the editor (see vite.config.ts)
    player: () => built("player.js"),
    // and those with bodies or colliders, physics.js too: Rapier (3D, or 2D)
    physics: (dimension) => built(dimension === "2d" ? "physics2d.js" : "physics.js"),
});

async function built(file: string): Promise<string> {
    const res = await fetch(new URL(file, location.href));
    if (!res.ok) throw new Error(`${file}: ${res.status} ${res.statusText}`);
    return res.text();
}

// for poking at from the console
(globalThis as any).editor = editor;
