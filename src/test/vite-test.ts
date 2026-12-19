import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { assert, type TestSuite } from './assert';
import { packageStylesheets, rewriteStylesheetLinks } from '../vite';

const files: Record<string, string> = {
    '@n3rdw1z4rd/core/css/main.css': '/app/node_modules/@n3rdw1z4rd/core/dist/css/main.css',
    'some-lib/theme.css': 'C:\\app\\node_modules\\some-lib\\theme.css',
};
const lookup = (spec: string) => files[spec] ?? null;

export const viteTests: TestSuite = {
    'packageStylesheets: a package stylesheet href becomes its file'() {
        const html = '<link rel="stylesheet" href="@n3rdw1z4rd/core/css/main.css" />';
        assert.equal(rewriteStylesheetLinks(html, lookup),
            '<link rel="stylesheet" href="/@fs/app/node_modules/@n3rdw1z4rd/core/dist/css/main.css" />');
    },

    'packageStylesheets: unscoped names, single quotes, attribute order and Windows paths'() {
        const html = "<LINK href='some-lib/theme.css' rel='stylesheet'>";
        assert.equal(rewriteStylesheetLinks(html, lookup), "<LINK href='/@fs/C:/app/node_modules/some-lib/theme.css' rel='stylesheet'>");
    },

    'packageStylesheets: leaves other links alone'() {
        const kept = [
            '<link rel="stylesheet" href="/src/app.css">',              // absolute
            '<link rel="stylesheet" href="./app.css">',                 // relative
            '<link rel="stylesheet" href="https://example.com/a.css">', // a URL
            '<link rel="icon" href="@n3rdw1z4rd/core/css/main.css">',  // not a stylesheet
            '<link rel="stylesheet" href="missing-lib/a.css">',         // doesn't resolve
        ];
        for (const html of kept) assert.equal(rewriteStylesheetLinks(html, lookup), html);
    },

    'packageStylesheets: resolves through the package exports from the project root'() {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'core-css-'));
        try {
            const pkg = path.join(root, 'node_modules', 'demo-pkg');
            fs.mkdirSync(path.join(pkg, 'dist', 'css'), { recursive: true });
            fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: 'demo-pkg', exports: { './css/*': './dist/css/*' } }));
            fs.writeFileSync(path.join(pkg, 'dist', 'css', 'main.css'), 'body {}');
            fs.writeFileSync(path.join(root, 'package.json'), '{}');

            const plugin = packageStylesheets();
            plugin.configResolved({ root, command: 'serve' });
            const out = plugin.transformIndexHtml.handler('<link rel="stylesheet" href="demo-pkg/css/main.css">');
            const file = fs.realpathSync(path.join(pkg, 'dist', 'css', 'main.css')).replace(/\\/g, '/');
            assert.ok(out.includes(file), out);
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    },

    'packageStylesheets: with core\'s exports, @n3rdw1z4rd/core/css is main.css and the long names still work'() {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'core-css-'));
        try {
            // a project with core installed: core's real exports map, and its stylesheets
            const exports = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'package.json'), 'utf8')).exports;
            const core = path.join(root, 'node_modules', '@n3rdw1z4rd', 'core');
            fs.mkdirSync(path.join(core, 'dist', 'css'), { recursive: true });
            fs.writeFileSync(path.join(core, 'package.json'), JSON.stringify({ name: '@n3rdw1z4rd/core', exports }));
            for (const f of ['main.css', 'reset.css']) fs.writeFileSync(path.join(core, 'dist', 'css', f), '');
            fs.writeFileSync(path.join(root, 'package.json'), '{}');

            const plugin = packageStylesheets();
            plugin.configResolved({ root, command: 'serve' });
            const file = (f: string) => fs.realpathSync(path.join(core, 'dist', 'css', f)).replace(/\\/g, '/');
            const href = (h: string) => plugin.transformIndexHtml.handler(`<link rel="stylesheet" href="${h}">`);
            assert.ok(href('@n3rdw1z4rd/core/css').includes(file('main.css')), href('@n3rdw1z4rd/core/css'));
            assert.ok(href('@n3rdw1z4rd/core/css/main.css').includes(file('main.css')));
            assert.ok(href('@n3rdw1z4rd/core/css/reset.css').includes(file('reset.css')));

            // a build: Vite resolves names ending in .css itself; the short one becomes a path it can bundle
            const built = packageStylesheets();
            built.configResolved({ root, command: 'build' });
            const linked = (h: string) => /href="([^"]*)"/.exec(built.transformIndexHtml.handler(`<link rel="stylesheet" href="${h}">`))![1];
            assert.equal(linked('@n3rdw1z4rd/core/css/main.css'), '@n3rdw1z4rd/core/css/main.css');
            const short = linked('@n3rdw1z4rd/core/css');
            assert.ok(/^\.{1,2}\/.*node_modules\/@n3rdw1z4rd\/core\/dist\/css\/main\.css$/.test(short), short);
            // a name that doesn't resolve, or isn't a stylesheet, is left alone
            assert.equal(linked('@n3rdw1z4rd/core/nope'), '@n3rdw1z4rd/core/nope');
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    },
};
