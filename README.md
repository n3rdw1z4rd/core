# @n3rdw1z4rd/core

A personal, browser-facing TypeScript toolkit consolidated out of several game/graphics side projects: math helpers and a deterministic, seedable RNG, event helpers, an event-based input system with action maps, two ECS flavors, procedural generation (pathfinding, dungeon layout), a "particle life" simulation in 2D and 3D, raw WebGL helpers, a node graph format and evaluator (`core/graph`), and a set of Three.js helpers (`core/three`: a scene `World` with component schemas, editor camera and picking, camera rigs, voxel meshing, texture atlases, procedural meshes).

Nothing here is trying to be a general-purpose framework - it's the shared plumbing that kept getting copy-pasted between projects, pulled into one place so it only has to be fixed once.

## Install

```
npm install @n3rdw1z4rd/core
```

The Three.js helpers live in their own entry point, `@n3rdw1z4rd/core/three`, and need `three` (an optional peer dependency):

```
npm install three
```

The package root (`@n3rdw1z4rd/core`) never imports `three`, so projects that don't use Three.js don't need it installed.

Core has no noise implementation of its own. `AsteroidMesh` and `CubeSphereGeometry.applyFractalBrownianMotion` take a noise function, e.g. from [`simplex-noise`](https://www.npmjs.com/package/simplex-noise):

```ts
import { createNoise3D } from "simplex-noise";
import { rng } from "@n3rdw1z4rd/core";
import { AsteroidMesh } from "@n3rdw1z4rd/core/three";

const asteroid = new AsteroidMesh({ noise3d: createNoise3D(() => rng.nextFloat()) });
```

This package ships ESM and CJS builds plus `.d.ts` types (built with `tsdown`). The ESM build is tree-shakable: bundlers only include the modules you actually import.

### Browser vs. Node

The data and logic modules load and run anywhere, including Node (the tests run there): math, `Random`/`Rng`, `Vector`, `Rectangle`, `Map2D`/`Map3D`/`Tilemap`, `findPath` (A*), the dungeon generator, `ECS`, the event helpers (`Emitter`, `Observable`, `Signal`, `EventQueue`, `Disposable`), `Color` and color palettes, the spatial partitions, the particle simulations, and all of `@n3rdw1z4rd/core/graph` (in a page, a worker or Node).

These need a browser when used (importing them is still safe anywhere): `CanvasRenderer`, `ParticleRenderer`, `WebGlRenderer` and the WebGL helpers, `Input`, `InputActionMap`, `WorkerInterface`, `Clock.start()`, `Color.fromName()` and `GetUrlParams()`, plus anything in `@n3rdw1z4rd/core/three` that renders or loads textures.

## Quick start

```ts
import { rng, clamp, log, Clock } from "@n3rdw1z4rd/core";

log(rng.range(0, 10));   // random int in [0, 10)
log(clamp(15, 0, 10));   // 10

const clock = new Clock();

clock.start((dt) => {
    // dt is seconds since the last frame (capped at clock.maxDeltaTime, 0.1 by default)
    // clock.fps and clock.elapsedTime are also available
});
```

When something else drives the loop (e.g. Three.js), advance the clock yourself:

```ts
renderer.setAnimationLoop((time) => {
    const dt = clock.tick(time);
    renderer.render(scene, camera);
});
```

`Input` is event-based and needs no frame loop, so it suits apps, editors and turn-based games alike:

```ts
import { Input } from "@n3rdw1z4rd/core";

const input = Input.instance;
input.target = canvas;   // pointer positions are measured on it (keys are always read from window)

input.on("keyw_down", "arrowup_down", () => move(0, -1));
input.on("space_pressed", wait);   // released within inputThreshold ms
input.on("button0_clicked", () => select(input.pointerPosition));   // not after a drag
input.on("pointer_move", () => {
    if (input.isButtonDown(0)) pan(input.pointerDelta.x, input.pointerDelta.y);
});
input.on("mouse_wheel", (ev: WheelEvent) => zoom(ev.deltaY));
```

`InputActionMap` adds a Godot-style action map on top, for games that read input once per frame: game code asks about actions rather than keys or buttons.

```ts
import { InputActionMap, key, pad, padAxis, gesture, xr } from "@n3rdw1z4rd/core";

const controls = new InputActionMap();   // reads Input.instance; includes ui_accept, ui_cancel, ui_left, ... defaults

controls.actions.add("jump", [key("Space"), pad("A"), gesture("tap"), xr("right", "primary")]);
controls.actions.add("move_left", [key("KeyA"), padAxis("leftX", -1)]);
// ... move_right, move_forward, move_back

// once per frame, before game logic
controls.update();

if (controls.isActionJustPressed("jump")) player.jump();
const move = controls.getVector("move_left", "move_right", "move_forward", "move_back");
```

Keyboard, mouse and pen, touch gestures, gamepads (each its own device for local multiplayer) and WebXR controllers (`controls.attachXR(session)`) all feed the same actions. `repeat` keeps a held action pressing again like a held key in a text field (`{ repeat: true }`; the `ui_*` directions repeat by default), `controls.gestures.events` says where the last frame's taps and swipes happened, `controls.actions.toJSON()` / `load()` save rebinds, and `controls.captureBinding()` waits for the next input for rebinding menus.

Apps and editors without a frame loop can pass `updateOnInput: true`: `update()` then runs after every input event, so `onAction` callbacks fire as keys go down (`controls.onAction("undo", "pressed", undo)`). A binding's modifiers are a minimum (Ctrl+Shift+Z also counts as Ctrl+Z); the callback's `modifiers` say what was held.

## Three.js helpers (`@n3rdw1z4rd/core/three`)

A scene `World` for editors and games: entities are three.js `Object3D`s (tracked by their `uuid`, so ids stay stable), components are declared with schemas, and the whole scene saves and loads as JSON.

```ts
import { World, component, field, defineComponent } from "@n3rdw1z4rd/core/three";

@component("RigidBody")
class RigidBody {
    @field({ type: "enum", options: ["dynamic", "fixed"] }) kind = "dynamic";
    @field({ min: 0, step: 0.1 }) mass = 1;
}

// or as plain data (no decorators: works in workers and user scripts)
const Health = defineComponent("Health", { value: { type: "number", default: 100, min: 0 } });

const world = new World();
const ball = world.create("ball");                 // an Object3D; parent it to build a hierarchy
world.addComponent(ball, RigidBody, { mass: 2 });
world.query(RigidBody);                            // entities with a RigidBody
const saved = world.serialize();                   // JSON-safe; world.load(saved) restores it
```

Schemas are what let an editor work with components it has never seen: an inspector, a serializer or graph nodes can be generated from them. Class components use standard (TC39) decorators; until browsers run them natively, the `decorators()` Vite plugin from `@n3rdw1z4rd/core/vite` lowers them.

For editors: `EditorCamera` (orthographic or perspective; pan, zoom-at-cursor, orbit, fit, with `zoom` in screen px per world unit), `AdaptiveGrid` (a grid that keeps its spacing readable at any zoom), `pickEntity(world, camera, x, y)` (the entity under a screen point) and `Renderer` (a `WebGLRenderer` that uses the device pixel ratio and can size itself to its parent). Also: `CameraRig`, voxel meshing, texture atlases, `AsteroidMesh`, `CubeSphereGeometry`, a starfield and a 3D particle system.

### Voxels

`buildVoxelGeometry(voxels, options)` meshes voxels into one geometry: hidden faces culled, same-looking faces merged into larger quads (greedy meshing) and per-vertex ambient occlusion. It meshes any `VoxelSource` (something with `get(x, y, z)`, `forEach()` and the `defaultValue` that means empty): a `Map3D` (sparse, unbounded), a `VoxelVolume` (dense, one byte per cell, 0 = empty and 1-255 palette indices, the same values as MagicaVoxel's .vox files; `width`/`height`/`depth` along x/y/z, so height is up with three.js's Y up; from the main entry point, no three.js needed), or a view onto part of one.

```ts
import { VoxelVolume } from "@n3rdw1z4rd/core";
import { buildVoxelGeometry } from "@n3rdw1z4rd/core/three";

const model = new VoxelVolume(64, 64, 64);
model.fill({ x: 0, y: 0, z: 0, width: 64, height: 1, depth: 64 }, 1);

// one 32^3 chunk: faces against the rest of the model are culled, and it's shaded as part of it
const chunk = buildVoxelGeometry(model.view({ x: 0, y: 0, z: 0, width: 32, height: 32, depth: 32 }), { palette });
```

For an editable model that rebuilds itself, use `VoxelMesh`.
## Desktop apps (`@n3rdw1z4rd/core/electron`)

The Electron main process for turning a web build into a desktop app: the build served over its own `app://` origin (workers, `fetch` and localStorage behave as on the web), one window, one copy of the app at a time, links kept out of the window, localStorage written to disk before quitting, F11 for full screen, and optionally updating itself from the site the web build is on.

```js
// electron/main.mjs (package.json: "main": "electron/main.mjs")
import { createDesktopApp } from "@n3rdw1z4rd/core/electron";

createDesktopApp({
    title: "My Game",
    root: new URL("../dist/", import.meta.url),   // the Vite build
    host: "my-game",                              // the page runs at app://my-game (its localStorage belongs to that)
    profile: "game",                              // or "app": windowed, normal background throttling
    update: { site: "https://my-game.example.com", api: 1 },
});
```

The page gets `window.desktop`, typed and `undefined` in a browser:

```ts
import { desktop } from "@n3rdw1z4rd/core";

if (desktop) {
    quitButton.onclick = () => desktop.quit();
    const { build } = await desktop.version();
}
```

**Updating:** with `update` set, the app runs the newest complete build it has (one it downloaded, or the bundled one), then checks the site's `version.json`; if the site has a newer build that this app's `api` level can run, it downloads every file, checks each one's size and SHA-256, switches to it and reloads. Anything wrong and it carries on with what it has (see `desktop.log` in the app's user data folder). `--no-update` skips the check, `--bundled` runs the bundled build, `--windowed` starts windowed. Each build needs its `version.json`, from the `buildManifest()` Vite plugin:

