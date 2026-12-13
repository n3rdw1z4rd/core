# ECS

`ECS` is a minimal entity-component store. Entities are integers, components are instances of plain classes, and `query()` walks the entities that have every component asked for.

```ts
import { ECS } from "@n3rdw1z4rd/core";

class Position { constructor(public x = 0, public y = 0) {} }
class Velocity { constructor(public x = 0, public y = 0) {} }

const world = new ECS();
const ship = world.createEntity();
world.addComponent(ship, new Position());
world.addComponent(ship, new Velocity(1, 0));

function move(dt: number) {
    for (const [entity, pos, vel] of world.query(Position, Velocity)) {
        pos.x += vel.x * dt;
        pos.y += vel.y * dt;
    }
}
```

- Components are keyed by their class, so an entity has at most one of each; adding another replaces it.
- `getComponent`, `hasComponent` and `removeComponent` take the class; `destroyEntity(e)` removes all of an entity's components, and `clear()` empties the store.
- The query's component tuple is typed from the classes you pass.
- A shared instance is exported as `ecs`.

There's no scheduler: systems are just functions you call from your loop (the `System` type is `(deltaTime) => void`).

## Two ECS flavours

For Three.js scenes there's a second one, [`World`](/three/) in `@n3rdw1z4rd/core/three`: its entities are `Object3D`s, its components are declared with schemas, and the whole scene saves to JSON. Use `ECS` for simulations and games that keep their own data; use `World` for editors, or when entities live in a three.js scene anyway.
