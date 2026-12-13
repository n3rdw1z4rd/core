/**
 * The smoke-ui Vite plugin: sets Vite's JSX import source to `@n3rdw1z4rd/core`, so `.tsx` files
 * compile to core's JSX runtime. Only for projects that use JSX; tsconfig.json still needs
 * `"jsx": "react-jsx"` and `"jsxImportSource": "@n3rdw1z4rd/core"` for type-checking.
 *
 * ```ts
 * // vite.config.ts
 * import { smoke } from '@n3rdw1z4rd/core/smoke-ui/vite-plugin';
 * export default defineConfig({ plugins: [smoke()] });
 * ```
 *
 * Node-only: not exported from the package root.
 *
 * @packageDocumentation
 * @module @n3rdw1z4rd/core/smoke-ui/vite-plugin
 */

/**
 * The part of Vite's `Plugin` this uses, declared here so core doesn't depend on Vite
 * (structurally compatible: pass it straight to `plugins`).
 */
export interface SmokePlugin {
    name: string;
    config(): { oxc: { jsx: { importSource: string } } };
}

/** The Vite plugin that compiles JSX to core's runtime. */
export function smoke(): SmokePlugin {
    return {
        name: 'smoke-ui',
        config() {
            return { oxc: { jsx: { importSource: '@n3rdw1z4rd/core' } } };
        },
    };
}
