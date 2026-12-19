/**
 * Vite plugins: `decorators()` lowers standard (TC39) decorators such as `@field` / `@component`
 * with esbuild; `packageStylesheets()` lets `<link>` tags name a package's stylesheet;
 * `buildManifest()` writes the `version.json` the desktop app
 * (`@n3rdw1z4rd/core/electron`) updates itself from.
 *
 * Vite 8 compiles TypeScript with Oxc, which only lowers legacy `experimentalDecorators` and
 * passes standard decorators through untouched — no browser can run that yet. This runs
 * first on any source file that uses a decorator; Oxc then sees plain TS/JS.
 *
 * ```ts
 * // vite.config.ts
 * import { decorators } from '@n3rdw1z4rd/core/vite';
 * export default defineConfig({ plugins: [decorators()] });
 * ```
 *
 * Requires `esbuild` to be installed alongside Vite. Node-only: not exported from the
 * package root.
 *
 * @packageDocumentation
 * @module @n3rdw1z4rd/core/vite
 */

/// <reference types="node" />
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative, resolve, sep } from 'node:path';

/**
 * The part of Vite's `Plugin` this uses, declared here so core doesn't depend on Vite
 * (structurally compatible: pass it straight to `plugins`).
 */
export interface DecoratorsPlugin {
    name: string;
    enforce: 'pre';
    transform(code: string, id: string): Promise<{ code: string; map: string } | null>;
}

type EsbuildTransform = (code: string, options: Record<string, unknown>) => Promise<{ code: string; map: string }>;

