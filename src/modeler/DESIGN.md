# Modeler: design

The Modeler, `@n3rdw1z4rd/core/modeler`, is a small model editor built from core: a minimal
Blender for what a solo game developer needs to create, edit, rig and animate one model. It
works on one model at a time (a few meshes and their armature), never on whole scenes. Importing
Unity packages is one way to bring a model in.

Like the Core Editor, it runs on the web (GitHub Pages, `/core/modeler/`) and as its own desktop
app.

This is the plan agreed before any code. Change this file when a decision changes.

**Status:** milestones 1 (import, view and export), 2 (the editable mesh, and edit mode's selection) and 3 (the mesh tools: transforms, extrude, inset, loop cut, bevel, fill, merge, delete, normals, primitives, objects and the mirror modifier) are built. Milestone 4 (materials and UVs) is next.

## Ground rules

- **The modeler uses only core.** It adds no runtime dependencies. three.js stays a peer
  dependency; its `examples/jsm` loaders and exporters are fine, because they ship with three.
- **Core changes go in separate PRs.** Anything outside `src/modeler` and `apps/modeler`
  (`package.json` exports, `src/three`, `src/smoke-ui`, `src/electron`, shared UI moved out of
  `src/editor`) gets its own branch off `main` and its own PR. The `modeler` branch picks it up
  once it's merged.
- **Leave the editor alone.** Another line of work is changing `src/editor/editor.tsx`, so the
  modeler touches it only where it must, with one-line edits.
- **The maintainer bumps versions by hand,** never in these PRs.

## Decisions

| Question | Decision |
|---|---|
| Remove the editor's Unity import, or share it? | **Share.** `src/engine/unity.ts` stays in `./engine`. The editor keeps its import, and both apps use the same library. |
| Export formats | **glTF** (`.gltf` with `.bin` and textures beside it, and `.glb`), **OBJ** and **STL** (for 3D printing). More formats can come later. |
| Formats to read | `.unitypackage`, `.fbx`, `.glb`, `.gltf` and `.obj`. Not UE4: `.uasset` is proprietary and changes between versions, and Synty's Unity packs already contain the FBX files. |
| Keymap | **Blender-like**: Tab for object and edit mode, 1/2/3 for vertex/edge/face, G/R/S, X/Y/Z to constrain to an axis, E for extrude, I for inset, Ctrl+R for loop cut, and so on. The panels and look can still follow Godot. |
| Modifiers, shape keys, sculpting | A mirror modifier with the mesh tools (milestone 3). Shape keys with animation (milestone 6). Subdivision, array, LODs and **sculpting come later**, after milestone 6. |
| Branch | **`modeler`**, off `main`, kept apart from `engine`. |
| Desktop app | **Core Modeler**: host `modeler`, its own `userData` folder (`Core Modeler`), and updates from `https://n3rdw1z4rd.github.io/core/modeler`. The maintainer picks the icon. |

## Packages and folders

| Path | What it is | Published |
|---|---|---|
| `src/modeler` | the modeler as a library: `createModeler(element, options)` mounts all of it | `./modeler` |
| `apps/modeler` | the app: page, `main.ts`, `vite.config.ts`, the Electron `desktop/` folder | no |

`./modeler` is ESM-only, like `./editor`. Core's main entry point doesn't import it.

## The Asset Library

What's imported (File → Import asset…, or a dropped `.unitypackage`) is kept between visits in
`asset-library.ts`, and shown in a large modal (`library-sheet.tsx`): the imports and their folders
on the left, a grid of the folder's assets on the right, as in voxel-editor's library.

- **Storage:** IndexedDB `n3rdw1z4rd-modeler-library`, with three stores: `imports` (one per
  package or set of files picked together), `assets` (the prefabs and models in them, indexed by
  import) and `files` (each import's bytes, keyed `<importId>/<fileName>`). The details are apart
  from the bytes so the list opens quickly. It's behind `LibraryStore`, with an in-memory store
  for tests and for browsers without storage. Modeler-only for now; the Core Editor could read the
  same database later.
- **Duplicates:** each import has a SHA-256 of its contents (of each file, for loose files). The
  same hash asks Skip or Keep both; the same name with other contents asks Replace, Keep both or
  Skip. `crypto.subtle` is only there in secure contexts, so a plain-JS SHA-256 stands in.
- **Opening an asset** reads its import's files again (a package once a session) and opens the
  prefab or model as before.
- **Browsing (part 2):** a search with voxel-editor's rules (`library-search.ts`), filters by kind
  and format, an order, a compact view (kept in localStorage, the search isn't), picking several,
  and exporting them (a zip, a folder each) or removing them. Removing an import's last asset
  removes the import, with its files.
- **Thumbnails (part 3):** `thumbnails.ts` draws each asset at 256 px, lit as the view is,
  from the side most of its faces point to (Unity prefabs face -Z once mirrored), with both
  sides of faces drawn, after its textures have arrived. One at a time, in the background, once
  the library is opened, taking turns with the user's own use of the model library; kept in a
  `thumbs` store (IndexedDB version 2) and removed with their assets. A fresh WebGL context
  every 24 pictures lets go of what the models put on the GPU without disposing anything the
  open model may share. One that fails shows its format, and is tried again next visit.
- **Later:** one library shared with the Core Editor (on the web the two apps are on one site,
  so one IndexedDB; the desktop apps keep separate data), and an "Edit in modeler" button in the
  editor's inspector that adds the model to the library and opens it in the modeler.

## Milestones

1. **App shell, import, view and export.** Details below.
2. **The editable mesh**, and edit mode with vertex, edge and face selection.
3. **Mesh tools:**
   - move, rotate and scale
   - extrude, inset, loop cut, bevel, merge, delete and fill
   - normals and smoothing
   - primitives
   - a mirror modifier

   Then, before milestone 4: the Asset Library (below), and **model tabs**: several models open
   at once, one per tab in the modeler, each with its own undo history, selection and edit-mode
   state. The Asset Library then opens a prefab into a new tab and leaves the current model as
   it is.

   Tabs are done this way: the modeler keeps one viewport and one `EditMode`, and a tab not
   showing holds what's put aside: its selection, `EditMode.suspend()` (the mesh edited, the
   select mode and its `History`, which `EditMode.history` then stops being) and the view
   (`ModelViewport.viewState()`). Switching puts the showing tab aside and resumes the other.
   Mirror modifiers stay in one map, keyed by mesh, and are drawn again for the tab shown.
   Opening a model goes into the tab showing if it's empty (no model, or a new one with no
   objects and nothing to undo), otherwise into a new tab.
4. **Materials and UVs:** PBR materials, textures, a material per face, unwrapping and a UV view, then UV editing.
5. **Armature and skinning:** bones, parenting a mesh to the armature, and automatic weights, then weight painting.
   - **Bones and pose mode (built):** bones are drawn as octahedra (`BoneView`), see-through and
     in front, and picked on screen by their length. A bone's tail is its length along its own +Y
     (bones the modeler makes, and Blender's), else its first child bone, else half its parent's
     length. Pose mode (Shift+Tab; Ctrl+Tab in the desktop app) turns the object-mode G, R and S on
     to the selected bones. Alt+G, Alt+R and Alt+S clear to the rest pose, noted per bone when a
     model is shown (`captureRest`): for a skinned bone, its bind pose, from the inverse bind
     matrix; for the others, the pose it was opened in. Lengths and rest poses are kept beside the
     bones, not in `userData`, which glTF export would write out. Add → Armature makes one bone.
   - **Armature edit mode (built):** `ArmatureEdit` edits the rest pose as joints (a bone's head
     and tail; a connected child's head is its parent's tail), in world space. Entering stores
     each bone's pose as a change of its rest pose and stands the bones at rest; leaving makes
     the bones as they stand the rest pose and puts each change back on. While editing, each
     skin's inverse bind matrices follow the bones (keeping `boneWorld × inverse` as it was), so
     meshes don't move. A moved bone points from head to tail and keeps its roll by projecting
     its old X axis; the others keep their world matrices. Deleting gives a bone's skin weights
     to the nearest bone kept above it, renumbering `skinIndex`, and refuses if there is none.
     Undo steps are snapshots (`snapshotArmature`): bones with their parents, rest poses, pose
     changes and lengths, and each skin's skeleton, inverses and skin attributes. They put back
     right in either mode.
   - **Next:** Ctrl+P with automatic weights, then weight painting.
6. **Animation:** a timeline, keyframes on bones and objects, several clips per model, a dope sheet, then curves and shape keys.

After these: subdivision and array modifiers, LODs, sculpting, other export formats, a right-click
menu, and the Asset Library shared with the Core Editor (with "Edit in modeler" in its inspector).

Undo and redo run through every milestone, following `src/editor/history.ts`.

## The model document

The modeler edits a **`ModelDoc`**, its own document, separate from the engine's `SceneDoc`:

- objects in a tree, each a mesh, an armature or an empty, with a transform and a pivot
- materials
- animation clips

The meshes stay three `BufferGeometry`, which is what the view draws and the exporters write. A
mesh is read into the editable mesh below when edit mode starts on it, and (from milestone 3,
when the mesh can change) written back when it's changed.

### The editable mesh (milestone 2)

three's `BufferGeometry` is a render format with no topology, and core has no half-edge or
similar structure, so the modeler brings its own. It will be **BMesh-like**, as in Blender:
vertices, edges, faces, and one **loop** per face corner.

- **Loops hold the per-corner attributes:** UVs, normals and colours.
- **Vertices hold position and skin weights.**
- **Why not plain half-edge:** game meshes such as Synty's are often non-manifold, and their
  vertices are split wherever a UV seam or a hard edge runs. Plain half-edge copes badly with
  both. BMesh's radial loop cycles handle non-manifold edges.
- **Import:** weld the vertices that share a position, and keep the splits on the loops.
- **Export:** split them back into a `BufferGeometry`.

That makes import → edit → export lossless, so imported models stay usable after editing. The
round trip gets tests of its own.

As built (`src/modeler/mesh.ts`, `EditMesh`):

- **Arrays of indices**, not objects: positions, each vertex's edges (its disk), each edge's
  loops (its radial cycle), each face's loops in order. Fast to build for a 24k-triangle mesh
  (about 80 ms) and simple to snapshot for undo.
- **Which attributes go where:** position, `skinIndex`, `skinWeight` and morph positions with the
  vertex; everything else (normals, UVs, colours, tangents, morph normals) with the loop.
- **Welding** joins vertices with the same position and the same vertex data, exactly (no
  tolerance), so nothing moves.
- **Kept as read:** the attributes' array types and normalized flags, groups and their order,
  morphs, and triangles that are degenerate once welded (kept apart, written back as they were).
- **Triangles stay triangles:** a quad read from OBJ or FBX arrives as two triangles, so its
  diagonal is an edge. Joining triangles into quads is a tool for milestone 3.
- **Selection** (vertices, edges, faces, and the mode) lives on the edit mesh and is flushed as
  Blender does: faces with all their vertices selected are selected, and the reverse.
- **Links back** to the geometry it was read from (`source`), so edit mode draws the vertices
  where the mesh shows them (skinned, morphed) and picks faces with three's raycast.

### Edit mode (milestone 2)

- **Tab** edits the active mesh (`src/modeler/edit-mode.ts`, `EditMode`). The edit mesh is
  kept per geometry while the modeler runs, so the selection is there again next time, and is
  shared by meshes that share a geometry, as Blender's linked duplicates are.
- **Drawing and picking** (`src/modeler/edit-view.ts`, `EditView`): vertices as points, edges as
  lines, selected faces tinted. The mesh's depth is drawn again, pushed back a little, so its
  own elements show over it, and elements behind it don't. Picking reads that depth once per
  click or box, so hidden elements aren't picked. X-ray (Alt+Z) shows and picks through it.
  Other objects don't hide the edited mesh's elements.
- **Playback stops** on entering, so the mesh is in its rest pose; the elements are where the
  mesh shows them then.
- **Undo** is `src/editor/history.ts`'s `History`, imported (it depends only on `Signal`).
  Entering and leaving edit mode, the select mode and every change of selection are undoable.
  Object mode's selection isn't, yet.

### Mesh tools (milestone 3)

Milestone 3 comes in parts, one PR each:

1. **Transform and cleanup (built):** G, R and S as Blender's (following the pointer, X/Y/Z
   along a world axis, Shift+X/Y/Z across it, a typed number, Ctrl for steps, click or Enter
   applies, Esc or right-click cancels), delete by select mode (X), merge at center (M) and by
   distance, and tris to quads (Alt+J).
2. **Extrude and inset (built):** E extrudes the selected faces as one region (a wall of quads
   round it) and moves it along its normal (N constrains to it, X/Y/Z as G does), or else the
   selected edges into a strip, moving freely. I insets the selected faces' region: a rim of
   quads of one width all round. New faces' normals are worked out flat once they have a
   shape. Cancelling either takes the whole step back, unlike Blender, which leaves the
   extruded copy in place.
3. **Loop cut, bevel and fill (built):**
   - **Loop cut** (Ctrl+R) previews the ring of quads across the edge under the pointer; the
     wheel or a typed number sets the cuts. Faces where the ring ends get the new vertices in
     their edge, so nothing opens. There's no edge slide after the cut yet (Blender's second
     step); G moves the new loop.
   - **Bevel** (Ctrl+B) is one segment: a strip along each edge, a face at a corner where
     three or more bevelled edges meet or a strip ends among more than three faces, and a
     strip's end runs through the vertex where the edges carry straight on. It stops at the
     width where a new vertex would pass the middle of its edge. It needs edges between two
     faces, ending at vertices with one fan of faces round them (not on an open edge). More
     segments (rounded bevels) come later.
   - **Fill** (F) makes a face across selected open edges going once round a hole, or through
     3 or 4 selected vertices, facing the way of the faces around it. F frames in object mode
     only; numpad . frames in both.
