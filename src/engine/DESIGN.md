# Engine and editor: design

A game engine built from core, `@n3rdw1z4rd/core/engine`, and a game editor built on it,
`@n3rdw1z4rd/core/editor`. Both use three.js. A 2D game is a 3D scene seen through an
orthographic camera.

This is the plan agreed before any code. Change this file when a decision changes.

## Ground rules

- **The editor uses only core.** It depends on the engine, and the engine depends on the rest of
  core. Neither adds a runtime dependency that core doesn't already have (three.js stays a peer
  dependency).
- **core changes are separate.** When the engine or editor needs something core lacks, it gets
  its own branch off `main` and its own pull request. The `engine` branch picks it up after it's
  merged. Engine and editor work never changes core's existing modules in passing.
- **The engine and editor grow together.** The editor is the engine's first real user, and its
  best demo.
- **Versions are bumped by hand,** by the maintainer, never in these pull requests.

## Packages and folders

| Path | What it is | Published |
|---|---|---|
| `src/engine` | the runtime: loop, edit/play mode, built-in components, script components, assets, projects, the player | `./engine` |
| `src/editor` | the editor as a library: `createEditor(element, options)` mounts all of it | `./editor` |
| `apps/editor` | the editor app: page, Electron main file, electron-builder config | no |

Both entry points are ESM-only, like smoke-ui's. Neither is imported by core's main entry point.

## The engine

### Built on `World`

core has two ECSes: the integer-based `ECS` in the main entry point, and `World` in `./three`.
The engine uses `World`, because only it has component schemas, change events and scene
serialization (`SceneDoc`), which the editor needs. Position, rotation and scale live on the
three.js object, so there is no transform component.

### Edit and play: the animate field

All components run normally in both modes. The runtime adds an `animate` field to every
component type (default on, saved with the scene, shown as a checkbox in the inspector):

- **Edit mode:** a component's `update` and `fixedUpdate` run only while its `animate` is on.
  Untick it for things that shouldn't act while you edit, such as player control or AI.
  Systems have an `animate` flag too.
- **Play mode:** everything runs. Changing mode restarts every component, so the game starts
  from the scene as it is.

(This replaced an earlier design where each component type declared a run level, `ambient` or
`play`.)

The runtime owns the loop: a fixed timestep for what needs one (physics), a variable one for the
rest, pause, and time scale.

### Three kinds of component, one interface

The runtime treats all three the same: a name, a schema of fields, and hooks
(`start`, `update`, `stop`).

1. **Built-in,** written in TypeScript in the engine:
   - mesh (primitives first, glTF in milestone 6)
   - light
   - camera: the game's camera, separate from the editor's
   - particles
   - animation
   - audio
   - physics (milestone 7): rigid bodies and colliders, behind an optional peer dependency
2. **Script components:** an ES module, written in the editor:

   ```js
   export const fields = { speed: { type: 'number', default: 2 } };
   export function update(entity, self, ctx) { entity.rotation.y += self.speed * ctx.dt; }
   ```

   The project stores the source. The engine compiles it at load from a `data:` URL, using
   core's `graph/script.ts` (its `hooks` support exists for this), so exported games need no
   build step.
3. **The graph view of a script** (milestone 5): not a third kind, but another way to see and
   edit a script component (see below).

Components are created in the editor and saved with the project. Scripts run with the page's
privileges, which is fine for your own projects.

### Visual programming: the graph view

Brought back for milestone 5 in a smaller form than first planned: no separate graph
component, but a **Code | Graph** toggle in the script editor. A graph is another way to write a
script, for those who don't write code, and switching views shows the code it makes.

- **Graph → code** always works (`graphToCode`): fields from the field nodes, and an `update`
  that does the action nodes (Change transform, Change field) top to bottom, each under its
  `when` input. The graph doesn't run itself: core's evaluator isn't used, the code is.
- **The graph is kept** in a comment at the end of the script, with a hash of the code it made
  (`joinScript`, `splitScript`): if the code is still that code, switching back shows the graph
  exactly as it was.
- **Code → graph** works for a subset (`codeToGraph`): `description`, literal `fields`, and an
  `update` of `const`s, `if`/`else` and assignments to the transform or the fields, from
  expressions over fields, `ctx.dt`/`ctx.time`, input actions, maths, comparisons and logic.
  Anything else is refused with its line, and the editor keeps the code (or goes back to the
  kept graph, if asked).
