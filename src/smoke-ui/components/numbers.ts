import { injectStyle } from "./style";

/** a number field's limits, as its `min`, `max` and `step` say (NaN: none) */
export interface NumberLimits { min: number, max: number, step: number }

/**
 * `value` moved by `steps` steps (negative: down; an empty value starts from `min`, or 0), kept
 * within `min` and `max`, without floating-point dust (0.1 + 0.2 is 0.3).
 */
export function stepValue(value: number, steps: number, { min, max, step }: NumberLimits): number {
    const s = Number.isFinite(step) && step > 0 ? step : 1;
    let v = (Number.isFinite(value) ? value : Number.isFinite(min) ? min : 0) + steps * s;
    if (Number.isFinite(min)) v = Math.max(min, v);
    if (Number.isFinite(max)) v = Math.min(max, v);
    // (as many decimals as the step and the value had)
    const decimals = Math.max(decimalsOf(s), decimalsOf(value));
    return Number(v.toFixed(Math.min(decimals, 10)));
}

function decimalsOf(n: number): number {
    if (!Number.isFinite(n)) return 0;
    const s = String(n);
    const e = s.match(/e-(\d+)$/);
    if (e) return Number(e[1]);
    return s.includes(".") ? s.split(".")[1].length : 0;
}

/** what a wheel event scrolled, in px (lines and pages made px, so a mouse and a trackpad agree) */
export function wheelPixels(e: Pick<WheelEvent, "deltaX" | "deltaY" | "deltaMode">): number {
    // (Shift + a mouse wheel scrolls sideways in some browsers)
    const d = e.deltaY || e.deltaX;
    return d * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 400 : 1);
}

export interface ScrubOptions {
    /** steps a turn of the wheel or a drag makes with Shift held; default 10 */
    fast?: number;
    /** px of dragging to a step; default 4 */
    pixelsPerStep?: number;
    /** px of scrolling to a step; default 40 (a mouse wheel's notch is about 100) */
    wheelPixelsPerStep?: number;
    /** ms the pointer rests on a field before the wheel changes it (else the page scrolls); default 250 */
    restMs?: number;
}

const FIELDS = 'input[type="number"]:not([data-no-scrub])';

/**
 * Makes the number fields in `root` (default: the whole page; ones added later too) change by
 * scrolling and dragging, as well as typing:
 *
 * - **Scroll** over a field: up adds a step, down takes one (Shift: `fast` steps). Only once the
 *   pointer has rested on it a moment, so scrolling a panel past fields doesn't change them.
 * - **Drag inside** a field, left or right: the value follows (`pixelsPerStep` px a step; Shift:
 *   `fast`). A click without dragging still puts the caret in to type.
 *
 * It keeps to each field's `min`, `max` and `step`, and sends `input` events as the value changes
 * (and `change` after each turn of the wheel and at the end of a drag), as typing does, so the
 * app's own handlers see it. Skips disabled and read-only fields, ones marked `data-no-scrub`,
 * and touch (a finger drags to scroll). @returns a function that stops it
 */
