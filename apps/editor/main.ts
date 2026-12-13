import { createEditor } from "@n3rdw1z4rd/core/editor";
import { InputActionMap, desktop } from "@n3rdw1z4rd/core";

declare const __EDITOR_BUILD__: string;

// The editor app. The same build runs on the web (the docs site's /core/editor/) and in the
// desktop app, which updates itself from there and reopens the last project without asking
// (it keeps folder access).
const editor = createEditor(document.getElementById("app")!, {
    input: new InputActionMap(),
    reopenLast: !!desktop,
    version: __EDITOR_BUILD__ + (desktop ? " · desktop" : ""),
});

// for poking at from the console
(globalThis as any).editor = editor;
