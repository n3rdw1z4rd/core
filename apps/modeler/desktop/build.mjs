// Builds the modeler's desktop app into apps/modeler/desktop/stage/:
//
//   app/          the web build (with version.json, so the app knows what it's running)
//   main.mjs      the Electron main process, bundled with core's desktop shell
//   preload.cjs   core's preload (gives the page `desktop`)
//   package.json  for electron-builder
//
// `node apps/modeler/desktop/build.mjs` stages it (run it with `npx electron apps/modeler/desktop/stage`);
// `--package` then makes installers for this OS into apps/modeler/desktop/out/ (electron-builder,
// fetched with npx: it isn't one of core's dependencies).
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const core = path.resolve(here, "../../..");
const stage = path.join(here, "stage");
const require = createRequire(import.meta.url);
const run = (cmd, args, env = {}, cwd = core) => execFileSync(cmd, args, { cwd, stdio: "inherit", env: { ...process.env, ...env }, shell: process.platform === "win32" });

fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });

// 1. the web build
run("npx", ["vite", "build", "apps/modeler"], { MODELER_OUT: path.join(stage, "app") });

// 2. the main process, as one file: only electron and Node's own modules stay imports
await (await import("esbuild")).build({
    entryPoints: [path.join(here, "main.ts")],
    outfile: path.join(stage, "main.mjs"),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    external: ["electron"],
    alias: { "@n3rdw1z4rd/core/electron": path.join(core, "src/electron/index.ts") },
    logLevel: "warning",
});
fs.copyFileSync(path.join(core, "src/electron/preload.cjs"), path.join(stage, "preload.cjs"));
fs.copyFileSync(path.join(core, "src/electron/after-pack.cjs"), path.join(stage, "after-pack.cjs"));

// 3. package.json: the app's version is core's
const pkg = JSON.parse(fs.readFileSync(path.join(core, "package.json"), "utf8"));
const electron = require(path.join(core, "node_modules/electron/package.json")).version;
fs.writeFileSync(path.join(stage, "package.json"), JSON.stringify({
    name: "n3rdw1z4rd-modeler",
    productName: "Core Modeler",
    version: pkg.version,
    description: "The model editor of @n3rdw1z4rd/core",
    author: pkg.author || "n3rdw1z4rd",
    license: pkg.license,
    repository: "github:n3rdw1z4rd/core",
    type: "module",
    main: "main.mjs",
    desktopName: "n3rdw1z4rd-modeler.desktop",
    build: {
        appId: "io.github.n3rdw1z4rd.modeler",
        productName: "Core Modeler",
        electronVersion: electron,
        directories: { output: "../out" },
        files: ["main.mjs", "preload.cjs", "app/**"],
        afterPack: "after-pack.cjs",
        // updates come from the web build (see main.ts), not electron-updater
        publish: null,
        artifactName: "Core-Modeler-${version}-${os}-${arch}.${ext}",
        linux: { target: ["AppImage"], category: "Graphics", syncDesktopName: true },
        win: { target: ["nsis"] },
        nsis: { oneClick: false, allowToChangeInstallationDirectory: true },
        mac: { target: ["dmg"], category: "public.app-category.graphics-design", identity: null },
    },
}, null, 4));
console.log(`staged the desktop app ${pkg.version} (Electron ${electron}) in ${path.relative(core, stage)}`);

// 4. installers
if (process.argv.includes("--package")) {
    fs.rmSync(path.join(here, "out"), { recursive: true, force: true });
    // (from the stage folder: electron-builder finds the afterPack hook relative to where it runs)
    run("npx", ["--yes", "electron-builder@26", "--projectDir", stage, "--publish", "never"], {}, stage);
}
