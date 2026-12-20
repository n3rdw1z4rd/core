// physics.js: Rapier for exported games that have bodies or colliders, as a classic script that
// leaves it where player.js looks (see ./main.ts). Games without physics don't get it.
import * as RAPIER from "@dimforge/rapier3d-compat";
import { RAPIER_GLOBAL } from "../../../src/engine/rapier-global";

(globalThis as Record<string, unknown>)[RAPIER_GLOBAL] = RAPIER;
