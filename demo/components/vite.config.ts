import { defineConfig } from 'vite';
import { smoke } from '../../src/smoke-ui/vite-plugin';

// the smoke-ui components demo: npm run demo:components
// JSX compiles to @n3rdw1z4rd/core's runtime (the plugin); the alias serves it from source
export default defineConfig({
    root: import.meta.dirname,
    plugins: [smoke()],
    resolve: {
        alias: {
            '@n3rdw1z4rd/core/jsx-runtime': new URL('../../src/smoke-ui/jsx-runtime.ts', import.meta.url).pathname,
            '@n3rdw1z4rd/core/jsx-dev-runtime': new URL('../../src/smoke-ui/jsx-dev-runtime.ts', import.meta.url).pathname,
        },
    },
    build: {
        rollupOptions: { input: ['index.html', 'sheets.html', 'numbers.html', 'controls.html', 'ui.html'].map((f) => new URL(f, import.meta.url).pathname) },
    },
});