4. **Normals and smoothing (built):** Mesh → Normals, on the selected faces in edit mode or on
   every face of the selected meshes in object mode (one undo step for them all).
   - **Shade smooth** gives each vertex one normal, the angle-weighted mean of its faces'.
     **Auto smooth (30°)** does that only across edges that bend less than 30°, as Blender's
     Shade Auto Smooth; sharper edges stay hard. **Shade flat** gives each face its own.
   - **Recalculate outside** (Shift+N) first turns the faces so neighbours agree (across each
     edge, the two faces go opposite ways round it), then each connected part faces out: by its
     signed volume when closed, else so the face farthest from its middle faces away from it.
   - **Flip** turns faces over, normals with them.
   - View → Show face normals draws a short line from each face in edit mode.
5. **Primitives and objects (built):**
   - **Add** (Shift+A): plane, cube, circle, UV sphere, ico sphere, cylinder, cone and torus, at
     Blender's default sizes, at the origin (there's no 3D cursor yet). Each is built straight as
     an edit mesh (`buildPrimitive`), with quads, UVs and normals, and handed to edit mode
     (`EditMode.adopt`), since reading its geometry back would give triangles. With no model
     open, it starts one; in edit mode, the shape goes into the mesh (`EditMesh.append`), unless
     the mesh has skin weights or shape keys. New shapes share one grey material.
   - **Move, rotate and scale objects** (G, R, S in object mode) about the middle of their
     origins, with the same constraints and typed numbers as in edit mode
     (`EditMode.transformObjects`, from `PointTransform.worldMap`). Scaling a turned object
     along a world axis can't shear it: it keeps the nearest scale and rotation.
   - **Duplicate** (Shift+D) copies objects with meshes of their own, then moves them; Esc takes
     the copy back too. Armatures and skinned meshes aren't duplicated until rigging.
   - **Delete** (X or Delete) removes objects and what's under them, not bones, and not bones a
     skinned mesh still uses. File → New starts an empty model.
