import { VAR_NAMES } from "./tokens";

export type Theme = {
    bg: string;
    bgElevated: string;
    fg: string;
    fgMuted: string;
    accent: string;
    border: string;
    /** errors, and buttons that can't be taken back */
    danger: string;
    /** done, on, good */
    success: string;
    /** needs attention */
    warn: string;

    spacingXs: string;
    spacingSm: string;
    spacingMd: string;
    spacingLg: string;

    radiusSm: string;
    radiusMd: string;

    fontMono: string;
    fontSizeSm: string;
    fontSizeMd: string;
};

export const defaultTheme: Theme = {
    bg: "#1e1e1e",
    bgElevated: "#2a2a2a",
    fg: "#eeeeee",
    fgMuted: "#999999",
    accent: "#4477ff",
    border: "#3a3a3a",
    danger: "#b03a3a",
    success: "#4caf50",
    warn: "#e0a030",

    spacingXs: "4px",
    spacingSm: "8px",
    spacingMd: "12px",
    spacingLg: "20px",

    radiusSm: "4px",
    radiusMd: "6px",

    fontMono: "ui-monospace, 'SF Mono', Menlo, Consolas, monospace",
    fontSizeSm: "12px",
    fontSizeMd: "13px",
};

/**
 * Writes theme values onto an element's CSS custom properties (defaults to
 * `document.documentElement`, i.e. `:root`). Partial themes only override
 * the keys provided — anything omitted keeps its current value, so calling
 * setTheme({ accent: "#ff4477" }) after the initial theme is applied just
 * swaps the accent color without resetting everything else.
 */
export function setTheme(theme: Partial<Theme>, target: HTMLElement = document.documentElement): void {
    for (const key in theme) {
        const value = theme[key as keyof Theme];
        if (value === undefined) continue;
        target.style.setProperty(VAR_NAMES[key as keyof Theme], value);
    }
}

let defaultsApplied = false;

/**
 * Applies the default theme to `:root`, once, for each value the page hasn't set already: so a
 * `setTheme()` made before the first component renders is kept. Every component calls this, so
 * the defaults are there without any setup, even when a bundler drops this module's import-time
 * call (core's package.json says its modules have no side effects).
 */
export function ensureTheme(): void {
    if (defaultsApplied || typeof document === "undefined") return;
    defaultsApplied = true;

    const root = document.documentElement;
    for (const key in defaultTheme) {
        const name = VAR_NAMES[key as keyof Theme];
        if (!root.style.getPropertyValue(name)) root.style.setProperty(name, defaultTheme[key as keyof Theme]);
    }
}

// Also apply the defaults on import, for pages that load this unbundled.
ensureTheme();
