import { createEditor } from "@n3rdw1z4rd/core/editor";
import { InputActionMap } from "@n3rdw1z4rd/core";

// The editor app. The same page runs in a browser and, later, in the desktop app (which reopens
// the last project without asking, since it keeps folder access).
const desktop = typeof (globalThis as any).desktop === "object";

const editor = createEditor(document.getElementById("app")!, {
    input: new InputActionMap(),
    reopenLast: desktop,
});

// for poking at from the console
(globalThis as any).editor = editor;
