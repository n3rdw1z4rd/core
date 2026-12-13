import { Signal } from "../../signal";
import { onCleanup } from "../cleanup";
import { injectStyle } from "./style";
import { COLOR_ACCENT, COLOR_BORDER, COLOR_FG, COLOR_FG_MUTED, FONT_SIZE_SM, SPACING_XS } from "./tokens";

/**
 * A bar that fills from the left: health, stamina, progress, a level. `value` runs from `min` to
 * `max` (default 0 to 1) and is clamped. `label` goes above it with `text` (a readout, e.g.
 * "42 / 100") on the right. `color` may be a Signal, so a bar can turn red when low; `thin` draws a
 * slim bar. It's `role="meter"` (a `progressbar` with `progress`), so screen readers read the value.
 *
 * After voxel-slasher's `Bar` (`src/ui/Hud.tsx`); crumbledeep's loading bar is the same with `progress`.
 */
export const Meter = <T extends string, C extends string>({ value, min = 0, max = 1, label, text, color, thin, progress }: {
    value: Signal<number>;
    min?: number;
    max?: number;
    label?: string;
    text?: Signal<T> | string;
    color?: Signal<C> | string;
    thin?: boolean;
    progress?: boolean;
}) => {
    injectStyle("smoke-meter", CSS);
    const fill = <i className="smoke-meter-fill" /> as HTMLElement;
    const bar = (
        <div className={`smoke-meter-bar${thin ? " smoke-meter-thin" : ""}`} role={progress ? "progressbar" : "meter"}
            aria-valuemin={String(min)} aria-valuemax={String(max)} aria-label={label ?? ""}>{fill}</div>
    ) as HTMLElement;
    const root = (
        <div className="smoke-meter">
            {label !== undefined || text !== undefined
                ? <div className="smoke-meter-head"><span>{label ?? ""}</span><span className="smoke-meter-text">{text ?? ""}</span></div>
                : ""}
            {bar}
        </div>
    ) as HTMLElement;

    onCleanup(root, value.subscribe((v) => {
        const f = max > min ? Math.min(1, Math.max(0, (v - min) / (max - min))) : 0;
        fill.style.transform = `scaleX(${f})`;
        bar.setAttribute("aria-valuenow", String(Math.min(max, Math.max(min, v))));
    }));
    if (color instanceof Signal) onCleanup(root, color.subscribe((c) => { fill.style.background = c; }));
    else if (color) fill.style.background = color;
    return root;
};

const CSS = `
.smoke-meter { margin-bottom: ${SPACING_XS}; }
.smoke-meter-head { display: flex; justify-content: space-between; gap: ${SPACING_XS}; margin-bottom: 2px; font-size: ${FONT_SIZE_SM}; color: ${COLOR_FG}; }
.smoke-meter-text { color: ${COLOR_FG_MUTED}; font-variant-numeric: tabular-nums; }
.smoke-meter-bar { position: relative; height: 10px; overflow: hidden; border: 1px solid ${COLOR_BORDER};
  border-radius: 3px; background: color-mix(in srgb, ${COLOR_FG} 8%, transparent); }
.smoke-meter-thin { height: 4px; border: 0; }
.smoke-meter-fill { position: absolute; inset: 0; transform-origin: left; transform: scaleX(0); background: ${COLOR_ACCENT}; transition: transform 120ms linear; }
@media (prefers-reduced-motion: reduce) { .smoke-meter-fill { transition: none; } }
`;
