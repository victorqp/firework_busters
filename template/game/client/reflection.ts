import * as THREE from "three";
import { rand } from "./textures.ts";

const SIZE = 128;
/** Colours from straight up to straight down, as a window in a street sees them. */
const DAY: [number, string][] = [[0, "#6ea6de"], [0.3, "#a9cdee"], [0.47, "#e9f1f5"], [0.5, "#dfe6e8"], [0.56, "#a39d94"], [1, "#6f6a64"]];
const NIGHT: [number, string][] = [[0, "#070b1c"], [0.4, "#121a38"], [0.5, "#2a2a40"], [0.56, "#1a181c"], [1, "#0c0b0d"]];

/** A small picture of sky, clouds and the other side of the street, for glass and car paint to reflect. */
export function surroundings(night: boolean): THREE.CubeTexture {
  const stops = night ? NIGHT : DAY;
  const face = (kind: "side" | "up" | "down", seed: number) => {
    const el = document.createElement("canvas");
    el.width = el.height = SIZE;
    const c = el.getContext("2d")!;
    if (kind !== "side") {
      c.fillStyle = kind === "up" ? stops[0][1] : stops[stops.length - 1][1];
      c.fillRect(0, 0, SIZE, SIZE);
      return el;
    }
    const g = c.createLinearGradient(0, 0, 0, SIZE);
    for (const [at, color] of stops) g.addColorStop(at, color);
    c.fillStyle = g;
    c.fillRect(0, 0, SIZE, SIZE);
    if (!night) for (let i = 0; i < 9; i++) {
      const x = rand(seed + i) * SIZE, y = 14 + rand(seed + i + 40) * 40, r = 9 + rand(seed + i + 80) * 17, cloud = c.createRadialGradient(x, y, 0, x, y, r);
      cloud.addColorStop(0, "rgba(255,255,255,.75)");
      cloud.addColorStop(1, "rgba(255,255,255,0)");
      c.fillStyle = cloud;
      c.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // Roof lines of the houses across the street.
    const walls = night ? ["#1b1a22", "#22202a"] : ["#8a6a5c", "#b5a698", "#7a5a50", "#c4beb4"];
    for (let x = 0, i = 0; x < SIZE; i++) {
      const w = 14 + rand(seed + i + 120) * 22, h = 10 + rand(seed + i + 160) * 9;
      c.fillStyle = walls[Math.floor(rand(seed + i + 200) * walls.length)];
      c.fillRect(x, SIZE * 0.55 - h, w - 1, h);
      if (night) { c.fillStyle = "#ffcf8a"; if (rand(seed + i + 240) > 0.4) c.fillRect(x + w * 0.4, SIZE * 0.55 - h * 0.6, 3, 3); }
      x += w;
    }
    return el;
  };
  const map = new THREE.CubeTexture([face("side", 1), face("side", 300), face("up", 0), face("down", 0), face("side", 600), face("side", 900)]);
  map.colorSpace = THREE.SRGBColorSpace;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.needsUpdate = true;
  return map;
}

/** Roughly what the picture above shows in a direction; for the checking tool, which has no textures. */
export function reflected(up: number, night: boolean): THREE.Color {
  const stops = night ? NIGHT : DAY, at = 0.5 - Math.max(-1, Math.min(1, up)) * 0.5;
  for (let i = 1; i < stops.length; i++) if (at <= stops[i][0]) return new THREE.Color(stops[i - 1][1]).lerp(new THREE.Color(stops[i][1]), (at - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0]));
  return new THREE.Color(stops[stops.length - 1][1]);
}
