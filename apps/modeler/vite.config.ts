import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { smoke } from "../../src/smoke-ui/vite-plugin.ts";
import { buildId, buildManifest } from "../../src/vite.ts";

// The modeler app, built from core's own source: `npm run modeler` serves it, `npm run modeler:build`
// builds it into apps/modeler/dist (published on the docs site at /core/modeler/, where the desktop
// app updates from). MODELER_OUT builds it elsewhere (the desktop build bundles it).
const src = (path: string) => fileURLToPath(new URL(`../../src/${path}`, import.meta.url));
const version = buildId(fileURLToPath(new URL("../..", import.meta.url)));

export default defineConfig({
    root: import.meta.dirname,
    base: "./",
    // the build's id (core's version and commit), shown in About; version.json lists every file
    define: { __MODELER_BUILD__: JSON.stringify(version) },
    plugins: [smoke(), buildManifest({ version, needs: 1 })],
    resolve: {
        alias: [
            { find: /^@n3rdw1z4rd\/core\/css\/(.*)$/, replacement: src("css/$1") },
            { find: /^@n3rdw1z4rd\/core\/jsx-runtime$/, replacement: src("smoke-ui/jsx-runtime.ts") },
            { find: /^@n3rdw1z4rd\/core\/jsx-dev-runtime$/, replacement: src("smoke-ui/jsx-dev-runtime.ts") },
            { find: /^@n3rdw1z4rd\/core\/modeler$/, replacement: src("modeler/index.ts") },
            { find: /^@n3rdw1z4rd\/core$/, replacement: src("index.ts") },
        ],
    },
    build: { outDir: process.env.MODELER_OUT ?? "dist", emptyOutDir: true, chunkSizeWarningLimit: 1500 },
});
