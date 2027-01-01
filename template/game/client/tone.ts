import * as THREE from "three";

/**
 * The neutral tone mapping of three.js first takes away the light that glass and gloss add to everything. Nothing here
 * is made that way, so in the shade it only took the grey out of a colour: red-brown brick turned blood red and sand
 * turned orange. Without that step a wall has the colour that was measured.
 */
const chunk = THREE.ShaderChunk as unknown as Record<string, string>;
export const HONEST = chunk.tonemapping_pars_fragment.includes("color -= offset;");
chunk.tonemapping_pars_fragment = chunk.tonemapping_pars_fragment.replace("color -= offset;", "color -= offset * 0.12;");
