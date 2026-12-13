# Colour and utilities

## Colour

`Color` is an RGBA colour with 8-bit channels, kept in step with an 8-digit hex string. Setting a channel rounds it and clamps it to 0–255.

```ts
import { Color } from "@n3rdw1z4rd/core";

new Color(255, 128, 0);           // opaque orange
new Color("#ff8000");             // the same, from hex
Color.fromHsv(0.5, 1, 1).hexStr;  // "#00ffffff"
Color.fromName("rebeccapurple");  // any CSS colour name (needs a browser)
```

`buildColorPalette(grayscaleSteps, colorSteps, ...colors)` builds a flat palette of packed `0xRRGGBB` numbers: a grey ramp, then a light-to-dark ramp of each colour (14 common colours by default). It's the palette format [voxel meshing](/three/voxels) reads.

## Workers

`WorkerInterface` wraps a module worker and exposes its messages and errors as `Observable`s:

```ts
import { WorkerInterface } from "@n3rdw1z4rd/core";

const worker = new WorkerInterface<Result, Job>(new URL("./worker.ts", import.meta.url));
worker.onMessage.subscribe((event) => console.log(event.data));
worker.postMessage(job);
```

## Odds and ends

- `log(...)` is `console.debug` with a grey `[dev]` prefix, so it shows only when the console shows debug messages.
- `xy2k(x, y)` / `k2xy(key)` and `xyz2k` / `k2xyz` turn coordinates into string keys and back, for `Set`s and `Map`s.
- `GetUrlParams()` reads the page's query string into an object.
- `getRedYellowGreenGradientHex(value, max)` is a red → yellow → green colour for a value, for health bars and heat maps.
- `desktop` is the [desktop app](/tooling/desktop)'s API when the page runs in one, and `undefined` in a browser.
