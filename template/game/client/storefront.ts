import * as THREE from "three";
import type { DecorParts } from "./decor.ts";
import type { HouseParts } from "./houses.ts";
import { triangulate, type Mesher } from "./mesher.ts";
import { rand } from "./textures.ts";

export type Kind = "supermarket" | "food" | "cafe" | "bar" | "shop" | "gym" | "care" | "hotel" | "office" | "culture" | "school";
/** A place on a wall: from its left end, in metres. */
export interface Front { from: number; width: number; kind: Kind; name: string; /** Its tables, if any, are on the map. */ bare?: boolean }
/** Sign with a name, for the texture that is made per chunk. */
export interface Sign { text: string; color: string; back: string; corners: THREE.Vector3[]; normal: THREE.Vector3 }
type At = (a: number, y: number, out: number) => THREE.Vector3;

interface Look { back: string; ink: string; light: string; frame: string; label: string; awning?: [string, string]; tables?: number; goods?: string[] }
/** Every kind of place has its own colours, light and furniture, to be told apart from across the street. */
const LOOKS: Record<Kind, Look> = {
  supermarket: { back: "#1d6fd1", ink: "#ffffff", light: "#f4f8ff", frame: "#d5d9dc", label: "Supermarket", goods: ["#d8433a", "#e9b93a", "#4d9a4a", "#3f7fc4", "#e8e4da"] },
  food: { back: "#5a1f1a", ink: "#ffe2a8", light: "#ffbf73", frame: "#2f2622", label: "Restaurant", awning: ["#8c2b22", "#efe6d6"], tables: 3 },
  cafe: { back: "#3b2a1e", ink: "#fff3dc", light: "#ffcf8f", frame: "#4a382b", label: "Café", awning: ["#4d6b4a", "#efe9da"], tables: 2 },
  bar: { back: "#14141c", ink: "#ffb63d", light: "#d9772e", frame: "#1b1512", label: "Bar", tables: 1 },
  shop: { back: "#2c3440", ink: "#ffffff", light: "#fff1d8", frame: "#3a3f45", label: "Shop", goods: ["#c9a27a", "#8f6f86", "#d9d2c4", "#6f8f9c"] },
  gym: { back: "#101418", ink: "#b8f23a", light: "#dff2ff", frame: "#22282c", label: "Gym" },
  care: { back: "#f2f5f3", ink: "#1d7a4a", light: "#f1fbf6", frame: "#dfe5e2", label: "Health" },
  hotel: { back: "#23304e", ink: "#f4dda0", light: "#ffd9a0", frame: "#b9a26a", label: "Hotel" },
  office: { back: "#e8eaec", ink: "#27405e", light: "#e6efff", frame: "#8a9299", label: "Office" },
  culture: { back: "#6a1f3a", ink: "#ffe9c4", light: "#ffd2a0", frame: "#4c3a30", label: "Culture" },
  school: { back: "#e9b93a", ink: "#23304e", light: "#fff4dc", frame: "#c4573a", label: "School" },
};
/** Chains people know have their own colours, which is how one recognises them from across the street. `band` is a coloured strip above the glass. */
const BRANDS: [RegExp, string, string, band?: boolean][] = [
  [/^jumbo/i, "#fdc513", "#151515", true], [/^hema\b/i, "#e0102b", "#ffffff", true], [/^(albert heijn|ah )/i, "#00a0e2", "#ffffff"], [/^lidl/i, "#0050aa", "#ffe500"], [/^aldi/i, "#00205b", "#ffffff"], [/^dirk\b/i, "#e2001a", "#ffffff"], [/^(plus|ekoplaza)\b/i, "#4f8a2b", "#ffffff"], [/^coop\b/i, "#ff7a00", "#ffffff"], [/^spar\b/i, "#00703c", "#ffffff"],
  [/^kruidvat/i, "#e30613", "#ffffff", true], [/^etos/i, "#0089cf", "#ffffff"], [/^action\b/i, "#ffffff", "#0a6ebd"], [/^blokker/i, "#f36f21", "#ffffff"], [/^gall ?& ?gall/i, "#6e1f2c", "#ffffff"], [/^holland ?& ?barrett/i, "#0b5b3f", "#ffffff"], [/^zeeman/i, "#ffd800", "#003c7d"], [/^bruna/i, "#d6001c", "#ffffff"], [/^primera/i, "#004b93", "#ffffff"], [/^jamin/i, "#d5007f", "#ffffff"], [/^mediamarkt/i, "#df0000", "#ffffff", true], [/^rituals/i, "#f4efe6", "#2b2622"], [/^douglas/i, "#9fe0d6", "#12312d"], [/^ici paris/i, "#e6007e", "#ffffff"], [/^(h&m)$/i, "#ffffff", "#cc071e"],
  [/^new york pizza/i, "#101312", "#2fbf66"], [/^domino/i, "#006491", "#ffffff"], [/^mcdonald/i, "#27251f", "#ffc72c"], [/^burger king/i, "#502314", "#ff8732"], [/^kfc/i, "#a3080c", "#ffffff"], [/^subway/i, "#00754a", "#ffc72c"], [/^febo/i, "#ffd500", "#d0021b"], [/^starbucks/i, "#00704a", "#ffffff"], [/^dunkin/i, "#ff671f", "#ffffff"], [/^bagels ?& ?beans/i, "#3c2a1e", "#f2b632"], [/vierrijk/i, "#16171a", "#ffffff"], [/heeswijk/i, "#1b1b1d", "#eadfc8"],
  [/^basic-?fit/i, "#ff7900", "#ffffff"], [/^ing\b/i, "#ff6200", "#ffffff"], [/^rabobank/i, "#00008a", "#ff8a2a"], [/^abn amro/i, "#00857a", "#ffd200"], [/^kpn/i, "#009900", "#ffffff"], [/^odido/i, "#2b2735", "#ff7ab8"], [/^novotel/i, "#12284c", "#ffffff"], [/campanile/i, "#1e7b47", "#ffffff"], [/^kindergarden/i, "#e5007d", "#ffffff"], [/^sportcity/i, "#e4002b", "#ffffff"],
];
export const KINDS = Object.keys(LOOKS) as Kind[];
/** The front keeps free this much of the wall above it. */
export const FRONT_HEIGHT = 3.5;

