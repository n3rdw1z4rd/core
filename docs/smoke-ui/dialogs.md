# Dialogs and sheets

Windows over the page, small dialogs in place of the browser's `confirm()`, `alert()` and `prompt()`, and toasts.

<Demo name="dialogs" height="130px" />

<<< @/examples/dialogs.tsx

## Sheets and tabs

- **`Sheet({ title, open, width?, children })`:** a titled window over the page, open while `open` (a `Signal<boolean>`) is true. The rest of the page is shaded and out of reach (it's a modal `<dialog>`); the ×, Escape or a click on the shade closes it.
- **`Tabs({ pages, selected? })`:** a strip of tabs over pages, with one showing: the one `selected` (a `Signal<string>`) names. Arrow keys, Home and End move along the strip.

## Small dialogs

Each returns a promise. Only one shows at a time: a second waits for the first.

| Function | Resolves to |
|---|---|
| `ask(title, text, buttons)` | the button pressed (Escape: the last one, i.e. Cancel) |
| `confirmBox(title, text, ok?, cancel?, danger?)` | `true` or `false`; `danger` colours the OK button |
| `alertBox(title, text, ok?)` | when it's closed |
| `promptBox(title, { message?, fields?, ok?, cancel?, danger? })` | the values by name, or `null` on Cancel |

`promptBox` fields are `{ name, label, type?, value?, options?, placeholder?, required?, min?, max?, step? }`, with types `text`, `password`, `number`, `checkbox` and `select`. Numbers come back as numbers and checkboxes as booleans.

## Toasts

`toast(message, { kind?, ms?, onClick? })` shows a short message at the bottom of the page that goes by itself. `kind` is `info`, `success` or `error`; `ms: 0` keeps it until it's clicked. It returns a function that dismisses it.
