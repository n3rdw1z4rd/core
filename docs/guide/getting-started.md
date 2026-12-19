# Getting started

```bash
npm install @n3rdw1z4rd/core
```

core ships ESM (one file per module, so bundlers only include what you import), CommonJS for the main and `three` entry points, and `.d.ts` types.

## Entry points

Each part of core is its own import, and none of them pulls in another's dependencies.

| Import | What it is | Needs |
|---|---|---|
| `@n3rdw1z4rd/core` | math, random, events, input, ECS, maps, pathfinding, canvas, WebGL, colour | nothing |
| `@n3rdw1z4rd/core/three` | [Three.js helpers](/three/): scene `World`, editor camera, voxels | `three` |
| `@n3rdw1z4rd/core/graph` | [node graphs](/graph/): documents, node types, evaluator | nothing |
| `@n3rdw1z4rd/core/smoke-ui` | [JSX runtime](/smoke-ui/) helpers: `onCleanup`, `unmount` | JSX set up |
| `@n3rdw1z4rd/core/smoke-ui/components` | [UI components](/smoke-ui/controls) | nothing |
| `@n3rdw1z4rd/core/smoke-ui/node-graph` | the [graph editor](/graph/editor) (and `/worker`) | CodeMirror, for its code panel |
| `@n3rdw1z4rd/core/vite` | [Vite plugins](/tooling/vite): `decorators()`, `buildManifest()` | Vite |
| `@n3rdw1z4rd/core/smoke-ui/vite-plugin` | `smoke()`, the JSX Vite plugin | Vite |
| `@n3rdw1z4rd/core/electron` | [desktop apps](/tooling/desktop) | Electron |
| `@n3rdw1z4rd/core/css/*` | `main.css` (reset and dark defaults), `node-graph.css` | — |

`three`, `electron` and the CodeMirror packages are optional peer dependencies: install them only if you use the entry point that needs them. The smoke-ui entry points are ESM-only.

## A first example

```ts
import { Clock, clamp, log, rng } from "@n3rdw1z4rd/core";

log(rng.range(0, 10));   // a random integer in [0, 10)
log(clamp(15, 0, 10));   // 10

const clock = new Clock();

clock.start((dt) => {
    // dt: seconds since the last frame (capped at clock.maxDeltaTime, 0.1 by default)
    // clock.fps and clock.elapsedTime are there too
});
```

When something else drives the loop (Three.js, say), advance the clock yourself:

```ts
renderer.setAnimationLoop((time) => {
    const dt = clock.tick(time);
    renderer.render(scene, camera);
});
```

## Browser or Node

The data and logic modules run anywhere, including Node and workers: math, `Random` and `Rng`, `Vector`, `Rectangle`, `Map2D`, `Map3D`, `Tilemap`, `findPath`, the dungeon generator, `ECS`, the event helpers, `Color` and palettes, the spatial partitions, the particle simulations, and all of `@n3rdw1z4rd/core/graph`.

These need a browser when used (importing them is safe anywhere): `CanvasRenderer`, `ParticleRenderer`, `WebGlRenderer` and the WebGL helpers, `Input`, `InputActionMap`, `WorkerInterface`, `Clock.start()`, `Color.fromName()`, `GetUrlParams()`, smoke-ui, and anything in `@n3rdw1z4rd/core/three` that renders or loads textures.

## The stylesheet

An optional reset with dark defaults, as plain CSS. Import it:

```ts
import "@n3rdw1z4rd/core/css";
```

or link it from index.html, with the [`packageStylesheets()`](/tooling/vite#packagestylesheets) Vite plugin so the dev server finds it:

```html
<link rel="stylesheet" href="@n3rdw1z4rd/core/css" />
```

`@n3rdw1z4rd/core/css` is short for `@n3rdw1z4rd/core/css/main.css`; the other stylesheets (`css/reset.css`, `css/node-graph.css`) are named in full.

## Where to next

Every page has examples, and the live ones run core in this page. The [API reference](/api/@n3rdw1z4rd/core/) has every export, generated from the source.