```ts
// vite.config.ts
import { buildId, buildManifest } from "@n3rdw1z4rd/core/vite";

export default defineConfig({
    base: "./",
    define: { __BUILD_ID__: JSON.stringify(buildId()) },   // "0.7.0-6ae4707": package.json's version and the commit
    plugins: [buildManifest({ needs: 1 })],
});
```

**Packaging** (electron-builder): the packaged main process imports core at run time, so list `@n3rdw1z4rd/core` in `dependencies`, not `devDependencies`. On Linux, `"afterPack": "node_modules/@n3rdw1z4rd/core/dist/electron/after-pack.cjs"` wraps the executable to start with `--no-sandbox`, which it needs when Steam launches it.

`npm run test:electron` runs a small app made with it in Electron (after `npm run build`; `xvfb-run -a npm run test:electron` without a display).

## Node graphs (`@n3rdw1z4rd/core/graph`)

A graph document format, typed pins, node types (built-in or written as scripts) and a lazy, memoized evaluator. It has no DOM, so it runs in a page, a worker or Node.

```ts
import { createGraph, createNodeRegistry, addNode, connect, GraphEvaluator } from "@n3rdw1z4rd/core/graph";

const nodes = createNodeRegistry();               // the built-ins: values, math, lists, ...
const graph = createGraph();                      // { format: "n3rdw1z4rd.graph", nodes, links, ... }
const grid = addNode(graph, nodes.get("list/grid2d")!, [0, 0], { cols: 3, rows: 2 });
const count = addNode(graph, nodes.get("list/count")!, [240, 0]);
connect(graph, nodes, { node: grid.id, port: "points" }, { node: count.id, port: "list" });

const { results } = await new GraphEvaluator(nodes).evaluate(graph);
results.get(count.id)!.outputs.count;             // 6
```

