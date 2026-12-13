/**
 * smoke-ui: a tiny JSX runtime with fine-grained, Signal-based reactivity. No virtual DOM and no
 * diffing: JSX compiles once to real DOM nodes, and each {@link Signal} bound to one patches
 * exactly the property it is bound to.
 *
 * Opt-in: nothing else in core imports this. To use it, set `jsxImportSource` and add the Vite
 * plugin (`@n3rdw1z4rd/core/smoke-ui/vite-plugin`):
 *
 * ```jsonc
 * // tsconfig.json
 * { "compilerOptions": { "jsx": "react-jsx", "jsxImportSource": "@n3rdw1z4rd/core" } }
 * ```
 *
 * ```tsx
 * import { Signal } from '@n3rdw1z4rd/core';
 *
 * const count = new Signal(0);
 * const label = Signal.computed(() => `Count: ${count.get()}`);
 *
 * document.body.append(
 *     <div>
 *         <h1>{label}</h1>
 *         <button onClick={() => count.set(count.get() + 1)}>+1</button>
 *     </div>
 * );
 * ```
 *
 * `Signal` and `ComputedSignal` are core's own (`@n3rdw1z4rd/core`), re-exported here.
 *
 * @packageDocumentation
 * @module @n3rdw1z4rd/core/smoke-ui
 */
export { Signal, ComputedSignal } from '../signal';
export { jsx, jsxs, Fragment } from './jsx-runtime';
export { onCleanup, unmount } from './cleanup';
export type { JSX, ComponentFn } from './jsx-runtime';
