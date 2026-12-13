import { Signal } from "../../signal";
import { onCleanup } from "../cleanup";
import { injectStyle } from "./style";
import { COLOR_ACCENT, COLOR_FG, FONT_SIZE_SM } from "./tokens";

let mode: Signal<boolean> | undefined;

/**
 * True while on-screen controls should show: on from the start on a touch screen, and as soon as
 * a finger touches the page; off again when a key is pressed. One Signal for the whole page, made on
 * first use. Bind controls to it with `visibleWhen(touchMode())`.
 *
 * From voxel-crawler's `touchMode` (`src/ui/touch.tsx`).
 */
export function touchMode(): Signal<boolean> {
    if (mode) return mode;
    const signal = new Signal(typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches);
    mode = signal;
    if (typeof addEventListener === "function") {
        addEventListener("pointerdown", (e: PointerEvent) => { if (e.pointerType === "touch") signal.set(true); }, true);
        addEventListener("keydown", () => signal.set(false), true);
    }
    return signal;
}

/** keeps a finger's moves coming to `el` even once it leaves it (a no-op for a pointer the browser doesn't know) */
const capture = (el: Element, id: number) => { try { el.setPointerCapture(id); } catch { /* (not a live pointer) */ } };

const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));

/**
 * An analog stick for touch screens: press in its zone and drag, and the knob follows and springs
 * back to the middle on release. `onChange(x, y)` gets values from -1 to 1 (y is up), 0 when let go.
 *
 * - `axis`: `"x"` or `"y"` for a one-way slider stick (steering, throttle), `"xy"` for both.
 * - `floating`: the stick appears where the finger lands (anywhere in the zone) instead of sitting
 *   in the zone's middle. Size and place the zone with CSS on `.smoke-stick`.
 * - `deadZone` (a fraction of the travel) reads as 0, so a resting thumb doesn't drift.
 *
 * Each stick follows its own finger, so two work at once. A tap off-centre gives a value at once.
 * After voxel-crawler's `Stick` and deep-dark's floating joystick (`src/touchControls.ts`).
 */
export const Stick = ({ onChange, axis = "xy", radius = 60, deadZone = 0.15, floating = false, label }: {
    onChange: (x: number, y: number) => void;
    axis?: "x" | "y" | "xy";
    radius?: number;
    deadZone?: number;
    floating?: boolean;
    label?: string;
}) => {
    injectStyle("smoke-touch", CSS);
    const knob = <div className="smoke-stick-knob" /> as HTMLElement;
    // (a one-way stick is a rail as long as its travel, a two-way one a circle)
    const long = `${radius * 2 + 60}px`, short = "64px";
    const size = axis === "x" ? { width: long, height: short } : axis === "y" ? { width: short, height: long } : { width: `${radius * 2}px`, height: `${radius * 2}px` };
    const base = <div className="smoke-stick-base" style={size}>{knob}</div> as HTMLElement;
    const zone = (
        <div className={`smoke-stick smoke-stick-${axis}${floating ? " smoke-stick-floating" : ""}`} role="application" aria-label={label ?? "Stick"}>
            {base}{label ? <span className="smoke-stick-label">{label}</span> : ""}
        </div>
    ) as HTMLElement;

    let id = -1, ox = 0, oy = 0, travel = radius;
    const set = (x: number, y: number) => {
        const len = Math.hypot(x, y);
        const live = len < deadZone ? 0 : (len - deadZone) / (1 - deadZone) / (len || 1);
        knob.style.transform = `translate(${x * travel}px, ${-y * travel}px)`;
        onChange(x * live, y * live);
    };
    const move = (e: PointerEvent) => {
        if (e.pointerId !== id) return;
        let x = axis === "y" ? 0 : (e.clientX - ox) / travel;
        let y = axis === "x" ? 0 : (oy - e.clientY) / travel;
        const len = Math.hypot(x, y);
        if (len > 1) { x /= len; y /= len; }
        set(clamp1(x), clamp1(y));
    };
    zone.addEventListener("pointerdown", (e) => {
        if (id !== -1) return;
        id = e.pointerId;
        capture(zone, id);
        const r = zone.getBoundingClientRect();
        if (floating) {
            ox = e.clientX; oy = e.clientY;
            base.style.left = `${ox - r.left}px`;
            base.style.top = `${oy - r.top}px`;
            zone.classList.add("smoke-stick-active");
            travel = radius;
        } else {
            // (the knob's travel fits the zone, which may be short on a landscape phone)
            const room = (axis === "y" ? r.height : r.width) / 2;
            travel = Math.max(20, Math.min(radius, room - 30));
            ox = r.left + r.width / 2; oy = r.top + r.height / 2;
        }
        move(e);
        e.preventDefault();
    });
    const end = (e: PointerEvent) => {
        if (e.pointerId !== id) return;
        id = -1;
        zone.classList.remove("smoke-stick-active");
        base.style.left = base.style.top = "";
        set(0, 0);
    };
    zone.addEventListener("pointermove", move);
    zone.addEventListener("pointerup", end);
    zone.addEventListener("pointercancel", end);
    return zone;
};

