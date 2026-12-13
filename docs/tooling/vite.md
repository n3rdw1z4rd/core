# Vite plugins

core's Vite plugins run in Node, so they have their own entry points, apart from the package root. Each is only active once listed in `plugins`, and core doesn't depend on Vite.

```ts
// vite.config.ts
import { defineConfig } from "vite";
import { buildId, buildManifest, decorators, packageStylesheets } from "@n3rdw1z4rd/core/vite";
import { smoke } from "@n3rdw1z4rd/core/smoke-ui/vite-plugin";

export default defineConfig({
    define: { __BUILD_ID__: JSON.stringify(buildId()) },
    plugins: [decorators(), smoke(), packageStylesheets(), buildManifest()],
});
```

| Plugin | From | What it does |
|---|---|---|
| `decorators()` | `@n3rdw1z4rd/core/vite` | lowers standard (TC39) decorators, such as the [`World`](/three/)'s `@component` and `@field` |
| `smoke()` | `@n3rdw1z4rd/core/smoke-ui/vite-plugin` | compiles `.tsx` to [smoke-ui](/smoke-ui/)'s JSX runtime |
| `packageStylesheets()` | `@n3rdw1z4rd/core/vite` | lets `<link>` tags in index.html name a package's stylesheet, without `node_modules/` |
| `buildManifest(options?)` | `@n3rdw1z4rd/core/vite` | writes `version.json`, which [desktop apps](/tooling/desktop) update themselves from |

## decorators()

Vite 8 compiles TypeScript with Oxc, which only lowers legacy `experimentalDecorators` and passes standard decorators through untouched, and no browser runs those yet. This plugin runs esbuild first on any source file that uses a decorator, so Oxc then sees plain code. It needs `esbuild` installed alongside Vite.

## smoke()

Sets Vite's JSX import source to `@n3rdw1z4rd/core`. For type-checking, tsconfig.json still needs `"jsx": "react-jsx"` and `"jsxImportSource": "@n3rdw1z4rd/core"`. Only projects that write JSX need it.

## packageStylesheets()

Lets index.html link a package's stylesheet by the same name an import would use:

```html
<link rel="stylesheet" href="@n3rdw1z4rd/core/css/main.css" />
```

Vite's build already resolves an href like that and bundles the stylesheet, but its dev server doesn't, so without the plugin the page has no styles in dev. The plugin rewrites each such href, in dev only, to the file the package's `exports` point to. Links to your own files and to URLs are left as they are.

## buildManifest() and buildId()

After a build, `buildManifest()` writes `version.json` into the output folder: the build's id, when it was built, the desktop API level it needs (`needs`, default 1), and every file with its size and SHA-256.

`buildId()` is package.json's version and the commit the build is made from, such as `0.7.0-6ae4707`. The commit comes from the environment (`GIT_COMMIT`, `SOURCE_COMMIT`, `COMMIT_SHA` or `GITHUB_SHA`, as CI and Docker builds pass it), else git; `buildCommit()` is that part alone.
