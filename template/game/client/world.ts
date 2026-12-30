import type { Material } from "./houses.ts";
import type { Landmark } from "./landmarks.ts";

/** The world file written by template/pipeline/build.py. Integers are centimetres. */
export interface Building { id: string; y: number; f: number; o: [number, number]; v: number[]; r: number[][][]; w: number[][][]; /** Palette numbers: wall, ground floor, sloped roof, flat roof; -1 is unknown. */ c: number[];
  /** Index into styles or -1; per wall 1 when it is in the open; the wall that faces the street. */ s: number; e: number[]; d: number;
  /** Depth of the front garden in centimetres, or 0. */ g: number;
  /** House number, or a range for a block of flats, and the street as an index into names. */ n: string; q: number }
export interface Style { wall: string; material: Material; base: string | null; baseMaterial: Material | null; frame: string; door: string }
export interface Chunk { ground: Record<string, number[][][]>; buildings: Building[]; props: Record<string, any[][]>; /** Heights of slopes, see shared/relief.ts. */ relief?: number[] }
export interface World {
  id: string; name: string; shortName: string; origin: [number, number]; /** Longitude and latitude of the origin. */ center: [number, number]; chunkSize: number; groundOrder: string[];
  outline: number[][]; neighbourhoods: { name: string; rings: number[][] }[];
  /** Street names used by addresses and corner signs. */
  names: string[];
  palette: string[];
  styles: Style[];
  landmarks: Landmark[];
  /** [0 ramp | 1 bridge | 2 part of a landmark, half width, ax, ay, az, bx, by, bz] */
  decks: number[][];
  ways: [string, number, number, number[]][]; chunks: Record<string, Chunk>;
}

/** Download and unpack a world. `progress` hears how much is in, from 0 to 1. */
export async function loadWorld(url: string, progress: (part: number) => void = () => {}): Promise<World> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Map download failed (${res.status})`);
  const data = await collect(res, progress);
  // Let the full bar be seen before unpacking keeps the browser busy.
  await new Promise((r) => setTimeout(r, 60));
  const head = new Uint8Array(data, 0, 2);
  // Some servers already undo the gzip encoding on the way.
  if (head[0] !== 0x1f || head[1] !== 0x8b) return JSON.parse(new TextDecoder().decode(data));
  return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("gzip"))).json();
}

async function collect(res: Response, progress: (part: number) => void): Promise<ArrayBuffer> {
  // Asking for a reader claims the body, so only do that when it is going to be used.
  if (!res.body?.getReader) return res.arrayBuffer();
  const reader = res.body.getReader(), size = Number(res.headers.get("content-length")), parts: Uint8Array[] = [];
  // With gzip undone on the way, about five times the announced size arrives. Without a size, guess.
  const total = !size ? 6e6 : res.headers.get("content-encoding") ? size * 5 : size;
  let got = 0;
  for (let r = await reader.read(); !r.done; r = await reader.read()) { parts.push(r.value); got += r.value.length; progress(Math.min(0.97, got / total)); }
  const all = new Uint8Array(got);
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  progress(1);
  return all.buffer;
}

/** Undo the delta encoding: returns [x, y] pairs in metres. */
export function points(flat: number[]): [number, number][] {
  const out: [number, number][] = [];
  let x = 0, y = 0;
  for (let i = 0; i < flat.length; i += 2) out.push([(x += flat[i]) / 100, (y += flat[i + 1]) / 100]);
  return out;
}
