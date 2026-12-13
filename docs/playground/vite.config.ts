import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { smoke } from "../../src/smoke-ui/vite-plugin.ts";

// Whole-page examples, shown in the docs in an iframe because they style the page itself
// (the graph editor's stylesheet sets a reset and :root variables). `npm run docs:playground`
// builds them into docs/public/playground, which VitePress serves as it is.
const src = (path: string) => fileURLToPath(new URL(`../../src/${path}`, import.meta.url));

export default defineConfig({
    root: import.meta.dirname,
    base: "./",
    plugins: [smoke()],
    resolve: {
        alias: [
            { find: /^@n3rdw1z4rd\/core\/css\/(.*)$/, replacement: src("css/$1") },
            { find: /^@n3rdw1z4rd\/core\/jsx-runtime$/, replacement: src("smoke-ui/jsx-runtime.ts") },
            { find: /^@n3rdw1z4rd\/core\/jsx-dev-runtime$/, replacement: src("smoke-ui/jsx-dev-runtime.ts") },
            { find: /^@n3rdw1z4rd\/core\/smoke-ui\/node-graph\/worker$/, replacement: src("smoke-ui/node-graph/worker.ts") },
            { find: /^@n3rdw1z4rd\/core\/smoke-ui\/node-graph$/, replacement: src("smoke-ui/node-graph/index.ts") },
            { find: /^@n3rdw1z4rd\/core\/graph$/, replacement: src("graph/index.ts") },
            { find: /^@n3rdw1z4rd\/core$/, replacement: src("index.ts") },
        ],
    },
    worker: { format: "es" },
    build: {
        outDir: "../public/playground",
        emptyOutDir: true,
        rollupOptions: { input: { "graph-editor": fileURLToPath(new URL("graph-editor.html", import.meta.url)) } },
    },
});
