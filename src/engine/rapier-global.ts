/**
 * The global an exported game's `physics.js` puts Rapier in, for the player to take (see
 * `setRapierLoader`). A module of its own, so physics.js can name it without the engine.
 *
 * @category Physics
 */
export const RAPIER_GLOBAL = '__n3rdw1z4rdRapier3d';

/** The same, for Rapier 2D (a 2D game's `physics.js`). @category Physics */
export const RAPIER_GLOBAL_2D = '__n3rdw1z4rdRapier2d';
