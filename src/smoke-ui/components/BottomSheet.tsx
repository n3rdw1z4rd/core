import { Signal } from "../../signal";
import { onCleanup } from "../cleanup";
import { injectStyle } from "./style";
import { COLOR_BG, COLOR_BORDER, COLOR_FG_MUTED } from "./tokens";

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * A handle to drag that resizes a panel along the bottom of its container: it sets `fraction`
 * (the share of the container's height the panel takes) from where the finger or mouse is, kept
 * between `min` and `max`. While dragging, the container gets the class `smoke-resizing`, so the
 * app can turn off transitions. Arrow keys nudge it by 5%.
 *
 * Touch uses touch events, not pointer events: mobile browsers can cancel a pointer drag halfway
 * (taking it for a page gesture), while touch events stay with the grip and can be prevented.
 * The container is the nearest positioned ancestor, unless `container` says otherwise.
 *
 * From apparatus's `SheetGrip` (`src/ui/dock.tsx`; the same in ng and particles).
 */
export const SheetGrip = ({ fraction, min = 0.2, max = 0.85, container, label = "Resize panel" }: {
    fraction: Signal<number>;
    min?: number;
    max?: number;
    container?: () => HTMLElement | null;
    label?: string;
}) => {
    injectStyle("smoke-bottom-sheet", CSS);
    const grip = (
        <div className="smoke-sheet-grip" role="separator" aria-orientation="horizontal" aria-label={label} tabIndex={0}
            aria-valuemin={String(Math.round(min * 100))} aria-valuemax={String(Math.round(max * 100))} />
    ) as HTMLElement;
    const box = () => container?.() ?? (grip.offsetParent as HTMLElement | null) ?? grip.parentElement;
    const resizeTo = (clientY: number) => {
        const r = box()?.getBoundingClientRect();
        if (r && r.height > 0) fraction.set(clamp((r.bottom - clientY) / r.height, min, max));
    };
    const resizing = (on: boolean) => box()?.classList.toggle("smoke-resizing", on);

    // touch
    const onTouch = (e: TouchEvent) => {
        e.preventDefault();
        if (e.type === "touchstart") resizing(true);
        const t = e.touches[0];
        if (t && e.type === "touchmove") resizeTo(t.clientY);
    };
    grip.addEventListener("touchstart", onTouch, { passive: false });
    grip.addEventListener("touchmove", onTouch, { passive: false });
    grip.addEventListener("touchend", () => resizing(false));
    grip.addEventListener("touchcancel", () => resizing(false));

    // mouse and pen
    grip.addEventListener("pointerdown", (e) => {
        if (e.pointerType === "touch") return;
        e.preventDefault();
        resizing(true);
        const move = (m: PointerEvent) => resizeTo(m.clientY);
        const up = () => {
            resizing(false);
            removeEventListener("pointermove", move);
            removeEventListener("pointerup", up);
            removeEventListener("pointercancel", up);
        };
        addEventListener("pointermove", move);
        addEventListener("pointerup", up);
        addEventListener("pointercancel", up);
    });

    grip.addEventListener("keydown", (e) => {
        const step = e.key === "ArrowUp" ? 0.05 : e.key === "ArrowDown" ? -0.05 : 0;
        if (!step) return;
        e.preventDefault();
        fraction.set(clamp(fraction.get() + step, min, max));
    });
    onCleanup(grip, fraction.subscribe((f) => grip.setAttribute("aria-valuenow", String(Math.round(f * 100)))));
    return grip;
};

/**
 * A panel along the bottom of its container (the phone layout of a side panel), as tall as
 * `fraction` of it, with a `SheetGrip` along its top to drag it taller or shorter. `open` shows and
 * hides it. Its container must be positioned (`position: relative` or the like).
 */
export const BottomSheet = ({ fraction, open, min, max, label, children }: {
    fraction: Signal<number>;
    open?: Signal<boolean>;
    min?: number;
    max?: number;
    label: string;
    children?: any;
}) => {
    injectStyle("smoke-bottom-sheet", CSS);
    const sheet = <aside className="smoke-bottom-sheet" aria-label={label} /> as HTMLElement;
    // (the grip measures the sheet's container, not the sheet)
    sheet.append(
        SheetGrip({ fraction, min, max, label: `Resize ${label}`, container: () => sheet.offsetParent as HTMLElement | null }),
        <div className="smoke-bottom-sheet-body">{children}</div> as HTMLElement,
    );
    onCleanup(sheet, fraction.subscribe((f) => { sheet.style.height = `${f * 100}%`; }));
    if (open) onCleanup(sheet, open.subscribe((on) => { sheet.hidden = !on; }));
    return sheet;
};

const CSS = `
.smoke-sheet-grip { position: relative; flex: none; height: 18px; cursor: ns-resize; touch-action: none; }
.smoke-sheet-grip::after { content: ""; position: absolute; left: 50%; top: 7px; width: 40px; height: 4px; margin-left: -20px;
  border-radius: 2px; background: ${COLOR_FG_MUTED}; opacity: 0.6; }
.smoke-sheet-grip:hover::after, .smoke-sheet-grip:focus-visible::after { opacity: 1; }
.smoke-sheet-grip:focus-visible { outline: none; }
.smoke-bottom-sheet { position: absolute; left: 0; right: 0; bottom: 0; z-index: 2; display: flex; flex-direction: column;
  background: ${COLOR_BG}; border-top: 1px solid ${COLOR_BORDER}; border-radius: 12px 12px 0 0; box-shadow: 0 -6px 20px rgba(0, 0, 0, 0.35);
  transition: height 150ms ease-out; }
.smoke-bottom-sheet[hidden] { display: none; }
.smoke-resizing .smoke-bottom-sheet, .smoke-bottom-sheet.smoke-resizing { transition: none; }
.smoke-bottom-sheet-body { flex: 1; min-height: 0; overflow: auto; padding: 0 12px 12px; }
`;
