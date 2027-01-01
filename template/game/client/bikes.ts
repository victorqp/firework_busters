import * as THREE from "three";

/** Bicycles as they are seen in Dutch streets. They point along +x; a part without a colour takes that of the frame. */
export type BikeKind = "city" | "crate" | "electric" | "fat" | "cargo";
type Parts = [THREE.BufferGeometry, string | null][];

/**
 * How often each kind is met. About one in five of the 23 million bicycles is electric (4.2 million in 2024, parliamentary
 * papers; NOS). Fat bikes were 111,000 of the 858,000 sold in 2024, so a few per cent of all. Cargo bikes are about two per cent.
 */
const SHARE: [BikeKind, number][] = [["city", 0.5], ["crate", 0.21], ["electric", 0.21], ["fat", 0.055], ["cargo", 0.025]];
export const bikeKind = (luck: number): BikeKind => { for (const [k, s] of SHARE) if ((luck -= s) < 0) return k; return "city"; };
/** Most Dutch bikes are black. */
export const FRAMES: Record<BikeKind, string[]> = {
  city: ["#1d1f22", "#1d1f22", "#26282b", "#1d1f22", "#3a4a5e", "#6a2f35", "#2f4a42", "#8a8f93"], crate: ["#1d1f22", "#23262a", "#1d1f22", "#4a5d57", "#7d8790"],
  electric: ["#2b2e33", "#5c6268", "#2f3d52", "#4a4f46", "#8d9296"], fat: ["#1a1c1f", "#1a1c1f", "#3c4043", "#4d5340"], cargo: ["#1f2226", "#2a3b4c"],
};

const RUBBER = "#17181a", STEEL = "#a9aeb2", LEATHER = "#2a2320", DARK = "#33373b";
const tube = (ax: number, ay: number, bx: number, by: number, r = 0.015, z = 0) => new THREE.CylinderGeometry(r, r, Math.hypot(bx - ax, by - ay), 6).rotateZ(Math.atan2(by - ay, bx - ax) - Math.PI / 2).translate((ax + bx) / 2, (ay + by) / 2, z);
const box = (w: number, h: number, d: number, x: number, y: number, z = 0, turn = 0) => new THREE.BoxGeometry(w, h, d).rotateZ(turn).translate(x, y, z);
const wheel = (x: number, r: number, tyre: number): Parts => [[new THREE.TorusGeometry(r, tyre, 5, 18).translate(x, r + tyre, 0), RUBBER], [new THREE.TorusGeometry(r - tyre * 0.9, 0.008, 3, 16).translate(x, r + tyre, 0), STEEL],
  ...[0, 1, 2, 3].map((i): Parts[number] => [new THREE.CylinderGeometry(0.0025, 0.0025, (r - tyre) * 2, 3).rotateZ((i * Math.PI) / 4).translate(x, r + tyre, 0), STEEL])];
const guard = (x: number, y: number, r: number, from: number, to: number): Parts => [[new THREE.TorusGeometry(r, 0.024, 3, 14, to - from).rotateZ(from).scale(1, 1, 1.1).translate(x, y, 0), null]];
const carrier = (y = 0.77): Parts => [[box(0.36, 0.018, 0.13, -0.6, y), DARK], [tube(-0.72, y, -0.55, 0.37, 0.006, 0.06), DARK], [tube(-0.72, y, -0.55, 0.37, 0.006, -0.06), DARK]];
const bars = (x: number, y: number): Parts => [[new THREE.CylinderGeometry(0.012, 0.012, 0.56, 6).rotateX(Math.PI / 2).translate(x, y, 0), STEEL], ...[1, -1].map((s): Parts[number] => [box(0.13, 0.03, 0.03, x - 0.05, y, s * 0.28), RUBBER])];
/** Cranks with a pedal on either side, one up and one down. */
const pedals = (x: number, y: number): Parts => [1, -1].flatMap((s): Parts => [[tube(x, y, x + 0.05 * s, y + 0.15 * s, 0.009, s * 0.075), STEEL], [box(0.09, 0.02, 0.08, x + 0.05 * s, y + 0.15 * s, s * 0.125), RUBBER]]);
const lamp = (x: number, y: number): Parts => [[new THREE.SphereGeometry(0.035, 8, 6).translate(x, y, 0), "#f4f1e4"], [box(0.02, 0.05, 0.05, -0.79, 0.72), "#a81f1f"]];

