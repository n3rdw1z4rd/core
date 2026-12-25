# Core Modeler

Core Modeler is a small model editor: one model at a time (a few meshes, their armature, their materials and animations), not whole scenes. It opens model files and Unity packages, and exports glTF, OBJ and STL.

**[Open Core Modeler](https://n3rdw1z4rd.github.io/core/modeler/)** in your browser: nothing to install.

::: info Still being built
See the [design](https://github.com/n3rdw1z4rd/core/blob/main/src/modeler/DESIGN.md) for what's built. Import, view, export, editing meshes and materials, and UVs work now; rigs and animations come next.
:::

## Opening models

Drop files on the window, or use **File → Open…** (Ctrl+O). The files a model uses come with it: a `.gltf`'s `.bin`, an `.obj`'s `.mtl`, and textures (`.png`, `.jpg`, `.webp`, `.tga`). Models open as `.glb`, `.gltf`, `.fbx` and `.obj` files. A file a model refers to is found next to it, or else by its name, since exporters often write paths from the machine the model was made on.

With a model open, dropping more files asks whether to open them as a model of their own or add them to this one.

### Tabs

Each model opens in a tab of its own, at the top: File → Open…, File → New, and **Open as model** in the Asset Library all make one. A model opened while the tab showing is empty goes into that tab instead.

- **Switching:** click a tab, or use the arrow keys on the tabs. Each tab keeps its model as you left it: what's selected, edit mode, its own undo history, and the view.
- **Changed:** a tab with something to undo shows •.
- **Closing:** the tab's ×, a middle-click on it, or File → Close model. A changed model asks first, since its changes go with it unless it was exported. Closing the last tab leaves an empty one.

## The Asset Library

The Asset Library keeps what you import, between visits, so a pack only needs importing once. **File → Import asset…** (or the library's **Import…** button) saves files into it without touching the model open; dropping a `.unitypackage` on the window does the same.

- **Unity packages** (`.unitypackage`): the library lists the package's prefabs and models in its folders.
- **Model files:** the files picked together are kept together as one import, with their textures.
- **Duplicates:** importing the same files again asks whether to skip them or keep both. Other files of a name already in the library ask whether to replace the old import, keep both (the new one gets " (2)"), or skip it.

**File → Asset Library…** or **Add → From Asset Library…** opens it: the imports and their folders on the left, and what's in the folder picked on the right.

- **Thumbnails:** once the library is open, a picture of each asset is made in the background, a few a second, and kept with it. The bar says how many are left. Until its picture is ready, a card shows its format.
- **Search:** words must all be found, in an asset's name, its path or its import's name. `*` and `?` are wildcards (`rock*`, `crate_0?`), `-word` leaves out what matches (`-lod`), and `/…/` is a regular expression.
- **Filters and order:** prefabs or models, a file format, and name, date added or size. **Compact** shows rows instead of cards. The filters, order and layout are kept for next time.
- **Picking:** a click picks one asset. Ctrl+click (⌘+click on a Mac) adds or takes one away, Shift+click picks a run, and Ctrl+A picks everything shown.
- **Add to model** (or a double-click) puts what's picked beside what's open, or starts a model with it. **Open as model** opens it in place of the model open.
- **Export…** saves what's picked as `.glb`, `.gltf`, `.obj` or `.stl`. Several assets come as one `.zip`, with a folder for each.
- **Remove…** (or Delete) takes what's picked out of the library; an import left with nothing in it goes too. **Remove import…** takes out the import picked on the left.

A prefab comes with its materials and textures, as Unity shows it; a model file alone comes at the scale Unity imports it with, with the materials in the file. Nested prefabs and prefab variants aren't read yet: the Notes section lists them, and anything else the import couldn't bring across.

The library lives in the browser's storage for the site (IndexedDB); the desktop app keeps its own. Clearing the site's data empties it.

## Adding and arranging objects

**File → New** starts an empty model. **Add** (Shift+A) puts a shape at the origin: a plane, cube, circle, UV sphere, ico sphere, cylinder, cone or torus, at Blender's sizes. With no model open, it starts one; in edit mode, the shape goes into the mesh you're editing, selected.

| | |
|---|---|
| Move, rotate, scale | G, R, S, as in edit mode: X, Y or Z constrain, type a number, click or Enter applies, Esc cancels |
| Duplicate | Shift + D: copies, then moves them |
| Delete | X or Delete |

### The mirror modifier

**Object → Mirror modifier → Add mirror**, or **Add mirror** under Modifiers in the properties, mirrors a mesh across its own X axis while you model one half, as Blender's Mirror modifier does. In the properties:

- **X, Y, Z:** which axes it mirrors across (through the object's origin).
- **Clipping:** in edit mode, vertices on the mirror line stay on it, and nothing crosses it.
- **Merge:** joins the vertices on the mirror line with their mirror.
- **Apply** makes the mirrored half real; **Remove** takes the mirror away.

Exports have the mirror applied, so you can keep modelling half and export the whole thing.

## Moving around and selecting

The keys are Blender's. **Edit → Preferences…** (Ctrl + ,) says how the view moves with what you're using, and changes it:
- **I'm using:** Mouse (scrolling zooms), Trackpad (two fingers orbit, Shift + two fingers pan, a pinch zooms) or Auto (the default), which tells them apart by itself. The note under it says what the last scroll was.
- **Orbit with:** the middle button (as in Blender) or the right one, where the middle button pans.
- **Speed** for orbiting, panning and zooming, and **invert** for the zoom direction and orbiting up and down.

These are kept for next time, and the UV view follows them too.

**Preferences → Keys** lists every shortcut by where it works: General, Object mode, Edit mode and the UV view. Click a key and press a new one to change it (Esc cancels); **+** adds another key, **×** takes one away, **↺** puts a command's keys back, and **Reset keys** puts them all back. A key two commands share is marked. The search box finds a command by name or key. Changes are kept for next time, and the menus show them.

| | |
|---|---|
| Orbit | middle-drag, Alt + left-drag, or two fingers on a trackpad |
| Pan | Shift + middle-drag, Alt + Shift + left-drag, or Shift + two fingers |
| Zoom | the mouse wheel, a pinch, or Ctrl + middle-drag |
| Fly | hold the right mouse button, then WASD; Q and E go down and up, Shift goes faster |
| Front, right, top | numpad 1, 3, 7 (with Ctrl: back, left, bottom) |
| Perspective / orthographic | numpad 5 |
| Frame the selection | numpad `.`, or F |
| Frame the model | Home |
| Select | click; Shift + click adds or takes away |
| Select all, none, invert | A, Alt + A, Ctrl + I |
| Hide, hide the others, show all | H, Shift + H, Alt + H |
| Material, solid, wireframe | Z goes through them (or the buttons at the top right) |
| Play the first animation | Space |

The outliner lists the model's objects: click one to select it, double-click to frame it, F2 to rename it, and the eye hides it. The properties on the right show the selected object, the model's counts (meshes, vertices, triangles, materials, textures, bones), its materials and their textures, its animations (with a play button each), and the import's notes.

## Edit mode

Tab edits the selected mesh: its vertices, edges and faces are drawn over it, and clicks and boxes select them. Tab again goes back to object mode; the mesh keeps its selection for next time. The Object and Edit buttons at the top do the same.

| | |
|---|---|
| Edit mode / object mode | Tab |
| Select vertices, edges, faces | 1, 2, 3 (or the buttons at the top) |
| Select | click; Shift + click adds or takes away |
| Box select | left-drag; with Shift it adds, with Ctrl it takes away |
| Select all, none, invert | A, Alt + A, Ctrl + I |
| Select linked | Ctrl + L: everything connected to what's selected |
| X-ray | Alt + Z: see and select through the mesh |
| Frame the selection | numpad `.` (F fills, in edit mode) |
| Undo, redo | Ctrl + Z, Ctrl + Shift + Z (or Ctrl + Y) |

To change the mesh (also in the **Mesh** menu):

| | |
|---|---|
| Move, rotate, scale | G, R, S: then move the pointer, and click or press Enter to apply (Esc or right-click cancels) |
| … along an axis | X, Y or Z while moving (again to free it); Shift + X, Y or Z: across that axis |
| … by a number | type it while moving: metres, degrees or a factor (`-` flips it) |
| … in steps | hold Ctrl: 0.1 m, 5°, 0.1 |
| Extrude | E: the selected faces, moving along their normal (N, X, Y, Z constrain), or else the selected edges; Esc takes it back |
| Inset faces | I: a rim inside the selected faces; move towards their middle, or type a width in metres |
| Bevel edges | Ctrl + B: a strip of face along each selected edge; move away from them, or type a width in metres |
| Loop cut | Ctrl + R: point at an edge, and the ring of quads across it shows where it cuts; the wheel or a number sets how many cuts; click to cut |
| Fill | F: a face across selected open edges round a hole, or through 3 or 4 selected vertices |
| Delete | X or Delete: the selected vertices, edges or faces, as the select mode picks (with the faces on them) |
| Merge at center | M: the selected vertices into one |
| Merge by distance | Mesh → Merge by distance: selected vertices closer than 0.1 mm |
| Tris to quads | Alt + J: joins selected triangles in pairs, where the pair is flat and not across a UV seam |
| Recalculate outside | Shift + N: turns the selected faces so each part faces outward |
| Shade smooth, auto smooth, flat; flip | Mesh → Normals: in edit mode the selected faces, in object mode the selected meshes. Auto smooth keeps edges sharper than 30° hard |
| Show face normals | View → Show face normals: a short line from each face, the way it faces |

Without X-ray, only what you can see is selected: a box around a cube selects its front, not its back. The properties show how many vertices, edges and faces are selected, and whether the mesh is closed. Each change is one step of undo, and exports have it.

Quads in OBJ and FBX files arrive as two triangles each, so their diagonals show as edges: Alt + J joins them again.

## Materials

The Material section of the properties shows the selected mesh's material slots, Blender's way:

- **Slots:** a mesh has one or more slots, each holding a material. + adds a slot with a new material (Material.001, …); − removes the slot picked, and its faces take the slot before it. The menu beside them puts another material of the model in the slot, a new one, or a copy of this one.
- **The material:** its name, colour, metalness, roughness, emission and its strength, opacity (see-through below 1), alpha clip (for leaves and fences), and Both sides.
- **Textures:** a base colour, normal, roughness, metalness, occlusion and emission map each, loaded from a `.png`, `.jpg`, `.webp` or `.tga` file, or taken off with ×.
- **A material per face:** in edit mode, Assign gives the selected faces the slot picked; Select and Deselect pick its faces. Each slot shows how many faces have it.

Each change is one step of undo; dragging a slider is one step, not one per move. A material used by several meshes changes on all of them. Exports keep every slot: glTF and OBJ write a material each.

## UVs

In edit mode, the UV menu (or U) gives the selected faces UVs:

| Tool | What it does |
|---|---|
| Unwrap | flattens the faces, cut open along seams and the selection's edge, keeping their angles (least squares conformal maps, as Blender's Conformal) |
| Smart UV project | projects faces along the ways they face (66° apart at most); each set of faces that touch is an island |
| Cube projection | projects each face along the side of a cube it faces most |
| Project from view | the faces as the view sees them, fitted to the square |
| Pack islands | fits the selected faces' islands into the square, each turned to take the least room, keeping their sizes to one another |

All but Project from view pack the islands into the 0–1 square, with a small margin between them.

**Seams:** select edges, then UV → Mark seam (or Clear seam). Seams are drawn red, and Unwrap cuts along them: a cube needs seams around its lid and down one side to open flat. A closed part with no seam can't be flattened, so Unwrap projects it as Smart UV project does, and the status bar says so. UV → Seams from islands marks seams where the selected faces' islands meet. Seams are kept with the mesh.

**The UV view** (UV → Show the UV view, or the same in View; each UV tool opens it) shows the edited mesh's UVs beside the 3D view, over the base colour texture of the selected faces' material. The mouse wheel or a pinch zooms; a middle drag, Alt and a drag, or two fingers on a trackpad pan; Home or Frame shows the whole square.

### Editing UVs

The faces selected in the 3D view are the ones the UV view edits; the others are drawn faintly. Their corners are selected in the UV view, apart from the mesh's selection, and with the pointer over the view its keys are the UV view's:

| To | Do |
|---|---|
| Select a corner (or a face) | click it; Shift + click adds or takes away |
| Select in a box | drag; Shift adds, Ctrl takes away |
| All, none, invert | A, Alt + A, Ctrl + I |
| Select an island | L (the one under the pointer), Ctrl + L (those with something selected) |
| Move, rotate, scale | G, R, S: X or Y keeps to an axis, a typed number is the amount (UV units, degrees, a factor), Ctrl snaps; a click or Enter applies, Esc or a right click cancels |
| Pin, unpin | P, Alt + P |
| Frame the square | Home |

A corner selected picks the others at the same point, so islands stay joined as they move. Pinned corners are red: Unwrap keeps them where they are, fitting the island between them (with one pin, the island is moved to it), and doesn't pack their islands. The 3D view shows a change as it happens.

Each change is one step of undo, a UV selection too, and exports have the UVs.

## Armatures and posing

Bones are drawn as Blender's octahedral bones, see-through and in front of the model, since they usually sit inside the meshes they move. A selected armature's bones are orange.

- **Add → Armature** adds one bone, a metre tall, at the origin.
- **Pose mode:** Shift+Tab, or Ctrl+Tab in the desktop app (a browser keeps Ctrl+Tab for its own tabs), with an armature selected, or a mesh it moves. The toolbar's **Pose** button and Edit → Pose mode do the same.
  - Click a bone to select it; Shift+click adds or takes away. A selects all of the armature's bones, and Alt+A none.
  - G, R and S move, turn and scale the selected bones, with the same axes and typed numbers as objects. The meshes they skin follow.
  - Alt+G, Alt+R and Alt+S clear the location, rotation or scale back to the rest pose. For bones that skin a mesh, that's the pose it was bound in, where the mesh isn't deformed, even if the file was saved posed.
  - Tab, Shift+Tab, or picking something that isn't one of its bones goes back to object mode.
- **Edit mode** (Tab with an armature selected, or from pose mode) changes the armature's rest pose, as Blender's does. The bones stand at rest, and the meshes they skin stay where they are while you work.
  - The bones meet at **joints**, drawn as dots: a bone's head, and its tip, where the bones connected to it start. Click a joint to select it, or a bone to select both its ends; Shift+click adds or takes away, and a drag selects in a box. A selects all, Alt+A none, Ctrl+I inverts.
  - G, R and S move the selected joints. Every bone with a joint that moves points from its head to its tip again, keeping its roll as near as it can; moving the joint between two connected bones moves both.
  - **E** extrudes a new bone from each selected tip, connected to it, and moves its tip. **Shift+A** (or Add → Bone) adds a bone a metre tall at the armature's origin. **X** deletes the bones whose two ends are selected: their children go to the bone above, and so does any weight they had in a skin.
  - Each change is one step of undo. Tab goes back to object mode: the bones as you left them become the rest pose, and any pose goes back on from there.
- **Exports** keep the bones, the skin and the pose.

Coming next: parenting a mesh to an armature with automatic weights, then weight painting.

## Exporting

**File → Export**, or **Export .glb** at the top right. With objects selected, each format asks whether to export only them.

| Format | What's in it |
|---|---|
| glTF binary (`.glb`) | one file: meshes, materials, textures, skins and animation clips |
| glTF (`.gltf`) | the same, as a `.gltf` with its `.bin` and textures beside it |
| OBJ | a `.obj` with each mesh in its place (skinned ones as posed now), a `.mtl` of its materials, and their textures as `.png` |
| STL | the meshes' triangles, for 3D printing: binary or ASCII, one file or one per mesh |

STL export turns the model Z-up and multiplies it by 1000 by default, because game models are in metres and Y-up, and slicers read STL as millimetres and Z-up. It can also keep the size as it is, or scale the model to a height you give.

Where the browser can ask where to save (Chromium-based browsers, and the desktop app), one file gets a save dialog and several go into a folder you pick. Elsewhere one file downloads, and several download as a zip.

## The desktop app

The same modeler as a desktop app (Windows, macOS and Linux), with its own window and settings, apart from Core Editor's. It updates itself from the web modeler above. Installers come from the **modeler desktop** workflow in core's repository (Actions → modeler desktop → Run workflow), as artifacts of the run. The macOS build isn't signed: open it the first time with right-click → Open.

## From a clone

The modeler app is `apps/modeler` in core's repository:

```bash
npm run modeler            # the web modeler, served with live reload
npm run modeler:build      # the web build -> apps/modeler/dist
npm run modeler:desktop    # the desktop app, staged -> apps/modeler/desktop/stage
```

`npx electron apps/modeler/desktop/stage --no-update` runs the staged desktop app. `npm run modeler:desktop -- --package` also makes an installer for the system you're on, in `apps/modeler/desktop/out`.

## As a library

`@n3rdw1z4rd/core/modeler` is the modeler as a library: `createModeler(element)` mounts all of it. Its parts work without the UI, to open and convert models in your own tools:

```ts
import { ModelLibrary, exportObj, exportStl } from "@n3rdw1z4rd/core/modeler";

const library = new ModelLibrary();
const [path] = library.addFiles([{ name: "crate.fbx", bytes }]);
const model = await library.openFile(path);
const stl = exportStl(model, { height: 50 }); // { "crate.stl": Uint8Array }
```

`exportGlb` and `exportGltf` need a browser, since three's exporter reads textures through a canvas. See the [API reference](/api/@n3rdw1z4rd/core/modeler/).
