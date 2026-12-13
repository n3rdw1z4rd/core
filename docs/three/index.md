# Three.js helpers

`@n3rdw1z4rd/core/three` needs `three`, an optional peer dependency:

```bash
npm install three
```

The main entry point never imports `three`, so projects that don't use it don't need it installed.

## A scene World

`World` is an ECS for three.js scenes, made for editors and games. Its entities are `Object3D`s (tracked by their `uuid`, so ids stay stable), its components are declared with schemas, and the whole scene saves and loads as JSON.

```ts
import { World, component, defineComponent, field } from "@n3rdw1z4rd/core/three";

@component("RigidBody")
class RigidBody {
    @field({ type: "enum", options: ["dynamic", "fixed"] }) kind = "dynamic";
    @field({ min: 0, step: 0.1 }) mass = 1;
}

// or as plain data: no decorators, so it works in workers and user scripts
const Health = defineComponent("Health", { value: { type: "number", default: 100, min: 0 } });

const world = new World();
const ball = world.create("ball");                 // an Object3D; parent it to build a hierarchy
world.addComponent(ball, RigidBody, { mass: 2 });
world.query(RigidBody);                            // the entities with a RigidBody

world.addSystem((entities, dt) => { /* … */ }, [RigidBody]);
world.update(dt);                                  // runs the systems

const saved = world.serialize();                   // JSON-safe; world.load(saved) restores it
```

Schemas are what let an editor work with components it has never seen: an inspector, a serializer or graph nodes can be generated from them. Class components use standard (TC39) decorators; until browsers run them natively, the [`decorators()` Vite plugin](/tooling/vite) lowers them.

## Editor tools

| Helper | What it does |
|---|---|
| `EditorCamera` | orthographic or perspective; pan, zoom at the cursor, orbit, fly mode, fit to bounds, framing an object clear of UI panels, screen ↔ world conversions. `zoom` is in screen px per world unit, so switching projection keeps the framing |
| `AdaptiveGrid` | a grid that keeps its spacing readable at any zoom |
| `pickEntity(world, camera, x, y)` | the entity under a screen point |
| `Renderer` | a `WebGLRenderer` that uses the device pixel ratio and sizes itself to its parent |

```ts
import { EditorCamera, Renderer } from "@n3rdw1z4rd/core/three";

const renderer = new Renderer({ antialias: true });
container.append(renderer.domElement);
const view = new EditorCamera();

canvas.addEventListener("pointermove", (e) => { if (e.buttons) view.pan(e.movementX, e.movementY); });
canvas.addEventListener("wheel", (e) => view.zoomAt(e.offsetX, e.offsetY, e.deltaY < 0 ? 1.1 : 1 / 1.1));

renderer.setAnimationLoop(() => {
    if (renderer.resize()) view.resize(renderer.width, renderer.height);
    renderer.render(scene, view.camera);
});
```

### Fly mode

`look(dx, dy)` turns the view around the eye, as in a first-person game, where `rotate` orbits the target. `fly(forward, right, up)` moves the eye and the target together, in world units. Together they make the usual editor controls: hold the right mouse button to look around, and fly with WASD.

```ts
const held = new Set<string>();
addEventListener("keydown", (e) => held.add(e.code));
addEventListener("keyup", (e) => held.delete(e.code));
canvas.addEventListener("pointermove", (e) => { if (e.buttons & 2) view.look(e.movementX, e.movementY); });

const axis = (neg: string, pos: string) => (held.has(pos) ? 1 : 0) - (held.has(neg) ? 1 : 0);
function frame(dt: number) {
    const speed = (held.has("ShiftLeft") ? 20 : 5) * dt; // units per second
    view.fly(axis("KeyS", "KeyW") * speed, axis("KeyA", "KeyD") * speed, axis("KeyQ", "KeyE") * speed);
}
```

`frameSphere(center, radius, insets)` frames an object, for example its bounding sphere, in the part of the view that UI doesn't cover. With a panel over the right half (`{ l: 0, r: width / 2, t: 0, b: 0 }`), the object is centred in the left half.

## Also in here

- **[Voxels](/three/voxels):** greedy meshing with ambient occlusion, and `VoxelMesh`, an editable model.
- **`CameraRig`:** an orbiting camera on a rig (`orbit`, `dolly`, smoothed in `update`).
- **`TextureAtlas`**, `LoadTexture`, `CreateSubTexture`: packing and loading textures.
- **Procedural meshes:** `AsteroidMesh` and `CubeSphereGeometry` (they take a noise function; see [Math and random](/guide/math-and-random#random-numbers)), `CreateStarfield`.
- **`ParticleSystem3d`:** the [particle life](/guide/drawing#particle-life) simulation in 3D.
