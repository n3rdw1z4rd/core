import { aStarTest } from "./astar-test";
import { runTests } from "./assert";
import { signalTests } from "./signal-test";
import { numbersTests } from "./components-numbers-test";
import { windowsTests } from "./components-windows-test";
import { inputTests } from "./input-test";
import { inputManagerTests } from "./input-manager-test";
import { fixesTests } from "./fixes-test";
import { regressionTests } from "./regression-test";
import { worldTests } from "./world-test";
import { editorTests } from "./editor-test";
import { desktopTests } from "./desktop-test";
import { viteTests } from "./vite-test";
import { engineTests } from "./engine-test";
import { assetSessionTests, assetsTests } from "./assets-test";
import { prefabTests } from "./prefabs-test";
import { visualTests } from "./visual-test";
import { unityTests } from "./unity-test";
import { physicsTests } from "./physics-test";
import { editorSessionTests } from "./editor-session-test";
import { exportTests } from "./export-test";
import { modelerTests } from "./modeler-test";
import { modelerMeshTests } from "./modeler-mesh-test";
import { modelerUVTests } from "./modeler-uv-test";
import { modelerArmatureTests } from "./modeler-armature-test";
import { graphAnimationTests, graphMultiTests, graphSkipTests, graphDisableTests, graphTests, builtinSourceTests, graphGroupTests, moduleKindTests, subgraphTests } from "./graph-test";

declare const process: { argv: string[], exitCode?: number };

// `npm test` runs the assertions; `npm test -- astar` also draws the visual A* demo,
// and `npm test -- astar <seed>` redraws a specific map (the demo logs the seed it used)
const args = process.argv.slice(2);
const astar = args.indexOf('astar');
const seedArg = astar >= 0 ? args[astar + 1] : undefined;
const seed = seedArg === undefined ? undefined : Number(seedArg);

runTests([regressionTests, signalTests, numbersTests, windowsTests, fixesTests, inputTests, inputManagerTests, worldTests, editorTests, graphTests, graphAnimationTests, graphMultiTests, graphSkipTests, graphDisableTests, builtinSourceTests, graphGroupTests, moduleKindTests, subgraphTests, desktopTests, viteTests, engineTests, assetsTests, editorSessionTests, assetSessionTests, prefabTests, visualTests, unityTests, physicsTests, exportTests, modelerTests, modelerMeshTests, modelerUVTests, modelerArmatureTests]).then(() => {
    if (astar < 0) return;

    if (seed !== undefined && !Number.isFinite(seed)) {
        console.error(`astar: seed must be a number, got "${seedArg}"`);
        process.exitCode = 1;
        return;
    }

    aStarTest(seed);
});
