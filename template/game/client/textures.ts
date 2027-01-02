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
      // Dark gaps, then leaf upon leaf, the last ones lightest.
      grey(c, 74);
      c.fillRect(0, 0, S, S);
      for (let i = 0; i < 2400; i++) {
        const k = i / 2400, v = 86 + k * 96 + rand(i) * 66, w = (rand(i + 5e4) - 0.4) * 26, x = rand(i + 1e4) * S, y = rand(i + 2e4) * S;
        c.fillStyle = `rgb(${Math.round(Math.min(255, v + w))},${Math.round(v)},${Math.round(v - Math.abs(w))})`;
        for (const dx of [0, x > S - 8 ? -S : x < 8 ? S : 0]) { c.beginPath(); c.ellipse(x + dx, y, 6.4 - k * 1.6, 3, rand(i + 3e4) * 3.14, 0, 7); c.fill(); }
      }
    } else {
      const spots = kind === "roof" ? 5000 : 3000, range = kind === "roof" ? 46 : 16;
      for (let i = 0; i < spots; i++) { grey(c, 238 - range / 2 + rand(i) * range); c.fillRect(rand(i + 1e4) * S, rand(i + 2e4) * S, 3, 3); }
    }
  });
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

export type Ground = "grass" | "litter" | "asphalt" | "cycle" | "brick" | "slab" | "sand" | "water";
/** Metres that one ground picture covers. Large enough that the repetition does not catch the eye. */
const SPAN: Record<Ground, number> = { grass: 7, litter: 6, asphalt: 8, cycle: 6, brick: 3.2, slab: 3, sand: 5, water: 10 };

