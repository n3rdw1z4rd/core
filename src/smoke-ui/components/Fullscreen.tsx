import { Signal } from "../../signal";
import { onCleanup } from "../cleanup";
import { ActionButton } from "./ActionBar";
import { injectStyle } from "./style";
import { COLOR_BG, COLOR_BG_ELEVATED, COLOR_BORDER, COLOR_DANGER, COLOR_FG, COLOR_FG_MUTED, COLOR_WARN, FONT_MONO, FONT_SIZE_SM, RADIUS_SM } from "./tokens";

/**
 * A button that puts `target` (default: the whole page) into fullscreen and back. It hides itself
 * where the browser can't do fullscreen (an iPhone's Safari), and shows the exit icon while
 * fullscreen. It's an `ActionButton`: put it in an `ActionBar`, or place it with CSS.
 *
 * The brief's candidate 16 (deep-dark had one; its code is gone from the repo).
 */
export const FullscreenButton = ({ target, label = "Fullscreen" }: { target?: () => Element; label?: string }) => {
    const on = new Signal(!!document.fullscreenElement);
    const icon = Signal.computed(() => (on.get() ? "fullscreenExit" : "fullscreen"));
    const button = ActionButton({
        label,
        icon,
        hidden: new Signal(!document.fullscreenEnabled),
        onClick: () => {
            if (document.fullscreenElement) void document.exitFullscreen();
            else void (target?.() ?? document.documentElement).requestFullscreen?.().catch((e: unknown) => console.warn("Fullscreen refused:", e));
        },
    });
    const changed = () => on.set(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", changed);
    onCleanup(button, () => { document.removeEventListener("fullscreenchange", changed); icon.dispose(); });
    return button;
};

type Level = "log" | "info" | "warn" | "error";

/**
 * An on-page copy of the console, for phones and tablets where there are no dev tools: while it's
 * on the page, `console.log`, `info`, `warn` and `error` (and uncaught errors and rejections) also
 * show here, newest at the bottom, the last `max` lines (default 200). The real console still gets
 * everything. `open` shows and hides it (it keeps collecting while hidden). Unmounting it
 * (`unmount`) puts the console back as it was.
 *
 * The brief's candidate 16 (deep-dark had one; its code is gone from the repo).
 */
export const PageConsole = ({ open, max = 200 }: { open?: Signal<boolean>; max?: number }) => {
    injectStyle("smoke-dev", CSS);
    const lines = <div className="smoke-console-lines" role="log" aria-live="off" /> as HTMLElement;
    const clear = <button type="button" className="smoke-console-clear" title="Clear">Clear</button> as HTMLButtonElement;
    clear.addEventListener("click", () => lines.replaceChildren());
    const root = (
        <div className="smoke-console" aria-label="Console">
            <div className="smoke-console-head"><span>Console</span>{clear}</div>
            {lines}
        </div>
    ) as HTMLElement;

    const add = (level: Level, args: unknown[]) => {
        const text = args.map(show).join(" ");
        lines.append(<div className={`smoke-console-line smoke-console-${level}`}>{text}</div> as HTMLElement);
        while (lines.childElementCount > max) lines.firstElementChild!.remove();
        lines.scrollTop = lines.scrollHeight;
    };

    const levels: Level[] = ["log", "info", "warn", "error"];
    const original = new Map(levels.map((l) => [l, console[l]]));
    for (const level of levels) {
        const real = original.get(level)!;
        console[level] = (...args: unknown[]) => { real.apply(console, args); add(level, args); };
    }
    const onError = (e: ErrorEvent) => add("error", [e.error ?? e.message]);
    const onRejection = (e: PromiseRejectionEvent) => add("error", ["Unhandled rejection:", e.reason]);
    addEventListener("error", onError);
    addEventListener("unhandledrejection", onRejection);
    onCleanup(root, () => {
        for (const [level, real] of original) console[level] = real;
        removeEventListener("error", onError);
        removeEventListener("unhandledrejection", onRejection);
    });
    if (open) onCleanup(root, open.subscribe((on) => { root.hidden = !on; }));
    return root;
};

function show(value: unknown): string {
    if (typeof value === "string") return value;
    if (value instanceof Error) return value.stack ?? `${value.name}: ${value.message}`;
    try {
        return typeof value === "object" && value !== null ? JSON.stringify(value) : String(value);
    } catch {
        return String(value);
    }
}

const CSS = `
.smoke-console { position: fixed; left: 8px; right: 8px; bottom: 8px; z-index: 1001; display: flex; flex-direction: column;
  max-height: 40vh; background: color-mix(in srgb, ${COLOR_BG} 92%, transparent); border: 1px solid ${COLOR_BORDER};
  border-radius: ${RADIUS_SM}; font-family: ${FONT_MONO}; font-size: ${FONT_SIZE_SM}; color: ${COLOR_FG}; }
.smoke-console[hidden] { display: none; }
.smoke-console-head { display: flex; justify-content: space-between; align-items: center; padding: 2px 6px; color: ${COLOR_FG_MUTED};
  background: ${COLOR_BG_ELEVATED}; border-bottom: 1px solid ${COLOR_BORDER}; }
.smoke-console-clear { font: inherit; color: inherit; background: none; border: 0; cursor: pointer; }
.smoke-console-lines { overflow: auto; padding: 2px 6px; }
.smoke-console-line { white-space: pre-wrap; word-break: break-word; border-bottom: 1px solid color-mix(in srgb, ${COLOR_BORDER} 50%, transparent); padding: 1px 0; }
.smoke-console-info { color: ${COLOR_FG_MUTED}; }
.smoke-console-warn { color: ${COLOR_WARN}; }
.smoke-console-error { color: ${COLOR_DANGER}; }
`;
