# Vite plugins

core's Vite plugins run in Node, so they have their own entry points, apart from the package root. Each is only active once listed in `plugins`, and core doesn't depend on Vite.

```ts
// vite.config.ts
import { defineConfig } from "vite";
import { buildId, buildManifest, decorators } from "@n3rdw1z4rd/core/vite";
import { smoke } from "@n3rdw1z4rd/core/smoke-ui/vite-plugin";

export default defineConfig({
    define: { __BUILD_ID__: JSON.stringify(buildId()) },
    plugins: [decorators(), smoke(), buildManifest()],
});
```

| Plugin | From | What it does |
|---|---|---|
| `decorators()` | `@n3rdw1z4rd/core/vite` | lowers standard (TC39) decorators, such as the [`World`](/three/)'s `@component` and `@field` |
| `smoke()` | `@n3rdw1z4rd/core/smoke-ui/vite-plugin` | compiles `.tsx` to [smoke-ui](/smoke-ui/)'s JSX runtime |
| `buildManifest(options?)` | `@n3rdw1z4rd/core/vite` | writes `version.json`, which [desktop apps](/tooling/desktop) update themselves from |

## decorators()

Vite 8 compiles TypeScript with Oxc, which only lowers legacy `experimentalDecorators` and passes standard decorators through untouched, and no browser runs those yet. This plugin runs esbuild first on any source file that uses a decorator, so Oxc then sees plain code. It needs `esbuild` installed alongside Vite.

## smoke()

Sets Vite's JSX import source to `@n3rdw1z4rd/core`. For type-checking, tsconfig.json still needs `"jsx": "react-jsx"` and `"jsxImportSource": "@n3rdw1z4rd/core"`. Only projects that write JSX need it.

## buildManifest() and buildId()

After a build, `buildManifest()` writes `version.json` into the output folder: the build's id, when it was built, the desktop API level it needs (`needs`, default 1), and every file with its size and SHA-256.

`buildId()` is package.json's version and the commit the build is made from, such as `0.7.0-6ae4707`. The commit comes from the environment (`GIT_COMMIT`, `SOURCE_COMMIT`, `COMMIT_SHA` or `GITHUB_SHA`, as CI and Docker builds pass it), else git; `buildCommit()` is that part alone.
