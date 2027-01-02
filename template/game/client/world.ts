import type { Material } from "./houses.ts";
import type { Plane } from "../shared/relief.ts";
import type { Face } from "./faces.ts";
import type { Gable } from "./gables.ts";
import type { Landmark } from "./landmarks.ts";

/** The world file written by template/pipeline/build.py. Integers are centimetres. */
export interface Building { id: string; y: number; f: number; o: [number, number]; v: number[]; r: number[][][]; w: number[][][]; /** Palette numbers: wall, ground floor, sloped roof, flat roof; -1 is unknown. */ c: number[];
  /** Index into styles or -1; per wall 1 when it is in the open; the wall that faces the street. */ s: number; e: number[]; d: number;
  /** Depth of the front garden in centimetres, or 0. */ g: number;
  /** What the aerial photo and the laser scan show in that garden: per cent green, plants (along, out, height) and green ground (from, to, out), in decimetres. */ j?: [number, number[], number[]];
  /** Height in cm of a low wall around it, noted from photos. */ u?: number;
  /** House number, or a range for a block of flats, and the street as an index into names. */ n: string; q: number;
  /** Number of the front that was measured in a photo, and the colours of its frames and door. */ l?: number; x?: [string, string];
  /** Openings of a way through the building: the two corners at the ground of each. */ k?: [number, number][];
  /** Where the ground floor stands back below the first: outline, height, posts and columns, all in cm. The walls around it are the last ones of the building. */ i?: [number[], number, number[], number[]?][];
  /** Doors that are known: wall and place. */ h?: [number, number, number][];
  /** What it is used for: 0 homes, 1 shops, 2 offices, 3 industry, 4 school, 5 sport, 6 meeting, 7 care, 8 hotel, 9 church. */ t?: number;
  /** The top of the front and, when it is not brick, what the wall is of, from the register of listed buildings. */ a?: [Gable, string?];
  /** Walls measured in photos one by one, see faces.ts. */ m?: Face[];
  /** Places with a front of their own: wall, middle x and y, width, kind, name. */ p?: [number, number, number, number, string, string, number?][] }
export interface Style { wall: string; material: Material; base: string | null; baseMaterial: Material | null; frame: string; door: string }
/** A front as it is in reality: every part with its left and lower side and its size in metres, and how many panes or what colour. */
export interface Layout { width: number; parts: [kind: "window" | "frenchwindow" | "box" | "door" | "panel" | "slit" | "balcony" | "shutter" | "garage" | "porch" | "canopy" | "landing" | "aside" | "recess" | "sidedoor", x: number, y: number, w: number, h: number, more?: number | string][] }
export interface Chunk { ground: Record<string, number[][][]>; /** Kerbs, grass edges and so on, see edges.ts. */ edge?: [string, string, number[], number?][]; buildings: Building[]; props: Record<string, any[][]>; /** Heights of slopes, see shared/relief.ts. */ relief?: number[]; /** Water too wide to step over. */ wide?: number[][][]; /** Water between quays, see canal.ts. */ deep?: [number[][], number, number[]][]; /** Level ground around it, for squares that have such water. */ floor?: number[][][]; /** Bridges with a floor of their own: what they are paved with, and their outline. */ span?: [string, number[][], Plane][]; /** Lakes and ponds: outline and level of the water in cm. */ sheet?: [number[][], number][] }
export interface World {
  id: string; name: string; shortName: string; /** City whose own data was used as well, for the credits. */ city?: string; origin: [number, number]; /** Longitude and latitude of the origin. */ center: [number, number]; chunkSize: number; groundOrder: string[];
  outline: number[][]; neighbourhoods: { name: string; rings: number[][] }[];
  /** Street names used by addresses and corner signs. */
  names: string[];
  palette: string[];
  styles: Style[];
  layouts?: Layout[];
  landmarks: Landmark[];
  /** [0 ramp | 1 bridge | 2 part of a landmark, half width, ax, ay, az, bx, by, bz] */
  decks: number[][];
  /** Kind, one-way, speed, points, and 1 where nobody may walk. */ ways: [string, number, number, number[], number?][]; chunks: Record<string, Chunk>;
}

/** What a piece of ground is for; what it is made of comes after the dot, as in "footway.brick". */
export const roleOf = (kind: string) => kind.split(".")[0];

/** Filled in while building, see vite.config.ts. */
declare const __MAPS__: Record<string, [packed: number, unpacked: number, name: string]>;
export const MAPS = typeof __MAPS__ === "undefined" ? {} : __MAPS__;

/** Download and unpack a world. `progress` hears how much is in, from 0 to 1. */
export async function loadWorld(region: string, progress: (part: number) => void = () => {}): Promise<World> {
  const res = await fetch(`./${region}/world.json.gz`);
  if (!res.ok) throw new Error(`Map download failed (${res.status})`);
  const data = await collect(res, MAPS[region], progress);
  progress(1);
  // Let the bar set off on its last stretch before unpacking keeps the browser busy.
  await new Promise((r) => setTimeout(r, 60));
  // Some servers already undo the gzip encoding on the way.
  if (!zipped(new Uint8Array(data, 0, 2))) return JSON.parse(new TextDecoder().decode(data));
  return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("gzip"))).json();
}
const zipped = (head: Uint8Array) => head[0] === 0x1f && head[1] === 0x8b;

async function collect(res: Response, sizes: [number, number, string] = [2.5e6, 9e6, ""], progress: (part: number) => void): Promise<ArrayBuffer> {
  // Asking for a reader claims the body, so only do that when it is going to be used.
  if (!res.body?.getReader) return res.arrayBuffer();
  const reader = res.body.getReader(), parts: Uint8Array[] = [];
  let got = 0, total = 0;
  for (let r = await reader.read(); !r.done; r = await reader.read()) {
    parts.push(r.value);
    total ||= zipped(r.value) ? sizes[0] : sizes[1];
    got += r.value.length;
    progress(Math.min(1, got / total));
  }
  const all = new Uint8Array(got);
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  return all.buffer;
}

/** Undo the delta encoding: returns [x, y] pairs in metres. */
export function points(flat: number[]): [number, number][] {
  const out: [number, number][] = [];
  let x = 0, y = 0;
  for (let i = 0; i < flat.length; i += 2) out.push([(x += flat[i]) / 100, (y += flat[i + 1]) / 100]);
  return out;
}
