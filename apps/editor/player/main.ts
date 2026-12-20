// The prebuilt player that exported games run (player.js): the engine and three.js, as one
// classic script. The editor app's build makes it (see vite.config.ts) and Export copies it.
// Rapier isn't in it: a game with physics also gets physics.js (./physics.ts), which loads first.
import { runExportedGame } from "../../../src/engine/export";
import { RAPIER_GLOBAL, setRapierLoader, type Rapier3D } from "../../../src/engine/physics";

setRapierLoader(async () => {
    const rapier = (globalThis as Record<string, unknown>)[RAPIER_GLOBAL] as Rapier3D | undefined;
    if (!rapier) throw new Error("this game has physics, but physics.js is missing");
    return rapier;
});

void runExportedGame();