const MADE: Record<BikeKind, () => Parts> = {
  // The upright "grandmother's bike": a low curved frame, a closed chain and a skirt guard.
  city: () => [...wheel(0.55, 0.33, 0.019), ...wheel(-0.55, 0.33, 0.019), ...guard(0.55, 0.35, 0.375, 0.5, 2.5), ...guard(-0.55, 0.35, 0.375, 0.2, 2.9),
    [tube(0.36, 0.84, 0.12, 0.44, 0.017), null], [tube(0.12, 0.44, -0.1, 0.31, 0.017), null], [tube(0.34, 0.76, 0.1, 0.36, 0.013), null], [tube(-0.1, 0.31, -0.27, 0.86, 0.016), null], [tube(-0.55, 0.35, -0.1, 0.31, 0.012), null], [tube(-0.55, 0.35, -0.24, 0.72, 0.011), null],
    [tube(0.55, 0.35, 0.36, 0.84, 0.016), null], [tube(0.36, 0.84, 0.33, 1.05, 0.014), STEEL], [box(0.5, 0.085, 0.045, -0.32, 0.33, 0.05), null],
    [new THREE.CircleGeometry(0.3, 12, 0.15, 1.9).translate(-0.55, 0.37, 0.04), RUBBER], [new THREE.CircleGeometry(0.3, 12, 0.15, 1.9).rotateY(Math.PI).scale(-1, 1, -1).translate(-0.55, 0.37, -0.04), RUBBER],
    [box(0.25, 0.06, 0.18, -0.29, 0.9), LEATHER], ...pedals(-0.1, 0.31), ...carrier(), ...bars(0.3, 1.07), ...lamp(0.44, 0.86)],
  // The same with a crate on a carrier in front, as schoolchildren and students have it.
  crate: () => [...MADE.city(), [box(0.4, 0.02, 0.32, 0.6, 0.8), "#26323c"], [box(0.4, 0.22, 0.015, 0.6, 0.91, 0.16), "#26323c"], [box(0.4, 0.22, 0.015, 0.6, 0.91, -0.16), "#26323c"], [box(0.015, 0.22, 0.32, 0.4, 0.91), "#26323c"], [box(0.015, 0.22, 0.32, 0.8, 0.91), "#26323c"]],
  // A motor at the cranks, a battery in the thick lower tube, and a saddle with a spring.
  electric: () => [...wheel(0.55, 0.325, 0.025), ...wheel(-0.55, 0.325, 0.025), ...guard(0.55, 0.35, 0.38, 0.5, 2.5), ...guard(-0.55, 0.35, 0.38, 0.2, 2.9),
    [tube(0.36, 0.82, -0.06, 0.34, 0.036), null], [tube(-0.08, 0.32, -0.26, 0.88, 0.019), null], [tube(-0.55, 0.35, -0.08, 0.32, 0.015), null], [tube(-0.55, 0.35, -0.22, 0.7, 0.013), null], [tube(0.3, 0.72, -0.2, 0.56, 0.016), null],
    [tube(0.55, 0.35, 0.37, 0.84, 0.021), DARK], [tube(0.37, 0.84, 0.32, 1.08, 0.016), DARK], [new THREE.CylinderGeometry(0.075, 0.075, 0.09, 12).rotateX(Math.PI / 2).translate(-0.06, 0.32, 0), DARK], [box(0.42, 0.06, 0.05, -0.3, 0.33, 0.05), DARK],
    [box(0.27, 0.07, 0.19, -0.29, 0.92), LEATHER], ...pedals(-0.06, 0.32), [box(0.07, 0.04, 0.02, 0.33, 1.13), "#0f1214"], ...carrier(), ...bars(0.29, 1.09), ...lamp(0.45, 0.8), [box(0.3, 0.26, 0.1, -0.62, 0.6, 0.14), "#3b3f38"], [box(0.3, 0.26, 0.1, -0.62, 0.6, -0.14), "#3b3f38"]],
  // Small wheels with tyres as thick as an arm, a low frame and a long flat seat.
  fat: () => [...wheel(0.53, 0.235, 0.055), ...wheel(-0.53, 0.235, 0.055), [tube(0.34, 0.78, -0.02, 0.36, 0.045), null], [tube(-0.02, 0.36, -0.53, 0.29, 0.024, 0.06), null], [tube(-0.02, 0.36, -0.53, 0.29, 0.024, -0.06), null], [tube(-0.02, 0.36, -0.2, 0.74, 0.032), null], [tube(-0.53, 0.29, -0.4, 0.74, 0.02, 0.06), null], [tube(-0.53, 0.29, -0.4, 0.74, 0.02, -0.06), null],
    [tube(0.53, 0.29, 0.36, 0.8, 0.024, 0.08), DARK], [tube(0.53, 0.29, 0.36, 0.8, 0.024, -0.08), DARK], [tube(0.36, 0.8, 0.31, 1.06, 0.018), DARK], [box(0.3, 0.14, 0.1, 0.12, 0.6, 0, 0.86), "#0f1113"], [box(0.62, 0.075, 0.2, -0.38, 0.8), LEATHER], ...pedals(-0.02, 0.33), ...bars(0.28, 1.07), [new THREE.CylinderGeometry(0.07, 0.07, 0.06, 12).rotateZ(Math.PI / 2).translate(0.43, 0.84, 0), "#f4f1e4"],
    ...[0.53, -0.53].map((x): Parts[number] => [new THREE.TorusGeometry(0.315, 0.03, 3, 10, 1.5).rotateZ(x > 0 ? 1.3 : 0.5).scale(1, 1, 2.1).translate(x, 0.29, 0), DARK])],
  // The long one with a wooden box for children or shopping between the rider and a small front wheel.
  cargo: () => [...wheel(-0.55, 0.31, 0.024), ...wheel(1.5, 0.225, 0.026), ...guard(-0.55, 0.335, 0.365, 0.2, 2.9), [tube(-0.1, 0.31, -0.27, 0.88, 0.02), null], [tube(-0.55, 0.335, -0.1, 0.31, 0.015), null], [tube(-0.55, 0.335, -0.22, 0.7, 0.013), null], [tube(-0.1, 0.31, 0.36, 0.3, 0.026), null], [tube(0.34, 0.3, 0.34, 1.02, 0.019), null], [tube(0.34, 0.78, -0.18, 0.56, 0.018), null],
    [box(1.05, 0.035, 0.05, 0.8, 0.29, 0.1), null], [box(1.05, 0.035, 0.05, 0.8, 0.29, -0.1), null], [tube(1.3, 0.3, 1.42, 0.66, 0.02), null], [tube(1.42, 0.66, 1.5, 0.25, 0.018), null],
    [box(0.78, 0.03, 0.5, 0.82, 0.33), "#8a6a48"], [box(0.86, 0.42, 0.022, 0.82, 0.54, 0.29), "#a5805a"], [box(0.86, 0.42, 0.022, 0.82, 0.54, -0.29), "#a5805a"], [box(0.022, 0.5, 0.58, 0.42, 0.58), "#9a7650"], [box(0.022, 0.4, 0.58, 1.25, 0.53, 0, -0.16), "#9a7650"], [box(0.2, 0.03, 0.52, 0.56, 0.56), "#7a5c3e"],
    [box(0.26, 0.065, 0.18, -0.29, 0.92), LEATHER], ...pedals(-0.08, 0.32), ...carrier(), ...bars(0.3, 1.06), ...lamp(1.3, 0.72), [new THREE.CylinderGeometry(0.07, 0.07, 0.09, 12).rotateX(Math.PI / 2).translate(-0.08, 0.32, 0), DARK]],
};
export const bike = (kind: BikeKind): Parts => MADE[kind]();
