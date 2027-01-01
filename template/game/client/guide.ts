import type { Pt } from "../shared/places.ts";
import type { GameMap } from "../shared/sim.ts";

type Spot = { x: number; y: number };

/** Which way to go: along streets and over bridges, not straight through houses and canals. */
export class Guide {
  private path: Pt[] = [];
  private goal: Spot | null = null;
  private next = 0;
  constructor(private readonly map: GameMap) {}

  private picked: Spot | null = null;
  private again = 0;
  /** How far it is on foot. */
  private walk(me: Spot, to: Spot): number {
    if (Math.hypot(to.x - me.x, to.y - me.y) < 45 && this.map.free([me.x, me.y], [to.x, to.y])) return Math.hypot(to.x - me.x, to.y - me.y);
    const path = this.map.nav.route(this.map.entry(me.x, me.y), this.map.entry(to.x, to.y));
    if (!path?.length) return Infinity;
    const all = [[me.x, me.y], ...path, [to.x, to.y]];
    return all.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - all[i][0], p[1] - all[i][1]), 0);
  }
  /** The place that is the shortest walk away. As the crow flies it can be close by and yet on the other side of a canal. */
  closest<T extends Spot>(me: Spot, places: T[], now: number): T {
    const kept = this.picked && places.find((p) => p.x === this.picked!.x && p.y === this.picked!.y);
    if (kept && now < this.again) return kept;
    this.again = now + 1500;
    const straight = (p: Spot) => Math.hypot(p.x - me.x, p.y - me.y), near = [...places].sort((p, q) => straight(p) - straight(q));
    // Something else has to be clearly closer, or the arrow would keep changing its mind.
    let best = kept || near[0], least = kept ? this.walk(me, kept) * 0.85 : Infinity;
    for (const p of near.slice(0, 5)) { if (straight(p) >= least) break; if (p === kept) continue; const d = this.walk(me, p); if (d < least) { least = d; best = p; } }
    this.picked = best;
    return best;
  }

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
