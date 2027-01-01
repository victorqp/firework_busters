import type { Pt } from "./places.ts";
import type { Vec } from "./rules.ts";
import { gameMap, type GameMap } from "./sim.ts";
import { Cover } from "./cover.ts";
import { Relief, type Plane } from "./relief.ts";
import type { DeckSegment } from "./surface.ts";

/** The part of a region the server needs, in centimetres. Made by tools/pack.ts. */
export interface RulesFile { ways: [string, number[]][]; walls: number[]; /** What one can hide behind: x and y of large trees, both ends of high hedges and walls. */ trees?: number[]; screens?: number[]; decks: number[][]; centres: Pt[]; /** Outlines of the neighbourhoods. */ area: number[][]; /** Heights per chunk, see relief.ts. */ relief: Record<string, number[]>; /** Outlines of bridges with a floor of their own, per chunk. */ spans?: Record<string, [number[][], Plane][]>; chunkSize: number; /** Fences and hedges as separate pieces, and water, each piece as an outline with its islands. */ barriers: number[]; water: number[][][] }

export function unpackRules(f: RulesFile): { map: GameMap; centres: Vec[]; relief: Relief } {
  const line = (flat: number[]) => { const out: Pt[] = []; let x = 0, y = 0; for (let i = 0; i < flat.length; i += 2) out.push([(x += flat[i]) / 100, (y += flat[i + 1]) / 100]); return out; };
  const relief = new Relief(f.relief, f.chunkSize, Object.fromEntries(Object.entries(f.spans ?? {}).map(([k, list]) => [k, list.map(([rings, plane]) => [rings.map(line), plane] as [Pt[][], Plane])])));
  // One at a time: a list of all of them would not fit in the memory of the server.
  const fours = function* (flat: number[]) { for (let i = 0; i < flat.length; i += 4) yield [flat[i] / 100, flat[i + 1] / 100, flat[i + 2] / 100, flat[i + 3] / 100]; };
  const twos = function* (flat: number[]) { for (let i = 0; i < flat.length; i += 2) yield [flat[i] / 100, flat[i + 1] / 100]; };
  const cover = new Cover(twos(f.trees ?? []), fours(f.screens ?? []));
  return { map: gameMap(f.ways.map(([kind, flat]) => ({ kind, line: line(flat) })), fours(f.walls), f.decks.map((d) => d.map((v) => v / 100) as unknown as DeckSegment), f.area.map(line), (x, y) => relief.height(x, y), fours(f.barriers), f.water.map((rings) => rings.map(line)), cover), relief, centres: f.centres.map(([x, y]) => ({ x, y })) };
}
