/** Opens a map the way the game server does and prints how many megabytes that takes. check.ts runs it with little memory. */
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { toRules } from "../template/game/client/mapdata.ts";
import { Room } from "../template/game/shared/room.ts";
import { unpackRules } from "../template/game/shared/rulesfile.ts";

const id = process.argv[2], made = `data/regions/${id}/rules.json`;
const read = () => unpackRules(JSON.parse(existsSync(made) ? readFileSync(made, "utf8") : JSON.stringify(toRules(JSON.parse(gunzipSync(readFileSync(`data/regions/${id}/world.json.gz`)).toString())))));
const { map, centres } = read(), room = new Room("play", map, centres, () => {});
(globalThis as any).gc?.();
const { heapUsed, arrayBuffers } = process.memoryUsage();
console.log(JSON.stringify({ mb: Math.round((heapUsed + arrayBuffers) / 1e6), room: Boolean(room) }));
