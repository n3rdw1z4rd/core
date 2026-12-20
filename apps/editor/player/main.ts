// The prebuilt player that exported games run (player.js): the engine and three.js, as one
// classic script. The editor app's build makes it (see vite.config.ts) and Export copies it.
// Rapier isn't in it: a game with physics also gets physics.js (./physics.ts, or ./physics2d.ts
// for 2D physics), which loads first.
import { runExportedGame } from "../../../src/engine/export";
import { RAPIER_GLOBAL, RAPIER_GLOBAL_2D, setRapierLoader, type Rapier2D, type Rapier3D } from "../../../src/engine/physics";

const take = <R>(name: string) => async () => {
    const rapier = (globalThis as Record<string, unknown>)[name] as R | undefined;
    if (!rapier) throw new Error("this game has physics, but physics.js is missing (or is for the other dimension)");
    return rapier;
};
setRapierLoader(take<Rapier3D>(RAPIER_GLOBAL));
setRapierLoader(take<Rapier2D>(RAPIER_GLOBAL_2D), "2d");

void runExportedGame();
