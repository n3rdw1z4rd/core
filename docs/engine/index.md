# The engine

`@n3rdw1z4rd/core/engine` runs games made of entities and components on three.js. The editor is being built on it, and an exported game runs on it. It needs `three`:

```bash
npm install three
```

<Demo name="engine" height="360px" />

The cube turns while the example is in **edit mode**: its `Spin` component animates. Press **Play** and it bounces too: its `Bounce` component has **animate** turned off, so it waits for play. Press **Stop** and it settles back.

## Edit mode and play mode

Every component runs in both modes: it starts, hears its fields change, and stops. The difference is the per-frame hooks, `update` and `fixedUpdate`:

| Mode | Per-frame hooks run for |
|---|---|
| `edit` | components whose `animate` field is on (the default), and systems whose `animate` isn't `false` |
| `play` | everything |

The runtime adds the `animate` field to every component type, and saves it with the scene, so it's set per component: turn it off for one that shouldn't act while you edit, such as player control or AI. The editor shows it as a checkbox on the component.

`runtime.setMode(mode)` stops every component and starts it again in the new mode, so the game starts from the scene as it is. `runtime.animates(entity, name)` says whether a component's per-frame hooks run right now.

## The runtime

A `Runtime` runs a `World` (see [Scenes and editors](/three/)). Components start and stop by themselves as they're added and removed, as their entities come and go, and as the mode changes.

```ts
import { Runtime, defineBuiltins } from "@n3rdw1z4rd/core/engine";

const runtime = new Runtime();
defineBuiltins(runtime);                     // Mesh, Light, Camera

const cube = runtime.world.create("cube");
runtime.world.addComponent(cube, "Mesh", { shape: "box", color: "#ff4477" });

runtime.update(dt);                          // once per frame (a Player does this for you)
```

Each update reads input, runs the `fixedUpdate`s that are due (at `runtime.fixedStep`, 1/60 s by default), then every `update`, then the systems. `timeScale` speeds time up or slows it down, and `paused` stops it.

A hook that throws stops that one component, and is reported once (on `runtime.on('error', …)`, or the console); the rest of the game keeps running. It gets another chance when the mode changes or its script is redefined.

## Components

All components have the same shape: a type with a schema of fields, a run level, and optional hooks.

| Hook | Called |
|---|---|
| `start(entity, self, ctx)` | it begins running: added, its entity added, the scene loaded, or play began |
| `update(entity, self, ctx)` | every update while it runs |
| `fixedUpdate(entity, self, ctx)` | at the fixed step |
| `changed(entity, self, ctx, field)` | a field was edited, through `world.changed(entity, 'Name', 'field')` |
| `stop(entity, self, ctx)` | it stops running |

