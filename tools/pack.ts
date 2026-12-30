/** Writes rules.json next to every world file: the small part of the map that the game server needs. */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { toRules } from "../template/game/client/mapdata.ts";

for (const id of readdirSync("data/regions")) {
  const file = `data/regions/${id}/world.json.gz`;
  if (!existsSync(file)) continue;
  const rules = toRules(JSON.parse(gunzipSync(readFileSync(file)).toString())), text = JSON.stringify(rules);
  writeFileSync(`data/regions/${id}/rules.json`, text);
  console.log(`${id}: ${rules.walls.length / 4} walls, ${rules.centres.length} centres, ${(text.length / 1e6).toFixed(1)} MB`);
}
