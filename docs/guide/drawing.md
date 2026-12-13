# Canvas, WebGL and particles

## Canvas 2D

`CanvasRenderer` draws simple shapes, text and sprites on a 2D canvas, immediate-mode. Rectangles, pixels and sprites are positioned by their centre; circles and polygons by their centre and radius.

```ts
import { CanvasRenderer } from "@n3rdw1z4rd/core";

const renderer = new CanvasRenderer();
document.body.append(renderer.canvas);
renderer.resize(); // to the parent's size

renderer.clear();
renderer.drawCircle(100, 100, 20, { color: "red", filled: true });
renderer.drawText(10, 20, "hello", { size: 16 });
```

The [pathfinding](/guide/maps-and-procedural#pathfinding) and [dungeon](/guide/maps-and-procedural#dungeons) examples draw with it.

## WebGL

`WebGlRenderer` is a thin owner of a WebGL2 context: sizing (CSS pixels times the pixel ratio), clearing, render targets, drawing and context-loss notifications. The functions in `webgl.ts` (`CreateProgram`, `CreateBuffer`, `CreateVertexArray`, `CreateTexture`, `CreateRenderTarget`, …) wrap the rest of the API. There's no render loop and no resource tracking: run your own loop and delete what you create.

```ts
import { Clock, CreateBuffer, CreateVertexArray, WebGlRenderer } from "@n3rdw1z4rd/core";

const renderer = new WebGlRenderer({ parent: document.body });
const program = renderer.createProgram(vertexSource, fragmentSource);
const quad = CreateVertexArray(renderer.gl, program, {
    aPosition: { buffer: CreateBuffer(renderer.gl, [-1, -1, 1, -1, -1, 1, 1, 1]), size: 2 },
});

new Clock().start((dt, time) => {
    renderer.clear();
    renderer.draw(program, quad, { mode: renderer.gl.TRIANGLE_STRIP, count: 4, uniforms: { uTime: time } });
});
```

## Particle life

`ParticleSystem2d` is a "particle life" simulation: 2000 particles of five colours attract or repel each other by a seeded matrix of rules, in a unit square that wraps at the edges. `ParticleRenderer` is the double-buffered pixel renderer it draws with. `ParticleSystem3d`, in `@n3rdw1z4rd/core/three`, is the same in 3D.

<Demo name="particles" height="360px" />

<<< @/examples/particles.tsx
