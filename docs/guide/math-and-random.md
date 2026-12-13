# Math and random

## Math helpers

Constants (`PI`, `TAU`, `HALF_PI`, `DEG2RAD`, `RAD2DEG`, `EPSILON`, …) and small, pure functions:

```ts
import { clamp, lerp, inverseLerp, smoothstep, wrap, mod, radians, distance2d, nearlyEqual, roundTo } from "@n3rdw1z4rd/core";

clamp(15, 0, 10);            // 10
lerp(0, 100, 0.25);          // 25
inverseLerp(0, 100, 25);     // 0.25
smoothstep(0, 1, 0.5);       // 0.5, eased at both ends
wrap(370, 0, 360);           // 10
mod(-1, 4);                  // 3 (always the divisor's sign, unlike %)
radians(180);                // π
distance2d(0, 0, 3, 4);      // 5
nearlyEqual(0.1 + 0.2, 0.3); // true
roundTo(3.14159, 2);         // 3.14
```

`hash32(n)` and `hash32mix(...values)` are fast integer hashes, the same bits in every JavaScript engine, for seeding from coordinates.

## Vectors and rectangles

```ts
import { Rectangle, Vector } from "@n3rdw1z4rd/core";

const v = new Vector(3, 4);
v.length();                          // 5
v.clone().normalize().times(10);     // (6, 8); v is unchanged
v.plus(1).minus(new Vector(0, 2));   // most methods change v in place and return it: (4, 3)
```

`Vector` is a mutable 2D vector; `Rectangle` is an axis-aligned box (`contains`, `intersects`, `distanceTo`, `grow`). The plain `XY` and `XYZ` interfaces are what most other helpers take.

## Random numbers

Two classes, both deterministic: the same seed always gives the same numbers, on every platform.

- **`Random`** is hash-based. Its static methods are pure functions of their arguments, so they suit coordinate-based noise; an instance is a seeded sequence.
- **`Rng`** builds on it with ranges, picking, shuffling, chances, points on circles and spheres, and Gaussian samples. A shared, time-seeded instance is exported as `rng`.

```ts
import { Random, Rng, rng } from "@n3rdw1z4rd/core";

Random.float(x, y);           // the same value for the same (x, y), in [0, 1)

const r = new Rng(1234);
r.range(1, 7);                // an integer in [1, 7), like a die
r.pick(["a", "b", "c"]);
r.shuffle([1, 2, 3, 4]);      // a new array; the input is untouched
r.chance(0.25);               // true a quarter of the time
r.pointInCircle(10);          // [x, y]

rng.seed = 42;                // makes everything that uses the shared rng reproducible
```

Every call advances the sequence, so a seed reproduces the same results only for the same calls in the same order. Generators that should give the same result whatever else ran first (a chunk of terrain, say) should use their own `Rng`, or `Random`'s static methods on the coordinates.

core has no noise implementation of its own. The helpers that need one take a function, for example from [`simplex-noise`](https://www.npmjs.com/package/simplex-noise):

```ts
import { createNoise3D } from "simplex-noise";
import { rng } from "@n3rdw1z4rd/core";
import { AsteroidMesh } from "@n3rdw1z4rd/core/three";

const asteroid = new AsteroidMesh({ noise3d: createNoise3D(() => rng.nextFloat()) });
```
