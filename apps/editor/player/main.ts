// The prebuilt player that exported games run (player.js): the engine and three.js, as one
// classic script. The editor app's build makes it (see vite.config.ts) and Export copies it.
import { runExportedGame } from "../../../src/engine/export";

void runExportedGame();