export function scrubNumbers(root: HTMLElement | Document = document, options: ScrubOptions = {}): () => void {
    injectStyle("smoke-numbers", CSS);
    const fast = options.fast ?? 10, perPx = options.pixelsPerStep ?? 4, perWheel = options.wheelPixelsPerStep ?? 40, rest = options.restMs ?? 250;

    const fieldOf = (t: EventTarget | null) => {
        const el = (t as Element | null)?.closest?.(FIELDS) as HTMLInputElement | null;
        return el && !el.disabled && !el.readOnly && (root === document || (root as HTMLElement).contains(el)) ? el : null;
    };
    const limits = (el: HTMLInputElement): NumberLimits => ({ min: parseFloat(el.min), max: parseFloat(el.max), step: el.step === "any" ? 1 : parseFloat(el.step || "1") });
    const set = (el: HTMLInputElement, value: number, commit: boolean) => {
        if (String(value) === el.value) return;
        el.value = String(value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        if (commit) el.dispatchEvent(new Event("change", { bubbles: true }));
    };

    // the wheel: once the pointer has rested on a field (not passing over it in a scroll)
    let over: HTMLInputElement | null = null, overSince = 0, lastScrollElsewhere = 0, wheelAcc = 0, lastWheel = 0;
    const onPointerOver = (e: Event) => {
        const el = fieldOf(e.target);
        if (el !== over) { over = el; overSince = performance.now(); wheelAcc = 0; }
    };
    const onWheel = (e: Event) => {
        const w = e as WheelEvent;
        const el = fieldOf(w.target);
        const now = performance.now();
        if (!el || el !== over) { lastScrollElsewhere = now; return; }
        // (passing over it mid-scroll: the page keeps scrolling)
        if (now - overSince < rest || now - lastScrollElsewhere < rest) { lastScrollElsewhere = now; return; }
        w.preventDefault();
        const px = -wheelPixels(w);
        // (the other way, or after a pause: what was left over from before doesn't count)
        if (Math.sign(px) !== Math.sign(wheelAcc) || now - lastWheel > 400) wheelAcc = 0;
        lastWheel = now;
        wheelAcc += px;
        const steps = Math.trunc(wheelAcc / perWheel);
        if (!steps) return;
        wheelAcc -= steps * perWheel;
        set(el, stepValue(parseFloat(el.value), steps * (w.shiftKey ? fast : 1), limits(el)), true);
    };

    // dragging inside a field
    let drag: { el: HTMLInputElement, id: number, x: number, start: number, scrubbing: boolean } | null = null;
    const onPointerDown = (e: Event) => {
        const p = e as PointerEvent;
        const el = fieldOf(p.target);
        if (!el || p.button !== 0 || p.pointerType === "touch") return;
        drag = { el, id: p.pointerId, x: p.clientX, start: parseFloat(el.value), scrubbing: false };
    };
    const onPointerMove = (e: Event) => {
        const p = e as PointerEvent;
        if (!drag || p.pointerId !== drag.id) return;
        const dx = p.clientX - drag.x;
        if (!drag.scrubbing) {
            // (a few px first: a click, or a small wobble, still puts the caret in)
            if (Math.abs(dx) < 4) return;
            drag.scrubbing = true;
            drag.el.setPointerCapture(p.pointerId);
            drag.el.blur();
            drag.el.classList.add("smoke-scrubbing");
            document.documentElement.classList.add("smoke-scrubbing-page");
        }
        p.preventDefault();
        window.getSelection()?.removeAllRanges();
        set(drag.el, stepValue(drag.start, Math.round(dx / perPx) * (p.shiftKey ? fast : 1), limits(drag.el)), false);
    };
    const onPointerUp = (e: Event) => {
        const p = e as PointerEvent;
        if (!drag || p.pointerId !== drag.id) return;
        const d = drag;
        drag = null;
        if (!d.scrubbing) return;
        d.el.classList.remove("smoke-scrubbing");
        document.documentElement.classList.remove("smoke-scrubbing-page");
        if (d.el.hasPointerCapture(p.pointerId)) d.el.releasePointerCapture(p.pointerId);
        d.el.dispatchEvent(new Event("change", { bubbles: true }));
        // (the click that ends a drag doesn't put the caret in)
        d.el.addEventListener("click", (c) => c.preventDefault(), { once: true, capture: true });
    };

    const listeners: [EventTarget, string, EventListener, AddEventListenerOptions?][] = [
        [root, "pointerover", onPointerOver],
        [window, "wheel", onWheel, { passive: false, capture: true }],
        [root, "pointerdown", onPointerDown],
        [window, "pointermove", onPointerMove, { passive: false }],
        [window, "pointerup", onPointerUp],
        [window, "pointercancel", onPointerUp],
    ];
    for (const [t, type, fn, o] of listeners) t.addEventListener(type, fn, o);
    return () => { for (const [t, type, fn, o] of listeners) t.removeEventListener(type, fn, o); };
}

const CSS = `
input[type="number"]:not([data-no-scrub]):not(:focus):not(:disabled):not([readonly]) { cursor: ew-resize; }
.smoke-scrubbing, .smoke-scrubbing-page, .smoke-scrubbing-page * { cursor: ew-resize !important; user-select: none; }
`;