- **Dataflow only:** no events or execution wires. In an ECS, a component's data is its state;
  "pressed this frame" is a value from the Input node.
- **Built-in components** are TypeScript in the engine, not scripts, so they have no graph.

Later, maybe: nodes for other components on the entity, spawning prefabs and removing entities,
a library of ready-made components, and an interactive tutorial that walks through making one.

### Projects

A project is a folder:

```
project.json          name, start scene, settings (below), component list, asset list
scenes/*.scene.json   SceneDoc
components/*.js       script components
prefabs/*.json        EntityDoc lists
assets/…              models, textures, audio
```

### Assets

Files the project uses that aren't text it writes itself: models (`.glb`, `.gltf`), textures
(`.png`, `.jpg`, `.webp`) and audio (`.mp3`, `.ogg`, `.wav`). They live under `assets/`, and
`project.json` lists them (`assets: ["assets/robot.glb", …]`).

- **Reading them:** a `ProjectSource` can also read a file's bytes (`readBytes`). When a project
  loads, the runtime reads every listed asset and gives each a `blob:` URL, so three's loaders
  read them like any URL, and a `.gltf`'s own files (its `.bin` and textures, also listed) are
  found relative to it.
- **Using them:** components name an asset by its path. Those fields have an `asset` kind
  (`model`, `texture` or `audio`), so the inspector offers a list of the project's assets of that
  kind instead of a text box.
- **`Model`:** a glTF model, with an optional animation clip that plays while it animates.
- **`Audio`:** a sound, played in play mode (on start, or from a script), optionally from the
  entity's position (`positional`) and looping.
- **Textures:** `Mesh` gets a `texture` field.

### Prefabs

A prefab is an entity and everything under it, saved to `prefabs/<Name>.prefab.json` (its
`EntityDoc`s, the root first, at the origin). `project.json` lists them (`prefabs: [...]`).

- **In the editor:** **Save as prefab…** on an entity; **Add → Prefab** places a copy in front of
  the camera.
- **From a script:** `ctx.runtime.spawn('Tree', { position })` makes a copy while the game runs.
- **Copies aren't linked** to start with: editing the prefab doesn't change copies already
  placed. Linked prefabs, with overrides, may come later.

### Unity packages

A `.unitypackage` is a gzipped tar. Each asset is a folder named by its GUID, holding `pathname`
(its path in the Unity project), `asset` (the file) and `asset.meta`. Reading one needs only the
browser's `DecompressionStream` and a small tar reader, so there's no new dependency.

What importing one does:

