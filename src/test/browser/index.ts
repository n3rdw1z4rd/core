// Entry for the browser tests, bundled by scripts/browser-tests.js for both the local test page
// (npm run test:browser) and headless Chromium (npm run test:browser:headless).
import { runTests, type RunOptions } from '../assert';
import { webglRendererTests } from './webgl-renderer-tests';
import { webglTests } from './webgl-tests';
import { jsxTests } from './jsx-tests';
import { componentsTests } from './components-tests';
import { controlsTests } from './controls-tests';
import { uiTests } from './ui-tests';
import { engineTests } from './engine-tests';
import { editorTests } from './editor-tests';
import { filesBrowserTests } from './files-tests';
import { assetsBrowserTests } from './assets-tests';
import { modelerBrowserTests } from './modeler-tests';

declare global {
    interface Window {
        __runTests: (options?: RunOptions) => ReturnType<typeof runTests>,
        __exitCode?: number,
    }
}

window.__runTests = (options) => runTests([webglTests, webglRendererTests, jsxTests, componentsTests, controlsTests, uiTests, engineTests, editorTests, assetsBrowserTests, filesBrowserTests, modelerBrowserTests], options);
