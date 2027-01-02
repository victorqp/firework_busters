/**
 * Checks before a map goes online. Every item is a mistake that was made once, so that no new region repeats it.
 * Usage: tools/check.ts [region ...]; without names all regions. Ends with an error when something is wrong.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";
import type { Pt } from "../template/game/shared/places.ts";

const ctx: any = new Proxy({}, { get: (_, k) => (String(k).endsWith("Gradient") ? () => ({ addColorStop() {} }) : k === "getImageData" ? () => ({ data: [] }) : k === "measureText" ? () => ({ width: 9 }) : () => {}), set: () => true });
(globalThis as any).document = { createElement: () => ({ getContext: () => ctx, width: 0, height: 0 }) };
const THREE = await import("three");
const { Scenery } = await import("../template/game/client/scene.ts");
const { toGameMap, toRules } = await import("../template/game/client/mapdata.ts");
const { points, roleOf } = await import("../template/game/client/world.ts");
const { insideRing, snapToWay } = await import("../template/game/shared/places.ts");
const { Walls } = await import("../template/game/shared/walls.ts");
const { Sim, standings } = await import("../template/game/shared/sim.ts");
const { CONFIG } = await import("../template/game/shared/config.ts");

const { FURNITURE, furniture, modelFor } = await import("../template/game/client/furniture.ts");
const { KINDS } = await import("../template/game/client/storefront.ts");

let wrong = 0;
/**
 * Playing dozens of rounds on every map takes longer than Cloudflare allows a build to last. A map that passes on your
 * own computer is noted in checked.json, together with a fingerprint of the map and the program. Where a version is
 * published, maps with the same fingerprint are not played again. After a change that was not checked at home the
 * default map is still played there. The checks of the map itself always run.
 */