6. **The mirror modifier (built):** Object → Mirror modifier, or Add mirror in the properties,
   as Blender's: across the mesh's own X, Y and/or Z, through its origin.
   - **Shown live, not stored in the mesh:** the viewport draws a mirrored copy for each mix of
     the axes (`ModelViewport.setMirror`), sharing the mesh's geometry and material, so it
     follows every edit at no cost. Clicking a copy picks its mesh; Home frames copies too.
   - **Clipping** (in the properties): in edit mode, a vertex on the mirror plane stays on it as
     it moves, and none crosses it (`EditMode.clipAxes`).
   - **Exports have it applied**, and merged (each vertex within 1 mm of the plane joined with
     its mirror); the mesh itself stays half until **Apply**, which bakes it in
     (`EditMesh.mirror`). At the seam, smooth corners get a normal along the plane, so the halves
     meet smoothly; faces in the plane aren't doubled. Each change, Apply included, is one undo
     step.
   - Not for skinned meshes or meshes with shape keys yet (rigging, milestone 5). Tangents
     aren't flipped. The settings live while the modeler runs; saving them with the model
     comes with a project file.

How the edits work (`EditMesh` and `EditMode.modify`):

- **Changes of the elements build the mesh again** (`EditMesh.rebuild`) from a list of faces:
  simple, and the indices stay packed. Fast enough: tens of milliseconds for a 24k-triangle mesh.
