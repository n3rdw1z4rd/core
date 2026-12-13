# Touch and phones

<Demo name="touch" height="300px" />

<<< @/examples/touch.tsx

- **`Stick({ onChange, axis?, radius?, deadZone?, floating?, label? })`:** an analog stick. `onChange(x, y)` gets values from -1 to 1, and 0 again on release. `axis: "x"` or `"y"` makes a one-way stick (steering, throttle), and `floating` puts it where the finger lands.
- **`PadButton({ label, onPress?, onHold?, repeat? })`:** a button that acts on press, not release. `repeat` keeps `onPress` firing while it's held, like a key.
- **`BottomSheet({ label, fraction, open?, min?, max?, children })`:** a panel along the bottom of its positioned container, `fraction` of its height, with a grip to drag it taller or shorter. `SheetGrip({ fraction, … })` is the grip alone, for a panel of your own. Touch drags use touch events, so mobile browsers don't cancel them.
- **`touchMode()`:** a page-wide `Signal<boolean>`, on with a touch and off with a key press, for showing touch controls only when they're used: `style={{ display: visibleWhen(touchMode()) }}`.
- **`FullscreenButton({ target?, label? })`:** an `ActionButton` that toggles fullscreen, hidden where the browser can't.
- **`PageConsole({ open?, max? })`:** an on-page copy of the console and uncaught errors, for phones without dev tools. Unmounting it puts the console back.
