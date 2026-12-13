import { ensureTheme } from "./theme";

const injected = new Set<string>();

/** Adds a component's stylesheet to the page, once (by `id`). */
export function injectStyle(id: string, css: string): void {
    ensureTheme();
    if (injected.has(id) || typeof document === "undefined") return;
    injected.add(id);
    const style = document.createElement("style");
    style.id = `${id}-style`;
    style.textContent = css;
    document.head.append(style);
}
