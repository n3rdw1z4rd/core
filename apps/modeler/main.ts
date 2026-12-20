import { createModeler } from "@n3rdw1z4rd/core/modeler";
import { desktop } from "@n3rdw1z4rd/core";

declare const __MODELER_BUILD__: string;

// The modeler app. The same build runs on the web (the docs site's /core/modeler/) and in the
// desktop app, which updates itself from there.
const modeler = createModeler(document.getElementById("app")!, {
    version: __MODELER_BUILD__ + (desktop ? " · desktop" : ""),
});

// for poking at from the console
(globalThis as any).modeler = modeler;
