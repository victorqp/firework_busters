import { CONFIG } from "../shared/config.ts";

/**
 * `?tester=1` in the address opens the game to look at the map: dive from the big map to any place, without a clock.
 * It is always solo and nothing of it is kept: no nickname, no score, no game to come back to. So it is no way to cheat
 * and needs no password.
 */
export const visiting = new URLSearchParams(location.search).has("tester");
/** Diving to any place and the fireworks preview; in a build for your own computer also without the address. */
export const tools = CONFIG.testTools || visiting;
