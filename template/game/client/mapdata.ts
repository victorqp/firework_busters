import { CONFIG } from "../shared/config.ts";
import { insideRing, type Pt } from "../shared/places.ts";
import type { Plane } from "../shared/relief.ts";
import { unpackRules, type RulesFile } from "../shared/rulesfile.ts";
import type { GameMap } from "../shared/sim.ts";
import { carportFence, type Carport } from "./carports.ts";
import { footing } from "./footing.ts";
import { passageWalls } from "./passages.ts";
import { vaultWalls } from "./vaults.ts";
import { points, type World } from "./world.ts";

/** Collect from the world file what the rules need: ways, building walls and raised paths. */
export function toRules(world: World): RulesFile {
  const walls: number[] = [];
  for (const chunk of Object.values(world.chunks)) for (const b of chunk.buildings) for (const [ring] of b.w) {
    if (Math.max(...ring.map((i) => b.v[i * 3 + 2])) <= 80) continue; // no higher than a step
    const at = (i: number) => [b.o[0] + b.v[i * 3], b.o[1] + b.v[i * 3 + 1]];
    for (const [p, q] of footing(ring, (i) => b.v[i * 3 + 2] < 100, b.k, Boolean(b.i))) { const s = at(p), e = at(q); if (s[0] !== e[0] || s[1] !== e[1]) walls.push(...s, ...e); }
  }
  for (const l of world.landmarks) if (l.kind === "mirror") l.footprint.forEach(([x, y], i) => { const [bx, by] = l.footprint[(i + 1) % l.footprint.length]; walls.push(...[x, y, bx, by].map((v) => Math.round(v * 100))); });
  for (const l of world.landmarks) if (l.kind === "vaults" || l.kind === "loose") for (const [[ax, ay], [bx, by]] of vaultWalls(l)) walls.push(...[ax, ay, bx, by].map((v) => Math.round(v * 100)));
  for (const { props } of Object.values(world.chunks)) for (const p of props.pass ?? []) for (const [[ax, ay], [bx, by]] of passageWalls(p)) walls.push(...[ax, ay, bx, by].map((v) => Math.round(v * 100)));
  for (const { props } of Object.values(world.chunks)) for (const p of props.carport ?? []) walls.push(...carportFence(p as unknown as Carport).flat().map((v) => Math.round(v * 100)));
  const barriers: number[] = [], fence = (line: Pt[]) => { for (let i = 0; i + 1 < line.length; i++) barriers.push(...[...line[i], ...line[i + 1]].map((v) => Math.round(v * 100))); }, ring = (flat: number[]) => { const p = points(flat); fence([...p, p[0]]); };
  for (const { props } of Object.values(world.chunks)) {
    for (const [, flat] of props.fence ?? []) fence(points(flat as unknown as number[]));
    for (const [rings] of props.wall ?? []) ring((rings as unknown as number[][])[0]);
    for (const [kind, , rings] of props.shrub ?? []) if ((kind as unknown as string) === "hedge") ring((rings as unknown as number[][])[0]);
  }
  // What one can hide behind, see cover.ts.
  const trees: number[] = [], screens: number[] = [], tall = CONFIG.cover.screen * 100, screen = (line: Pt[]) => { for (let i = 0; i + 1 < line.length; i++) screens.push(...[...line[i], ...line[i + 1]].map((v) => Math.round(v * 100))); }, round = (flat: number[]) => { const p = points(flat); screen([...p, p[0]]); };
  for (const { props } of Object.values(world.chunks)) {
    for (const [x, y, h] of props.tree ?? []) if ((h || 7) >= CONFIG.cover.tall) trees.push(x, y);
    for (const [rings, cm] of props.wall ?? []) if (cm >= tall) round((rings as unknown as number[][])[0]);
    for (const [, cm, rings] of props.shrub ?? []) if (cm >= tall) round((rings as unknown as number[][])[0]);
    for (const [kind, flat, cm] of props.fence ?? []) if (kind !== "hek" && cm >= tall) screen(points(flat as unknown as number[]));
  }
  const water = Object.values(world.chunks).flatMap((c) => c.wide ?? c.ground.water ?? []);
  // Rounds start in the middle of the homes of a neighbourhood.
  const homes = Object.values(world.chunks).flatMap((c) => c.buildings).filter((b) => b.n).map((b) => [b.o[0] / 100, b.o[1] / 100] as Pt);
  const centres = world.neighbourhoods.map((n) => homes.filter((h) => insideRing(h, points(n.rings[0])))).filter((h) => h.length > 150)
    .map((h) => [Math.round(h.reduce((s, p) => s + p[0], 0) / h.length), Math.round(h.reduce((s, p) => s + p[1], 0) / h.length)] as Pt);
  return { trees, screens, ways: world.ways.filter((w) => w[0] !== "bus" && w[0] !== "tram").map(([kind, , , flat]) => [kind, flat]), walls, decks: world.decks.map(([, half, ...c]) => [...c, half]), centres: centres.length ? centres : [[0, 0]], area: world.neighbourhoods.flatMap((n) => n.rings), chunkSize: world.chunkSize, barriers, water,
    relief: Object.fromEntries(Object.entries(world.chunks).filter(([, c]) => c.relief).map(([k, c]) => [k, c.relief!])),
    spans: Object.fromEntries(Object.entries(world.chunks).filter(([, c]) => c.span).map(([k, c]) => [k, c.span!.map(([, rings, plane]) => [rings, plane] as [number[][], Plane])])) };
}
export const toGameMap = (world: World): GameMap => unpackRules(toRules(world)).map;
