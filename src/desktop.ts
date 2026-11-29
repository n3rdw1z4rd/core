/**
 * What the desktop app (`@n3rdw1z4rd/core/electron`) gives the page, as `window.desktop`.
 *
 * @category Desktop
 */
export interface Desktop {
    /** the site the app was built for (its servers: the page's own origin is app://...); '' if none */
    readonly site: string,
    /** close the app (there's no browser tab to close) */
    quit(): void,
    /** full screen on and off (F11 does too) */
    toggleFullscreen(): void,
    /** the build running (and when it was built), the app's own version and desktop API level, and whether the site has a build that needs a newer app */
    version(): Promise<{ build: string, builtAt: string, app: string, api: number, needsNewerApp: boolean }>,
    /** "Updated to ..." once, right after an update has reloaded the page; otherwise null */
    updateNote(): Promise<string | null>,
    /** look for a newer build now: true if there was one (the page is reloading into it) */
    update(): Promise<boolean>,
}

/**
 * The desktop app's {@link Desktop} when running in it; undefined in a browser (and outside one).
 *
 * ```ts
 * import { desktop } from '@n3rdw1z4rd/core';
 *
 * if (desktop) quitButton.onclick = () => desktop.quit();
 * ```
 *
 * @category Desktop
 */
export const desktop: Desktop | undefined = typeof window === 'undefined' ? undefined : (window as Window & { desktop?: Desktop }).desktop;
