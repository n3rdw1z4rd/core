import { createPlayer, type Player, type PlayerOptions } from './player';
import { memorySource } from './project';

/**
 * Exporting a game: the project's files plus a prebuilt player, as a small static site.
 *
 * ```
 * index.html   the page: a full-size game
 * player.js    the engine and three.js, prebuilt (a classic script, so it also runs from disk)
 * game.js      the project's files
 * ```
 *
 * It runs on any static host, and opened straight from disk (`file://`), because neither file is
 * a module and nothing is fetched.
 *
 * @module
 */

/** The global `game.js` puts the project's files in. @category Engine */
export const GAME_GLOBAL = '__n3rdw1z4rdGame';

/** The global `game.js` puts the project's assets in, as base64 by path. @category Engine */
export const GAME_ASSETS_GLOBAL = '__n3rdw1z4rdGameAssets';

const toBase64 = (bytes: Uint8Array): string => {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
};

const fromBase64 = (text: string): Uint8Array => {
    const s = atob(text);
    const bytes = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
    return bytes;
};

/** @category Engine */
export interface ExportOptions {
    /** the prebuilt player script, e.g. the editor's `player.js` (see {@link runExportedGame}) */
    player: string;
    /** the page title; default the project's name */
    title?: string;
    /** the page's background while loading, a CSS colour; default the project's background */
    background?: string;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * The files of an exported game, from a project's files (`project.json`, scenes, scripts), its
 * assets' bytes by path, and the prebuilt player. The assets go in `game.js` as base64, so the
 * game still fetches nothing.
 *
 * @category Engine
 */
export function exportGame(files: Record<string, string>, options: ExportOptions, assets: Record<string, Uint8Array> = {}): Record<string, string> {
    if (!files['project.json']) throw new Error('the project has no project.json');
    let doc: { name?: string; settings?: { background?: string } };
    try {
        doc = JSON.parse(files['project.json']);
    } catch {
        throw new Error('project.json is not valid JSON');
    }
    const title = options.title ?? doc.name ?? 'Game';
    const background = options.background ?? doc.settings?.background ?? '#000000';
    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
html, body { margin: 0; height: 100%; overflow: hidden; background: ${escapeHtml(background)}; }
#game { position: fixed; inset: 0; }
#game-error { position: fixed; inset: auto 16px 16px; padding: 12px; font: 14px/1.4 system-ui, sans-serif;
    color: #fff; background: #a3243b; border-radius: 6px; white-space: pre-wrap; }
</style>
</head>
<body>
<div id="game"></div>
<script src="game.js"></script>
<script src="player.js"></script>
</body>
</html>
`;
    // JSON is valid JavaScript; </script> can't matter in a .js file
    let game = `// ${title.replace(/\s+/g, ' ')}: the project's files, read by player.js\nglobalThis.${GAME_GLOBAL} = ${JSON.stringify(files)};\n`;
    const encoded = Object.fromEntries(Object.entries(assets).map(([path, bytes]) => [path, toBase64(bytes)]));
    if (Object.keys(encoded).length) game += `globalThis.${GAME_ASSETS_GLOBAL} = ${JSON.stringify(encoded)};\n`;
    return { 'index.html': html, 'game.js': game, 'player.js': options.player };
}

/**
 * What the prebuilt player runs: the game that `game.js` holds, in `#game` (or the body), in
 * play mode. A load error shows on the page.
 *
 * @category Engine
 */
export async function runExportedGame(options: PlayerOptions = {}): Promise<Player | null> {
    const files = (globalThis as Record<string, unknown>)[GAME_GLOBAL] as Record<string, string> | undefined;
    const encoded = ((globalThis as Record<string, unknown>)[GAME_ASSETS_GLOBAL] ?? {}) as Record<string, string>;
    const container = document.getElementById('game') ?? document.body;
    try {
        if (!files) throw new Error('No game: game.js is missing, or loads after player.js.');
        const assets = Object.fromEntries(Object.entries(encoded).map(([path, text]) => [path, fromBase64(text)]));
        const player = await createPlayer(container, memorySource(files, assets), options);
        player.canvas.focus();
        return player;
    } catch (error) {
        console.error(error);
        const box = document.createElement('div');
        box.id = 'game-error';
        box.textContent = `The game didn't start: ${error instanceof Error ? error.message : String(error)}`;
        document.body.append(box);
        return null;
    }
}
