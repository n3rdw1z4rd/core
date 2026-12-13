# Theming

Every visual property of the components (colours, spacing, radius, font) is a CSS variable, `--smoke-*`. A default dark theme is applied when the first component renders. It only fills in values the page hasn't set, so a `setTheme()` called before that is kept.

<Demo name="theming" height="230px" />

<<< @/examples/theming.tsx

## setTheme

```ts
import { defaultTheme, setTheme } from "@n3rdw1z4rd/core/smoke-ui/components";

setTheme({ accent: "#ff4477", bg: "#111111" });         // only the keys given change
setTheme({ ...defaultTheme, bg: "#ffffff", fg: "#111111" });
setTheme({ accent: "#22cc88" }, panelElement);          // just inside one element
```

Changing a variable repaints every component that uses it at once: no signal, no re-render.

## Tokens

| Group | Theme keys |
|---|---|
| Colour | `bg`, `bgElevated`, `fg`, `fgMuted`, `accent`, `border`, `danger`, `success`, `warn` |
| Spacing | `spacingXs`, `spacingSm`, `spacingMd`, `spacingLg` |
| Radius | `radiusSm`, `radiusMd` |
| Type | `fontMono`, `fontSizeSm`, `fontSizeMd` |

Your own components can use the same tokens. Each is exported as a constant holding its `var()` reference, so a typo is a type error instead of a broken style:

```tsx
import { COLOR_ACCENT, SPACING_SM } from "@n3rdw1z4rd/core/smoke-ui/components";

<div style={{ color: COLOR_ACCENT, padding: SPACING_SM }}>…</div>
```