/** Ground floor of a shop, restaurant, bar, gym and so on: glass, a door, a sign, and what stands inside and in front. */
export function storefront(parts: HouseParts, at: At, n: THREE.Vector3, low: number, high: number, f: Front, seed: number, night: boolean) {
  const known = BRANDS.find(([name]) => name.test(f.name)), look: Look = known ? { ...LOOKS[f.kind], back: known[1], ink: known[2], awning: undefined } : LOOKS[f.kind], col = (c: string) => new THREE.Color(c), tall = Math.min(f.kind === "supermarket" ? 3.6 : 2.75, high - low - 0.75);
  if (tall < 1.7) return;
  const rect = (m: Mesher, a: number, y: number, w: number, h: number, out: number, c: THREE.Color) => m.quad([at(a, y, out), at(a + w, y, out), at(a + w, y + h, out), at(a, y + h, out)], n, c);
  const a0 = f.from, w = f.width, r = (k: number) => rand(seed * 31 + k * 7);
  // Surround, then panes of about a metre and a half with one double door.
  rect(parts.frames, a0, low, w, tall + 0.12, 0.05, col(look.frame));
  const panes = Math.max(2, Math.round(w / 1.55)), pw = (w - 0.16) / panes, door = f.kind === "supermarket" ? Math.floor(panes / 2) : Math.floor(r(1) * panes);
  const glow = col(look.light), sheet = night ? parts.lit : parts.glass, dim = col(look.light).multiplyScalar(f.kind === "bar" ? 0.45 : 0.86);
  for (let i = 0; i < panes; i++) {
    const a = a0 + 0.08 + i * pw, foot = i === door ? 0.04 : f.kind === "bar" || f.kind === "cafe" || f.kind === "food" ? 0.55 : 0.28;
    rect(sheet, a + 0.04, low + foot, pw - 0.08, tall - foot - 0.02, 0.085, night ? (i % 2 ? dim : glow) : col("#46545f"));
    if (known?.[3]) rect(night ? parts.lit : parts.frames, a + 0.04, low + tall - 0.62, pw - 0.08, 0.6, 0.097, col(look.back).multiplyScalar(night ? 0.75 : 0.95));
    if (i === door) { rect(parts.frames, a + pw / 2 - 0.025, low + 0.04, 0.05, tall - 0.5, 0.1, col(look.frame)); rect(parts.frames, a + 0.04, low + tall - 0.52, pw - 0.08, 0.06, 0.1, col(look.frame)); continue; }
    inside(i, a, low + foot);
  }
  // The sign over the whole width, lit at night.
  const board = Math.min(0.62, high - low - tall - 0.1), y = low + tall + 0.1;
  rect(night ? parts.lit : parts.frames, a0, y, w, board, 0.14, col(look.back).multiplyScalar(night ? 0.8 : 1));
  rect(parts.frames, a0, y - 0.05, w, 0.05, 0.15, col(look.frame));
  const text = f.name || look.label, sw = Math.min(w - 0.3, Math.max(1.6, text.length * 0.3 * (board / 0.6)));
  parts.signs.push({ text, color: look.ink, back: look.back, normal: n, corners: [at(a0 + w / 2 - sw / 2, y + 0.03, 0.155), at(a0 + w / 2 + sw / 2, y + 0.03, 0.155), at(a0 + w / 2 + sw / 2, y + board - 0.03, 0.155), at(a0 + w / 2 - sw / 2, y + board - 0.03, 0.155)] });
  if (look.awning && w > 3) awning(parts.decor, look.awning, low + tall - 0.02);
  if (f.kind === "bar") neon(parts.decor);
  if (f.kind === "care") cross();
  if (look.tables && !f.bare && w > 4) for (let i = 0; i < look.tables; i++) table(a0 + 1 + (i + 0.5) * ((w - 2) / look.tables), 1.5 + r(20 + i) * 0.4, r(30 + i) > 0.5);
  if (f.kind === "supermarket") trolleys();

  /** What can be seen through the glass. */
  function inside(i: number, a: number, foot: number) {
    const m = night ? parts.lit : parts.glass, top = low + tall - 0.1, k = night ? 1 : 0.55;
    if (look.goods) for (let s = 0; s < 3; s++) {
      // Shelves full of coloured packs.
      const sy = foot + 0.12 + s * 0.52;
      if (sy + 0.36 > top) break;
      for (let x = 0; x < 5; x++) rect(m, a + 0.1 + x * ((pw - 0.24) / 5), sy, (pw - 0.24) / 5 - 0.03, 0.22 + r(i * 40 + s * 9 + x) * 0.14, 0.093, col(look.goods[Math.floor(r(i * 50 + s * 11 + x + 3) * look.goods.length)]).multiplyScalar(k * 0.85));
      rect(m, a + 0.08, sy - 0.05, pw - 0.18, 0.04, 0.094, col("#8d9296").multiplyScalar(k));
    } else if (f.kind === "gym") {
      // Somebody on a treadmill.
      if (i % 2) return;
      const c = col("#20262c"), x = a + pw * 0.4;
      rect(m, x - 0.35, foot + 0.05, 0.95, 0.09, 0.093, c); rect(m, x + 0.5, foot + 0.05, 0.06, 1.05, 0.093, c); rect(m, x + 0.3, foot + 1.02, 0.3, 0.06, 0.093, c);
      rect(m, x - 0.08, foot + 0.72, 0.26, 0.6, 0.094, col("#d6452f")); rect(m, x - 0.02, foot + 1.36, 0.17, 0.2, 0.094, c); rect(m, x - 0.16, foot + 0.14, 0.11, 0.6, 0.094, c); rect(m, x + 0.12, foot + 0.18, 0.11, 0.56, 0.094, c);
    } else if (f.kind === "food" || f.kind === "cafe" || f.kind === "bar") {
      // Lamps over the tables, and guests as silhouettes.
      const c = col("#3a2418").multiplyScalar(k), x = a + pw * (0.3 + r(i + 60) * 0.4);
      rect(m, x - 0.01, top - 0.55, 0.02, 0.55, 0.093, c); rect(m, x - 0.13, top - 0.66, 0.26, 0.13, 0.094, col("#fff6d8"));
      if (r(i + 70) < 0.75) { rect(m, x - 0.17, foot, 0.34, 0.52, 0.093, c); rect(m, x - 0.09, foot + 0.54, 0.18, 0.21, 0.093, c); }
    } else rect(m, a + 0.1, foot + 0.05, pw - 0.24, 0.5, 0.093, col("#b9b2a6").multiplyScalar(k));
  }
  function box(m: Mesher, a: number, out: number, y0: number, wide: number, deep: number, h: number, c: THREE.Color) {
    const side = new THREE.Vector3().subVectors(at(1, 0, 0), at(0, 0, 0)), up = new THREE.Vector3(0, 1, 0), p = (i: number, o: number, y: number) => at(a + i * wide / 2, y0 + y, out + o * deep / 2);
    m.quad([p(-1, 1, 0), p(1, 1, 0), p(1, 1, h), p(-1, 1, h)], n, c);
    m.quad([p(1, 1, 0), p(1, -1, 0), p(1, -1, h), p(1, 1, h)], side, c);
    m.quad([p(-1, -1, 0), p(-1, 1, 0), p(-1, 1, h), p(-1, -1, h)], side.clone().negate(), c);
    m.quad([p(-1, 1, h), p(1, 1, h), p(1, -1, h), p(-1, -1, h)], up, c);
  }
  function awning(d: DecorParts, [one, two]: [string, string], top: number) {
    const stripes = Math.max(4, Math.round(w / 0.5)), sn = n.clone().add(new THREE.Vector3(0, 1.4, 0)).normalize();
    for (let i = 0; i < stripes; i++) {
      const a = a0 + (i * w) / stripes, b = a + w / stripes, c = col(i % 2 ? two : one);
      d.solid.quad([at(a, top - 0.45, 1.1), at(b, top - 0.45, 1.1), at(b, top, 0.12), at(a, top, 0.12)], sn, c);
      d.solid.quad([at(a, top - 0.63, 1.1), at(b, top - 0.63, 1.1), at(b, top - 0.45, 1.1), at(a, top - 0.45, 1.1)], n, c);
    }
  }
  function neon(d: DecorParts) {
    const c = [col("#ff3fa4"), col("#37d5ff")];
    for (let i = 0; i <= w / 0.14; i++) d.light(at(a0 + i * 0.14, y + board + 0.04, 0.17), c[0]);
    for (let i = 0; i <= tall / 0.14; i++) for (const a of [a0, a0 + w]) d.light(at(a, low + i * 0.14, 0.12), c[1]);
  }
  function cross() {
    const g = col("#2fe07a"), a = a0 + w - 0.45, cy = Math.min(high - 0.45, y + board + 0.45);
    for (const m of [night ? parts.lit : parts.frames]) { rect(m, a - 0.1, cy - 0.32, 0.2, 0.64, 0.2, g); rect(m, a - 0.32, cy - 0.1, 0.64, 0.2, 0.2, g); }
  }
  /** Tables outside are only there to be seen; nobody has to walk around them. */
  function table(a: number, out: number, parasol: boolean) {
    const m = parts.decor.solid, wood = col("#8a6a48"), dark = col("#3a3f44");
    box(m, a, out, low + 0.7, 0.7, 0.7, 0.04, wood); box(m, a, out, low, 0.07, 0.07, 0.7, dark);
    for (const s of [-1, 1]) { box(m, a + s * 0.62, out, low + 0.42, 0.4, 0.4, 0.04, wood); box(m, a + s * 0.62, out, low, 0.34, 0.34, 0.42, dark); box(m, a + s * 0.8, out, low + 0.46, 0.04, 0.4, 0.42, wood); }
    if (parasol) { box(m, a, out, low + 0.74, 0.05, 0.05, 1.7, dark); box(m, a, out, low + 1.25, 0.2, 0.2, 1.15, col(look.awning?.[0] ?? "#7a2a22")); }
  }
  function trolleys() {
    const m = parts.decor.solid, c = col("#b9c0c6"), a = a0 + 0.9;
    for (let i = 0; i < 5; i++) { box(m, a, 0.8 + i * 0.28, low + 0.45, 0.5, 0.22, 0.45, c); box(m, a, 0.72 + i * 0.28, low + 0.98, 0.52, 0.05, 0.05, col("#1d6fd1")); box(m, a, 0.8 + i * 0.28, low + 0.08, 0.42, 0.18, 0.05, col("#4a4f55")); }
    box(m, a, 1.4, low, 0.06, 1.7, 0.06, col("#5a6066"));
  }
}

