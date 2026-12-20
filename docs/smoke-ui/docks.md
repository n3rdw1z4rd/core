# Docks

Free-floating windows over the app's main view. They move and resize by dragging, their edges snap to the screen's and each other's, and the layout is kept in the browser.

<Demo name="docks" height="420px" />

<<< @/examples/docks.tsx

Give the host a size (for example `flex: 1` in a column, or a fixed height): `center` fills it, and the windows float over it.

## Layouts

`new DockLayout(storageKey, specs)` says where each window starts: a `width`, and on each axis either a place (`x`, `y`) or a snap. A snap puts its `left`, `right`, `top` or `bottom` on the same edge of the host (`HOST`) or of another window, or `rightOf`, `leftOf`, `below` or `above` another window. `height` is the most it may be; by default it's as tall as its content.

The layout is kept in `localStorage` under `storageKey` (`null`: not kept), and `layout.reset()` goes back to the defaults. A kept layout that no longer fits the app's windows gives way to the defaults.

## Behaviour

- **Moving:** drag a window by its title, or by any part that isn't a control (a button, input, link, label, canvas, or anything marked `data-dock-nodrag`). An edge that comes within 10 px (`SNAP_DISTANCE`) of the screen's edge or another window's snaps to it, with a line showing where. Escape puts it back.
- **Following:** snapped windows follow what they're snapped to as it moves, resizes or rolls up, and as the screen resizes. Moving a window takes along the windows held only by it.
- **Resizing** from any edge or corner. A dragged edge snaps too, and a window snapped beside it gives way. No window is taller than its content: it scrolls when given less. Windows stacked one below another that would run past the bottom share the room, the tallest giving way first, so every title stays in view.
- **Rolling up:** the button in the title rolls a window up to its title bar; the windows under it move up.
- **Phones:** narrower than `stackBelow` px (700 by default), the windows stack under the centre (`--smoke-docks-center-height` tall, 55vh by default), and a tap on a title rolls one up.

The layout logic is plain functions (`resolve`, `moveWindow`, `resizeWindow`, `groupOf`) on plain data (`DockState[]`), so it's tested without a browser.
