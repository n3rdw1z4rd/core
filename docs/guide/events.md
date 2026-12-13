# Events and timing

core has a few small event helpers. Each suits a different shape of problem:

| Helper | Holds a value | Shape | Use it for |
|---|---|---|---|
| `Signal<T>` | yes | subscribers get the current value, then every change | state: health, settings, a selection |
| `ComputedSignal<T>` | yes | a value derived from other signals | totals, labels, anything worked out |
| `Observable<T>` | no | notify subscribers with a value | one-off happenings: loaded, saved |
| `Emitter` | no | string-named events | several event kinds on one object |
| `EventQueue<T>` | buffered | emit now, read later | events read once per frame |

## Signal

```ts
import { Signal } from "@n3rdw1z4rd/core";

const health = new Signal(100);
const stop = health.subscribe((value) => console.log(value)); // logs 100 at once

health.set(80);   // logs 80
health.set(80);   // unchanged (Object.is): nothing logged
stop();

const label = Signal.computed(() => `HP ${health.get()}`); // follows health
label.dispose();                                           // when it's no longer needed
```

Signals are also what [smoke-ui](/smoke-ui/) binds to the DOM.

## Observable and Emitter

```ts
import { Emitter, Observable } from "@n3rdw1z4rd/core";

const onLoaded = new Observable<string>();
const unsubscribe = onLoaded.subscribe((url) => console.log("loaded", url));
onLoaded.notify("a.png");
unsubscribe();

const events = new Emitter();
// listeners get the arguments, then the event's name
events.on("hit", "miss", (target, eventName) => console.log(eventName, target));
events.emit("hit", enemy);
```

## EventQueue

For systems that run once per frame: producers emit whenever, and the consumer reads the lot.

```ts
import { EventQueue } from "@n3rdw1z4rd/core";

const collisions = new EventQueue<{ a: number; b: number }>();

collisions.emit({ a: 1, b: 2 });                // in the physics system
for (const { a, b } of collisions.drain()) { }  // in the gameplay system; the queue is now empty
```

## Disposable

Collects cleanup functions (such as the ones `subscribe` returns) and runs them all at once:

```ts
import { Disposable } from "@n3rdw1z4rd/core";

const subscriptions = new Disposable();
subscriptions.add(health.subscribe(updateHealthBar));
subscriptions.add(onLoaded.subscribe(uploadToGpu));

subscriptions.dispose(); // later
```

## Clock

`Clock` runs a frame loop on `requestAnimationFrame` and measures it:

```ts
import { Clock } from "@n3rdw1z4rd/core";

const clock = new Clock();
clock.start((dt, elapsed) => {
    // dt in seconds, capped at clock.maxDeltaTime (0.1) so a stall can't blow up a simulation
});
clock.fps;    // frames per second
clock.stop();
```

When another library owns the loop, call `clock.tick(time)` from it instead of `start()`; it returns `dt`.
