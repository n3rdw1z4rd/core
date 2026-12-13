import { injectStyle } from "./style";
import { COLOR_BG_ELEVATED, COLOR_BORDER, COLOR_DANGER, COLOR_FG, COLOR_SUCCESS, FONT_SIZE_MD, RADIUS_MD, SPACING_SM, SPACING_MD } from "./tokens";

export interface ToastOptions {
    /** its colour: `error` stays longer, and is announced at once (`role="alert"`) */
    kind?: "info" | "success" | "error";
    /** how long it shows, in ms (default 3500; an error, 6000; 0: until dismissed) */
    ms?: number;
    /** a click on it runs this (and dismisses it), e.g. to open what it's about */
    onClick?: () => void;
}

/**
 * A short message that shows for a few seconds and then goes, without taking the focus. Toasts
 * stack at the bottom centre of the page, newest at the bottom; a click dismisses one. Pass text or
 * any node. Returns a function that dismisses it early.
 *
 * Move the stack with the app's CSS on `.smoke-toasts` (e.g. `bottom: 76px` to clear an action bar).
 *
 * After `toast()` in crumbledeep's and voxel-crawler's admin panel (`panel/web/src/ui.tsx`),
 * voxel-crawler's `showToast`, and the toast part of crumbledeep's `AchievementToast`.
 */
export function toast(message: string | Node, options: ToastOptions = {}): () => void {
    injectStyle("smoke-toast", CSS);
    const kind = options.kind ?? "info";
    const el = (
        <div className={`smoke-toast smoke-toast-${kind}`} role={kind === "error" ? "alert" : "status"}>{message}</div>
    ) as HTMLElement;
    if (options.onClick) el.classList.add("smoke-toast-action");

    let timer = 0;
    const dismiss = () => {
        clearTimeout(timer);
        if (!el.isConnected) return;
        el.classList.add("smoke-toast-leaving");
        setTimeout(() => el.remove(), 150);
    };
    el.addEventListener("click", () => { options.onClick?.(); dismiss(); });

    stack().append(el);
    const ms = options.ms ?? (kind === "error" ? 6000 : 3500);
    if (ms > 0) timer = window.setTimeout(dismiss, ms);
    return dismiss;
}

/** The toasts' container, made on first use. */
function stack(): HTMLElement {
    let el = document.querySelector<HTMLElement>(".smoke-toasts");
    if (!el) {
        el = <div className="smoke-toasts" /> as HTMLElement;
        document.body.append(el);
    }
    return el;
}

const CSS = `
.smoke-toasts { position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); z-index: 1000; display: flex;
  flex-direction: column; align-items: center; gap: ${SPACING_SM}; width: max-content; max-width: calc(100vw - 24px); pointer-events: none; }
.smoke-toast { pointer-events: auto; padding: ${SPACING_SM} ${SPACING_MD}; border: 1px solid ${COLOR_BORDER}; border-radius: ${RADIUS_MD};
  background: ${COLOR_BG_ELEVATED}; color: ${COLOR_FG}; font-size: ${FONT_SIZE_MD}; box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
  cursor: default; animation: smoke-toast-in 150ms ease-out; transition: opacity 150ms, transform 150ms; }
.smoke-toast-action { cursor: pointer; }
.smoke-toast-success { border-color: ${COLOR_SUCCESS}; }
.smoke-toast-error { border-color: ${COLOR_DANGER}; }
.smoke-toast-leaving { opacity: 0; transform: translateY(4px); }
@keyframes smoke-toast-in { from { opacity: 0; transform: translateY(6px); } }
@media (prefers-reduced-motion: reduce) { .smoke-toast { animation: none; transition: none; } }
`;
