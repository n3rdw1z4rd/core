// physics2d.js: Rapier 2D, for exported games whose physics is 2D (exported as their physics.js).
// Like ./physics.ts, a classic script that leaves Rapier where player.js looks.
import * as RAPIER from "@dimforge/rapier2d-compat";
import { RAPIER_GLOBAL_2D } from "../../../src/engine/rapier-global";

(globalThis as Record<string, unknown>)[RAPIER_GLOBAL_2D] = RAPIER;