- **Writing back:** after each change the edit mesh is written into the mesh's own geometry
  (`BufferGeometry.copy`), so the view, the counts and exports have it, and meshes sharing the
  geometry change together.
- **While a transform runs**, only the moved vertices' positions are written, to each of their
  split vertices in the geometry (`EditMesh.source`); the whole mesh is written once it applies.
- **Normals after a move:** corners at a vertex that had the same normal get a new shared one
  (the angle-weighted mean of their faces'), so smooth stays smooth and hard edges stay hard.
  Tangents aren't worked out again.
- **Undo** keeps a copy of the edit mesh before and after each change. Simple, and fine for the
  sizes the modeler is for; a 24k-triangle mesh is a few MB a step.
- **Skinned meshes** are edited in their rest pose: the vertices move in the mesh's own space.

### Materials (milestone 4, part 1)

`materials-panel.tsx` draws the properties' Material section and makes its changes.

- **Slots** are three's: a mesh's `material` is one material, or an array of them, and the
  geometry's groups say which triangles draw with which. The edit mesh keeps a slot per face
  (`faceMaterial`); once a mesh has more than one slot it's written `grouped`, a group per slot.
- **Undo:** adding and removing slots go through `EditMode.modifyMeshes`, so the faces and the
  `material` array change in one step. Assign is an edit-mode `modify`, Select a selection
  `change`. A property change is a `PropertyChange` command; changes with the same label to the
  same material merge, so a slider's drag is one step.
- **New materials** are `MeshStandardMaterial`s named as Blender names them (Material,
  Material.001, …), unique in the model. Shapes added with Shift+A share one per model, as Blender's
  default material.
- **Textures** load with three's `TextureLoader`, or `TGALoader` for `.tga`, in sRGB for colour
  maps and linear for the rest, repeating, and flipped as the model's other textures are (glTF's
  aren't, FBX's are), so both kinds of model take them the right way up.
