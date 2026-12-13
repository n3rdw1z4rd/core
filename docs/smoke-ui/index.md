# JSX and signals

smoke-ui is a tiny JSX runtime with fine-grained, `Signal`-based reactivity. There's no virtual DOM and no diffing: JSX builds real DOM nodes once, and a `Signal` passed as a child, a prop or a style value is bound to the node and patched in place when it changes.

<Demo name="counter" height="110px" />

<<< @/examples/counter.tsx

## Setting it up

smoke-ui is opt-in: nothing else in core imports it, and a project that doesn't write JSX needs none of this. To use it, add the Vite plugin and tell TypeScript where the runtime is:

```ts
// vite.config.ts
import { defineConfig } from "vite";
import { smoke } from "@n3rdw1z4rd/core/smoke-ui/vite-plugin";

export default defineConfig({ plugins: [smoke()] });
```

```jsonc
// tsconfig.json
{ "compilerOptions": { "jsx": "react-jsx", "jsxImportSource": "@n3rdw1z4rd/core" } }
```

The runtime is at `@n3rdw1z4rd/core/jsx-runtime` (and `/jsx-dev-runtime`); TypeScript and Vite find it from `jsxImportSource`. The [components](/smoke-ui/controls) and the [graph editor](/graph/editor) ship compiled, so using them doesn't need JSX set up, only writing your own JSX does.

## Signals

A `Signal` holds a value and tells its subscribers when it changes. It comes from core's main entry point, so it's useful without any UI.

```ts
import { Signal } from "@n3rdw1z4rd/core";

const health = new Signal(100);
const stop = health.subscribe((value) => console.log(value)); // logs 100 at once

health.set(80);   // logs 80
health.set(80);   // unchanged (Object.is): nothing logged
stop();
```

`Signal.computed(calc)` returns a `ComputedSignal`, whose value is `calc()`. It's recalculated whenever a signal that `calc` read changes, and it finds its dependencies again on every run, so branches stay correct:

```ts
const width = new Signal(2), height = new Signal(3);
const area = Signal.computed(() => width.get() * height.get()); // 6

width.set(4);       // area is now 12
area.set(1);        // throws: a ComputedSignal is read-only
area.dispose();     // stops listening to width and height
```

## Binding to the DOM

What JSX does with a signal depends on where it goes:

| Where | Example | What happens |
|---|---|---|
| a child | `<h1>{label}</h1>` | a text node that follows the signal |
| a prop | `<input value={name} />` | the attribute or property follows it |
| a style value | `style={{ display: shown }}` | that style property follows it |
| an event | `onClick={() => …}` | an ordinary listener |

smoke-ui has no conditional rendering: to show and hide, bind `display` (the components' `visibleWhen(signal)` does that).

## Cleaning up

```tsx
import { onCleanup, unmount } from "@n3rdw1z4rd/core/smoke-ui";

const timer = <span>{clock}</span>;
const id = setInterval(tick, 1000);
onCleanup(timer, () => clearInterval(id));

document.body.append(timer);
// later: unbinds its signals, runs its cleanups and removes it, with everything inside it
unmount(timer);
```

`unmount(node)` works on the whole subtree: every node under it is unbound and cleaned up too.