- **Pins are typed** (`number`, `vec2`, `color`, `string`, `boolean`, `any`, your own via `portTypes.define()`), and `T[]` is a list. A list wired into a single-value input **broadcasts**: the node runs once per item (several lists pair up; the longest wins). A `multi` input takes any number of wires.
- **Evaluation is lazy and local**: only what the output nodes need is evaluated, results are memoized between evaluations, and a node that throws gets an error without stopping the rest. A multi input leaves out a source that failed; downstream nodes are marked `skipped`. Nodes can be `disabled`, and `animate` nodes re-run every frame (`evaluate(graph, { frame })`).
- **Nodes can be scripts.** A node type is an ES module with its interface and a `run()`; `compileNodeScript(type, source)` turns it into a node type, and every built-in carries an equivalent `source`, so an editor can show any node's code and let you fork it:

  ```js
  export const title = 'Double';
  export const inputs = { value: { type: 'number', default: 1 } };
  export const outputs = { value: 'number' };
  export function run({ value }, params, ctx) { return { value: value * 2 }; }
  ```

  A host can also declare its own **module kinds** (`compileNodeScript(type, source, { kinds })`): a module that exports hooks instead of `run` (say, an `update(self, dt)` the host calls every frame) becomes a node with a `run` the host provides, typically one that outputs the node's params and source for the host to run later. apparatus's behaviours (`setup` / `step` / `enter` / `exit` on a physics body) are one.
