/**
 * smoke-ui components (formerly `@n3rdw1z4rd/smoke-ui-components`): themeable controls bound to
 * {@link Signal}s (`Panel`, `Row`, `Slider`, `Checkbox`, `Toggle`, `Choices`, `NumberField`,
 * `SeedField`, `Button`, `Stat`, `Section`, `Vec3Group`, `Tabs`, `visibleWhen`), dialogs (`Sheet`,
 * `ask`, `confirmBox`, `alertBox`, `busyBox`), a file dialog (`pickFiles`), dockable windows
 * (`DockHost`, `Dock`, `DockLayout`) and scroll/drag on number fields (`scrubNumbers`). Every
 * style is a `var(--smoke-*)` token; the default theme is applied when the first component renders, and `setTheme()` changes it.
 *
 * To write them as JSX, set up JSX: see `@n3rdw1z4rd/core/smoke-ui`.
 *
 * @packageDocumentation
 * @module @n3rdw1z4rd/core/smoke-ui/components
 */
import type { Signal } from "../../signal";

export { scrubNumbers, stepValue, wheelPixels, type ScrubOptions, type NumberLimits } from "./numbers";
export { Tabs, type TabPage } from "./Tabs";
export { Sheet, ask, confirmBox, alertBox, busyBox, type DialogButton } from "./Sheet";
export * from "./tokens";
export * from "./theme";
export { Panel } from "./Panel";
export { Row } from "./Row";
export { Slider } from "./Slider";
export { Button } from "./Button";
export { Choices, type ChoiceOption } from "./Choices";
export { NumberField } from "./NumberField";
export { SeedField } from "./SeedField";
export { Section } from "./Section";
export { Stat } from "./Stat";
export { Toggle } from "./Toggle";
export { ControlsPanel, type ControlsPanelProps } from "./ControlsPanel";
export { KeysPanel, type KeysPanelProps } from "./KeysPanel";
export { visibleWhen } from "./visibility";
export { Checkbox } from "./Checkbox";
export { Vec3Group } from "./Vec3Group";
export { Dock, DockHost } from "./Docks";
export { DockLayout } from "./docks/layout";
export {
    resolve, moveWindow, resizeWindow, groupOf, findSnap, fromSpec, validate, edgeOf,
    HOST, TITLE_HEIGHT, MIN_WIDTH, MIN_HEIGHT, SNAP_DISTANCE,
    type DockSpec, type DockState, type Snap, type Found, type Side, type Rect, type Edges, type Dragged, type NaturalHeight,
} from "./docks/windows";
export { Icon, registerIcons, iconNames, type IconPath } from "./Icon";
export { ActionBar, ActionButton } from "./ActionBar";
export { StatusBar, type StatusMessage } from "./StatusBar";
export { toast, type ToastOptions } from "./Toast";
export { Meter } from "./Meter";
export { promptBox, type PromptField, type PromptValues } from "./Sheet";
export { Tree, type TreeNode } from "./Tree";
export { Menu, Select, type MenuEntry, type SelectOption } from "./Menu";
export { SheetGrip, BottomSheet } from "./BottomSheet";
export { touchMode, Stick, PadButton } from "./touch";
export { FullscreenButton, PageConsole } from "./Fullscreen";
export { pickFiles, type PickFilesOptions } from "./files";
