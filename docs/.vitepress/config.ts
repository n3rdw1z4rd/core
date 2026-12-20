import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, type DefaultTheme } from "vitepress";

const src = (path: string) => fileURLToPath(new URL(`../../src/${path}`, import.meta.url));

// `npm run docs:api` writes the API reference and its sidebar (TypeDoc, typedoc-vitepress-theme)
const apiSidebarFile = new URL("../api/typedoc-sidebar.json", import.meta.url);
const apiSidebar: DefaultTheme.SidebarItem[] = existsSync(apiSidebarFile)
    ? JSON.parse(readFileSync(apiSidebarFile, "utf8"))
    : [];

const guide: DefaultTheme.SidebarItem[] = [
    {
        text: "Introduction",
        items: [
            { text: "Getting started", link: "/guide/getting-started" },
        ],
    },
    {
        text: "Core",
        items: [
            { text: "Math and random", link: "/guide/math-and-random" },
            { text: "Events and timing", link: "/guide/events" },
            { text: "Input", link: "/guide/input" },
            { text: "ECS", link: "/guide/ecs" },
            { text: "Maps and procedural", link: "/guide/maps-and-procedural" },
            { text: "Canvas, WebGL and particles", link: "/guide/drawing" },
            { text: "Colour and utilities", link: "/guide/utilities" },
        ],
    },
    {
        text: "Three.js",
        items: [
            { text: "Scenes and editors", link: "/three/" },
            { text: "Voxels", link: "/three/voxels" },
        ],
    },
    {
        text: "Engine",
        items: [
            { text: "Runtime, components and projects", link: "/engine/" },
            { text: "The editor", link: "/engine/editor" },
        ],
    },
    {
        text: "Modeler",
        items: [
            { text: "Core Modeler", link: "/modeler/" },
        ],
    },
    {
        text: "Node graphs",
        items: [
            { text: "Graphs and evaluation", link: "/graph/" },
            { text: "The graph editor", link: "/graph/editor" },
        ],
    },
    {
        text: "smoke-ui",
        items: [
            { text: "JSX and signals", link: "/smoke-ui/" },
            { text: "Controls", link: "/smoke-ui/controls" },
            { text: "Dialogs and sheets", link: "/smoke-ui/dialogs" },
            { text: "Toolbars, menus and trees", link: "/smoke-ui/toolbars" },
            { text: "Docks", link: "/smoke-ui/docks" },
            { text: "Touch and phones", link: "/smoke-ui/touch" },
            { text: "Theming", link: "/smoke-ui/theming" },
        ],
    },
    {
        text: "Tooling",
        items: [
            { text: "Vite plugins", link: "/tooling/vite" },
            { text: "Desktop apps", link: "/tooling/desktop" },
        ],
    },
];

export default defineConfig({
    title: "@n3rdw1z4rd/core",
    description: "A browser-facing TypeScript toolkit for games, graphics and editors.",
    base: "/core/",
    cleanUrls: true,
    lastUpdated: true,
    ignoreDeadLinks: [/^\/api\//], // API pages are generated; checked by TypeDoc itself
    markdown: {
        // inline code is shown as written: `style={{ display }}` isn't a Vue interpolation
        config(md) {
            const render = md.renderer.rules.code_inline!;
            md.renderer.rules.code_inline = (tokens, idx, options, env, self) => {
                tokens[idx].attrSet("v-pre", "");
                return render(tokens, idx, options, env, self);
            };
        },
    },
    themeConfig: {
        nav: [
            { text: "Guide", link: "/guide/getting-started", activeMatch: "^/(guide|three|engine|modeler|graph|smoke-ui|tooling)/" },
            { text: "API", link: "/api/@n3rdw1z4rd/core/", activeMatch: "^/api/" },
            { text: "Core Editor", link: "https://n3rdw1z4rd.github.io/core/editor/" },
            { text: "Core Modeler", link: "https://n3rdw1z4rd.github.io/core/modeler/" },
            { text: "npm", link: "https://www.npmjs.com/package/@n3rdw1z4rd/core" },
        ],
        sidebar: {
            "/api/": apiSidebar,
            "/": guide,
        },
        socialLinks: [{ icon: "github", link: "https://github.com/n3rdw1z4rd/core" }],
        search: { provider: "local" },
        outline: { level: [2, 3] },
        editLink: { pattern: "https://github.com/n3rdw1z4rd/core/edit/main/docs/:path" },
    },
    vite: {
        // the examples import core by its published names; these point them at the source
        resolve: {
            alias: [
                { find: /^@n3rdw1z4rd\/core\/css\/(.*)$/, replacement: src("css/$1") },
                { find: /^@n3rdw1z4rd\/core\/jsx-runtime$/, replacement: src("smoke-ui/jsx-runtime.ts") },
                { find: /^@n3rdw1z4rd\/core\/jsx-dev-runtime$/, replacement: src("smoke-ui/jsx-dev-runtime.ts") },
                { find: /^@n3rdw1z4rd\/core\/smoke-ui\/components$/, replacement: src("smoke-ui/components/index.ts") },
                { find: /^@n3rdw1z4rd\/core\/smoke-ui\/node-graph\/worker$/, replacement: src("smoke-ui/node-graph/worker.ts") },
                { find: /^@n3rdw1z4rd\/core\/smoke-ui\/node-graph$/, replacement: src("smoke-ui/node-graph/index.ts") },
                { find: /^@n3rdw1z4rd\/core\/smoke-ui$/, replacement: src("smoke-ui/index.ts") },
                { find: /^@n3rdw1z4rd\/core\/three$/, replacement: src("three/index.ts") },
                { find: /^@n3rdw1z4rd\/core\/engine$/, replacement: src("engine/index.ts") },
                { find: /^@n3rdw1z4rd\/core\/graph$/, replacement: src("graph/index.ts") },
                { find: /^@n3rdw1z4rd\/core$/, replacement: src("index.ts") },
            ],
        },
        // smoke-ui's JSX (what the smoke() plugin sets up in an app)
        esbuild: { jsx: "automatic", jsxImportSource: "@n3rdw1z4rd/core" },
        worker: { format: "es" },
    },
});
