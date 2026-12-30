import * as THREE from "three";

function canvas(size: number, draw: (c: CanvasRenderingContext2D) => void) {
  const el = document.createElement("canvas");
  el.width = el.height = size;
  draw(el.getContext("2d")!);
  const t = new THREE.CanvasTexture(el);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

/** Deterministic pseudo random number in [0, 1). */
export function rand(seed: number) {
  let t = (seed + 0x6d2b79f5) | 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Brightness patterns of 2 x 2 metres; the colour comes from the building. */
export function wallTexture(kind: "brick" | "plaster" | "shingle" | "boards" | "timber" | "roof" | "leaves") {
  const S = 256, grey = (c: CanvasRenderingContext2D, v: number) => { const g = Math.max(0, Math.min(255, Math.round(v))); c.fillStyle = `rgb(${g},${g},${g})`; };
  const map = canvas(S, (c) => {
    grey(c, 226);
    c.fillRect(0, 0, S, S);
    if (kind === "brick") {
      grey(c, 196);
      c.fillRect(0, 0, S, S);
      for (let y = 0, r = 0; y < S; y += 8, r++) for (let x = (r % 2) * -13; x < S; x += 26) {
        grey(c, 206 + rand(((x + S) % S) * 131 + y * 17) * 49);
        c.fillRect(x, y, 24.5, 6.6);
      }
    } else if (kind === "shingle") {
      // Overlapping plates of about 1.0 x 0.33 m with a shadow under each course.
      for (let y = 0, r = 0; y < S; y += 42.67, r++) for (let x = (r % 2) * -64; x < S; x += 128) {
        const v = 214 + rand(((x + S) % S) * 3 + r * 71) * 41, g = c.createLinearGradient(0, y, 0, y + 42);
        g.addColorStop(0, `rgb(${v - 30},${v - 30},${v - 30})`); g.addColorStop(0.25, `rgb(${v},${v},${v})`); g.addColorStop(0.88, `rgb(${v},${v},${v})`); g.addColorStop(1, "rgb(118,118,118)");
        c.fillStyle = g;
        c.fillRect(x, y, 126, 43);
      }
    } else if (kind === "boards" || kind === "timber") {
      const w = kind === "boards" ? 21.33 : 16;
      for (let p = 0, i = 0; p < S - 1; p += w, i++) {
        grey(c, 200 + rand(i * 37 + 5) * 55);
        if (kind === "boards") c.fillRect(0, p, S, w - 2); else c.fillRect(p, 0, w - 1.5, S);
        grey(c, 128);
        if (kind === "boards") c.fillRect(0, p + w - 2, S, 2); else c.fillRect(p + w - 1.5, 0, 1.5, S);
      }
    } else if (kind === "leaves") {
      grey(c, 120);
      c.fillRect(0, 0, S, S);
      for (let i = 0; i < 2600; i++) { grey(c, 110 + rand(i) * 145); c.fillRect(rand(i + 1e4) * S, rand(i + 2e4) * S, 5, 4); }
    } else {
      const spots = kind === "roof" ? 5000 : 3000, range = kind === "roof" ? 46 : 16;
      for (let i = 0; i < spots; i++) { grey(c, 238 - range / 2 + rand(i) * range); c.fillRect(rand(i + 1e4) * S, rand(i + 2e4) * S, 3, 3); }
    }
  });
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

/** Paving pattern as a brightness map, tiled per metre. */
export function paving(kind: "brick" | "slab" | "noise") {
  return canvas(128, (c) => {
    c.fillStyle = "#d2d2d2";
    c.fillRect(0, 0, 128, 128);
    const [w, h] = kind === "brick" ? [32, 16] : [64, 64];
    if (kind === "noise") {
      for (let i = 0; i < 2600; i++) {
        const v = 195 + Math.floor(rand(i) * 60);
        c.fillStyle = `rgb(${v},${v},${v})`;
        c.fillRect(rand(i + 1e5) * 128, rand(i + 2e5) * 128, 3, 3);
      }
    } else for (let y = 0, r = 0; y < 128; y += h, r++)
      for (let x = kind === "brick" ? (r % 2) * -16 : 0; x < 128; x += w) {
        const v = 220 + Math.floor(rand(x * 3 + y * 7) * 35);
        c.fillStyle = `rgb(${v},${v},${v})`;
        c.fillRect(x, y, w - 1.5, h - 1.5);
      }
  });
}

export function lightPool() {
  return canvas(128, (c) => {
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, "rgba(255,214,150,.55)"); g.addColorStop(0.4, "rgba(255,205,140,.22)"); g.addColorStop(1, "rgba(255,200,130,0)");
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
  });
}