const NOTE = "data/regions/checked.json", publishing = Boolean(process.env.WORKERS_CI);
/** Everything the simulated rounds are made of: these two tools and whatever they load, so not the menus. */
// What only changes how things look cannot upset a round.
const LOOKS = /client\/(photos|water|daylight|sky|reflection|textures|lettering)\.ts$/;
const parts = new Set<string>(), follow = (file: string) => {
  if (LOOKS.test(file) || parts.has(file) || !existsSync(file)) return;
  parts.add(file);
  for (const [, to] of readFileSync(file, "utf8").matchAll(/(?:from|import\()\s*"(\.[^"]+\.ts)"/g)) follow(join(dirname(file), to));
};
follow("tools/check.ts"); follow("tools/playtest.ts"); follow("tools/crowd.ts");
const program = [...parts].sort().map((f) => readFileSync(f, "utf8").replace(/\r/g, "")).join("\n");
const fingerprint = (id: string) => createHash("sha256").update(program).update(readFileSync(`data/regions/${id}/world.json.gz`)).digest("hex").slice(0, 24);
const noted = (): Record<string, string> => (existsSync(NOTE) ? JSON.parse(readFileSync(NOTE, "utf8")) : {});
const say = (ok: boolean, what: string, found: string) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}: ${found}`); if (!ok) wrong++; };
/** Real data is never perfect, so most checks allow a small share. */
const few = (what: string, bad: number, all: number, share: number, where: string[] = []) => say(bad <= Math.max(share && 1, all * share), what, `${bad} of ${all}${bad ? ` ${where.slice(0, 5).join(" ")}` : ""}`);
/** The same draws every time, or the result would depend on luck. */
const dice = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), seed | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const middle = (list: number[]) => [...list].sort((a, b) => a - b)[list.length >> 1] ?? 0;

function check(id: string) {
  const file = `data/regions/${id}/world.json.gz`, started = performance.now();
  console.log(`\n== ${id}`);
  const world = JSON.parse(gunzipSync(readFileSync(file)).toString()), map = toGameMap(world), rules = `data/regions/${id}/rules.json`, chunks: any[] = Object.values(world.chunks);
  const props = (kind: string): any[][] => chunks.flatMap((c) => c.props[kind] ?? []), at = (p: any[]): Pt => [p[0] / 100, p[1] / 100], spot = ([x, y]: Pt) => `(${Math.round(x)},${Math.round(y)})`;

  // -- What the map consists of
  say(statSync(file).size < 10e6, "the download is small enough", `${(statSync(file).size / 1e6).toFixed(1)} MB`);
  const homes = chunks.flatMap((c) => c.buildings).filter((b) => b.n).map((b): Pt => [b.o[0] / 100, b.o[1] / 100]);
  say(homes.length > 20, "houses with a number", String(homes.length));
  say(chunks.some((c) => c.relief), "hills and ditches from the height data", chunks.some((c) => c.relief) ? "present" : "missing: run heights.py and build.py");
  const pitch = props("pitch") as unknown as [number, number, number, number, number, string][], onPitch = (x: number, y: number) => pitch.find((p) => { const t = (p[2] * Math.PI) / 180, dx = x - p[0], dy = y - p[1]; return Math.abs(dx * Math.cos(t) + dy * Math.sin(t)) < p[3] / 2 && Math.abs(dy * Math.cos(t) - dx * Math.sin(t)) < p[4] / 2; });
  const swings = (props("play") as unknown as number[][]).filter(([x, y]) => onPitch(x, y));
  say(!swings.length, "no swings on a sports pitch", swings.slice(0, 3).map(([x, y]) => `${Math.round(x / 100)},${Math.round(y / 100)}`).join(" ") || `${pitch.length} pitches`);
  say(props("fence").every((f) => f[2] > 0), "every fence has a height", `${props("fence").length} fences`);
  say(world.neighbourhoods.length > 0 && Boolean(world.shortName), "the region has a name for the messages", world.shortName);

  // -- Nothing stands in the way
  const paths = new Walls(), lines: { kind: string; line: Pt[] }[] = world.ways.map(([kind, , , flat]: any) => ({ kind, line: points(flat) }));
  for (const { kind, line } of lines) if (kind === "bike" || kind === "foot") for (let i = 0; i + 1 < line.length; i++) paths.add(...line[i], ...line[i + 1]);
  const gap = ([x, y]: Pt) => paths.distance(x, y, 6);
  for (const [kind, room] of [["tree", 1.2], ["lamp", 0.8], ["sign", 0.8], ["bench", 1.2], ["bin", 0.9], ["bikerack", 1], ["cabinet", 1]] as const) {
    const bad = props(kind).filter((p) => gap(at(p)) < room);
    few(`${kind} in the way on a path`, bad.length, props(kind).length, 0.01, bad.map((p) => spot(at(p))));
  }
  const blocks = map.walls, inside = (p: Pt) => map.water.at(...p);
  const wet = ["tree", "lamp", "bench", "bin", "sign"].flatMap(props).filter((p) => inside(at(p)));
  few("trees and street furniture in the water", wet.length, props("tree").length, 0.004, wet.map((p) => spot(at(p))));
  const cars = props("park"), body = ([x, y, deg]: any[]) => { const a = (deg * Math.PI) / 180, [u, v] = [Math.cos(a) * 1.9, Math.sin(a) * 1.9]; return [[x / 100 - u, y / 100 - v], [x / 100 + u, y / 100 + v]] as [Pt, Pt]; };
  const parkedIn = cars.filter((c) => !blocks.clear(...body(c)));
  few("parked cars inside a building", parkedIn.length, cars.length, 0.005, parkedIn.map((p) => spot(at(p))));
  const cells = new Map<string, any[][]>();
  for (const c of cars) { const k = `${Math.floor(c[0] / 500)},${Math.floor(c[1] / 500)}`; cells.set(k, [...(cells.get(k) ?? []), c]); }
  const tight = cars.filter((c) => { const [i, j] = [Math.floor(c[0] / 500), Math.floor(c[1] / 500)]; for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (const o of cells.get(`${i + a},${j + b}`) ?? []) if (o !== c && Math.hypot(o[0] - c[0], o[1] - c[1]) < 170) return true; return false; });
  few("parked cars on top of each other", tight.length, cars.length, 0.005, tight.map((p) => spot(at(p))));

  const scenery: any = new Scenery(world, "night"); // the night has the most parked cars
  while (scenery.buildNext(0, 0));
  const bushes = new Set(scenery.shapes.bush), m = new THREE.Matrix4(), pos = new THREE.Vector3(), size = new THREE.Vector3(), turn = new THREE.Quaternion();
  let all = 0; const over: string[] = [];
  scenery.scene.traverse((o: any) => { if (!o.isInstancedMesh || !bushes.has(o.geometry)) return; for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, m); m.decompose(pos, turn, size); all++; if (gap([pos.x, -pos.z]) < Math.min(size.x, size.z) * 0.8) over.push(spot([pos.x, -pos.z])); } });
  few("bushes growing over a path", over.length, all, 0.005, over);
  const crowns = props("tree").filter((p) => scenery.constructor && ["Pinus", "Picea", "Abies", "Taxus", "Cedrus", "Pseudotsuga"].includes(p[3]) && (p[2] || 7) * 0.21 < 2.1 && gap(at(p)) < (p[2] || 7) * 0.17);
  few("low branches of evergreens over a path", crowns.length, props("tree").length, 0.002, crowns.map((p) => spot(at(p))));

  for (const what of ["bike", "foot"]) {
    let open = 0; const stuck: string[] = [];
    for (const { kind, line } of lines) {
      if (kind !== what) continue;
      const p = { x: line[0][0], y: line[0][1], z: map.surface.height(line[0][0], line[0][1], 10) ?? 0 };
      const through = line.slice(1).every(([tx, ty]) => {
        for (let n = Math.hypot(tx - p.x, ty - p.y) * 10 + 60; n > 0; n--) {
          const d = Math.hypot(tx - p.x, ty - p.y);
          if (d <= 0.7) return true;
          map.surface.move(p, ((tx - p.x) / d) * 0.2, ((ty - p.y) / d) * 0.2);
          if (p.z - map.surface.ground(p.x, p.y) < 1.5) scenery.obstacles.resolve(p, 0.35);
        }
        return false;
      });
      if (through) open++; else stuck.push(spot([p.x, p.y]));
    }
    few(`${what === "bike" ? "cycle paths" : "footpaths"} that are blocked`, stuck.length, open + stuck.length, 0.02, stuck);
  }

  // -- What one sees is what one bumps into
  const GRID = 0.8, visible = new Set<string>(), tri = [0, 1, 2].map(() => new THREE.Vector3()), at4 = new THREE.Matrix4(), one = new THREE.Matrix4();
  scenery.scene.updateMatrixWorld(true);
  scenery.scene.traverse((o: any) => {
    if (!o.isMesh || o.renderOrder < 0) return;
    const p = o.geometry.attributes.position, ix = o.geometry.index, n = (ix ? ix.count : p.count) / 3;
    for (let k = 0; k < (o.isInstancedMesh ? o.count : 1); k++) {
      at4.copy(o.matrixWorld); if (o.isInstancedMesh) { o.getMatrixAt(k, one); at4.multiply(one); }
      for (let t = 0; t < n; t++) {
        for (let q = 0; q < 3; q++) tri[q].fromBufferAttribute(p, ix ? ix.getX(t * 3 + q) : t * 3 + q).applyMatrix4(at4);
        const d = Math.min(600, Math.max(1, Math.ceil(Math.max(tri[0].distanceTo(tri[1]), tri[1].distanceTo(tri[2]), tri[2].distanceTo(tri[0])) / 0.7)));
        for (let a = 0; a <= d; a++) for (let b = 0; b <= d - a; b++) {
          const c = d - a - b, x = (tri[0].x * a + tri[1].x * b + tri[2].x * c) / d, y = (tri[0].y * a + tri[1].y * b + tri[2].y * c) / d, z = (tri[0].z * a + tri[1].z * b + tri[2].z * c) / d, h = y - map.surface.ground(x, -z);
          if (h > 0.12 && h < 2.4) visible.add(`${Math.floor(x / GRID)},${Math.floor(-z / GRID)}`);
        }
      }
    }
  });
  const pieces = new Set<number[]>(); for (const l of scenery.obstacles.cells.values()) for (const q of l) pieces.add(q);
  let solid = 0; const ghosts: string[] = [];
  for (const [ax, ay, bx, by] of pieces) {
    const n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay)));
    for (let i = 0; i < n; i++) {
      const x = ax + ((bx - ax) * (i + 0.5)) / n, y = ay + ((by - ay) * (i + 0.5)) / n; solid++;
      let seen = false; for (let a = -1; a < 2 && !seen; a++) for (let b = -1; b < 2 && !seen; b++) seen = visible.has(`${Math.floor(x / GRID) + a},${Math.floor(y / GRID) + b}`);
      if (!seen) ghosts.push(spot([x, y]));
    }
  }
  few("metres of invisible walls", ghosts.length, solid, 0.0003, ghosts);
  // Bridges meet the land without a step, and lakes are level.
  let ends = 0; const kerbs: string[] = [], relief = (scenery as any).relief;
  for (const l of lines) { let last: { on: boolean; h: number } | null = null; for (let i = 0; i + 1 < l.line.length; i++) { const [[ax, ay], [bx, by]] = [l.line[i], l.line[i + 1]], len = Math.hypot(bx - ax, by - ay); for (let d = 0; d < len; d += 0.25) { const x = ax + ((bx - ax) * d) / len, y = ay + ((by - ay) * d) / len, on = relief.span(x, y) !== null, h = relief.height(x, y); if (last && last.on !== on) { ends++; if (Math.abs(h - last.h) > 0.3) kerbs.push(spot([x, y])); } last = { on, h }; } } }
  few("bridges with a step where one walks on", kerbs.length, Math.max(1, ends), 0.05, kerbs);
  const walkOn = ["paving", "asphalt", "brickroad", "parking", "footway", "cycleway", "busway"]; let wetCells = 0; const hidden: string[] = [];
  for (const [k, c] of Object.entries(world.chunks) as any) {
    if (!c.wide?.length) continue;
    const dry = Object.keys(c.ground).filter((g) => walkOn.includes(roleOf(g))).flatMap((g) => c.ground[g].map((r: number[][]) => r.map((q) => points(q)))), [i, j] = k.split(",").map(Number), s = world.chunkSize;
    for (let x = i * s + 1; x < (i + 1) * s; x += 2) for (let y = j * s + 1; y < (j + 1) * s; y += 2) if (map.water.at(x, y)) { wetCells++; if (dry.some((r: Pt[][]) => insideRing([x, y], r[0]) && !r.slice(1).some((h) => insideRing([x, y], h)))) hidden.push(spot([x, y])); }
  }
  few("places that look like pavement but count as water", hidden.length, wetCells, 0.002, hidden);
  // The other way round: water one can stand on. It was drawn as a floor in every corner of a canal.
  let shore = 0; const floors: string[] = [], covers = world.groundOrder.slice(world.groundOrder.indexOf("water") + 1);
  for (const c of chunks) {
    if (!c.deep) continue;
    const shape = (rings: number[][]) => { const r = rings.map((q) => points(q)), xs = r[0].map((p) => p[0]), ys = r[0].map((p) => p[1]); return { r, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] }; };
    const has = (list: any[], x: number, y: number) => list.some(({ r, box }) => x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3] && insideRing([x, y], r[0]) && !r.slice(1).some((h: any) => insideRing([x, y], h)));
    const wet = (c.ground.water ?? []).map(shape), dry = covers.flatMap((k: string) => (c.ground[k] ?? []).map(shape)), deep = c.deep.map((d: any) => shape(d[0]));
    for (const d of deep) d.r.forEach((ring: any) => ring.forEach(([ax, ay]: number[], n: number) => {
      const [bx, by] = ring[(n + 1) % ring.length], len = Math.hypot(bx - ax, by - ay) || 1;
      for (let t = 0.2; t < len; t += 0.6) for (const side of [-0.45, 0.45]) {
        const x = ax + ((bx - ax) * t) / len - ((by - ay) / len) * side, y = ay + ((by - ay) * t) / len + ((bx - ax) / len) * side;
        shore++;
        if (has(wet, x, y) && !has(deep, x, y) && !has(dry, x, y) && !map.water.at(x, y)) floors.push(spot([x, y]));
      }
    }));
  }
  // A canal may end in a ditch that one can step over, which is a dozen samples.
  few("water one can stand on beside a canal", floors.length, Math.max(1, shore), Math.max(0.002, 15 / Math.max(1, shore)), floors);
  let feet = 0; const buried: string[] = [];
  for (const b of chunks.flatMap((c) => c.buildings)) for (const [ring] of b.w) {
    const low = ring.filter((i: number) => b.v[i * 3 + 2] < 100);
    for (let i = 0; i + 1 < low.length; i++) {
      const x = (b.o[0] + (b.v[low[i] * 3] + b.v[low[i + 1] * 3]) / 2) / 100, y = (b.o[1] + (b.v[low[i] * 3 + 1] + b.v[low[i + 1] * 3 + 1]) / 2) / 100;
      for (const [dx, dy] of [[2.5, 0], [-2.5, 0], [0, 2.5], [0, -2.5]]) { feet++; if (Math.abs(map.surface.ground(x + dx, y + dy)) > 0.4) buried.push(spot([x, y])); }
    }
  }
  few("walls half buried by the ground or hanging over it", buried.length, feet, 0.002, buried);

  // -- Buildings look like what they are
  const fronts = chunks.flatMap((c) => c.buildings).flatMap((b) => b.p ?? []), usual = chunks.flatMap((c) => c.buildings).filter((b) => b.t).length;
  say(Array.isArray(world.places) && (world.places[0] < 5 || fronts.length > world.places[0] * 0.4), "shops, restaurants, bars, gyms and the like have their own front", `${fronts.length} fronts for ${world.places?.[0] ?? "?"} known places: ${Object.entries(fronts.reduce((o: any, p) => ({ ...o, [p[4]]: (o[p[4]] ?? 0) + 1 }), {})).map(([k, v]) => `${v} ${k}`).join(", ")}`);
  const things = Object.entries(chunks.reduce((o: Record<string, number>, c) => { for (const [k, v] of Object.entries(c.props) as any) o[k] = (o[k] ?? 0) + v.length; return o; }, {}));
  const drawn = new Set([...FURNITURE, "tree", "lamp", "bollard", "sign", "corner", "name", "dash", "fence", "wall", "shrub", "park", "canopy", "fuel", "net", "place", "boat", "gully", "manhole", "hydrant", "grate", "mast", "pass", "gate", "pitch", "carport", "garage", "stoop", "steps", "awning", "platform", "zebra", "stop", "tramsign", "tramstop", "rail", "toy"]), blank = things.filter(([k]) => !drawn.has(k));
  say(!blank.length && FURNITURE.every((k) => furniture(modelFor(k, 0.5))), "everything in the street has a model", blank.length ? `not drawn: ${blank.map(([k, n]) => `${n} ${k}`).join(", ")}` : things.filter(([k]) => FURNITURE.includes(k)).map(([k, n]) => `${n} ${k}`).join(", "));
  // The register calls child care, community centres and church halls "meeting", just like restaurants.
  const odd = chunks.flatMap((c) => c.buildings).filter((b) => b.t === 4 && (b.p ?? []).some((p: any) => !p[5] && ["food", "bar", "cafe"].includes(p[4])));
  say(!odd.length, "no school has a restaurant that nobody knows by name", odd.length ? odd.map((b: any) => b.id).slice(0, 5).join(" ") : "none");
  const named = fronts.filter((p) => p[5]).length + props("place").length;
  say(world.places[0] < 5 || named > 0, "places carry their name, in the street and on the map", `${named} names`);
  say(fronts.every((p) => (KINDS as string[]).includes(p[4]) && p[3] >= 200), "every kind of place has a model", `${usual} buildings are not homes`);

  // The server may use 128 MB and can have two maps open; opening one takes more than keeping it.
  writeFileSync(rules, JSON.stringify(toRules(world)));
  const server = spawnSync(process.execPath, ["--max-old-space-size=80", "--expose-gc", "--experimental-transform-types", "--no-warnings", "tools/memory.ts", id], { encoding: "utf8" }), used = server.status === 0 ? JSON.parse(server.stdout).mb : Infinity;
  say(used <= 60, "the map fits in the memory of the server", used < Infinity ? `${used} MB` : "it ran out of memory");

  if (publishing) {
    const same = noted()[id] === fingerprint(id);
    if (same || id !== CONFIG.defaultRegion) { console.log(same ? "     rounds: played before with this same map and program" : "     rounds: not played, run `npm run check` before publishing"); return; }
  }
  // -- Whether one can get everywhere, and every house looks like one from the street
  {
    const run = (file: string) => { const r = spawnSync(process.execPath, ["--experimental-transform-types", "--no-warnings", file, id], { encoding: "utf8", maxBuffer: 1e8 }); return r.status === 0 ? JSON.parse(r.stdout) : null; };
    // Against the sources the map was made from, which are only on the computer where it was made.
    if (!publishing && existsSync(`data/raw/${id}/bgt_wegdeel.json`)) {
      const r = spawnSync(process.platform === "win32" ? ".venv/Scripts/python" : ".venv/bin/python", ["template/pipeline/audit.py", `regions/${id}.json`], { encoding: "utf8", maxBuffer: 1e8 }), lines = (r.stdout ?? "").split("\n").filter((l) => /^(ok  |FAIL) /.test(l));
      for (const l of lines) console.log(l);
      wrong += lines.filter((l) => l.startsWith("FAIL")).length;
      if (!lines.length) say(false, "the map can be held against its sources", (r.stderr ?? "").slice(-300));
    }
    const way = run("tools/reach.ts"), faces = run("tools/fronts.ts");
    if (!way) say(false, "one can walk everywhere", "tools/reach.ts failed"); else {
      few("places that nobody can walk to from the street", way.lost.length, way.nodes, 0.0006, way.lost.map((p: number[]) => `(${p})`));
      few("stretches of path where one gets stuck", way.failed.length, way.nodes * 2, 0.0015, way.failed.map((p: any[]) => `(${p[4]})`));
    }
    if (!faces) say(false, "houses have a front", "tools/fronts.ts failed"); else {
      few("houses without any door or window on the street side", faces.bare.length, faces.homes, 0.002, faces.bare.map((p: any[]) => `${p[0]} ${p[1]}`));
      few("houses without a door or window on the ground floor", faces.few.length, faces.homes, 0.02, faces.few.map((p: any[]) => `${p[0]} ${p[1]}`));
      const which = (list: any[][]) => list.map((p) => `${p[0]} ${p[1]}`);
      few("homes without a door", faces.doorless.length, faces.homes, 0.005, which(faces.doorless));
      few("homes with a door that is too narrow", faces.narrow.length, faces.homes, 0.004, which(faces.narrow));
      few("doors and windows over one another", faces.over.length, faces.homes, 0.0005, which(faces.over));
      few("upper floors without a window", faces.blind.length, faces.homes, 0.015, which(faces.blind));
      few("doors and windows from a photo that are not drawn", faces.lost.length, faces.homes, 0.003, which(faces.lost));
    }
  }
  // -- Whether it plays well
  const rings: Pt[][] = world.neighbourhoods.flatMap((n: any) => n.rings.map((r: number[]) => points(r))), within = (p: { x: number; y: number }) => rings.some((r) => insideRing([p.x, p.y], r));
  const ways = lines.filter((l) => l.kind === "foot" || l.kind === "car").map((l) => l.line), rounds = 16;
  let placed = 0, outside = 0, unreachable = 0, never = 0, played = 0, same = 0, bought = 0, still = 0, swims = 0, steps = 0, warnedLate = 0; const warnings: number[] = [], lonely: string[] = [];
  for (let i = 0; i < rounds; i++) for (const role of ["rascal", "patrol"] as const) {
    const start = snapToWay(homes[Math.floor((i + 0.5) * homes.length / rounds)], ways);
    const sim: any = new Sim(map, { centre: { x: start.x, y: start.y }, humans: [{ id: "me", name: "Me", role, wish: true }] }, dice(i * 2 + 1)), me = sim.actor("me");
    const reach = (p: any) => map.nav.route(map.nav.nearest(me.pos.x, me.pos.y, map.open), map.nav.nearest(p.x, p.y, map.open));
    for (const p of [...sim.state.pickups, ...sim.state.actors.flatMap((a: any) => a.spots)]) { placed++; if (!within(p)) outside++; if (!reach(p) || map.water.at(p.x, p.y)) unreachable++; }
    const mind: any = { goal: "patrol", path: [], think: 9, until: 0, cool: 0, target: null, seen: null, noticed: 0, run: false }, first = JSON.stringify(sim.state.pickups);
    let met = false, seen = -1, spots: any[] = [];
    for (let t = 0; !sim.state.over; t += 0.05) {
      // Somebody who strolls about and takes no notice: the hardest case for a chase and for a warning.
      if (role === "rascal" && !me.carrying && !me.pending && sim.random() < 0.004) {
        const back = { ...me.pos }; me.pos = { ...sim.state.pickups[0] }; me.money = 100;
        if (sim.buy("me", "small")) { bought++; if (spots.length && me.spots.some((p: any) => spots.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < 5))) same++; spots = me.spots.map((p: any) => ({ ...p })); }
        me.pos = back;
      }
      me.brain = mind; mind.think = 9; if (!mind.path.length) sim.wander(me); sim.think(me, mind, 0.05); me.brain = null;
      for (const e of sim.tick(0.05)) {
        if (e.type === "spotted" && e.id === "me") { if (seen < 0) seen = t; }
        if (e.type === "caught" && e.id === "me") { warnings.push(t - seen); if (seen < 0 || t - seen < 1.5) warnedLate++; seen = -1; }
      }
      if (!me.tracks.length) seen = -1; else met = true;
      if (Math.round(t * 20) % 40 === 0) for (const a of sim.state.actors) if (a.brain) { steps++; if (map.water.at(a.pos.x, a.pos.y) && a.z - map.surface.ground(a.pos.x, a.pos.y) < 0.3) swims++; }
    }
    played++;
    if (!met) { never++; lonely.push(spot([start.x, start.y])); }
    if (JSON.stringify(sim.state.pickups) === first) still++;
  }
  few("dealers and launch spots outside the region", outside, placed, 0);
  few("dealers and launch spots nobody can reach", unreachable, placed, 0.01);
  few("rounds in which the dealers never moved", still, played, 0);
  // A small neighbourhood has fewer places to choose from. That is a pity for that map, not a reason to change the game for all.
  const km2 = rings.reduce((sum, r) => sum + Math.abs(r.reduce((t, [x, y], i) => { const [u, v] = r[(i + 1) % r.length]; return t + x * v - u * y; }, 0)) / 2, 0) / 1e6;
  few("purchases that brought the same launch spot", same, bought, km2 < 0.6 ? 0.15 : 0.05);
  if (km2 < 0.6 || km2 > 5.5) console.log(`note an area of ${km2.toFixed(1)} km²; 0.6 to 5 km² plays best`);
  few("rounds without a single chase", never, played, 0.05, lonely);
  say(!warnings.length || middle(warnings) >= 2.5, "time from the warning to being caught, for somebody who does not even run", `${middle(warnings).toFixed(1)} s in the middle of ${warnings.length} catches`);
  few("catches without a fair warning", warnedLate, warnings.length, 0.08);
  few("moments in which a bot walks on water", swims, steps, 0.002);

  // Somebody with a phone plays whole rounds in the real streets.
  const played2 = spawnSync(process.execPath, ["--experimental-transform-types", "--no-warnings", "tools/playtest.ts", id, "32"], { encoding: "utf8", maxBuffer: 1e8 }), test = played2.status === 0 ? JSON.parse(played2.stdout) : null;
  if (!test) say(false, "a simulated player can play", played2.stderr.slice(0, 300));
  else {
    const { sum, found } = test, first = (k: string) => (found[k] ?? []).map((p: string) => `(${p})`);
    say(sum.stuck / sum.rounds <= 3, "times a simulated player gets stuck in a round", `${(sum.stuck / sum.rounds).toFixed(1)} ${first("stuck").slice(0, 4).join(" ")}`);
    few("rounds in which a simulated player is trapped", first("trapped").length, sum.rounds, 0.15, first("trapped"));
    few("rounds without finding a dealer in four minutes", first("no fireworks after four minutes").length, sum.rounds / 2, 0.08, first("no fireworks after four minutes"));
    few("passers-by in one and the same place", sum.stacked, sum.passers, 0.01, first("people in one place"));
    few("metres that cars drive beside the road", sum.carsOff, sum.cars, 0.02, first("car beside the road"));
    few("cars driving through a wall", first("car in a wall").length, sum.cars, 0.002, first("car in a wall"));
    few("moments of walking on water", first("walking on water").length, sum.metres, 0.0005, first("walking on water"));
    const free = sum.shaken / Math.max(1, sum.shaken + sum.seized);
    say(free > 0.42 && free < 0.8, "a hunted player gets away about six times in ten", `${Math.round(free * 100)} % of ${sum.shaken + sum.seized} chases`);
    say(sum.lit > 0 && sum.paid > 0 && sum.catches > 0, "a simulated player lights fireworks, gets away and catches", `${sum.lit} lit, ${sum.paid} paid, ${sum.catches} catches in ${sum.rounds} rounds, ${sum.fines ?? first("fined by accident").length} fines`);
  }

  // Everybody else in the street, watched by somebody who strolls around.
  const watched = spawnSync(process.execPath, ["--experimental-transform-types", "--no-warnings", "tools/crowd.ts", id, "20"], { encoding: "utf8", maxBuffer: 1e8 }), crowd = watched.status === 0 ? JSON.parse(watched.stdout) : null;
  if (!crowd) say(false, "the streets can be watched", watched.stderr.slice(0, 300));
  else {
    const all = (what: string, kinds = ["foot", "bike", "car", "bus"]) => kinds.reduce((n, k) => n + (crowd.sum[k]?.[what] ?? 0), 0), at = (what: string, kinds = ["foot", "bike", "car", "bus"]) => kinds.flatMap((k) => crowd.found[`${k} ${what}`] ?? []).filter((_: any, i: number) => i % 40 === 0).map((p: number[]) => `(${p})`);
    for (const [what, name] of [["too fast", "people and cars that shoot forward"], ["jerk", "people and cars that jolt"], ["spin", "people and cars that spin round"], ["sideways", "people and cars that slide sideways"], ["through a wall", "people and cars that go through a wall"]]) few(name, all(what), all("seen"), 0.001, at(what));
    few("passers-by and cyclists inside a wall", all("in a wall", ["foot", "bike"]), all("looked at", ["foot", "bike"]), 0.003, at("in a wall", ["foot", "bike"]));
    few("passers-by and cyclists in the green", all("in the green", ["foot", "bike"]), all("looked at", ["foot", "bike"]), 0.04, at("in the green", ["foot", "bike"]));
    few("passers-by who walk on the road beside a pavement", all("along the road beside a pavement", ["foot"]), all("looked at", ["foot"]), 0.01, at("along the road beside a pavement", ["foot"]));
    few("passers-by who walk in the middle of a road", all("in the middle of a road", ["foot"]), all("looked at", ["foot"]), 0.03, at("in the middle of a road", ["foot"]));
    few("passers-by who walk in a bunch", all("in a bunch", ["foot"]), all("looked at", ["foot"]), 0.02, at("in a bunch", ["foot"]));
    few("cars and cyclists that stand still for somebody in the road", all("held up", ["car", "bike"]), all("looked at", ["car", "bike"]), 0.01, at("held up", ["car", "bike"]));
    few("cars that swing off their course", all("off its course", ["car"]), all("cars", ["car"]), 0.002, at("off its course", ["car"]));
    few("people and cars that do not move for twenty seconds", all("stood still"), all("in twenty seconds"), 0.005, at("stood still"));
    few("people and cars that only go up and down", all("came back"), all("in twenty seconds"), 0.05, at("came back"));
  }

  // Whoever walks on comes to blocks that are not built yet. Once each of them stopped the game for half a second.
  {
    const fresh: any = new Scenery(world, "night"), far = 1e5, took: number[] = [];
    for (;;) { const a = performance.now(); if (!fresh.buildNext(far, far, Infinity, 4)) break; took.push(performance.now() - a);
      if (!fresh.work) { fresh.scene.clear(); fresh.details.length = 0; } } // the game also lets go of what is far behind
    took.splice(0, 200); // the program still has to warm up
    few("pictures held up by building the next block", took.filter((t) => t > 25).length, took.length, 0.015);
  }

  // Eight milliseconds here are about thirty on a modest phone, which one notices.
  if (test) { say(test.sum.work / Math.max(1, test.sum.frames) < 2, "the program needs little time per picture", `${(test.sum.work / Math.max(1, test.sum.frames)).toFixed(2)} ms on average, ${Math.round(test.sum.slowest)} ms at worst`); few("pictures that come too late", test.sum.slow, test.sum.frames, 0.003); }
  // The same online, with a slow connection.
  const far = spawnSync(process.execPath, ["--experimental-transform-types", "--no-warnings", "tools/playtest.ts", id, "12"], { encoding: "utf8", maxBuffer: 1e8, env: { ...process.env, LAG: "150" } }), net = far.status === 0 ? JSON.parse(far.stdout).sum : null;
  say(Boolean(net) && net.lit > 0 && net.paid > 0 && net.catches > 0 && net.corrections <= net.rounds, "online play with 150 ms delay each way", net ? `${net.lit} lit, ${net.paid} paid, ${net.catches} catches, put back ${net.corrections} times in ${net.rounds} rounds` : far.stderr.slice(0, 300));

  // What the graphics card has to draw: looking in four directions from places all over the map.
  const cam = new THREE.PerspectiveCamera(70, 9 / 18, 0.1, 1500), view = new THREE.Frustum(), vp = new THREE.Matrix4(), draws: number[] = [], faces: number[] = [];
  for (let i = 0; i < 14; i++) {
    const [x, y] = homes[Math.floor((i + 0.5) * homes.length / 14)];
    while (scenery.buildNext(x, y, 720));
    for (let k = 0; k < 14; k++) scenery.update(x, y);
    for (let k = 0; k < 4; k++) {
      cam.position.set(x, 1.7, -y); cam.rotation.set(0, (k * Math.PI) / 2, 0); cam.updateMatrixWorld(); cam.updateProjectionMatrix();
      view.setFromProjectionMatrix(vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
      let d = 0, f = 0;
      scenery.scene.traverseVisible((o: any) => { if (!o.isMesh && !o.isPoints) return; if (o.frustumCulled && !view.intersectsObject(o)) return; d++; const g = o.geometry; f += ((g.index ? g.index.count : g.attributes.position.count) / 3) * (o.isInstancedMesh ? o.count : 1); });
      draws.push(d); faces.push(f);
    }
  }
  say(middle(draws) < 700 && Math.max(...faces) < 3.5e6, "phones can draw it smoothly", `${middle(draws)} objects and ${(middle(faces) / 1e6).toFixed(1)} million triangles in a usual view, at most ${Math.max(...draws)} and ${(Math.max(...faces) / 1e6).toFixed(1)} million`);

  const wins = { patrol: 0, rascal: 0 }; let money = [0, 0], slow = 0, ticks = 0;
  for (let i = 0; i < 24; i++) {
    const [x, y] = homes[Math.floor((i + 0.5) * homes.length / 24)], sim = new Sim(map, { centre: { x, y }, humans: [] }, dice(1000 + i)), t0 = performance.now();
    while (!sim.state.over) { sim.tick(0.05); ticks++; }
    slow += performance.now() - t0;
    const r = standings(sim.state); if (r.winner) wins[r.winner]++; money = [money[0] + r.patrol / 24, money[1] + r.rascal / 24];
  }
  say(Math.min(wins.patrol, wins.rascal) >= 5, "both teams can win", `patrol ${wins.patrol}, rascals ${wins.rascal}, on average €${Math.round(money[0])} and €${Math.round(money[1])}`);
  say(slow / ticks < 2, "the server keeps up", `${(slow / ticks).toFixed(2)} ms a step`);
  console.log(`     ${((performance.now() - started) / 1000).toFixed(0)} s, rounds of ${CONFIG.roundSeconds / 60} minutes`);
}

const names = process.argv.slice(2).length ? process.argv.slice(2) : readdirSync("data/regions").filter((id) => existsSync(`data/regions/${id}/world.json.gz`));
for (const id of names) {
  const before = wrong, print = fingerprint(id);
  check(id);
  if (!publishing && wrong === before) writeFileSync(NOTE, `${JSON.stringify(Object.fromEntries(Object.entries({ ...noted(), [id]: print }).sort()), null, 2)}\n`);
}
// Nothing hangs in the air: every part of a tree, a bike or a bench is joined to what stands on the ground.
{
  const { floating } = await import("./solid.ts"), { MODEL_NAMES } = await import("../template/game/client/furniture.ts"), { bike } = await import("../template/game/client/bikes.ts");
  const { TREES, VARIANTS, winterTree } = await import("../template/game/client/trees.ts"), { pineCrown, pineStem, conifer, coniferStem } = await import("../template/game/client/evergreens.ts");
  const tall = (g: any, h: number) => g.scale(h, h, h), loose: string[] = [], look = (name: string, shapes: any[], cell = 0.06) => { const { parts, lowest } = floating(shapes, cell); if (parts) loose.push(`${name} (${parts}, from ${lowest.toFixed(2)} m)`); };
  for (const name of MODEL_NAMES) look(name, [furniture(name)!]);
  for (const kind of ["city", "crate", "electric", "fat", "cargo"] as const) look(`bike ${kind}`, bike(kind).map(([g]) => g));
  for (const kind of TREES) for (let v = 0; v < VARIANTS; v++) look(`tree ${kind} ${v}`, [tall(winterTree(kind, v), 9)], 0.15);
  look("pine", [tall(pineCrown(), 9), tall(pineStem(), 9)], 0.15); look("conifer", [tall(conifer(), 9), tall(coniferStem(), 9)], 0.15);
  say(!loose.length, "nothing hangs in the air", loose.join(", ") || "all models in one piece on the ground");
}
if (process.argv.length === 2) {
  console.log("\n== the game itself");
  const read = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? read(`${dir}/${f.name}`) : [`${dir}/${f.name}`]));
  const named = read("template/game").filter((f) => /\.(ts|html)$/.test(f) && !f.endsWith(".test.ts")).filter((f) => readFileSync(f, "utf8").replace(/data-city="\w+"[^\n]*/g, "").split("\n").some((l) => /Meerhoven|Grasrijk|Eindhoven/.test(l)));
  // The rules on the page name the same numbers as the game uses.
  const page = readFileSync("template/game/client/index.html", "utf8"), told = [`get ${CONFIG.escapeRadius} m away to cash in`, `not yet ${CONFIG.escapeRadius} m away`, `get ${CONFIG.chaseRange} m away`, `give up after ${CONFIG.mistakes.forget} seconds`, `run for ${CONFIG.stamina.rascal} seconds`, `A bike costs €${CONFIG.bikePrice}`, `A round takes ${CONFIG.roundSeconds / 60} minutes`].filter((t) => !page.includes(t));
  say(!told.length, "the rules on the page match the game", told.join("; ") || "yes");
  say(!named.length, "no place names in the program, only in the maps", named.join(" ") || "none");
  if (existsSync("dist")) { const bytes = read("dist").reduce((s, f) => s + statSync(f).size, 0); say(bytes < 20e6 * names.length, "the game stays small", `${(bytes / 1e6).toFixed(1)} MB with ${names.length} maps`); }
}
console.log(wrong ? `\n${wrong} thing${wrong > 1 ? "s" : ""} to fix before this goes online` : "\nReady to go online");
process.exitCode = wrong ? 1 : 0;