- Materials that aren't PBR (Phong, Lambert, from FBX and OBJ) show what they have.

### UVs (milestone 4, part 2)

`uv.ts` works on the edit mesh's `uv` corner attribute (`ensureUVs` adds it, 0 on every corner,
degenerate triangles' too). `uv-view.ts` draws it.

- **Seams** are a set of edges on the edit mesh. They go through clones (undo), rebuilds (kept by
  their vertices) and the geometry: `toGeometry` writes them in `userData.modelerSeams`, as pairs
  of the geometry's vertices, and `fromGeometry` reads them back, so leaving edit mode keeps them.
- **Islands:** faces joined across edges that aren't seams. Inside an island, corners are joined
  into points across edges that don't cut it, so a seam that goes only part way (a dart) opens
  the island along it.
- **Unwrap** is least squares conformal maps (Lévy et al. 2002): two rows per triangle, two points
  pinned (the furthest apart), solved by conjugate gradients on the normal equations with a Jacobi
  preconditioner, starting from a flat projection. The result is turned the right way (it can
  come out mirrored) and scaled to the island's area, so islands keep their sizes to one another.
  An island with no open edge or seam is projected as Smart UV project does.
- **Smart UV project:** directions from the largest faces' normals, each 66° from the others,
  then averaged over the faces nearest each, twice. **Cube projection** uses the six axes.
