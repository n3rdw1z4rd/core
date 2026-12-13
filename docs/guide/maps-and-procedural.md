# Maps and procedural generation

## Grids

| Class | Shape | Values | Notes |
|---|---|---|---|
| `Map2D` | sparse 2D, unbounded | numbers | cells holding the default value aren't stored |
| `Map3D` | sparse 3D, unbounded | numbers | the same in 3D, e.g. voxel data; `setArea`, `export` |
| `Tilemap<T>` | sparse 2D | anything | simpler: string keys, no default |
| `VoxelVolume` | dense 3D box | 0–255 | one byte a cell; see [Voxels](/three/voxels) |

```ts
import { Map2D } from "@n3rdw1z4rd/core";

const map = new Map2D();     // empty cells read as -1
map.set(3, -2, 7);
map.get(3.9, -1.5);          // 7: coordinates are floored
map.get(0, 0);               // -1
map.set(3, -2);              // back to empty, and no longer stored
map.forEach((x, y, n) => { /* every stored cell */ });
```

`SpatialPartition2d` and `SpatialPartition3d` bucket entities in a uniform grid over the wrapping unit square (or cube), for finding neighbours without comparing every pair. The particle simulations use them.

## Pathfinding

`findPath(start, goal, cost, options)` is A* on an unbounded grid. `cost(x, y)` says what entering a tile costs, `Infinity` for a wall. The path leaves out `start` and ends on the goal, and the same inputs always give the same path.

<Demo name="pathfinding" height="400px" />

<<< @/examples/pathfinding.tsx

Options: `diagonal` (8-way moves; `cutCorners` lets them pass a blocked side), `adjacent` (stop next to the goal, for attacking or opening it), `partial` (the path to the closest tile found when the goal can't be reached) and `maxNodes` (give up after expanding that many tiles, 10 000 by default).

## Dungeons

`GenerateRooms()` scatters rectangular rooms that don't overlap, joins them with a minimum spanning tree of A* corridors (plus extra ones for loops) and plots both into a `Map2D`. `GenerateDoors()` and `GenerateWalls()` work on its result.

<Demo name="dungeon" height="300px" />

<<< @/examples/dungeon.tsx

The generator draws from the shared `rng`, so set `rng.seed` first for a level you can get again.