- **Subgraphs**: `collapseToSubgraph(graph, nodes, ids, title)` turns a selection into a reusable node type (the wires crossing the selection become its pins); `expandSubgraph()` undoes it, and `registerSubgraphs()` restores the types from a saved document.
- **Documents** are plain JSON (`normalizeGraph()` checks and fills in one you've loaded): nodes, links, groups, subgraph definitions and embedded scripts.

[apparatus](https://github.com/n3rdw1z4rd/apparatus) is built on it: a node graph editor where the graph is a 2D physics scene.

## JSX and UI (`@n3rdw1z4rd/core/smoke-ui`)

smoke-ui (formerly `@n3rdw1z4rd/smoke-ui`) is a tiny JSX runtime with fine-grained, `Signal`-based reactivity. There's no virtual DOM and no diffing: JSX builds real DOM nodes once, and a `Signal` passed as a child, prop or style value is bound to the node and patched in place when it changes.

It's opt-in. Nothing else in core imports it, and projects that don't use JSX need none of this setup. To use it, add the Vite plugin and tell TypeScript where the runtime is:

```ts
// vite.config.ts
import { defineConfig } from "vite";
import { smoke } from "@n3rdw1z4rd/core/smoke-ui/vite-plugin";

export default defineConfig({ plugins: [smoke()] });
```

```jsonc
// tsconfig.json
{ "compilerOptions": { "jsx": "react-jsx", "jsxImportSource": "@n3rdw1z4rd/core" } }
```

```tsx
import { Signal } from "@n3rdw1z4rd/core";
import { unmount } from "@n3rdw1z4rd/core/smoke-ui";

const count = new Signal(0);
const label = Signal.computed(() => `Count: ${count.get()}`); // a read-only ComputedSignal

const app = (
    <div>
        <h1>{label}</h1>
        <button onClick={() => count.set(count.get() + 1)}>+1</button>
    </div>
);

document.body.append(app);
// later: unmount(app) runs its cleanups, unbinds its Signals and removes it
```

- **`Signal.computed(calc)`** returns a `ComputedSignal`: its value is `calc()`, and it is recalculated whenever a `Signal` that `calc` read changes. It finds its dependencies again on every run, so branches stay correct. It's read-only (`set` throws); call `dispose()` when you're done with it.
- **`onCleanup(node, fn)`** registers a cleanup for `unmount(node)` to run.
- The runtime is at `@n3rdw1z4rd/core/jsx-runtime` (and `/jsx-dev-runtime`); TypeScript and Vite find it from `jsxImportSource`. smoke-ui is ESM-only.

### Components (`@n3rdw1z4rd/core/smoke-ui/components`)

Themeable controls bound to `Signal`s (formerly `@n3rdw1z4rd/smoke-ui-components`): `Panel`, `Row`, `Slider`, `Checkbox`, `Toggle`, `Choices`, `NumberField`, `SeedField`, `Button`, `Stat`, `Section`, `Vec3Group`, `Tabs`, dialogs (`Sheet`, `ask`, `confirmBox`, `alertBox`), dockable windows (`DockHost`, `Dock`, `DockLayout`) and scroll/drag on number fields (`scrubNumbers`). Every style is a `var(--smoke-*)` token, and `setTheme()` changes them.

```tsx
import { Signal } from "@n3rdw1z4rd/core";
import { Panel, Slider, Checkbox } from "@n3rdw1z4rd/core/smoke-ui/components";

const speed = new Signal(5), paused = new Signal(false);

document.body.append(
    <Panel title="Sim">
        <Slider label="speed" signal={speed} min={0} max={10} />
        <Checkbox label="paused" signal={paused} />
    </Panel>
);
```

See [its README](src/smoke-ui/components/README.md) for theming, docks, sheets and number fields; `npm run demo:components` serves the demo pages.

### Node graph editor (`@n3rdw1z4rd/core/smoke-ui/node-graph`)

The editor for `@n3rdw1z4rd/core/graph` documents (formerly `@n3rdw1z4rd/smoke-ui-node-graph`): nodes as DOM, wires as SVG, inline widgets, selection, groups, subgraphs, a code editor for every node, undo / redo, autosave, and evaluation in a Web Worker (`@n3rdw1z4rd/core/smoke-ui/node-graph/worker`). Its stylesheet is `@n3rdw1z4rd/core/css/node-graph.css`. Its code panel uses CodeMirror, an optional peer dependency: install `codemirror`, `@codemirror/lang-javascript`, `@codemirror/theme-one-dark` and `@codemirror/view` to edit node code (the rest of the editor works without them). See [its README](src/smoke-ui/node-graph/README.md).

The optional stylesheet (reset + dark defaults) is shipped as plain CSS:

```ts
import "@n3rdw1z4rd/core/css/main.css";
```

## Development

```
npm run build          # tsdown -> dist/: ESM (one file per module), CJS (index + three), .d.ts / .d.cts
npm test               # regression tests (run in Node)
npm test -- astar      # also draws the visual A* demo in the terminal
npm test -- astar 1234 # the demo with a given seed (each run logs the seed it used)
npm run test:browser   # WebGL tests in your browser: serves a test page and opens it (refresh to re-run)
npm run test:browser:headless   # same tests in headless Chrome/Chromium via playwright-core (installed Chrome, or set CHROMIUM_PATH)
npm run docs           # API reference (TypeDoc) -> docs/index.html; npm run docs:watch regenerates on change
```
