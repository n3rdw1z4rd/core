# Toolbars, menus and trees

<Demo name="toolbars" height="200px" />

<<< @/examples/toolbars.tsx

## Icons

`Icon({ name, size?, title? })` is an inline SVG icon by name, drawn in `currentColor`. `registerIcons({ name: pathData })` adds or replaces icons (24×24 path data, or `{ d, filled: true }` for solid ones), and `iconNames()` lists them.

Built in: `play`, `pause`, `step`, `stop`, `restart`, `code`, `panel`, `eye`, `eyeOff`, `close`, `plus`, `minus`, `check`, `trash`, `fit`, `menu`, `chevronDown`, `chevronRight`, `fullscreen`, `fullscreenExit`.

## Action bars

`ActionBar({ label, floating?, children })` is a pill of round, thumb-sized `ActionButton`s (36 px, 44 px on touch screens). Arrow keys move along it; `floating` pins it to the bottom centre of its positioned container.

`ActionButton({ label, onClick, icon?, hidden?, disabled?, active?, state? })`: `label` is its tooltip and accessible name. `icon`, `hidden`, `disabled` and `active` may be `Signal`s; `active` sets `aria-pressed`, and `state` is copied to `data-state` for the app's own CSS.

## Menus

- **`Menu({ label, items, title?, align? })`:** a button that drops down a menu. Entries are `{ label, onSelect?, shortcut?, title?, disabled?, items? }`, `"separator"` or `{ note }`. A submenu's `items` may be a function, called each time it opens. Arrow keys, Enter and Escape work; `align: "end"` opens it, and its submenus, toward the left.
- **`Select({ options, signal?, placeholder?, onPick? })`:** a dropdown in the theme's look. Bound to `signal`, it's a choice; with `onPick` instead, it's a menu of actions that shows `placeholder` again after each pick.

## Status bars

`StatusBar({ message?, hint?, inline?, children })` is a `·`-separated line of readouts. Pass items as text or `Signal`s (not wrapped in elements): each one hides while it's empty. `message` is a `Signal` of text or `{ text, error }`, and `hint` is muted, at the far end. Without `inline` it's a strip with its own background and border, for the bottom of an app; `inline` drops those, to sit in a line of text.

## Trees

<Demo name="tree" height="260px" />

<<< @/examples/tree.tsx

`Tree({ label, nodes, selected, filter?, maxRows?, onActivate?, onRename?, onToggleHidden?, onMove? })` shows rows that fold, from data:

- `nodes` is a `Signal<TreeNode[]>` of `{ id, label, info?, children?, hidden? }`, and `selected` a `Signal<string | null>`. Change `nodes` to change the tree.
- Arrow keys move and fold, Enter or a double click activates, and F2 renames.
- Each `on…` callback turns on its feature: the eye button (`onToggleHidden`), renaming, and dragging a row onto one with `children` (or onto the end of the list, to the top level). `filter` adds a search box.
