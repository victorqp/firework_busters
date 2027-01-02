import { CONFIG } from "../shared/config.ts";
import { newPlayer } from "../shared/rules.ts";
import type { Mission } from "./mission.ts";
import { say } from "./ui.ts";

/**
 * Stands in for the mission when somebody only comes to look at the map (see tester.ts). There is no round at all: no
 * team, no opponents, no dealers, no money and no clock, only somebody who can walk, run as long as they like, and ride.
 */
export function visit(at: { x: number; y: number }): Mission {
  const me = { ...newPlayer("me", "rascal", { ...at }), hasBike: true };
  const look = {
    me, id: "", goal: null, mates: [], chase: [], markers: [], sim: { topSpeed: () => CONFIG.runSpeed, state: null },
    bike() { me.onBike = !me.onBike; if (me.onBike) say(`Full speed is ${Math.round(CONFIG.bikeSpeed * 3.6)} km/h`, 3); },
    update(_: number, where: { x: number; y: number }) { me.pos = { x: where.x, y: where.y }; },
    prey: () => null, settle() {}, brief() {}, teamUp() {}, results() {}, openLive() {},
  };
  return look as unknown as Mission;
}
