# Core Editor

Core Editor, the game editor, is built on the engine: the game runs full size, with a few panels on top. Pick an entity and the inspector slides out over half the screen, while the camera frames the entity in the other half.

**[Open Core Editor](https://n3rdw1z4rd.github.io/core/editor/)** in your browser: nothing to install. It opens the last project you worked on, or the first time a sample project, kept in memory; **Save as…** keeps it in the browser's storage.

::: info Still being built
This is milestone 2 of the [design](https://github.com/n3rdw1z4rd/core/blob/main/src/engine/DESIGN.md).
:::

## The desktop app

The same editor as a desktop app (Windows, macOS and Linux): projects are folders on disk, and it reopens the last one at start. It updates itself from the web editor above, so it's always the version published there. Installers come from the **editor desktop** workflow in core's repository (Actions → editor desktop → Run workflow), as artifacts of the run. The macOS build isn't signed: open it the first time with right-click → Open.

## From a clone

The editor app is `apps/editor` in core's repository:

```bash
npm run editor            # the web editor, served with live reload
npm run editor:build      # the web build -> apps/editor/dist
npm run editor:desktop    # the desktop app, staged -> apps/editor/desktop/stage
```

`npx electron apps/editor/desktop/stage --no-update` runs the staged desktop app (`--no-update` keeps it on the build you just made). `npm run editor:desktop -- --package` also makes an installer for the system you're on, in `apps/editor/desktop/out`.

## Edit and play

While you edit, the game keeps running underneath: every component animates, unless you untick **Animate** on it in the inspector (do that for player control, AI and anything else that shouldn't act while you edit; see [the engine](/engine/)). **Play** (Ctrl+Enter) runs everything, starting each component afresh, and looks through the scene's camera. Physics only runs in play: a `RigidBody` stays where you put it while you edit, and falls when you press Play. Colliders are drawn as outlines, green, or yellow for sensors (**Show colliders** in Settings turns them off).

**Stop** puts the game back as it was when you pressed Play, then makes again the edits you made while playing. So you can tune a value while the game runs and keep it; the project shows as unsaved (a • after its name).

## Moving around

| | |
|---|---|
| Fly | hold the right mouse button, then WASD; Q and E go down and up, Shift goes faster, the wheel sets the speed |
| Orbit | Alt + drag |
| Pan | middle-drag |
| Zoom | the wheel |
| Frame the selection | F, or double-click it in the hierarchy |
| The game's camera | C, or the eye button |

## Editing

| | |
|---|---|
| Select | click it in the view or the hierarchy. × or Esc closes the inspector and keeps the selection; Esc again deselects |
| Inspector | I or Enter opens it again, as do clicking the selected entity or double-clicking it in the hierarchy |
| Move, rotate, scale | the gizmo; W, E and R switch it |
| Rename | F2 in the hierarchy, or the name at the top of the inspector |
| Parent | drag it onto another entity in the hierarchy |
| Duplicate | Ctrl+D |
| Delete | Delete |
| Undo, redo | Ctrl+Z, Ctrl+Shift+Z |
| Save | Ctrl+S |
| Settings | Ctrl+, or the ⚙ button |

The inspector shows the entity's transform and each of its components, with their fields. Fields update while the game runs. **Add component** lists the built-in components and the project's scripts. A component whose script doesn't compile is kept and saved as it is, but can't be edited until it does.

## Writing components

A script component is a small JavaScript module (see [script components](/engine/#script-components)). To write one:

- **New:** **Add component → New component…** in the inspector makes one and adds it to the selected entity. **Project → Components → New component…** makes one without adding it.
- **Edit:** the **‹›** button on a script component in the inspector, or **Project → Components** and its name. The script editor opens in the right half of the screen, with the entity still framed in the other half.
- **Live:** the script compiles a moment after you stop typing. If it compiles, the change runs in the scene straight away: components of it keep their values, and new fields appear in the inspector. If it doesn't, the error shows under the code and the last version that compiled keeps running.
- **Save:** scripts are saved with the project (Ctrl+S works in the code too). A script that doesn't compile is saved as you left it, and can be fixed after reopening.
- **Delete:** the bin in the script editor's header takes the component out of the project. Components of it on entities stay, as saved, but don't run.

Esc closes the script editor.

### Code or graph

**Code | Graph** in the script editor's header shows the same script either as code or as a node graph, for writing components without writing code. It's one script either way: each change in the graph is turned into its code, compiled and running as you go, and switching to Code shows the code it made, which is a good way to learn what the nodes do.

- **Nodes:** values, the component's fields (each one a setting in the inspector), time, input (pick one of the project's input actions: pressed, held, let go, how far), the entity's position, rotation or scale, maths and logic. **Change transform** and **Change field** nodes are what the component does each frame, top to bottom.
- **Adding nodes:** double-click or right-click empty space, or press <kbd>A</kbd> while the graph has the focus. Drag from a pin to wire it. A node switched off (its power button, or <kbd>M</kbd>) is left out of the code.
- **Keys:** the graph's own (Delete, undo, <kbd>F</kbd> to frame it) work while you're in it; elsewhere the editor's shortcuts work as usual.
- **Kept graph:** a script made in the graph keeps its graph in a comment at its end (the code view doesn't show it), so switching back finds the nodes where you left them.
- **Code by hand:** code written or edited by hand opens as a graph if the graph can show it: fields, the entity's position, rotation and scale, time, input, maths, `if`, and physics (velocity, rays, touching, kicks). If it uses more (a loop, a helper function, another hook such as `start`), the editor says what it can't show and keeps the code; if the script had a kept graph, you can go back to it instead, losing the code's changes since then.

The starter components (Spin, and **New component…**) are written so they open as graphs. Built-in components (Mesh, Light, Camera, Model, Audio) are part of the engine, not scripts, so they open in neither view.

## Files

Under the hierarchy, **Files** lists the project's files by folder: its scenes, components (`components/`), prefabs and assets. Drag the divider between the two to share the height; click **Scene** or **Files** to fold one away. Both are kept for next time.

| | |
|---|---|
| Open | double-click: a scene opens, a component opens in the script editor, a prefab or model is placed in front of the camera |
| Place | drag a prefab or model into the view: it lands where you drop it, on what's under the pointer or on the ground |
| Use | drag an asset onto a field in the inspector that takes that kind, such as `Mesh`'s texture |
| Rename | F2, or **Rename…** in its menu |
| Delete | Delete, or **Delete…** in its menu: it says first what uses the file |
| More | right-click: **New scene…**, **New component…**, **Import assets…**, and for a scene **Start the game here** |

- **Scenes:** a project can have several. Opening another keeps the changes to the one you leave, unsaved, until Save; undo starts again in each. The game starts in the one marked **start**; **open** marks the one you're editing. A new scene has a camera and lights.
- **Renaming** a component renames it on every entity, in every scene and prefab. Renaming an asset changes every field that uses it, in scenes, prefabs and materials. A script that names the old one in its code is pointed out, to change by hand. Files stay in their folders.
- **Deleting** and **renaming** are saved with Save, like everything else: Save deletes the old files.

## Assets

Models, textures and sounds are the project's assets, kept in its `assets/` folder.

- **Importing:** drop files anywhere on the editor, or use **Project → Assets → Import assets…**. A dropped model is also added to the scene, in front of the camera. **Add → Model** adds one of the project's models, or imports one.
- **Using:** fields that take an asset are dropdowns of the project's assets of the right kind, with **Import…** at the end: `Model`'s model, `Mesh`'s texture, `Audio`'s clip. A `Model`'s **Animation** lists the model's clips.
- **Formats:** models are `.glb`, `.gltf` with its `.bin` and textures (import them together), or `.fbx` (import the textures it uses with it); textures are `.png`, `.jpg`, `.webp` and `.tga`; sounds are `.mp3`, `.ogg`, `.wav` and `.m4a`.
- **Replacing:** importing a file with the name of an asset the project has replaces it, after asking; so does **Replace…** in its menu. Everything that uses it reloads.
- **Deleting:** **Delete…** in an asset's menu takes it out of the project. Components that use it show nothing. Save deletes its file.
- **Saving:** imported assets are saved with the project, and exported games include them.

Sounds only play in play mode, so the editor is quiet while you work.

### Unity packages

**Project → Assets → Import Unity package…**, or drop a `.unitypackage` on the editor, imports prefabs and models from one, such as an asset pack from the Unity Asset Store:

- **Choosing:** a window lists the package's prefabs and models, with a search. Tick what you want: the textures and materials they use come with them, under the same folders as in Unity.
- **Prefabs** become the project's prefabs, with Unity's objects as entities and their meshes as `Model` components. Rigidbodies and colliders come across as `RigidBody` and `Collider`. Things it can't bring across (lights, scripts, custom shaders) are listed after the import. One prefab imported is placed in the scene; more are in **Add → Prefab**.
- **Not yet:** nested prefabs and variants from Unity 2018.3 and later, scenes and animations.

## Prefabs

A prefab is an entity and everything under it, kept to place again or to spawn from scripts (`ctx.runtime.spawn("Tree")`, see [prefabs](/engine/#prefabs)).

- **Saving:** **Save as prefab…** in the inspector's **Entity** menu. Its name is a file name (`prefabs/<name>.prefab.json`); saving over a prefab of the same name replaces it, after asking.
- **Placing:** **Add → Prefab** puts a copy in front of the camera, as one undoable step. **Project → Prefabs** lists them, each with **Place in scene** and **Delete…**; so does **Files**, where you can also drag one into the view.
- **Copies aren't linked:** changing or replacing a prefab doesn't change copies already placed.
- Prefabs are saved with the project, and exported games include them.

The **Entity** menu also has **Duplicate** (Ctrl+D) and **Delete**.

## Exporting a game

**Project → Export game…** makes a game that runs on its own, without the editor: a small static site.

```
index.html   the page: the game, full size
player.js    the engine and three.js, prebuilt
game.js      the project: project.json, scenes, scripts, prefabs, assets
physics.js   Rapier (3D or 2D, as the project's physics is), prebuilt: only in games with physics
```

- **On the web,** it downloads as a zip. **In the desktop app,** it asks where, and makes a folder there.
- Open `index.html` straight from disk, or put the files on any static web host (GitHub Pages, itch.io, your own server). Nothing needs building, and no server is needed.
- It exports the project as it is in the editor, unsaved changes included. In play mode it exports the scene as it was when you pressed Play.
- The game runs in play mode, through the scene's primary camera, with the project's settings and input actions.

## Settings

**Settings** (Ctrl+, or ⚙) has five tabs:

- **Editor:** fly speed, look sensitivity, invert look, the grid, collider outlines, and clearing the Recent list. These are the editor's own, kept on this computer.
- **Project:** the project's name and the scene it starts in.
- **Rendering:** background colour, fog, shadows, and the highest pixel ratio the game draws at.
- **Physics:** 3D or 2D (on the X–Y plane; see [2D physics](/engine/#2d-physics)), and gravity, in metres per second² on each axis (default 9.81 down). Collider outlines show the shapes 2D physics uses.
- **Input:** the game's actions. Add an action, name it, then **+ Add binding** and press a key, a mouse button, the wheel or a gamepad button or stick (Escape cancels). Scripts read actions through `ctx.input`, e.g. `ctx.input.isActionPressed("jump")`.

Project settings apply at once and are saved with the project.

## Where projects are kept

- **On the web:** in the browser's own storage. **New project…** asks for a name; **Open project…** lists the projects kept in this browser.
- **In the desktop app:** in folders on disk, so a project is ordinary files that git and other tools work on. **New project…** asks where to put it and for a name, and makes a folder of that name there; **Open project…** opens a project's folder.

At start the editor opens the last project you worked on, or the sample if there's none. Recent projects are listed in the project menu. `createEditor`'s `storage` option picks between the two (`'browser'`, the default, or `'folders'`).

## In your own page

`@n3rdw1z4rd/core/editor` exports the editor itself:

```ts
import { createEditor } from "@n3rdw1z4rd/core/editor";

const editor = createEditor(document.getElementById("app")!);
```

The page should give the element a size (e.g. the whole window). The script editor's graph view is core's node graph editor, whose styles the page loads: `import "@n3rdw1z4rd/core/css/node-graph.css"` (or a `<link>` to it). `editor.session` is the open project, its undo history, the selection and the mode; `editor.viewport` is the view and its camera.