/**
 * A button for touch screens that acts on press, not on release (pointer events, so it's instant):
 * `onHold(true)` on press and `onHold(false)` on release (a brake, a run key), and `onPress` once
 * on press. With `repeat`, `onPress(true)` keeps firing while it's held (after 300 ms, then every
 * 110 ms), like a held key; `repeat` may be a function, asked on each press. A long press doesn't
 * open the context menu.
 *
 * After voxel-crawler's `Hold` and crumbledeep's `Pad` (`src/ui/hud.tsx`).
 */
export const PadButton = ({ label, onPress, onHold, repeat, title, disabled, children }: {
    label: string;
    onPress?: (repeated: boolean) => void;
    onHold?: (down: boolean) => void;
    repeat?: boolean | (() => boolean);
    title?: string;
    disabled?: Signal<boolean>;
    children?: any;
}) => {
    injectStyle("smoke-touch", CSS);
    const el = <button type="button" className="smoke-pad" aria-label={label} title={title ?? label}>{children ?? label}</button> as HTMLButtonElement;
    let id = -1;
    let timer: number | undefined;
    const stop = (e: PointerEvent) => {
        if (e.pointerId !== id) return;
        id = -1;
        clearTimeout(timer);
        timer = undefined;
        el.classList.remove("smoke-pad-down");
        onHold?.(false);
    };
    el.addEventListener("pointerdown", (e) => {
        if (id !== -1 || el.disabled) return;
        e.preventDefault();
        id = e.pointerId;
        capture(el, id);
        el.classList.add("smoke-pad-down");
        onHold?.(true);
        onPress?.(false);
        if (typeof repeat === "function" ? repeat() : repeat) {
            const again = (delay: number) => { timer = window.setTimeout(() => { onPress?.(true); again(110); }, delay); };
            again(300);
        }
    });
    el.addEventListener("pointerup", stop);
    el.addEventListener("pointercancel", stop);
    el.addEventListener("contextmenu", (e) => e.preventDefault());
    // (the keyboard still works: Enter or Space, once)
    el.addEventListener("click", (e) => { if (e.detail === 0) { onPress?.(false); } });
    if (disabled) onCleanup(el, disabled.subscribe((v) => { el.disabled = v; }));
    return el;
};

const CSS = `
.smoke-stick { position: relative; display: flex; align-items: center; justify-content: center; touch-action: none;
  user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
.smoke-stick-floating { display: block; }
.smoke-stick-base { position: relative; flex: none; border-radius: 50%; border: 2px solid color-mix(in srgb, ${COLOR_FG} 25%, transparent);
  background: color-mix(in srgb, ${COLOR_FG} 5%, transparent); pointer-events: none; }
.smoke-stick-x .smoke-stick-base, .smoke-stick-y .smoke-stick-base { border-radius: 999px; }
.smoke-stick-floating .smoke-stick-base { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); opacity: 0.6; }
.smoke-stick-floating.smoke-stick-active .smoke-stick-base { opacity: 1; }
.smoke-stick-knob { position: absolute; left: 50%; top: 50%; width: 60px; height: 60px; margin: -30px 0 0 -30px; border-radius: 50%;
  background: color-mix(in srgb, ${COLOR_FG} 22%, transparent); }
.smoke-stick-label { position: absolute; bottom: 4px; left: 0; right: 0; text-align: center; font-size: ${FONT_SIZE_SM};
  letter-spacing: 0.08em; color: color-mix(in srgb, ${COLOR_FG} 60%, transparent); pointer-events: none; }
.smoke-pad { min-width: 56px; min-height: 56px; border-radius: 12px; border: 2px solid color-mix(in srgb, ${COLOR_FG} 30%, transparent);
  background: color-mix(in srgb, ${COLOR_FG} 8%, transparent); color: ${COLOR_FG}; font: inherit; font-size: ${FONT_SIZE_SM};
  font-weight: 600; letter-spacing: 0.06em; touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
.smoke-pad-down { background: color-mix(in srgb, ${COLOR_ACCENT} 35%, transparent); border-color: ${COLOR_ACCENT}; }
.smoke-pad:disabled { opacity: 0.35; }
`;
