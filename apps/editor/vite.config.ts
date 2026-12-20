import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { smoke } from "../../src/smoke-ui/vite-plugin.ts";
import { buildId, buildManifest } from "../../src/vite.ts";

// The editor app, built from core's own source: `npm run editor` serves it, `npm run editor:build`
// builds it into apps/editor/dist (published on the docs site at /core/editor/, where the desktop
// app updates from). EDITOR_OUT builds it elsewhere (the desktop build bundles it).
const src = (path: string) => fileURLToPath(new URL(`../../src/${path}`, import.meta.url));

// player.js, the prebuilt player exported games run (apps/editor/player/main.ts): one classic
// script with the engine and three.js, so an exported game also runs opened from disk. physics.js
// (player/physics.ts) is Rapier, for games with physics only: left out of player.js, it loads
// first and leaves Rapier where the player looks. physics2d.js is Rapier 2D, for 2D games (Export
// names it physics.js in the game). Both are served at /<name> while developing,
// and written next to the editor by a build.
const SCRIPTS = { "player.js": "player/main.ts", "physics.js": "player/physics.ts", "physics2d.js": "player/physics2d.ts" } as const;

function player(): Plugin {
    const bundle = async (file: keyof typeof SCRIPTS) => {
        const { build } = await import("esbuild");
        const out = await build({
            entryPoints: [fileURLToPath(new URL(SCRIPTS[file], import.meta.url))],
            bundle: true,
            format: "iife",
            target: "es2022",
            minify: true,
            legalComments: "none",
            // the player's own import of Rapier is never used: physics.js brings it
            external: file === "player.js" ? ["@dimforge/*"] : [],
            write: false,
        });
        return out.outputFiles[0].text;
    };
    return {
        name: "editor-player",
        configureServer(server) {
            for (const file of Object.keys(SCRIPTS) as (keyof typeof SCRIPTS)[]) {
                server.middlewares.use(`/${file}`, (_req, res) => {
                    bundle(file).then(
                        (js) => { res.setHeader("Content-Type", "text/javascript"); res.end(js); },
                        (e) => { res.statusCode = 500; res.end(String(e)); },
                    );
                });
            }
        },
        async generateBundle() {
            for (const file of Object.keys(SCRIPTS) as (keyof typeof SCRIPTS)[]) {
                this.emitFile({ type: "asset", fileName: file, source: await bundle(file) });
            }
        },
    };
}

export default defineConfig({
    root: import.meta.dirname,
    base: "./",
    // the build's id (core's version and commit), shown in the editor; version.json lists every file
    define: { __EDITOR_BUILD__: JSON.stringify(buildId(fileURLToPath(new URL("../..", import.meta.url)))) },
    plugins: [smoke(), player(), buildManifest({ version: buildId(fileURLToPath(new URL("../..", import.meta.url))), needs: 1 })],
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
