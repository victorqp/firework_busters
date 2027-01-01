import type { Pt } from "./places.ts";

const CELL = 60;

/** Road network of one kind of way, walkable from crossing to crossing. */
export class Network {
  readonly nodes: Pt[] = [];
  private links: { to: number; speed: number }[][] = [];
  private index = new Map<string, number>();
  /** Nodes by square of 60 m, so that nobody has to look through a whole city. */
  private cells = new Map<string, number[]>();

  add(line: Pt[], oneway: boolean, speed: number) {
    const ids = line.map((p) => this.node(p));
    for (let i = 0; i + 1 < ids.length; i++) {
      if (ids[i] === ids[i + 1]) continue;
      this.links[ids[i]].push({ to: ids[i + 1], speed });
      if (!oneway) this.links[ids[i + 1]].push({ to: ids[i], speed });
    }
  }

  private node(p: Pt) {
    const key = `${Math.round(p[0] * 20)},${Math.round(p[1] * 20)}`;
    let id = this.index.get(key);
    if (id === undefined) { id = this.nodes.length; this.nodes.push(p); this.links.push([]); this.index.set(key, id); const c = `${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)}`; if (!this.cells.has(c)) this.cells.set(c, []); this.cells.get(c)!.push(id); }
    return id;
  }

  /** Where to go after arriving at `at` from `from`: straight on is likelier than turning, back only at a dead end. */
  next(from: number, at: number, random: number): { to: number; speed: number } | null {
    const [fx, fy] = this.nodes[from], [x, y] = this.nodes[at], inLen = Math.hypot(x - fx, y - fy) || 1;
    const options = this.links[at].filter((l) => l.to !== from);
    if (!options.length) return this.links[at].find((l) => l.to === from) ?? null;
    const weights = options.map((l) => {
      const [tx, ty] = this.nodes[l.to], len = Math.hypot(tx - x, ty - y) || 1;
      return 0.15 + Math.max(0, ((tx - x) * (x - fx) + (ty - y) * (y - fy)) / len / inLen) ** 2 * 2;
    });
    let r = random * weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < options.length; i++) if ((r -= weights[i]) <= 0) return options[i];
    return options[options.length - 1];
  }

  /** Links that start between two distances from a point. */
  near(x: number, y: number, from: number, to: number) {
    const out: { from: number; to: number; speed: number }[] = [];
    for (let a = Math.floor((x - to) / CELL); a <= Math.floor((x + to) / CELL); a++) for (let b = Math.floor((y - to) / CELL); b <= Math.floor((y + to) / CELL); b++) for (const i of this.cells.get(`${a},${b}`) ?? []) {
      const d = Math.hypot(this.nodes[i][0] - x, this.nodes[i][1] - y);
      if (d >= from && d <= to) for (const l of this.links[i]) out.push({ from: i, ...l });
    }
    return out;
  }

  neighbours(id: number) { return new Set(this.links[id].map((l) => l.to)).size; }

  /** Close every loose bit of road of less than `least` metres: a car there would only drive up and down. */
  closeStubs(least: number) {
    const parent = this.nodes.map((_, i) => i), root = (i: number) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
    const length = (a: number, b: number) => Math.hypot(this.nodes[a][0] - this.nodes[b][0], this.nodes[a][1] - this.nodes[b][1]), total = new Map<number, number>();
    this.links.forEach((list, i) => list.forEach((l) => { parent[root(i)] = root(l.to); }));
    // A two-way road counts once.
    this.links.forEach((list, i) => list.forEach((l) => { if (i < l.to || !this.links[l.to].some((k) => k.to === i)) total.set(root(i), (total.get(root(i)) ?? 0) + length(i, l.to)); }));
    this.links.forEach((_, i) => { if ((total.get(root(i)) ?? 0) < least) this.links[i] = []; });
  }

  /** Nodes that belong to the largest connected part; elsewhere one could get stuck. */
  mainland(): Set<number> {
    let best = new Set<number>();
    const seen = new Set<number>();
    for (let s = 0; s < this.nodes.length; s++) {
      if (seen.has(s)) continue;
      const part = new Set([s]), queue = [s];
      while (queue.length) for (const l of this.links[queue.pop()!]) if (!part.has(l.to)) { part.add(l.to); queue.push(l.to); }
      part.forEach((n) => seen.add(n));
      if (part.size > best.size) best = part;
    }
    return best;
  }

  nearest(x: number, y: number, among?: Set<number>): number {
    let best = -1, near = Infinity;
    const look = (i: number) => { const d = (this.nodes[i][0] - x) ** 2 + (this.nodes[i][1] - y) ** 2; if (d < near && (!among || among.has(i))) { near = d; best = i; } };
    // Rings of squares around the place, until nothing closer can follow.
    const ci = Math.floor(x / CELL), cj = Math.floor(y / CELL);
    for (let r = 0; r < 14; r++) {
      for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) if (Math.max(Math.abs(a), Math.abs(b)) === r) this.cells.get(`${ci + a},${cj + b}`)?.forEach(look);
      if (best >= 0 && near <= (r * CELL) ** 2) return best;
    }
    if (best < 0) this.nodes.forEach((_, i) => look(i));
    return best;
  }

  private stretches?: Map<string, [number, number][]>;
  /** The stretches of way within `reach` metres of a place, nearest first: both ends, and the point on it that is nearest. */
  beside(x: number, y: number, reach: number): { a: number; b: number; at: Pt; d: number }[] {
    if (!this.stretches) {
      this.stretches = new Map();
      this.links.forEach((list, a) => list.forEach(({ to: b }) => {
        if (a > b && this.links[b].some((l) => l.to === a)) return; // both ways are one stretch
        const [ax, ay] = this.nodes[a], [bx, by] = this.nodes[b], n = Math.ceil(Math.hypot(bx - ax, by - ay) / (CELL / 2)) || 1, seen = new Set<string>();
        for (let i = 0; i <= n; i++) seen.add(`${Math.floor((ax + ((bx - ax) * i) / n) / CELL)},${Math.floor((ay + ((by - ay) * i) / n) / CELL)}`);
        for (const k of seen) { const cell = this.stretches!.get(k); if (cell) cell.push([a, b]); else this.stretches!.set(k, [[a, b]]); }
      }));
    }
    const out = new Map<string, { a: number; b: number; at: Pt; d: number }>(), i = Math.floor(x / CELL), j = Math.floor(y / CELL);
    for (let u = i - 1; u <= i + 1; u++) for (let v = j - 1; v <= j + 1; v++) for (const [a, b] of this.stretches.get(`${u},${v}`) ?? []) {
      const [ax, ay] = this.nodes[a], [bx, by] = this.nodes[b], dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1))), at: Pt = [ax + t * dx, ay + t * dy], d = Math.hypot(x - at[0], y - at[1]);
      if (d <= reach) out.set(`${a},${b}`, { a, b, at, d });
    }
    return [...out.values()].sort((p, q) => p.d - q.d);
  }

  /** Shortest route between two nodes. `toll` can make places expensive, to walk around danger. */
  route(from: number | [node: number, metres: number][], to: number, toll: (p: Pt) => number = () => 0): Pt[] | null {
    const cost = new Map<number, number>(), came = new Map<number, number>(), done = new Set<number>(), heap: [number, number][] = [];
    const [tx, ty] = this.nodes[to];
    const push = (v: [number, number]) => { heap.push(v); for (let i = heap.length - 1; i;) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => {
      const top = heap[0], end = heap.pop()!;
      if (heap.length) { heap[0] = end; for (let i = 0;;) { let c = 2 * i + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++; if (heap[i][0] <= heap[c][0]) break; [heap[i], heap[c]] = [heap[c], heap[i]]; i = c; } }
      return top;
    };
    // With several places to start from, each with the metres to get there, the best of them is taken.
    for (const [n, c] of typeof from === "number" ? [[from, 0]] : from) if (c < (cost.get(n) ?? Infinity)) { cost.set(n, c); push([c + (typeof from === "number" ? 0 : Math.hypot(this.nodes[n][0] - tx, this.nodes[n][1] - ty)), n]); }
    while (heap.length) {
      const [, at] = pop();
      if (at === to) {
        const out = [this.nodes[at]];
        for (let n = at; came.has(n);) out.unshift(this.nodes[(n = came.get(n)!)]);
        return out;
      }
      if (done.has(at)) continue;
      done.add(at);
      const [x, y] = this.nodes[at];
      for (const { to: next } of this.links[at]) {
        const [nx, ny] = this.nodes[next], c = cost.get(at)! + Math.hypot(nx - x, ny - y) + toll([nx, ny]);
        if (c < (cost.get(next) ?? Infinity)) { cost.set(next, c); came.set(next, at); push([c + Math.hypot(nx - tx, ny - ty), next]); }
      }
    }
    return null;
  }
}