/** One picture with all names of a chunk; every sign gets its own strip. */
export function signTexture(signs: Sign[]) {
  const W = 1024, H = 64, cols = 2, rows = Math.ceil(signs.length / cols), el = document.createElement("canvas");
  el.width = W; el.height = Math.max(64, 2 ** Math.ceil(Math.log2(rows * H)));
  const c = el.getContext("2d")!;
  const spots = signs.map((s, i) => {
    const x = (i % cols) * (W / cols), y = Math.floor(i / cols) * H, w = W / cols, long = s.corners[0].distanceTo(s.corners[1]), tall = s.corners[1].distanceTo(s.corners[2]);
    c.fillStyle = s.back; c.fillRect(x, y, w, H);
    // The strip is stretched over the sign, so squeeze the letters the other way.
    const squeeze = (long / tall) / (w / H);
    c.save(); c.translate(x + w / 2, y + H / 2 + 3); c.scale(1 / squeeze, 1);
    c.font = "600 42px Fredoka, Arial, sans-serif"; c.textAlign = "center"; c.textBaseline = "middle"; c.fillStyle = s.color;
    // Smaller letters rather than narrow ones when the name is long.
    const room = w * squeeze - 24, wide = c.measureText(s.text)?.width || 1;
    if (wide > room) c.font = `600 ${Math.max(15, Math.floor((42 * room) / wide))}px Fredoka, Arial, sans-serif`;
    c.fillText(s.text, 0, 0, room);
    c.restore();
    return [x / W, 1 - (y + H - 1) / el.height, (x + w) / W, 1 - (y + 1) / el.height];
  });
  const map = new THREE.CanvasTexture(el);
  map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
  return { map, spots };
}