- **Models** (`.fbx`, `.obj`, `.glb`, `.gltf`) and **textures** (`.png`, `.jpg`, `.tga`) become
  assets, under `assets/<package>/…` with their Unity paths. FBX needs `Model` to read `.fbx`
  (three's `FBXLoader`); TGA needs `TGALoader` for textures.
- **Materials** (`.mat`, Unity's YAML) give each model its textures: a material's main texture
  (`_MainTex`, `_BaseMap` or `_BaseColorMap`) by GUID, and its colour.
- **Prefabs** (`.prefab`, YAML) become prefabs: their GameObjects and Transforms become entities,
  and each MeshFilter and MeshRenderer becomes a `Model` showing that mesh with its material's
  texture. Rigidbodies and colliders become `RigidBody` and `Collider`. Unity's other
  components (scripts, lights…) are skipped and listed.
- **Units and axes:** Unity is left-handed and Y-up; three.js is right-handed and Y-up, so
  positions and rotations are mirrored on Z. FBX files are often in centimetres, so Unity's import
  scale (from the model's `.meta`) is applied.
- **A preview first:** the editor lists the package's prefabs and models, with a search, and
  imports the ones you tick, with the materials and textures they use.
- **Done in 6c:** FBX and TGA, material assets (`.material.json`), `Model`'s `part` and
  `material`, the package reader, Standard and URP materials, and old-format prefabs (Unity
  before 2018.3). **Not yet:** nested prefabs and variants (`PrefabInstance`), which need the
  FBX's node tree and Unity's modifications applied to it; scenes; animations.

Synty packs (the first target) mostly use one atlas texture for a whole pack, shared by FBX models
and simple prefabs, which suits this well.

### Physics

[Rapier](https://rapier.rs), through its `-compat` builds, which carry their wasm inside the
JavaScript: the editor, exported games and other Vite projects need no wasm plugin.

- **An optional peer:** `@dimforge/rapier3d-compat` (and `rapier2d-compat` for 2D), loaded with a
  dynamic `import()` the first time a scene has a body or collider. A game without physics never
  loads it. In the editor it's a chunk of its own, fetched as soon as a scene has physics (so the
  first Play doesn't wait for it).
- **On the main thread,** not in a worker as in apparatus: scripts run in the ECS on the main
  thread, and they need to read velocities and contacts in the same step. Rapier is fast enough
  for the games this is for. A worker could come later behind the same components.
- **Play mode only:** in edit mode bodies stay where they were placed (physics would move them
  and the scene would save where they fell). Play builds the Rapier world from the scene; Stop
  frees it. The components have no `update` hooks, so the editor shows no Animate switch on them.
- **Components:** `RigidBody` (dynamic, kinematic or fixed; mass, damping, gravity scale, rotation
  locks, CCD) and `Collider` (box, sphere, capsule, cylinder, cone, sized like `Mesh`; centre,
  friction, bounciness, sensor). A collider belongs to the body on its entity or the nearest parent
  with one, as in Unity; with none, it's fixed. A body's mass is shared by its colliders by volume.
- **The step:** a runtime system with `fixedUpdate`, after the components' own, so forces a script
  adds count in that step. Before it, kinematic bodies take their entity's pose, and any body whose
  entity was moved (a script, the gizmo) is moved there; after it, dynamic bodies move their
  entities.
- **Exported games:** `player.js` leaves Rapier out; a game with physics also gets `physics.js`
  (Rapier as a classic script, 3D or 2D as the project's physics is), loaded first.
- **Settings:** 3D or 2D, and gravity, in project settings (a Physics tab).
- **2D:** the same components and `ctx.physics`, on Rapier 2D: bodies move on X–Y and turn about
  Z; an entity keeps its Z and any tilt. Shapes are their outlines on the plane (a cylinder side
  on is a rectangle, a cone a triangle; hull and mesh are flattened). One `Physics` drives either
  Rapier: they differ only in vectors (`{x, y}`) and rotations (an angle).

**M7, in three PRs:**

1. **3D bodies and colliders** (done): the above.
2. **Scripts and the editor** (done): `ctx.physics` (raycasts, forces and impulses, velocity,
   contacts), the `collisionStart`/`collisionEnd` hooks, the graph view's nodes for them, collider
   outlines in the editor, mesh and convex hull colliders from the entity's `Mesh` or `Model`, and
   Unity's colliders and rigid bodies in the import. Collision layers are still to come.
3. **2D** (done): Rapier 2D on the X–Y plane behind the same components, chosen in project
   settings, with flat collider outlines in the editor and its own `physics.js` in exported games.

Joints come after.

### The player

A prebuilt bundle from `./engine` that loads a project and runs it in `play` mode. An exported
game is the player plus the project.

## The editor

### Layout

- **The game view:** full screen, the world running in edit mode, seen through the
  editor camera. A few panels sit on top: a toolbar (play/stop, save, settings), the scene
  hierarchy, and assets.
- **Selecting an entity** (click it in the view, or in the hierarchy): an inspector slides out
  over half the screen. It lists the entity's components, with fields built from each schema
  using smoke-ui controls, plus add and remove. The camera centres the entity in the other half
  (`EditorCamera`'s insets and `fit`).
- **Editing a script as a graph:** the script editor's Graph view puts core's node graph editor
  in that half of the screen.
- **Moving things:** a move/rotate/scale gizmo, probably three's `TransformControls` add-on.
- **Undo and redo** from the start: every edit is a command, applied through `World` and its
  events.
- **Desktop only:** mouse and keyboard, a large screen. No phone layout.
- **Later, a file tree:** the project's files (scenes, components, assets, prefabs) in the bottom
  half of the left side, under the hierarchy, like Godot's FileSystem dock.

### Edit and play

- **Edit mode:** components with `animate` on run. Edits go to the live world and mark the project unsaved.
- **Play:** the editor takes a snapshot (`world.serialize()`), then everything runs. The
  panels can be hidden, so you're in the game.
- **Stop:** the editor restores the snapshot, then reapplies the edits you made during play,
  from the undo history. The gameplay goes back to where it started; your tweaks stay, marked
  unsaved.

### Editor camera

- **Fly mode:** hold the right mouse button and fly with WASD, Q/E for down and up. The scroll
  wheel sets the speed; Shift goes faster.
- **Orbit:** around a target, as `EditorCamera` does now.
- **F** frames the selected entity.
- **Game camera:** a toggle to look through the game's own camera.

Fly mode goes into core's `EditorCamera`, as its own core pull request, because any three.js
app can use it.

### Settings

One modal (smoke-ui's `Sheet` and `Tabs`), with two sides:

- **Editor settings,** saved on this machine:
  - camera: fly speed, mouse sensitivity, invert Y
  - editor keys
  - autosave
  - recent projects
  - updates: check now, and the running version
- **Project settings,** saved in `project.json`:
  - general: name, start scene
  - rendering: background colour, environment and fog, pixel ratio
  - input map: an editor for core's `ActionMap` (`toJSON`/`load`), where you click an action and
    press a key to bind it
  - physics: gravity (M7)
  - export

## Web and desktop

### One build, two ways to run it

- **Web:** the editor's web build is published with the docs site, at
  `https://n3rdw1z4rd.github.io/core/editor/`. It's a demo that opens on a bundled sample project,
  already running, and it's where versions are hosted. `buildManifest()` writes its
  `version.json`.
- **Desktop:** core's Electron shell (`createDesktopApp`), with `update.site` pointing at the web
  build. The app downloads newer builds on start, as crumbledeep does. Only changes to the shell
  itself need a new installer.

### Storage

The editor saves through one interface with two implementations:

- **Folders on disk,** through the File System Access API: the desktop app, and Chrome/Edge on
  the web. A project is a real folder, so git works on it.
- **Browser storage** (OPFS), with zip import and export: Firefox and Safari, which can't open
  folders, and the demo.

### Export

- **Web:** a static folder or zip: `index.html`, `player.js` (the engine and three.js, a classic
  script built with the editor app) and `game.js` (the project's files). Classic scripts and no
  fetches, so it also runs opened from disk. The web editor downloads a zip; the desktop app writes
  a folder. Assets go in `game.js` too, as base64, so it still needs no fetches.
- **Desktop (later):** an installer needs electron-builder, which can't run inside the app. The
  editor would export the web build plus an Electron project, packaged by one command or a
  workflow.

### Desktop builds in CI

- A workflow started by hand, with tick boxes for Linux, Windows and macOS, as in crumbledeep.
- It runs on GitHub's own runners, which are free for a public repo, macOS included.
- It never runs on `pull_request`.

## core pull requests this needs

Each is its own branch off `main`.

1. **An update site with a path:** the updater accepts `https://host/path`, so builds can come
   from GitHub Pages (`…/core/editor`). Still HTTPS only, plus localhost for tests.
2. ~~**Remembered folder access**~~: not needed. Tested in Electron 45 with core's shell: after a
   restart `queryPermission()` says `prompt`, but `requestPermission()` is granted at once, with
   no dialog or click. The editor asks again when it reopens a folder; in Chrome on the web the
   same request shows the browser's prompt, from the Recent list's click.
3. **Fly mode in `EditorCamera`.**

## Milestones

1. **Engine core:** the project and scene model, the loop with edit/play modes, built-in mesh, light and
   camera, script components, and the player.
2. **Editor shell:**
   - the running view, hierarchy, select and inspect with the half-screen camera
   - the gizmo, add/remove/edit components
   - undo, edit/play with snapshot and replay
   - save and load, storage
   - the settings modal
3. **Writing components:** the script editor (CodeMirror, compiling as you type), and creating,
   editing and deleting script components.
4. **Export:** the web export (zip on the web, folder on the desktop).
5. **The graph view:** Code | Graph in the script editor (see Visual programming).
6. **Assets and prefabs:**
   - **6a, assets:** binary files in projects, importing them in the editor, the `Model` and
     `Audio` components, textures on `Mesh`, and assets in exported games.
   - **6b, prefabs:** saving an entity and its children as a prefab, placing it in scenes, and
     spawning it from scripts.
   - **6c, Unity packages:** importing a `.unitypackage` (see below).
7. **Physics:** Rapier 3D and 2D: rigid bodies, colliders, physics for scripts (see Physics).
8. **Files:** a file tree under the hierarchy (split, folding), several scenes per project, and
   opening, placing, dragging, renaming and deleting files, with what uses them following.
   Renames and deletions are saved with Save. Not yet: folders of your own, moving files, and
   showing a file in the system's file manager (a desktop folder is reached through a handle
   that has no path).

The web demo and the desktop app come with milestone 2: the docs build publishes the editor, and
the desktop workflow packages it.