/** What lies on the ground, as brightness and a little colour; the main colour comes from the material. */
export function groundTexture(kind: Ground, S = 512) {
  const px = S / SPAN[kind];
  const map = canvas(S, (c) => {
    let n = 0;
    const r = () => rand(n++ * 7 + kind.length * 1013), tone = (v: number, warm = 0, a = 1) => { const q = (x: number) => Math.max(0, Math.min(255, Math.round(x))); c.fillStyle = c.strokeStyle = `rgba(${q(v + warm)},${q(v)},${q(v - warm)},${a})`; };
    // Everything is drawn again on the other side when it crosses an edge, so the picture repeats without seams.
    const wrap = (x: number, y: number, m: number, draw: (x: number, y: number) => void) => { for (const dx of [0, x < m ? S : x > S - m ? -S : 0]) for (const dy of [0, y < m ? S : y > S - m ? -S : 0]) { if (dx || dy || true) draw(x + dx, y + dy); if (!dy && !(y < m || y > S - m)) break; } };
    const blob = (size: number, v: number, warm: number, a: number) => wrap(r() * S, r() * S, size, (x, y) => {
      const q = c.createRadialGradient(x, y, 0, x, y, size), at = (o: number) => `rgba(${Math.round(Math.min(255, v + warm))},${Math.round(v)},${Math.round(Math.max(0, v - warm))},${o})`;
      q.addColorStop(0, at(a)); q.addColorStop(1, at(0)); c.fillStyle = q; c.fillRect(x - size, y - size, size * 2, size * 2);
    });
    const specks = (count: number, low: number, high: number, size: number, warm = 0) => { for (let i = 0; i < count; i++) { tone(low + r() * (high - low), (r() - 0.5) * warm); const q = size * (0.5 + r()); c.fillRect(r() * S, r() * S, q, q); } };
    tone(214); c.fillRect(0, 0, S, S);
    if (kind === "grass") {
      for (let i = 0; i < 26; i++) blob(S * (0.08 + r() * 0.14), 150 + r() * 95, (r() - 0.35) * 34, 0.5);
      c.lineWidth = 1.3;
      for (let i = 0; i < 9000; i++) { tone(140 + r() * 112, (r() - 0.4) * 26, 0.85); const x = r() * S, y = r() * S, a = r() * 6.28, l = 3 + r() * 6; c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); c.stroke(); }
      for (let i = 0; i < 46; i++) { tone(170 + r() * 50, 40 + r() * 30); c.beginPath(); c.ellipse(r() * S, r() * S, 2.4, 1.4, r() * 3, 0, 7); c.fill(); }
    } else if (kind === "litter") {
      for (let i = 0; i < 22; i++) blob(S * (0.08 + r() * 0.12), 130 + r() * 90, 10, 0.5);
      for (let i = 0; i < 4200; i++) { tone(110 + r() * 145, 6 + r() * 34); c.beginPath(); c.ellipse(r() * S, r() * S, 2 + r() * 3.4, 1.2 + r() * 1.8, r() * 3, 0, 7); c.fill(); }
      for (let i = 0; i < 60; i++) { tone(96 + r() * 40, 10); c.lineWidth = 1 + r(); const x = r() * S, y = r() * S, a = r() * 6.28; c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(a) * 24, y + Math.sin(a) * 24); c.stroke(); }
    } else if (kind === "asphalt" || kind === "cycle") {
      for (let i = 0; i < 16; i++) blob(S * (0.1 + r() * 0.2), 176 + r() * 70, 0, 0.42);
      specks(11000, 168, 252, 1.7, 8);
      specks(700, 120, 160, 2);
      if (kind === "asphalt") {
        // A mended trench and a few cracks.
        tone(182, 0, 0.55); c.fillRect(S * 0.12, S * 0.55, S * 0.5, px * 0.8);
        tone(120, 0, 0.6); c.lineWidth = 1.2; c.strokeRect(S * 0.12, S * 0.55, S * 0.5, px * 0.8);
        for (let k = 0; k < 4; k++) { let x = r() * S, y = r() * S, a = r() * 6.28; c.beginPath(); c.moveTo(x, y); for (let i = 0; i < 12; i++) { a += (r() - 0.5) * 1.1; x += Math.cos(a) * 11; y += Math.sin(a) * 11; c.lineTo(x, y); } tone(112, 0, 0.7); c.lineWidth = 1; c.stroke(); }
      }
    } else if (kind === "brick") {
      // Dutch street bricks of 20 by 10 cm in running bond.
      tone(140); c.fillRect(0, 0, S, S);
      const w = px * 0.2, h = px * 0.1;
      for (let y = 0, k = 0; y < S - 1; y += h, k++) for (let x = k % 2 ? -w / 2 : 0; x < S - 1; x += w) {
        const s = rand(Math.round(((x + S) % S) / w * 2) * 31 + k * 977);
        tone(188 + s * 66, (rand(Math.round(s * 1e5)) - 0.5) * 30); c.fillRect(x + 0.8, y + 0.8, w - 1.6, h - 1.6);
      }
      for (let i = 0; i < 12; i++) blob(S * (0.1 + r() * 0.16), 120 + r() * 60, 0, 0.24);
      specks(1600, 130, 250, 1.6);
    } else if (kind === "slab") {
      // Pavement tiles of 30 by 30 cm.
      tone(150); c.fillRect(0, 0, S, S);
      const w = px * 0.3;
      for (let y = 0, k = 0; y < S - 1; y += w, k++) for (let x = k % 2 ? -w / 2 : 0; x < S - 1; x += w) { tone(206 + rand(Math.round(((x + S) % S) / w * 2) * 53 + k * 389) * 46, 4); c.fillRect(x + 1, y + 1, w - 2, w - 2); }
      for (let i = 0; i < 14; i++) blob(S * (0.08 + r() * 0.12), 130 + r() * 60, 0, 0.26);
      specks(3200, 170, 252, 1.7);
      for (let i = 0; i < 40; i++) { tone(150, -8, 0.6); c.fillRect(r() * S, Math.round(r() * 10) * w, 10 + r() * 16, 2); }
    } else if (kind === "sand") {
      for (let i = 0; i < 20; i++) blob(S * (0.06 + r() * 0.12), 170 + r() * 80, 8, 0.45);
      specks(9000, 178, 255, 1.8, 14);
    } else {
      for (let i = 0; i < 26; i++) blob(S * (0.08 + r() * 0.16), 130 + r() * 125, -8, 0.5);
      c.lineWidth = 1.4;
      for (let i = 0; i < 240; i++) { tone(200 + r() * 55, -6, 0.35); const x = r() * S, y = r() * S, l = 10 + r() * 26; c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x + l / 2, y + 3 - r() * 6, x + l, y); c.stroke(); }
    }
  });
  map.repeat.set(1 / SPAN[kind], 1 / SPAN[kind]);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

/** Upright bars between two rails, one metre wide; the gaps are open. */
export function barsTexture() {
  const t = canvas(128, (c) => {
    c.clearRect(0, 0, 128, 128);
    c.fillStyle = "#fff";
    for (let x = 4; x < 128; x += 16) c.fillRect(x, 0, 5, 128);
    c.fillRect(0, 6, 128, 8); c.fillRect(0, 106, 128, 8); c.fillRect(0, 0, 9, 128);
  });
  t.anisotropy = 8;
  return t;
}

export function lightPool() {
  return canvas(128, (c) => {
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, "rgba(255,214,150,.55)"); g.addColorStop(0.4, "rgba(255,205,140,.22)"); g.addColorStop(1, "rgba(255,200,130,0)");
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
  });
}

/** The mesh of a net, a metre by a metre. Far off it turns into a haze, as a real one does. */
export function netTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const g = c.getContext("2d")!; g.clearRect(0, 0, 128, 128); g.strokeStyle = "rgba(28,34,31,0.95)"; g.lineWidth = 1.6;
  for (let i = 0; i < 8; i++) { g.beginPath(); g.moveTo(i * 16 + 0.5, 0); g.lineTo(i * 16 + 0.5, 128); g.moveTo(0, i * 16 + 0.5); g.lineTo(128, i * 16 + 0.5); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