`ctx` has `dt`, `time`, `frame`, `mode`, `world`, `runtime`, `input` (the project's actions) and `three` (Vector3, Quaternion, Euler, Color, MathUtils).

### Built-in components

`defineBuiltins(runtime)` defines these, and the two physics components (see [Physics](#physics)):

- **`Mesh`:** a box, sphere, cylinder, cone, capsule, torus or plane, with a colour, an optional texture (an image asset), roughness and metalness.
- **`Light`:** directional, point, spot, ambient or hemisphere. Directional and spot lights shine along the entity's -Z axis.
- **`Camera`:** the game's camera, perspective or orthographic, looking along -Z. The player looks through the one marked `primary`. A 2D game is an orthographic camera.
- **`Model`:** a model from the project's assets: glTF (`.glb`, or `.gltf` with its files) or FBX (`.fbx`, binary or text). It can play one of the model's animation clips, at a speed; the clip plays whenever the component animates (in edit mode too, unless its Animate switch is off). `modelOf(component)` is the loaded scene, `modelAnimations(component)` its clip names. Its `part` shows only one mesh of the model, by name, in the mesh's own space (`modelParts(component)` lists them), and its `material` shows it with a material asset instead of the model's own materials.
- **`Audio`:** a sound asset (`.mp3`, `.ogg`, `.wav`, `.m4a`). It plays in play mode only: on start (`autoplay`), or from a script. With `positional` it's heard from the entity's position, quieter further away. Every sound is heard through the game's camera. A script reaches it as the entity's child named `Audio`: `entity.getObjectByName("Audio").play()`.

The objects they make (the three.js mesh, light, camera) are children of the entity but not entities themselves, so they aren't saved: they're rebuilt from the component when a scene loads.

### Script components

A script component is a plain ES module, compiled at run time:

```js
export const description = "Turns the entity around an axis.";
export const fields = {
    speed: { type: "number", default: 1, step: 0.1 },
    axis: { type: "enum", options: ["x", "y", "z"], default: "y" },
};
export function update(entity, self, ctx) {
    entity.rotation[self.axis] += self.speed * ctx.dt;
}
```

```ts
await runtime.defineScript("Spin", source);
```

Fields use the same field types as any component schema, except that `animate` is taken (the runtime's own field). Defining a script again (an edit) rebuilds its components with the new fields, keeping the values they had. If the new version doesn't compile, `defineScript` throws a `ScriptError` and the old version keeps running.

A script can't import other modules: three.js math comes in as `ctx.three`. Scripts run with the page's privileges, so only run projects you trust.

### Scripts as graphs

The editor can show a script as a node graph (see [Code or graph](/engine/editor#code-or-graph)). The conversions are in the engine:

```ts
import { codeToGraph, graphToScript, graphOfScript, visualNodes } from "@n3rdw1z4rd/core/engine";

const graph = codeToGraph(source, ["jump"]);  // throws a GraphConversionError (with its line) for code it can't show
const script = graphToScript(graph);          // the code, with the graph kept in a comment at its end
const { graph: again, edited } = graphOfScript(script); // the kept graph, unless the code was edited since
```

`visualNodes(actions)` are the graph's node types, for a node graph editor. They don't run: a graph becomes code, and the code runs.

## Physics

Physics uses [Rapier](https://rapier.rs). Two built-in components make a scene physical:

- **`RigidBody`:** makes its entity a body. **Dynamic** bodies are moved by physics: gravity, collisions, forces. **Kinematic** bodies are moved by their entity (a script, an animation) and push dynamic ones out of the way. **Fixed** bodies never move. A dynamic body has a mass (kg), damping, a gravity scale (0 floats), locks for each rotation axis, and continuous collision for fast things.
- **`Collider`:** a shape: box, sphere, capsule, cylinder or cone, or the shape of the entity's own mesh or model: **hull** (its convex hull, for dynamic bodies) or **mesh** (its triangles, exact but for fixed and kinematic bodies only). Primitive sizes follow `Mesh`'s, so a collider with a mesh's shape and size fits it, and the entity's scale scales it; capsules, cylinders and cones can lie along X, Y or Z. It also has a centre, friction, bounciness and a sensor switch (a sensor detects overlaps but doesn't collide). A collider belongs to the body on its entity, or on the nearest parent entity with one, so several colliders on child entities make one body. A collider with no body anywhere above it is fixed.

```ts
const crate = runtime.world.create("crate");
crate.position.y = 4;
runtime.world.addComponent(crate, "Mesh");
runtime.world.addComponent(crate, "RigidBody", { mass: 10 });
runtime.world.addComponent(crate, "Collider");   // a 1 × 1 × 1 box, like the mesh
runtime.setMode("play");                          // it falls
```

- **Play mode only.** In edit mode bodies stay where you put them. Pressing Play builds the physics world from the scene; stopping frees it.
- **The fixed step.** Physics steps once per fixed update ([`fixedStep`](/api/engine/classes/Runtime), 1/60 s), after the components' `fixedUpdate`, so forces a script adds there count in that step. Dynamic bodies then move their entities.
- **Moving a body yourself:** set its entity's position or rotation, and the body is moved there at the next step.
- **Gravity** is a project setting (`settings.physics.gravity`, default 9.81 m/s² down).
- **Rapier** is an optional peer dependency, `@dimforge/rapier3d-compat` (`@dimforge/rapier2d-compat` for 2D). Install the one your game uses: `npm install @dimforge/rapier3d-compat`. It's loaded the first time a scene has a body or collider, so a game without physics never loads it. `physicsOf(runtime)` is the runtime's physics: `bodyOf(entity)` and `colliderOf(entity)` give the Rapier objects while the game runs, and `world` the Rapier world.

### Physics in scripts

`ctx.physics` is the scene's physics. It acts only in play mode: while editing, raycasts hit nothing, velocities are zero and forces do nothing.

```js
export function fixedUpdate(entity, self, ctx) {
    const ground = ctx.physics.raycast(entity.position, { x: 0, y: -1, z: 0 }, 1.1, { exclude: entity });
    if (ground && ctx.input?.isActionJustPressed("jump")) ctx.physics.applyImpulse(entity, { x: 0, y: 5, z: 0 });
}

export function collisionStart(entity, self, ctx, event) {
    if (event.sensor) ctx.runtime.world.remove(entity);   // walked into a pickup's trigger
}
```

- **Raycasts:** `raycast(origin, direction, maxDistance?, { exclude?, sensors? })` gives the first hit, `{ entity, collider, point, normal, distance }`, or `null`. Sensors are skipped unless `sensors: true`.
- **Forces:** `applyForce` and `applyTorque` push for one step (call them in `fixedUpdate`); `applyImpulse` and `applyTorqueImpulse` kick once. All take the entity and a vector, in world space.
- **Velocity:** `velocity`, `setVelocity`, `angularVelocity` and `setAngularVelocity`.
- **Contacts:** `touching(entity)` lists the entities touching its colliders now. The hooks `collisionStart` and `collisionEnd` (`(entity, self, ctx, event)`) run when contact starts and ends, on the collider's entity and on its body's; `event` has `other` (the entity touched), `collider`, `otherCollider` and `sensor` (true when either is a sensor).

The graph view has nodes for these: **Get velocity**, **Ray** (hit and how far, in one of six directions), **Touching** and **Push** (a kick, or setting the velocity).

### 2D physics

Set `settings.physics.dimension` to `"2d"` (**Physics: 2D** in the editor's settings) and the same components run on Rapier 2D, on the X–Y plane. Look at it with an orthographic camera pointing down −Z.

- **Bodies** move along X and Y and turn about Z only. An entity keeps its Z (use it to draw things in front of or behind each other), and any tilt it has.
- **Shapes** are their outlines on the plane: a sphere is a circle, a box a rectangle, a cylinder seen side on a rectangle, a cone a triangle. A capsule, cylinder or cone stands along Y, or lies along X. **Hull** is the convex outline of the entity's mesh, and **mesh** its triangles, both flattened onto the plane (a mesh edge-on to it, like a floor plane facing up, has no 2D shape).
- **In scripts,** `ctx.physics` works the same, with Z left out: a raycast goes along the plane from the origin's Z, `applyTorque` and the turning speed use Z only, and `RigidBody`'s **Lock rotation Z** stops it turning.
- **Gravity** uses X and Y.

Switching between 3D and 2D while the game runs makes the physics world again; bodies carry on from where they are.

Still to come: collision layers and joints.

## Projects

A project is a folder:

```
project.json             name, start scene, scenes, components, assets, settings
scenes/main.scene.json   a scene (World.serialize())
components/Spin.js       a script component
assets/robot.glb         an asset: a model, texture or sound
prefabs/Tree.prefab.json a prefab
```

`loadProject(runtime, source)` reads `project.json`, reads its assets, compiles its scripts, applies its settings (background, fog, input actions) and loads the start scene. A script that doesn't compile is listed in `errors`; its components stay in the scene, as saved, but don't run. An asset that can't be read is listed in `missing`; components that use it show nothing.

Where the files come from is a `ProjectSource`: `fetchSource(url)` for a project on a web server, `memorySource(files, assets)` for one in memory. `newProject(name)` makes the files of a starter project: a camera, two lights, a floor and a spinning cube.

### Assets

`project.json` lists the project's assets (`"assets": ["assets/robot.glb", …]`). While the project runs they're in `runtime.assets`, an `AssetLibrary`: each asset's bytes and a `blob:` URL, by path. A component names an asset by its path, in a field of type `asset`; its `accept` lists the file types it takes, so the editor offers only those.

```ts
runtime.assets.set("assets/robot.glb", bytes);   // add, or replace: components that use it reload
runtime.assets.url("assets/robot.glb");          // a blob: URL, for any three.js loader
runtime.assets.paths("model");                   // the models; also "texture", "audio"
```

A `.gltf` finds its `.bin` and textures among the assets, relative to itself, so import them together.

**Material assets** (`….material.json`) describe how a model looks, as a three.js `MeshStandardMaterial`: colour, texture, normal map, emission, metalness and roughness, opacity and cut-outs. `materialAsset(runtime, path)` is the material, made once and made again when the file or one of its textures changes.

```json
{ "format": "n3rdw1z4rd.material", "version": 1, "color": "#ffffff", "map": "assets/Textures/Atlas.png", "roughness": 0.8 }
```

With `"slots": ["a.material.json", "b.material.json"]` it's several materials, one per material slot of a mesh.

### Unity packages

`readUnityPackage(bytes)` reads a `.unitypackage`, and `importUnity(pkg, { prefabs, models })` turns the prefabs and models named into a project's assets and prefabs, with the materials and textures they use:

- **Paths:** Unity's are kept: `Assets/Pack/Models/A.fbx` is `assets/Pack/Models/A.fbx`.
- **Materials:** a `.mat` becomes a material asset. Unity's Standard and URP Lit shaders are read; other shaders keep their main texture and colour.
- **Prefabs:** each GameObject becomes an entity, and its mesh a `Model` showing that mesh of its FBX (`part`) with its materials. Unity's axes (left-handed) and each model's import scale (from its `.meta` and the FBX's units) are converted. Rigidbodies become `RigidBody`, and box, sphere, capsule and mesh colliders become `Collider` (a convex mesh collider as **hull**); a GameObject's second and later colliders go on child entities. Lights and scripts are skipped, and listed in the result's `notes`, as are colliders switched off.
- **Not yet:** prefabs saved by Unity 2018.3 or later as copies of a model or another prefab (nested prefabs and variants), scenes, and animations.

### Prefabs

A prefab is an entity and everything under it, saved so copies can be placed in scenes or made while the game runs. `project.json` lists them; while the project runs they're in `runtime.prefabs`, by name.

```js
// in a script component: a tree where the player stands
export function update(entity, self, ctx) {
    if (ctx.input?.isActionJustPressed("plant")) ctx.runtime.spawn("Tree", { position: entity.position });
}
```

`runtime.spawn(name, { position, rotation, scale, parent, name })` makes a copy with new ids (`entity` fields inside it point at the copy's own entities) and returns its root. `makePrefab(world, entity, name)` makes one; its root sits at the origin, so copies go where they're put. Copies aren't linked to the prefab: changing the prefab doesn't change copies already made. In the editor, copies spawned while playing go when you press Stop, like the rest of the game.

## The player

`createPlayer(element, source)` runs a project in a page: a canvas that fills the element, a runtime with the built-ins, the project loaded and drawn through its primary camera, in play mode.

```ts
import { createPlayer, fetchSource } from "@n3rdw1z4rd/core/engine";

const player = await createPlayer(document.body, fetchSource("./my-game/"));
player.runtime.setMode("edit");   // or pass { mode: 'edit' }
player.stop();                    // freeze; player.start() resumes
player.dispose();
```

## Exporting

`exportGame(files, { player })` turns a project's files into a game that runs on its own: `index.html`, `player.js` (the prebuilt player, given as `player`) and `game.js` (the project's files, and its assets as base64: `exportGame(files, { player }, assets)`). A game with bodies or colliders (`usesPhysics(files)`) also gets `physics.js`, Rapier prebuilt, given as `physics`; games without physics don't carry it. Both scripts are classic scripts, so the game runs opened from disk as well as from a web host. The prebuilt player is a bundle of `runExportedGame()`, which runs the project `game.js` holds, in play mode, and shows a load error on the page. The editor's **Export game…** does all of this; see [the editor](/engine/editor).
