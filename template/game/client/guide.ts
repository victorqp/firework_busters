import type { Pt } from "../shared/places.ts";
import type { GameMap } from "../shared/sim.ts";

type Spot = { x: number; y: number };

/** Which way to go: along streets and over bridges, not straight through houses and canals. */
export class Guide {
  private path: Pt[] = [];
  private goal: Spot | null = null;
  private next = 0;
  constructor(private readonly map: GameMap) {}

  /** The place to walk to first, and how far it is to the goal along the way. `now` is in milliseconds. */
  towards(me: Spot, goal: Spot, now: number): Spot & { metres: number } {
    const straight = Math.hypot(goal.x - me.x, goal.y - me.y), direct = { x: goal.x, y: goal.y, metres: straight };
    if (straight < 45 && this.map.free([me.x, me.y], [goal.x, goal.y])) { this.goal = null; return direct; }
    // Look again now and then: people wander off, and whoever is being chased does not stand still.
    if (!this.goal || now > this.next || Math.hypot(goal.x - this.goal.x, goal.y - this.goal.y) > 12) {
      this.next = now + 1500;
      this.goal = { x: goal.x, y: goal.y };
      this.path = this.map.nav.route(this.map.entry(me.x, me.y), this.map.entry(goal.x, goal.y)) ?? [];
    }
    if (!this.path.length) return direct;
    // The farthest corner that is in sight, so the arrow points down the street and not at one's feet.
    let to = -1;
    for (let i = 0; i < this.path.length && i < 60; i++) {
      const [x, y] = this.path[i], far = Math.hypot(x - me.x, y - me.y);
      if (far > 70) break;
      if (this.map.free([me.x, me.y], [x, y])) to = i;
    }
    if (to < 0) to = 0;
    // Close to that corner already: on to the next one.
    if (Math.hypot(this.path[to][0] - me.x, this.path[to][1] - me.y) < 4 && to + 1 < this.path.length) to++;
    const [x, y] = this.path[to], rest = this.path.slice(to), end = rest.at(-1)!;
    let metres = Math.hypot(x - me.x, y - me.y) + Math.hypot(goal.x - end[0], goal.y - end[1]);
    for (let i = 0; i + 1 < rest.length; i++) metres += Math.hypot(rest[i + 1][0] - rest[i][0], rest[i + 1][1] - rest[i][1]);
    return { x, y, metres };
  }
}
