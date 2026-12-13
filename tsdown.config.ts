import { defineConfig } from 'tsdown';

// modules that run in Node, not a browser: built for Node, so their node: imports resolve
const NODE_ONLY = ['src/vite.ts', 'src/smoke-ui/vite-plugin.ts', 'src/electron/**/*.ts'];

export default defineConfig([
    {
        // ESM: one output file per source module (unbundled). Together with "sideEffects" in
        // package.json, this lets consumers' bundlers drop every module they don't import,
        // instead of pulling in the whole library and three.js.
        entry: ['src/**/*.ts', 'src/**/*.tsx', '!src/test/**', ...NODE_ONLY.map((p) => `!${p}`)],
        format: 'esm',
        unbundle: true,
        platform: 'browser',
        dts: true,
        clean: false, // the build script clears dist once for both configs
        copy: [
            { from: 'src/css', to: 'dist' },
            // the Electron preload and electron-builder hook: plain CommonJS files, used as they are
            { from: 'src/electron/preload.cjs', to: 'dist/electron' },
            { from: 'src/electron/after-pack.cjs', to: 'dist/electron' },
        ],
    },
    {
        // the Node-side modules (Vite plugins, the Electron main process), as ESM for Node
        entry: NODE_ONLY,
        format: 'esm',
        unbundle: true,
        platform: 'node',
        fixedExtension: false, // .js, as the rest (the package is "type": "module")
        dts: true,
        clean: false,
    },
    {
        // CJS (require) consumers don't tree-shake, so keep it to the two entry points;
        // shared modules (e.g. the `rng` singleton) end up in one chunk both entries use.
        // smoke-ui (the JSX runtime and its components) is ESM-only, so it has none here
        entry: {
            index: 'src/index.ts',
            three: 'src/three/index.ts',
            graph: 'src/graph/index.ts',
            vite: 'src/vite.ts',
            electron: 'src/electron/index.ts',
        },
        format: 'cjs',
        platform: 'browser',
        dts: true,
        clean: false,
    },
]);
