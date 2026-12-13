import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { smoke } from "../../src/smoke-ui/vite-plugin.ts";

// The editor app, built from core's own source: `npm run editor` serves it, `npm run editor:build`
// builds it into apps/editor/dist.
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
            { find: /^@n3rdw1z4rd\/core\/editor$/, replacement: src("editor/index.ts") },
            { find: /^@n3rdw1z4rd\/core\/engine$/, replacement: src("engine/index.ts") },
            { find: /^@n3rdw1z4rd\/core$/, replacement: src("index.ts") },
        ],
    },
    build: { outDir: "dist", emptyOutDir: true, chunkSizeWarningLimit: 1500 },
});
