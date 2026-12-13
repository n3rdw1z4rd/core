import { injectStyle } from "./style";

/** An icon's SVG path data (`d`, on a 24×24 grid), or that plus `filled` for a solid shape. */
export type IconPath = string | { d: string; filled?: boolean };

/**
 * The built-in icons: line drawings on a 24×24 grid, stroked in `currentColor` (the media controls
 * are filled). From apparatus's `src/ui/icons.tsx` (the same set is in ng and particles), less its
 * app-only shapes.
 */
const ICONS = new Map<string, IconPath>(Object.entries({
    play: { d: "M8 5v14l11-7z", filled: true },
    pause: { d: "M7 5h3v14H7zM14 5h3v14h-3z", filled: true },
    step: { d: "M6 5v14l9-7zM17 5h2v14h-2z", filled: true },
    stop: { d: "M6 6h12v12H6z", filled: true },
    restart: "M4 12a8 8 0 1 0 2.3-5.6M4 4v4h4",
    code: "M9 7l-5 5 5 5M15 7l5 5-5 5",
    panel: "M4 5h16v14H4zM14 5v14",
    eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
    eyeOff: "M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3.2 3.9M6.2 6.2C3.6 8 2 12 2 12s4 7 10 7a9.6 9.6 0 0 0 4.2-.9M9.9 9.9a3 3 0 0 0 4.2 4.2",
    close: "M6 6l12 12M18 6L6 18",
    plus: "M12 5v14M5 12h14",
    minus: "M5 12h14",
    check: "M5 12l5 5 9-10",
    trash: "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13",
    fit: "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5",
    menu: "M4 6h16M4 12h16M4 18h16",
    chevronDown: "M6 9l6 6 6-6",
    chevronRight: "M9 6l6 6-6 6",
    fullscreen: "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5",
    fullscreenExit: "M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5",
}));

/**
 * Adds icons, or replaces built-in ones, by name: `registerIcons({ box: "M4 7h16v10H4z" })`.
 * Call it once at startup, before the icons are drawn (an icon reads its path when it's created).
 */
export function registerIcons(icons: Record<string, IconPath>): void {
    for (const [name, path] of Object.entries(icons)) ICONS.set(name, path);
}

/** The names of every icon there is, built in or registered. */
export function iconNames(): string[] {
    return [...ICONS.keys()];
}

/**
 * An inline SVG icon by name, sized to the text around it (`size`, default `1.15em`) and drawn in
 * its `currentColor`. An unknown name draws nothing and warns once, so a typo shows up in the console.
 */
export const Icon = ({ name, size, title }: { name: string; size?: string; title?: string }) => {
    injectStyle("smoke-icon", CSS);
    const path = ICONS.get(name);
    if (!path && !warned.has(name)) {
        warned.add(name);
        console.warn(`Icon: no icon named "${name}"; add it with registerIcons()`);
    }
    const { d, filled } = typeof path === "string" ? { d: path, filled: false } : (path ?? { d: "", filled: false });

    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("class", `smoke-icon${filled ? " smoke-icon-filled" : ""}`);
    svg.dataset.icon = name;
    if (size) svg.style.width = svg.style.height = size;
    if (title) {
        svg.setAttribute("role", "img");
        svg.setAttribute("aria-label", title);
        const t = document.createElementNS(SVG, "title");
        t.textContent = title;
        svg.append(t);
    } else {
        svg.setAttribute("aria-hidden", "true");
    }
    const p = document.createElementNS(SVG, "path");
    p.setAttribute("d", d);
    svg.append(p);
    return svg;
};

const SVG = "http://www.w3.org/2000/svg";
const warned = new Set<string>();

const CSS = `
.smoke-icon { width: 1.15em; height: 1.15em; flex: none; vertical-align: -0.2em; fill: none; stroke: currentColor;
  stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.smoke-icon-filled { fill: currentColor; stroke: none; }
`;