/** Colours of a kind of place, for signs elsewhere. */
export const signLook = (kind: string) => LOOKS[kind as Kind] ?? LOOKS.shop;

/** A roof on posts, such as over bicycles or petrol pumps. */
export function canopy(ring: [number, number][], h: number, ground: (x: number, y: number) => number, m: Mesher) {
  const z = Math.min(...ring.map(([x, y]) => ground(x, y))), up = new THREE.Vector3(0, 1, 0), roof = new THREE.Color("#8d949a"), post = new THREE.Color("#4a5056"), v = (x: number, y: number, k: number) => new THREE.Vector3(x, z + k, -y);
  for (const [k, n] of [[h, up], [h - 0.18, up.clone().negate()]] as [number, THREE.Vector3][]) triangulate([ring.map(([x, y]) => v(x, y, k))], up, (a, b, c) => m.tri(a, b, c, n, () => [0, 0], roof));
  ring.forEach(([ax, ay], i) => {
    const [bx, by] = ring[(i + 1) % ring.length], len = Math.hypot(bx - ax, by - ay);
    if (len < 0.05) return;
    for (const s of [1, -1]) m.quad([v(ax, ay, h - 0.18), v(bx, by, h - 0.18), v(bx, by, h), v(ax, ay, h)], new THREE.Vector3(((by - ay) / len) * s, 0, ((bx - ax) / len) * s), roof);
    // A post in every corner and about every five metres.
    for (let j = 0; j < Math.max(1, Math.round(len / 5)); j++) {
      const t = j / Math.max(1, Math.round(len / 5)), x = ax + (bx - ax) * t, y = ay + (by - ay) * t, w = 0.06;
      if (len > 1.2) for (const [p, q, nx, nz] of [[[-w, -w], [w, -w], 0, 1], [[w, -w], [w, w], 1, 0], [[w, w], [-w, w], 0, -1], [[-w, w], [-w, -w], -1, 0]] as [number[], number[], number, number][]) m.quad([v(x + p[0], y + p[1], 0), v(x + q[0], y + q[1], 0), v(x + q[0], y + q[1], h - 0.18), v(x + p[0], y + p[1], h - 0.18)], new THREE.Vector3(nx, 0, nz), post);
    }
  });
}
