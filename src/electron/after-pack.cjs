// electron-builder afterPack hook (package.json: "build": { "afterPack": "node_modules/@n3rdw1z4rd/core/dist/electron/after-pack.cjs" }).
// On Linux the app's executable becomes a small script that starts the real one (renamed .bin) with --no-sandbox:
// launched by Steam (as a non-Steam game, on a Steam Deck, Bazzite...) Chromium's sandbox can't start and the app
// closes before it opens. Apps made with @n3rdw1z4rd/core/electron only load their own files (app://), so they give
// nothing up without it.
const fs = require('node:fs');
const path = require('node:path');

exports.default = async function afterPack(context) {
    if (context.electronPlatformName !== 'linux') return;

    const name = context.packager.executableName;
    const exe = path.join(context.appOutDir, name);

    fs.renameSync(exe, `${exe}.bin`);
    fs.writeFileSync(exe, `#!/bin/sh\nexec "$(dirname "$(readlink -f "$0")")/${name}.bin" --no-sandbox "$@"\n`, { mode: 0o755 });
};
