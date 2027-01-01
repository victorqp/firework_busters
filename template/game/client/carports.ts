import * as THREE from "three";
import { Mesher } from "./mesher.ts";

type P = [number, number];
type Ground = (x: number, y: number) => number;
/** Middle of the back, degrees outward, width, depth, and height behind and in front, in cm. Made by template/pipeline/carports.py. */
export type Carport = [x: number, y: number, deg: number, wide: number, deep: number, back: number, front: number];
/** Middle of the door at the foot of the wall, degrees outward, width and height in cm. */
export type GarageDoor = [x: number, y: number, deg: number, wide: number, high: number];

const WHITE = new THREE.Color("#e4e4df"), BEAM = new THREE.Color("#3a3f45"), UNDER = new THREE.Color("#b9b8b1"), FELT = new THREE.Color("#77766f"), SLAT = new THREE.Color("#46484b"), GAP = new THREE.Color("#8f9094"), DOOR = new THREE.Color("#e3e3de"), DARK = new THREE.Color("#26282a");
const FENCE = 0.12;

/** The fence at the back of a carport, which closes the garden. */
export function carportFence([x, y, deg, wide]: Carport): [P, P] {
  const a = (deg * Math.PI) / 180, nx = Math.cos(a), ny = Math.sin(a), half = wide / 200, mx = x / 100 + nx * FENCE, my = y / 100 + ny * FENCE;
  return [[mx + ny * half, my - nx * half], [mx - ny * half, my + nx * half]];
}

/** Boxes in a frame of their own: u from left to right for who stands in front, v outward, h up. */
function frame(m: Mesher, x: number, y: number, deg: number, ground: Ground) {
  const a = (deg * Math.PI) / 180, nx = Math.cos(a), ny = Math.sin(a), z = ground(x / 100, y / 100);
  const at = (u: number, v: number, h: number) => new THREE.Vector3(x / 100 - ny * u + nx * v, z + h, -(y / 100 + nx * u + ny * v));
  const right = new THREE.Vector3(-ny, 0, -nx), out = new THREE.Vector3(nx, 0, -ny), up = new THREE.Vector3(0, 1, 0), minus = (v: THREE.Vector3) => v.clone().negate();
  /** A block whose top and bottom may slope from back to front. */
  return (u0: number, u1: number, v0: number, v1: number, low: [number, number], high: [number, number], c: THREE.Color, top = c, under = c) => {
    const p = (u: number, v: number, h: [number, number]) => at(u, v, v === v0 ? h[0] : h[1]);
    m.quad([p(u0, v1, low), p(u1, v1, low), p(u1, v1, high), p(u0, v1, high)], out, c);
    m.quad([p(u1, v0, low), p(u0, v0, low), p(u0, v0, high), p(u1, v0, high)], minus(out), c);
    m.quad([p(u1, v1, low), p(u1, v0, low), p(u1, v0, high), p(u1, v1, high)], right, c);
    m.quad([p(u0, v0, low), p(u0, v1, low), p(u0, v1, high), p(u0, v0, high)], minus(right), c);
    m.quad([p(u0, v1, high), p(u1, v1, high), p(u1, v0, high), p(u0, v0, high)], up, top);
    m.quad([p(u0, v0, low), p(u1, v0, low), p(u1, v1, low), p(u0, v1, low)], minus(up), under);
  };
}

/** A light roof on beams between two garages, and behind it a fence of steel slats with a gate in it. */
export function carport([x, y, deg, wide, deep, back, front]: Carport, m: Mesher, ground: Ground) {
  const box = frame(m, x, y, deg, ground), W = wide / 200, D = deep / 100, b = back / 100, f = front / 100, slope = (v: number) => b + ((f - b) * v) / D;
  // The roof is a little wider than the gap where it comes out in front of the garages.
  box(-W, W, 0, D, [b - 0.05, f - 0.05], [b, f], FELT, FELT, UNDER);
  const edge = D - 1.15;
  box(-W - 0.22, W + 0.22, Math.max(0, edge), D, [slope(edge) - 0.05, f - 0.05], [slope(edge) + 0.015, f + 0.015], WHITE, FELT, UNDER);
  box(-W - 0.24, W + 0.24, D, D + 0.05, [f - 0.2, f - 0.2], [f + 0.04, f + 0.04], WHITE);
  for (let u = -W + 0.35; u < W; u += 0.62) box(u - 0.035, u + 0.035, 0.1, D - 0.02, [b - 0.19, f - 0.19], [b - 0.05, f - 0.05], UNDER);
  for (const v of [0.35, edge - 0.15]) box(-W, W, v, v + 0.12, [slope(v) - 0.37, slope(v) - 0.37], [slope(v) - 0.19, slope(v) - 0.19], BEAM);
  const tall = Math.min(2.05, b - 0.4), posts = Math.max(2, Math.round((W * 2) / 1.35)), step = (W * 2) / posts, gate = Math.abs(x + y) % 2 ? 0 : posts - 1;
  for (let i = 0; i <= posts; i++) { const u = -W + i * step; box(Math.max(-W, u - 0.035), Math.min(W, u + 0.035), FENCE - 0.04, FENCE + 0.04, [0, 0], [b - 0.37, b - 0.37], BEAM); }
  for (let i = 0; i < posts; i++) {
    const u0 = -W + i * step + 0.045, u1 = u0 + step - 0.09;
    for (let h = 0.06; h + 0.1 <= tall; h += 0.135) box(u0, u1, FENCE - 0.012, FENCE + 0.012, [h, h], [h + 0.1, h + 0.1], SLAT);
    if (i === gate) { box(u0, u0 + 0.05, FENCE, FENCE + 0.03, [0.04, 0.04], [tall, tall], BEAM); box(u1 - 0.05, u1, FENCE, FENCE + 0.03, [0.04, 0.04], [tall, tall], BEAM); box(u1 - 0.16, u1 - 0.04, FENCE + 0.03, FENCE + 0.07, [1.02, 1.02], [1.05, 1.05], GAP); }
  }
}

/** A white up-and-over door, a little back in the wall. */
export function garageDoor([x, y, deg, wide, high]: GarageDoor, m: Mesher, ground: Ground) {
  const box = frame(m, x, y, deg, ground), W = wide / 200, H = high / 100;
  box(-W - 0.06, W + 0.06, -0.02, 0.012, [0, 0], [H + 0.06, H + 0.06], DARK);
  for (let h = 0.03; h < H - 0.05; h += 0.1) box(-W, W, 0, 0.022, [h, h], [Math.min(H, h + 0.088), Math.min(H, h + 0.088)], DOOR);
  box(-0.07, 0.07, 0.02, 0.05, [0.72, 0.72], [0.75, 0.75], DARK);
}