/** @category Build */
export function decorators(): DecoratorsPlugin {
    const file = /\.[cm]?[jt]sx?$/;
    const usesDecorator = /(^|[\s;{(])@[A-Za-z_$][\w$]*\s*(\(|\n|\s+[A-Za-z_$#])/m;
    let transform: EsbuildTransform | undefined;

    return {
        name: 'n3rdw1z4rd:standard-decorators',
        enforce: 'pre',
        async transform(code, id) {
            const path = id.split('?')[0];
            if (!file.test(path) || path.includes('/node_modules/') || !usesDecorator.test(code)) return null;

            const esbuild = 'esbuild'; // a variable, so bundlers leave the import to runtime
            transform ??= ((await import(/* @vite-ignore */ esbuild).catch(() => {
                throw new Error('@n3rdw1z4rd/core/vite: install esbuild (npm i -D esbuild) to compile @field decorators');
            })) as { transform: EsbuildTransform }).transform;

            const loader = path.slice(path.lastIndexOf('.') + 1).replace(/^[cm]/, '') as 'ts' | 'tsx' | 'js' | 'jsx';
            const result = await transform(code, {
                loader,
                sourcefile: path,
                sourcemap: true,
                target: 'es2022',
                jsx: 'preserve', // leave JSX to the framework plugin
                tsconfigRaw: { compilerOptions: { useDefineForClassFields: true, verbatimModuleSyntax: true } },
            });
            return { code: result.code, map: result.map };
        },
    };
}

/**
 * The commit a build is made from, 7 characters: from the environment (`GIT_COMMIT`,
 * `SOURCE_COMMIT`, `COMMIT_SHA` or `GITHUB_SHA`, as Docker builds and CI pass it), else git, else
 * the `.git` folder's own files. Without any of those, `local.HHMM` (UTC), so two builds on one
 * day still differ.
 *
 * @category Build
 */
export function buildCommit(cwd: string = process.cwd()): string {
    const env = process.env.GIT_COMMIT || process.env.SOURCE_COMMIT || process.env.COMMIT_SHA || process.env.GITHUB_SHA;

    if (env) return env.slice(0, 7);

    try {
        return execSync('git rev-parse --short=7 HEAD', { cwd, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    } catch { /* no git */ }

    try {
        const git = join(cwd, '.git');
        const head = readFileSync(join(git, 'HEAD'), 'utf8').trim();

        if (!head.startsWith('ref: ')) return head.slice(0, 7);

        const ref = head.slice(5);

        try { return readFileSync(join(git, ref), 'utf8').trim().slice(0, 7); } catch { /* packed */ }

        const line = readFileSync(join(git, 'packed-refs'), 'utf8').split('\n').find((l) => l.endsWith(` ${ref}`));

        if (line) return line.slice(0, 7);
    } catch { /* no .git */ }

    const now = new Date();

    return `local.${String(now.getUTCHours()).padStart(2, '0')}${String(now.getUTCMinutes()).padStart(2, '0')}`;
}

/**
 * A build's id: package.json's version and the commit it's built from, e.g. "0.7.0-6ae4707"
 * (letters, digits, dots and dashes only: the desktop app names a folder after it).
 *
 * ```ts
 * // vite.config.ts: the page can show it, too
 * export default defineConfig({ define: { __BUILD_ID__: JSON.stringify(buildId()) }, plugins: [buildManifest()] });
 * ```
 *
 * @category Build
 */
export function buildId(cwd: string = process.cwd()): string {
    const pkg = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')) as { version?: string };

    return `${pkg.version ?? '0.0.0'}-${buildCommit(cwd)}`.replace(/[^\w.-]/g, '-');
}

/** Options for {@link buildManifest}. */
export interface BuildManifestOptions {
    /** the build's id; default {@link buildId} */
    version?: string,
    /** the desktop API level the build needs (the app's `update.api` must be at least this); default 1 */
    needs?: number,
}

/** The part of Vite's `Plugin` {@link buildManifest} uses (structurally compatible: pass it to `plugins`). */
export interface BuildManifestPlugin {
    name: string;
    apply: 'build';
    configResolved(config: { root: string, build: { outDir: string } }): void;
    closeBundle(error?: Error): void;
}

/**
 * Vite plugin: after a build, writes `version.json` into the output folder: the build's id, when
 * it was built, the desktop API level it needs, and every file in it with its size and SHA-256.
 * The desktop app (`@n3rdw1z4rd/core/electron`) reads its own copy to know what it's running, and
 * the site's copy to update itself.
 *
 * @category Build
 */
export function buildManifest(options: BuildManifestOptions = {}): BuildManifestPlugin {
    let outDir = resolve('dist');
    let root = process.cwd();

    return {
        name: 'n3rdw1z4rd:build-manifest',
        apply: 'build',
        configResolved(config) {
            root = config.root;
            outDir = resolve(config.root, config.build.outDir);
        },
        closeBundle(error) {
            // (a failed build has nothing to list: stay out of the way, so its own error is the one you see)
            if (error || !existsSync(outDir)) return;

            const files: { path: string, size: number, sha256: string }[] = [];

            const walk = (dir: string) => {
                for (const name of readdirSync(dir)) {
                    const full = join(dir, name);

                    if (statSync(full).isDirectory()) {
                        walk(full);
                    } else if (full !== join(outDir, 'version.json')) {
                        const data = readFileSync(full);
                        files.push({ path: relative(outDir, full).split(sep).join('/'), size: data.length, sha256: createHash('sha256').update(data).digest('hex') });
                    }
                }
            };

            walk(outDir);
            files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

            const manifest = { version: options.version ?? buildId(root), builtAt: new Date().toISOString(), needs: options.needs ?? 1, files };

            writeFileSync(join(outDir, 'version.json'), JSON.stringify(manifest, null, 1));
        },
    };
}

/** The part of Vite's `Plugin` {@link packageStylesheets} uses (structurally compatible: pass it to `plugins`). */
export interface PackageStylesheetsPlugin {
    name: string;
    configResolved(config: { root: string; command: 'serve' | 'build' }): void;
    transformIndexHtml: { order: 'pre'; handler(html: string): string };
}

/**
 * Vite plugin: lets a `<link rel="stylesheet">` in index.html name a package's stylesheet the way
 * an import would, without `node_modules/`:
 *
 * ```html
 * <link rel="stylesheet" href="@n3rdw1z4rd/core/css/main.css" />
 * <link rel="stylesheet" href="@n3rdw1z4rd/core/css" />  <!-- a package export without .css -->
 * ```
 *
 * The href is resolved by the package's `exports`, from the project root. Vite's build resolves
 * an href that ends in `.css` itself, but its dev server doesn't, and neither resolves one without
 * `.css`. So in dev this rewrites each such href to the file's `/@fs/` URL, and in a build it
 * rewrites the ones without `.css` to the file's path, relative to the root, for Vite to bundle.
 * An href that doesn't resolve to a `.css` file is left as it is.
 *
 * @category Build
 */
export function packageStylesheets(): PackageStylesheetsPlugin {
    let root = process.cwd();
    let build = false;
    return {
        name: 'n3rdw1z4rd:package-stylesheets',
        configResolved(config) {
            root = config.root;
            build = config.command === 'build';
        },
        transformIndexHtml: {
            order: 'pre',
            handler: (html) => rewriteStylesheetLinks(html, (spec) => {
                if (build && /\.css$/i.test(spec)) return null; // the build resolves these itself
                try { return createRequire(join(root, 'package.json')).resolve(spec); } catch { return null; }
            }, build ? (file) => {
                const rel = relative(root, file).split(sep).join('/');
                return rel.startsWith('.') ? rel : `./${rel}`;
            } : undefined),
        },
    };
}

/**
 * `html` with the href of every `<link rel="stylesheet">` that names a package (a bare specifier,
 * such as `@n3rdw1z4rd/core/css/main.css` or `@n3rdw1z4rd/core/css`) pointed at the `.css` file
 * `resolveFile` finds for it: by default as a Vite dev server `/@fs/` URL, or as `toHref` makes
 * it. Used by {@link packageStylesheets}.
 *
 * @category Build
 */
export function rewriteStylesheetLinks(html: string, resolveFile: (spec: string) => string | null, toHref?: (file: string) => string): string {
    // a package name ("name" or "@scope/name"), then a path inside it
    const bare = /^(?:@[\w.-]+\/)?\w[\w.-]*\/[^?#:]+(?:[?#].*)?$/;
    return html.replace(/<link\b[^>]*>/gi, (tag) => {
        if (!/\brel\s*=\s*["']?stylesheet\b/i.test(tag)) return tag;
        return tag.replace(/(\bhref\s*=\s*)(["'])([^"']*)\2/i, (attr, before: string, quote: string, href: string) => {
            if (!bare.test(href)) return attr;
            const file = resolveFile(href.replace(/[?#].*$/, ''));
            if (!file || !/\.css$/i.test(file)) return attr;
            if (toHref) return `${before}${quote}${toHref(file)}${quote}`;
            const path = file.replace(/\\/g, '/');
            return `${before}${quote}/@fs${path.startsWith('/') ? '' : '/'}${path}${quote}`;
        });
    });
}
