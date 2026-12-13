import { Signal } from "../../signal";
import { onCleanup } from "../cleanup";
import { Icon } from "./Icon";
import { injectStyle } from "./style";
import { COLOR_ACCENT, COLOR_BG_ELEVATED, COLOR_BORDER, COLOR_FG, FONT_SIZE_SM, SPACING_XS } from "./tokens";

/**
 * A row of round, thumb-sized buttons in a pill, so nothing is keyboard-only: a toolbar for
 * touch screens as much as for the mouse. `floating` pins it to the bottom centre of the nearest
 * positioned ancestor (move it with the app's own CSS on `.smoke-action-bar`). The arrow keys move
 * between its buttons.
 *
 * From apparatus's `ActionBar` and `Btn` (`src/ui/action-bar.tsx`; the same in ng and particles).
 * Button size is `--smoke-action-size` (36px, 44px on touch screens).
 */
export const ActionBar = ({ label, floating, children }: { label: string; floating?: boolean; children?: any }) => {
    injectStyle("smoke-action-bar", CSS);
    const bar = (
        <div className={`smoke-action-bar${floating ? " smoke-action-bar-floating" : ""}`} role="toolbar" aria-label={label}>
            {children}
        </div>
    ) as HTMLElement;
    bar.addEventListener("keydown", (e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        const buttons = [...bar.querySelectorAll<HTMLButtonElement>(".smoke-action")].filter((b) => !b.hidden && !b.disabled);
        const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
        if (i < 0) return;
        e.preventDefault();
        buttons[(i + (e.key === "ArrowRight" ? 1 : buttons.length - 1)) % buttons.length].focus();
    });
    return bar;
};

/**
 * One button of an `ActionBar`. `label` is its tooltip and accessible name (put the shortcut in
 * it: "play (space)"). Show an `icon` by name, which may be a Signal (play / stop on one button), or
 * pass children. `hidden` and `disabled` hide or disable it; `active` marks it pressed
 * (`aria-pressed`, in the accent colour); `state` is copied to `data-state`, for an app's own CSS
 * (`.smoke-action[data-state="error"] { color: red }`).
 */
export const ActionButton = <I extends string, S extends string>({ label, onClick, icon, hidden, disabled, active, state, children }: {
    label: string;
    onClick: () => void;
    icon?: string | Signal<I>;
    hidden?: Signal<boolean>;
    disabled?: Signal<boolean>;
    active?: Signal<boolean>;
    state?: Signal<S>;
    children?: any;
}) => {
    injectStyle("smoke-action-bar", CSS);
    const button = (
        <button type="button" className="smoke-action" aria-label={label} title={label} onClick={onClick}>{children}</button>
    ) as HTMLButtonElement;

    const bind = <T,>(signal: Signal<T> | undefined, apply: (value: T) => void) => {
        if (signal) onCleanup(button, signal.subscribe(apply));
    };
    let shown: SVGElement | undefined;
    const showIcon = (name: string) => {
        const next = Icon({ name });
        if (shown) shown.replaceWith(next); else button.prepend(next);
        shown = next;
    };
    if (icon instanceof Signal) bind(icon, showIcon);
    else if (icon) showIcon(icon);
    bind(hidden, (value) => { button.hidden = value; });
    bind(disabled, (value) => { button.disabled = value; });
    bind(active, (value) => button.setAttribute("aria-pressed", String(value)));
    bind(state, (value) => button.setAttribute("data-state", value));
    return button;
};

const CSS = `
.smoke-action-bar { --smoke-action-size: 36px; display: inline-flex; gap: 2px; padding: 3px; max-width: 100%; overflow-x: auto;
  scrollbar-width: none; border: 1px solid ${COLOR_BORDER}; border-radius: 999px; background: ${COLOR_BG_ELEVATED}; }
.smoke-action-bar::-webkit-scrollbar { display: none; }
@media (pointer: coarse) { .smoke-action-bar { --smoke-action-size: 44px; } }
.smoke-action-bar-floating { position: absolute; left: 50%; bottom: 12px; transform: translateX(-50%); z-index: 3; max-width: calc(100% - 16px); }
.smoke-action { display: inline-flex; align-items: center; justify-content: center; gap: ${SPACING_XS}; flex: none;
  min-width: var(--smoke-action-size); height: var(--smoke-action-size); padding: 0; border: 0; border-radius: 999px;
  background: transparent; color: ${COLOR_FG}; font: inherit; font-size: ${FONT_SIZE_SM}; cursor: pointer; }
.smoke-action[hidden] { display: none; }
.smoke-action:hover { background: color-mix(in srgb, ${COLOR_FG} 12%, transparent); }
.smoke-action:focus-visible { outline: 2px solid ${COLOR_ACCENT}; outline-offset: -2px; }
.smoke-action:disabled { opacity: 0.4; cursor: default; background: transparent; }
.smoke-action[aria-pressed="true"] { color: ${COLOR_ACCENT}; }
.smoke-action .smoke-icon { width: 18px; height: 18px; }
`;
