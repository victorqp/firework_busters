import * as THREE from "three";
import type { Mesher } from "./mesher.ts";

const CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-", COLS = 8, ROWS = 5;

/** House numbers: dark characters on white enamel, one cell per character. */
export function numberTexture() {
  const el = document.createElement("canvas");
  el.width = COLS * 48; el.height = ROWS * 72;
  const c = el.getContext("2d")!;
  c.fillStyle = "#f4f3ee";
  c.fillRect(0, 0, el.width, el.height);
  c.fillStyle = "#14213f";
  c.font = "700 60px Fredoka, Arial, sans-serif";
  c.textAlign = "center";
  c.textBaseline = "middle";
  [...CHARS].forEach((ch, i) => c.fillText(ch, (i % COLS) * 48 + 24, Math.floor(i / COLS) * 72 + 39));
  return finish(el);
}

/** Write a number on a wall. `at(across, y)` gives points on the wall, `middle` is where the text is centred. */
export function writeNumber(m: Mesher, text: string, middle: number, y: number, n: THREE.Vector3, at: (a: number, y: number) => THREE.Vector3) {
  const w = 0.15, h = 0.24, start = middle - (text.length * w) / 2, white = new THREE.Color("#fff");
  [...text].forEach((ch, k) => {
    const i = CHARS.indexOf(ch);
    if (i < 0) return;
    const u = (i % COLS) / COLS, v = 1 - (Math.floor(i / COLS) + 1) / ROWS, a = start + k * w, p = [at(a, y), at(a + w, y), at(a + w, y + h), at(a, y + h)];
    const uv = new Map(p.map((q, j) => [q, [u + (j === 1 || j === 2 ? 1 / COLS : 0), v + (j > 1 ? 1 / ROWS : 0)] as [number, number]]));
    m.quad(p, n, white, (q) => uv.get(q)!);
  });
}

const LINE = 64;
/** Street names in white on blue, as on Dutch street corners. All names of a region share one picture. */
export class NamePlates {
  readonly material: THREE.MeshLambertMaterial;
  private readonly spots: { u0: number; v0: number; u1: number; v1: number; width: number }[] = [];

  /** `used` are the names that stand on a plate somewhere; a city has many more, and a picture of all of them fills the memory of a phone. */
  constructor(names: string[], night: boolean, used: Set<number> = new Set(names.keys())) {
    const el = document.createElement("canvas"), c = el.getContext("2d")!, font = "600 40px Fredoka, Arial, sans-serif";
    c.font = font;
    const wide = names.map((n, i) => (used.has(i) ? Math.min(620, Math.ceil(c.measureText?.(n)?.width ?? n.length * 21) + 40) : 0));
    const W = 2048;
    let x = 0, row = 0;
    const cells = wide.map((w) => { if (x + w > W) { x = 0; row++; } const cell = { x, row, w }; x += w; return cell; });
    // Half the size for a whole city: sharp enough on a plate of a foot high, and a quarter of the memory.
    const high = Math.max(64, 2 ** Math.ceil(Math.log2((row + 1) * LINE))), k = high > 4096 ? 0.5 : 1;
    el.width = W * k;
    el.height = high * k;
    c.scale?.(k, k);
    c.font = font; // resizing a canvas resets it
    c.textAlign = "center";
    c.textBaseline = "middle";
    cells.forEach(({ x, row, w }, i) => {
      if (!w) { this.spots.push({ u0: 0, v0: 0, u1: 0, v1: 0, width: 0 }); return; }
      const y = row * LINE;
      c.fillStyle = "#1b4aa0";
      c.fillRect(x, y, w, LINE);
      c.strokeStyle = "#ffffff";
      c.lineWidth = 3;
      c.strokeRect(x + 5, y + 5, w - 10, LINE - 10);
      c.fillStyle = "#ffffff";
      c.fillText(names[i], x + w / 2, y + LINE / 2 + 2, w - 26);
      this.spots.push({ u0: x / W, u1: (x + w) / W, v0: 1 - (y + LINE) / high, v1: 1 - y / high, width: (w / LINE) * 0.27 });
    });
    const map = finish(el);
    this.material = new THREE.MeshLambertMaterial({ map, ...(night ? { emissive: "#ffffff", emissiveMap: map, emissiveIntensity: 0.28 } : {}) });
  }

  /** Put the plates of one corner on a pole: each parallel to its street and readable from both sides. */
  corner(m: Mesher, x: number, y: number, plates: number[], ground = 0) {
    for (let k = 0; k * 2 < plates.length; k++) {
      const s = this.spots[plates[k * 2]], a = (plates[k * 2 + 1] * Math.PI) / 180, top = ground + 2.75 - k * 0.32;
      if (!s?.width) continue;
      const dx = Math.cos(a), dy = Math.sin(a);
      for (const side of [1, -1]) {
        const n = new THREE.Vector3(dy * side, 0, dx * side), ux = dx * side, uy = dy * side;
        // Left to right as seen by somebody in front of this side.
        const p = [-1, 1, 1, -1].map((h, j) => new THREE.Vector3(x + ux * h * s.width / 2 + n.x * 0.05, top - (j < 2 ? 0.27 : 0), -(y + uy * h * s.width / 2) + n.z * 0.05));
        const uv = new Map(p.map((q, j) => [q, [j === 1 || j === 2 ? s.u1 : s.u0, j < 2 ? s.v0 : s.v1] as [number, number]]));
        m.quad(p, n, undefined, (q) => uv.get(q)!);
      }
    }
  }
}

function finish(el: HTMLCanvasElement) {
  const t = new THREE.CanvasTexture(el);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