- **Packing:** each island turned to its smallest box (from its hull's edges), lying wide, then
  put in rows, tallest first, at the width (of a few tried) that leaves the smallest square. The
  margin is of the square that comes out, so it packs twice.
- **The UV view** is a 2D canvas. v goes up, or down for a texture that isn't flipped (glTF's), so
  the texture is the right way up. It draws again when the edit mesh, its selection or the undo
  history changes.

### Editing UVs (milestone 4, part 3)

`uv-edit.ts` (`UVEditor`) selects and transforms UVs in the UV view.

- **The UV selection** is a set of corners (loops) on the edit mesh, `uvSelected`, apart from the
  mesh's selection, as Blender's UV editor has it with sync off. It's part of `MeshSelection`, so
  `EditMode.change` makes each change an undo step. Only the faces selected in the 3D view are
  edited. Picking a corner picks the others at the same point (same vertex, same UV), so islands
  stay joined.
- **Pins** are corners too, `uvPinned`. A rebuild keeps both sets, finding the corners again by
  their vertex and UV. Unwrap with two pins or more on an island solves with all of them fixed
  (and doesn't turn, scale or pack it); with one, the island is unwrapped as usual and moved to it.
- **G, R, S** take the pointer over the window until a click, Enter, Escape or a right click (the
  other keys wait, as with the 3D view's tools). While it runs, `EditMode.preview` writes the
  geometry with no undo step, so the 3D view shows it; at the end, the corners go back and
  `EditMode.modify` makes the change, one step.
- **Keys** go to the UV view while the pointer is over it (as Blender sends keys to the area under
  the pointer); the others (Tab, U, undo) go on to the modeler.

## Milestone 1 in detail

### The app

- `apps/modeler/` copies `apps/editor/`'s shape:
  - `index.html` and `main.ts`, which calls `createModeler`
  - `vite.config.ts`, with the same aliases to core's source and a build manifest
  - `desktop/main.ts` and `desktop/build.mjs`
- `package.json`: `exports["./modeler"]`, and the npm scripts `modeler`, `modeler:build` and
  `modeler:desktop`. They go on the `modeler` branch with the app, not in a core PR first,
  because that's how `./editor` came in (with the editor shell, `005c84b`). On `main` alone
  they'd point at nothing, and the Pages build would fail.
- `docs.yml` builds it into `docs/.vitepress/dist/modeler` (`MODELER_OUT`).
- `modeler-desktop.yml` is the same as `editor-desktop.yml`, for the modeler.

### The UI (smoke-ui)

- **Viewport:** three.js with core's `EditorCamera`, moving as Blender's does (middle-drag
  orbits, Shift pans, the wheel zooms, Alt+left-drag for touchpads, numpad views,
  frame-selected on numpad `.`). Material, solid and wireframe shading, a room environment for
  PBR materials, and a ground grid whose cells follow the zoom (1 m, 10 cm, 1 cm…), since Synty
  props are a few centimetres across. Picking is a raycast on the model: `pickEntity` works on
  a `World`, which the modeler doesn't have.
- **Outliner:** the model's objects, as a tree. The selection (Shift+click adds) is a list,
  the last one active.
- **Properties:** the selected object's transform, mesh stats (vertices, triangles, materials)
  and materials. Read-only in milestone 1.
- **Import notes** for anything the importer couldn't bring across.
- **Animation:** if the model has clips, a list of them with play and pause. Editing them is
  milestone 6.
- **Menu:** File → Open / Import / Export, plus dropping files on the window.

### Import

- **Loose files:** `.fbx`, `.glb`, `.gltf` with its `.bin` and textures, and `.obj` with its
  `.mtl`. Dropped or opened together, so that relative paths resolve.
- **`.unitypackage`:**
  1. `readUnityPackage`, then `unityContents`.
  2. The package is saved into the Asset Library (below) rather than opened. Its prefabs and
     models are opened from there; the view is the preview. The old Package panel stays in the
     code, behind `ModelerOptions.packagePanel`, in case it's wanted again. The editor's
     `chooseUnityImport` dialog stays in the editor, because this is a different UI.
  3. `importUnity` gives assets and `PrefabDoc`s.
  4. A headless engine `Runtime` builds them, so the engine's model and material loading
     (`.mat` → material, FBX unit scale, mirrored Z) is reused rather than written again. It
     defines only the `Model` kind: a prefab's colliders and bodies stay as data, so Rapier
     isn't bundled (with all the built-ins the web build was 8.6 MB; with this, 0.87 MB).
  5. Once its models have loaded, the built hierarchy is copied into a `ModelDoc`: plain three
     objects, with the engine's components removed and materials and textures resolved. The
     group each `Model` component makes is folded into its entity.
- **Model files** (loose, or a Unity package's model alone) are read with three's loaders
  directly, not through the engine's `Model` component, which keeps its animation clips to
  itself. The files they refer to are found next to them, or else by file name, since FBX
  files often hold absolute paths from the artist's machine. A Unity model alone gets the
  scale Unity imports it with (`unityModelScale`).
- **Large packs:** the Synty pack (648 prefabs and 605 FBX files in 45 MB) has to stay
  responsive. The list stays virtual at 2000 items, as the editor's is, and only the chosen
  items are parsed.

### Export

- **glTF** (`GLTFExporter`, from three's examples):
  - `.glb`: one file
  - `.gltf`: the JSON, with its `.bin` and textures beside it. They're written into a folder
    where a folder can be picked, and otherwise as a zip, with core's `zip`.
  - Exports meshes, materials, textures, skins and animation clips.
- **OBJ** (`OBJExporter`): geometry, UVs and normals.
  - three's exporter doesn't write a `.mtl`, so the modeler writes one itself, with the textures
    beside it.
  - Skinned meshes are exported in their current pose.
- **STL** (`STLExporter`), for 3D printing:
  - binary by default, with ASCII as an option
  - one file for all the meshes, or one per mesh
  - Skinned meshes are exported in their current pose.
  - Two options, because printers differ from game engines:
    - **Units:** game models are in metres, and slicers read STL as millimetres. Offer a scale
      (×1000 by default, or a target height).
    - **Up axis:** slicers are Z-up and three is Y-up, so turn the model to Z-up by default.
- **Selection:** export the whole model, or only the selected objects.
- **Saving:** with the File System Access pickers (`showSaveFilePicker`, and
  `showDirectoryPicker` for a `.gltf` folder) where there are any, as the editor's folder
  storage does (`src/editor/store.ts`). That covers Chromium and the desktop app. Elsewhere, a
  download (a zip for `.gltf`). Core's `desktop` bridge needs nothing new.

### Core PRs milestone 1 needs

- **The zip writer in core's main entry point** (n3rdw1z4rd/core#44): `src/editor/zip.ts` →
  `src/zip.ts`, so the modeler doesn't pull in the editor to save a `.gltf` as a zip.

Nothing else so far. A core PR is added here if milestone 1 turns out to need one.

### Done when

- The web build serves at `/core/modeler/`, and the desktop app stages and runs.
- These work, each with a test:
  - a `.unitypackage` from the test fixture opens, shows its contents, and opens a prefab with
    its materials
  - loose `.fbx`, `.glb`, `.gltf` and `.obj` files open
  - each export format writes a file that three's own loader reads back with the same meshes,
    vertex counts and materials. For STL, the vertex counts and the bounds after scaling.
- The user's Synty pack imports and previews; the user checks this by hand.
- The usual checks are clean: `npx tsc --noEmit -p .`, `npm test`,
  `npm run test:browser:headless`, `npm run build`, `npm run editor:build`,
  `npm run modeler:build` and `npm run docs:build`.
