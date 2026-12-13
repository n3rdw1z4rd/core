# Voxels

`buildVoxelGeometry(voxels, options)` meshes voxels into one three.js geometry. Faces between solid voxels are culled, faces that look the same are merged into larger quads (greedy meshing), and every vertex gets ambient occlusion. The output is deterministic: the same voxels always give the same buffers.

<Demo name="voxels" height="360px" />

<<< @/examples/voxels.tsx

## Voxel sources

It meshes any `VoxelSource`: something with `get(x, y, z)`, `forEach()`, and a `defaultValue` that means empty.

- **`Map3D`** (main entry point): sparse and unbounded, any number per cell. Empty is -1.
- **`VoxelVolume`** (main entry point, no three.js needed): a dense box, one byte a cell. 0 is empty and 1–255 are palette indices, the same values as MagicaVoxel's `.vox` files. `width`, `height` and `depth` run along x, y and z, so with three.js's Y up, height is up.
- **A view** onto part of either, to mesh one chunk of a bigger model.

```ts
import { VoxelVolume } from "@n3rdw1z4rd/core";
import { buildVoxelGeometry } from "@n3rdw1z4rd/core/three";

const model = new VoxelVolume(64, 64, 64);
model.fill({ x: 0, y: 0, z: 0, width: 64, height: 1, depth: 64 }, 1);

// one 32³ chunk: faces against the rest of the model are culled, and it's shaded as part of it
const chunk = buildVoxelGeometry(model.view({ x: 0, y: 0, z: 0, width: 32, height: 32, depth: 32 }), { palette });
```

A voxel's value is its index into `palette`, an array of `0xRRGGBB` numbers (`buildColorPalette()` makes one). Use a material with `vertexColors: true`.

## An editable model

`VoxelMesh` is a mesh that rebuilds itself: `set()` voxels, then `update()` rebuilds once, however many changed.

```ts
import { VoxelMesh } from "@n3rdw1z4rd/core/three";

const model = new VoxelMesh({ palette: [0xff0000, 0x00ff00], bounds: { width: 16, height: 16, depth: 16 } });
scene.add(model);

model.set(0, 0, 0, 1);
model.update();
```
