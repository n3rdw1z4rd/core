import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { smoke } from "../../src/smoke-ui/vite-plugin.ts";
import { buildId, buildManifest } from "../../src/vite.ts";

// The editor app, built from core's own source: `npm run editor` serves it, `npm run editor:build`
// builds it into apps/editor/dist (published on the docs site at /core/editor/, where the desktop
// app updates from). EDITOR_OUT builds it elsewhere (the desktop build bundles it).
const src = (path: string) => fileURLToPath(new URL(`../../src/${path}`, import.meta.url));

export default defineConfig({
    root: import.meta.dirname,
    base: "./",
    // the build's id (core's version and commit), shown in the editor; version.json lists every file
    define: { __EDITOR_BUILD__: JSON.stringify(buildId(fileURLToPath(new URL("../..", import.meta.url)))) },
    plugins: [smoke(), buildManifest({ version: buildId(fileURLToPath(new URL("../..", import.meta.url))), needs: 1 })],
    resolve: {
        alias: [
            { find: /^@n3rdw1z4rd\/core\/css\/(.*)$/, replacement: src("css/$1") },
            { find: /^@n3rdw1z4rd\/core\/jsx-runtime$/, replacement: src("smoke-ui/jsx-runtime.ts") },
            { find: /^@n3rdw1z4rd\/core\/jsx-dev-runtime$/, replacement: src("smoke-ui/jsx-dev-runtime.ts") },
            { find: /^@n3rdw1z4rd\/core\/editor$/, replacement: src("editor/index.ts") },
            { find: /^@n3rdw1z4rd\/core\/engine$/, replacement: src("engine/index.ts") },
            { find: /^@n3rdw1z4rd\/core$/, replacement: src("index.ts") },
        ],
    },
    build: { outDir: process.env.EDITOR_OUT ?? "dist", emptyOutDir: true, chunkSizeWarningLimit: 1500 },
});
